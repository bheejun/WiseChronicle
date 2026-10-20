package io.wisechronicle.history;

import io.wisechronicle.common.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.listener.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.backoff.FixedBackOff;

@Component
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name="wc.normalizer.enabled",havingValue="true",matchIfMissing=true)
public class HistoryConsumer {
    private final JdbcTemplate db;private final BlobStore blobs;private final TransactionTemplate tx;
    public HistoryConsumer(JdbcTemplate db,BlobStore blobs,TransactionTemplate tx) { this.db=db;this.blobs=blobs;this.tx=tx; }
    @Bean CommonErrorHandler retryHandler() { return new DefaultErrorHandler(new FixedBackOff(2000,FixedBackOff.UNLIMITED_ATTEMPTS)); }
    @KafkaListener(topics="#{'${wc.raw-topics}'.split(',')}",groupId="history-normalizer-v1")
    public void accept(String message) throws Exception {
        var batch=Json.object(message);String id=batch.get("message_id").toString(),project=batch.get("project_id").toString();
        if(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM inbox WHERE consumer=? AND message_id=?)",Boolean.class,TemporalNormalizer.VERSION,id))) return;
        byte[] bytes;
        try(var input=blobs.open(batch.get("object_key").toString())) { bytes=input.readNBytes(2_100_000); }
        tx.executeWithoutResult(status -> {
            if(db.update("INSERT INTO inbox(consumer,message_id) VALUES (?,?) ON CONFLICT DO NOTHING",TemporalNormalizer.VERSION,id)==0) return;
            if(!Json.sha(bytes).equals(batch.get("checksum"))) {
                quarantine(project,id,null,"BATCH_CHECKSUM_MISMATCH",batch);return;
            }
            db.update("INSERT INTO accepted_batch(batch_id,project_id) VALUES (?,?) ON CONFLICT DO NOTHING",id,project);
            for(String line:new String(bytes,StandardCharsets.UTF_8).split("\n")) {
                if(line.isBlank()) continue;
                Map<String,Object> raw;
                List<Map<String,Object>> records;
                try { raw=Json.object(line);records=TemporalNormalizer.normalize(batch,raw); }
                catch(Exception e) { quarantine(project,id,null,"INVALID_RAW_RECORD",Map.of("batch",batch,"raw",line));continue; }
                for(var record:records) {
                    var time=Json.map(record.get("time"));
                    String sortTime=Json.text(time,"at",Json.text(time,"from",raw.get("observed_at").toString()));
                    int inserted=db.update("""
                        INSERT INTO history_record(revision_id,record_id,project_id,source_id,kind,batch_id,sort_time,envelope,raw_id,object_key,checksum)
                        VALUES (?,?,?,?,?,?,?::timestamptz,?::jsonb,?,?,?) ON CONFLICT(revision_id) DO NOTHING
                        """,record.get("revision_id"),record.get("record_id"),project,batch.get("source_id"),record.get("kind"),id,sortTime,Json.write(record),raw.get("raw_id"),batch.get("object_key"),batch.get("checksum"));
                    if(inserted==1) Messaging.enqueue(db,record.get("revision_id").toString(),"wc.history.revised.v1",project+"|"+record.get("record_id"),
                        Map.of("message_id",record.get("revision_id"),"project_id",project,"record_id",record.get("record_id"),"revision_id",record.get("revision_id"),"schema_version",1));
                }
            }
        });
    }
    private void quarantine(String project,String message,String raw,String reason,Map<String,Object> reference) {
        db.update("INSERT INTO quarantine(project_id,message_id,raw_id,reason,reference) VALUES (?,?,?,?,?::jsonb)",project,message,raw,reason,Json.write(reference));
    }
}
