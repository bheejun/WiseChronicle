package io.wisechronicle.ingestion;

import io.wisechronicle.common.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.*;
import java.time.*;
import java.util.*;
import org.apache.commons.csv.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@ConditionalOnProperty(name="wc.collector.enabled",havingValue="true")
public class Collector {
    private static final Logger LOG=LoggerFactory.getLogger(Collector.class);
    private final Jobs jobs; private final BlobStore blobs; private final TransactionTemplate tx;
    private final org.springframework.jdbc.core.JdbcTemplate db;
    private final String owner=UUID.randomUUID().toString();
    private volatile Map<String,Object> active;
    private final List<String> types; private final String dbUrl,dbUser,dbPassword,gitRepository;
    public Collector(Jobs jobs,BlobStore blobs,TransactionTemplate tx,org.springframework.jdbc.core.JdbcTemplate db,@Value("${wc.collector.types}") String types,
        @Value("${wc.source-db.url}") String dbUrl,@Value("${wc.source-db.username}") String dbUser,@Value("${wc.source-db.password}") String dbPassword,
        @Value("${wc.git-repository}") String gitRepository) {
        this.jobs=jobs;this.blobs=blobs;this.tx=tx;this.db=db;this.types=Arrays.asList(types.split(","));
        this.dbUrl=dbUrl;this.dbUser=dbUser;this.dbPassword=dbPassword;this.gitRepository=gitRepository;
    }
    @Scheduled(fixedDelay=1000)
    public void run() {
        Map<String,Object> job=tx.execute(status -> {
            String placeholders=String.join(",",Collections.nCopies(types.size(),"?"));
            var rows=db.queryForList("SELECT * FROM collection_job WHERE source_type IN ("+placeholders+") AND (status='PENDING' OR (status='RUNNING' AND lease_until<now())) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",types.toArray());
            if(rows.isEmpty()) return null;
            var chosen=rows.getFirst();
            var claimed=db.queryForMap("UPDATE collection_job SET status='RUNNING',owner=?,fencing_token=fencing_token+1,lease_until=now()+interval '120 seconds',attempts=attempts+1 WHERE job_id=? RETURNING *",owner,chosen.get("job_id"));
            jobs.event(chosen.get("job_id").toString(),"CollectionStarted",Map.of("attempt",claimed.get("attempts")));
            return claimed;
        });
        if(job==null) return;
        active=job;
        try {
            if(((Number)job.get("attempts")).intValue()>1 && Set.of("POSTGRESQL","GIT").contains(job.get("source_type")))
                throw new IOException("Snapshot lease was lost; start a new collection to avoid mixing snapshots");
            try(var sink=new Sink(job)) {
                switch(job.get("source_type").toString()) {
                    case "POSTGRESQL" -> database(job,sink);
                    case "GIT" -> git(sink);
                    case "API" -> push(job,sink);
                    default -> file(job,sink);
                }
                sink.flush();
                tx.executeWithoutResult(status -> {
                    lock(job);
                    if(sink.watermark!=null) db.update("""
                        INSERT INTO source_checkpoint VALUES (?,?,?) ON CONFLICT(project_id,source_id)
                        DO UPDATE SET updated_at_value=CASE WHEN source_checkpoint.updated_at_value IS NULL OR
                          source_checkpoint.updated_at_value::timestamptz<excluded.updated_at_value::timestamptz
                          THEN excluded.updated_at_value ELSE source_checkpoint.updated_at_value END
                        """,job.get("project_id"),job.get("source_id"),sink.watermark);
                    db.update("UPDATE collection_job SET status='COMPLETED',completed_at=now(),lease_until=NULL WHERE job_id=?",job.get("job_id"));
                    jobs.event(job.get("job_id").toString(),"CollectionCompleted",Map.of("coverage",job.get("source_type").equals("POSTGRESQL")?"OBSERVATIONS_ONLY":"IMPORTED_RECORDS"));
                });
            }
        } catch(Exception e) {
            LOG.warn("Collection {} failed: {}",job.get("job_id"),e.getClass().getSimpleName());
            tx.executeWithoutResult(status -> {
                int updated=db.update("UPDATE collection_job SET status='FAILED',error=?,lease_until=NULL WHERE job_id=? AND owner=? AND fencing_token=? AND status='RUNNING'",
                    safeError(e),job.get("job_id"),owner,job.get("fencing_token"));
                if(updated==1) jobs.event(job.get("job_id").toString(),"CollectionFailed",Map.of("reason",safeError(e)));
            });
        } finally { active=null; }
    }
    @Scheduled(fixedDelay=30000)
    public void heartbeat() {
        var job=active;
        if(job!=null) db.update("UPDATE collection_job SET lease_until=now()+interval '120 seconds' WHERE job_id=? AND owner=? AND fencing_token=? AND status='RUNNING' AND lease_until>now()",
            job.get("job_id"),owner,job.get("fencing_token"));
    }
    private String safeError(Exception e) {
        if(e instanceof ApiException a) return a.getMessage();
        if(e instanceof SQLException) return "Database collection failed. Check server-side connection and selected columns.";
        return "Collection failed ("+e.getClass().getSimpleName()+"). Inspect source format and worker configuration.";
    }
    private void lock(Map<String,Object> job) {
        var valid=db.queryForList("SELECT job_id FROM collection_job WHERE job_id=? AND owner=? AND fencing_token=? AND status='RUNNING' AND lease_until>now() FOR UPDATE",
            job.get("job_id"),owner,job.get("fencing_token"));
        ApiException.require(!valid.isEmpty(),409,"Collection lease lost");
    }
    private void push(Map<String,Object> job,Sink sink) throws IOException {
        try(var input=blobs.open(job.get("input_key").toString())) {
            var records=PushRecords.parse(input.readNBytes(4_000_001),"NDJSON".equals(job.get("mode")),Json.object(job.get("source_config").toString()));
            long ordinal=0;
            for(var record:records) sink.add(++ordinal,record,Map.of("record_ordinal",ordinal),Json.write(record),null);
        }
    }
    private void file(Map<String,Object> job,Sink sink) throws IOException {
        try(var input=new InputStreamReader(blobs.open(job.get("input_key").toString()),StandardCharsets.UTF_8);
            var reader=new BufferedReader(input)) {
            if(job.get("source_type").equals("CSV")) {
                try(var parser=CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).get().parse(reader)) {
                    for(var row:parser) sink.add(row.getRecordNumber(),new LinkedHashMap<>(row.toMap()),Map.of("record_ordinal",row.getRecordNumber()),Json.write(row.toMap()),null);
                }
            } else {
                String line;long ordinal=0;
                while((line=boundedLine(reader))!=null) {
                    ordinal++;if(line.isBlank()) continue;
                    Map<String,Object> payload;
                    try { payload=Json.object(line); }
                    catch(Exception e) { payload=Map.of("message",line,"_unstructured",true); }
                    sink.add(ordinal,payload,Map.of("record_ordinal",ordinal),line,null);
                }
            }
        }
    }
    private String boundedLine(Reader input) throws IOException {
        var line=new StringBuilder();int c;
        while((c=input.read())!=-1) {
            if(c=='\n') break;
            if(line.length()>=1_000_000) throw new ApiException(413,"A log line exceeds 1 MB; split or pre-process the record");
            line.append((char)c);
        }
        if(c==-1&&line.isEmpty()) return null;
        if(!line.isEmpty()&&line.charAt(line.length()-1)=='\r') line.setLength(line.length()-1);
        return line.toString();
    }
    private static String sqlName(String value) {
        ApiException.require(value.matches("[A-Za-z_][A-Za-z0-9_]{0,62}"),400,"Invalid table or column identifier");
        return "\""+value+"\"";
    }
    private void database(Map<String,Object> job,Sink sink) throws SQLException,IOException {
        Map<String,Object> config=Json.object(job.get("source_config").toString());
        String schema=Json.text(config,"schema","public"), table=Json.text(config,"table","orders"),
            pk=Json.text(config,"primaryKey","id"),updated=Json.text(config,"updatedField","updated_at");
        String where="", watermark=null;
        if(job.get("mode").equals("INCREMENTAL")) {
            var previous=db.queryForList("SELECT updated_at_value FROM source_checkpoint WHERE project_id=? AND source_id=?",job.get("project_id"),job.get("source_id"));
            if(!previous.isEmpty()) watermark=(String)previous.getFirst().get("updated_at_value");
            if(watermark!=null) where=" WHERE "+sqlName(updated)+">=?::timestamptz-interval '60 seconds'";
        }
        try(Connection connection=DriverManager.getConnection(dbUrl,dbUser,dbPassword)) {
            connection.setReadOnly(true);connection.setAutoCommit(false);connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            try(PreparedStatement statement=connection.prepareStatement("SELECT * FROM "+sqlName(schema)+"."+sqlName(table)+where+" ORDER BY "+sqlName(pk))) {
                statement.setFetchSize(200);statement.setQueryTimeout(60);
                if(watermark!=null) statement.setString(1,watermark);
                try(ResultSet rs=statement.executeQuery()) {
                    var meta=rs.getMetaData();long ordinal=0;
                    while(rs.next()) {
                        var row=new LinkedHashMap<String,Object>();
                        for(int i=1;i<=meta.getColumnCount();i++) {
                            Object value=rs.getObject(i);
                            if(value!=null&&meta.getColumnTypeName(i).equals("timestamptz")) value=rs.getObject(i,OffsetDateTime.class).toInstant().toString();
                            else if(value!=null&&!(value instanceof Number)&&!(value instanceof Boolean)) value=value.toString();
                            row.put(meta.getColumnLabel(i),value);
                        }
                        ApiException.require(row.get(pk)!=null&&!row.get(pk).toString().isBlank(),400,"Primary key must be non-empty");
                        Object timestamp=row.get(updated);
                        if(timestamp!=null) try {
                            Instant instant=Instant.parse(timestamp.toString());
                            if(sink.watermark==null||instant.isAfter(Instant.parse(sink.watermark))) sink.watermark=instant.toString();
                        } catch(Exception ignored) { /* A timezone-free column cannot establish a safe incremental cursor. */ }
                        sink.add(++ordinal,row,Map.of("table",schema+"."+table,"primary_key",Map.of(pk,row.get(pk))),Json.write(row),row.get(pk).toString());
                    }
                }
            }
            connection.commit();
        }
    }
    private void git(Sink sink) throws Exception {
        String repository=Path.of(gitRepository).toAbsolutePath().normalize().toString();
        var builder=new ProcessBuilder("git","-c","safe.directory="+repository,"-C",repository,"log","--all","--reverse","--topo-order","--format=%H%x09%P%x09%aI%x09%cI%x09%s");
        Path error=Files.createTempFile("git-collection-",".log");builder.redirectError(error.toFile());
        Process process=builder.start();
        try(var reader=process.inputReader(StandardCharsets.UTF_8)) {
            String line;long ordinal=0;
            while((line=boundedLine(reader))!=null) {
                String[] values=line.split("\\t",5);ApiException.require(values.length==5,422,"Invalid Git log record");
                var payload=Map.<String,Object>of("commit",values[0],"parents",values[1].isBlank()?List.of():Arrays.asList(values[1].split(" ")),"author_time",values[2],"committer_time",values[3],"message",values[4]);
                sink.add(++ordinal,payload,Map.of("commit",values[0]),Json.write(payload),values[0]);
            }
            ApiException.require(process.waitFor()==0,422,"Configured Git repository cannot be read");
        } finally { if(process.isAlive()) process.destroy();Files.deleteIfExists(error); }
    }
    private class Sink implements AutoCloseable {
        private final Map<String,Object> job;private final List<String> buffer=new ArrayList<>();
        private long last;private int bytes;private String watermark;
        Sink(Map<String,Object> job) { this.job=job; }
        void add(long ordinal,Map<String,Object> payload,Map<String,Object> locator,String original,String nativeId) throws IOException {
            if(ordinal<=((Number)job.get("checkpoint")).longValue()) return;
            String generation=job.get("source_type").equals("GIT")?"repository-1":job.get("generation").toString();
            String key=nativeId==null?Long.toString(ordinal):nativeId;
            String rawId=Json.id(job.get("project_id").toString(),job.get("source_id").toString(),generation,key);
            var location=new LinkedHashMap<>(locator);
            if(job.get("input_key")!=null) location.put("input_object_key",job.get("input_key"));
            var raw=Map.of("raw_id",rawId,"ordinal",ordinal,"native_record_key",key,"generation",generation,
                "observed_at",Instant.now().toString(),"payload",payload,"locator",location,"original",original);
            String encoded=Json.write(raw);
            int size=encoded.getBytes(StandardCharsets.UTF_8).length;
            ApiException.require(size<=2_000_000,413,"Raw record exceeds 2 MB");
            if(!buffer.isEmpty()&&(bytes+size>2_000_000||buffer.size()>=200)) flush();
            buffer.add(encoded);bytes+=size;last=ordinal;
        }
        void flush() throws IOException {
            if(buffer.isEmpty()) return;
            String body=String.join("\n",buffer)+"\n", checksum=Json.sha(body),
                batch=Json.id(job.get("job_id").toString(),Long.toString(last)),
                objectKey=Json.id(job.get("project_id").toString())+"/batches/"+batch+"/"+checksum+".jsonl";
            Path temp=Files.createTempFile("raw-batch-",".jsonl");
            try { Files.writeString(temp,body,StandardCharsets.UTF_8);blobs.put(objectKey,temp); } finally { Files.deleteIfExists(temp); }
            tx.executeWithoutResult(status -> {
                lock(job);
                int inserted=db.update("INSERT INTO raw_batch VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",batch,job.get("project_id"),job.get("job_id"),objectKey,checksum,buffer.size(),last);
                if(inserted==1) {
                    var message=new LinkedHashMap<String,Object>();
                    message.put("schema_version",1);message.put("message_id",batch);message.put("project_id",job.get("project_id"));message.put("source_id",job.get("source_id"));
                    message.put("source_type",job.get("source_type"));message.put("source_config",Json.object(job.get("source_config").toString()));
                    message.put("object_key",objectKey);message.put("checksum",checksum);message.put("job_id",job.get("job_id"));message.put("record_count",buffer.size());
                    Messaging.enqueue(db,batch,Messaging.rawTopic(job.get("source_type").toString()),job.get("project_id")+"|"+job.get("source_id")+"|"+job.get("job_id"),message);
                    db.update("UPDATE collection_job SET checkpoint=?,accepted_count=accepted_count+?,lease_until=now()+interval '120 seconds' WHERE job_id=?",last,buffer.size(),job.get("job_id"));
                }
            });
            buffer.clear();bytes=0;
        }
        public void close() { buffer.clear(); }
    }
}
