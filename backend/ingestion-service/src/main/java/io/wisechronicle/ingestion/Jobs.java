package io.wisechronicle.ingestion;

import io.wisechronicle.common.*;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.RestClient;

@Service
public class Jobs {
    private final JdbcTemplate db;
    private final RestClient control;
    public Jobs(JdbcTemplate db,@Value("${wc.control-url}") String url,@Value("${wc.api-key}") String key) {
        this.db=db;control=RestClient.builder().baseUrl(url).defaultHeader("X-Api-Key",key).build();
    }
    @SuppressWarnings("unchecked")
    public Map<String,Object> source(String project,String source) {
        ApiException.id(project);ApiException.id(source);
        try { return control.get().uri("/api/v1/projects/"+project+"/sources/"+source).retrieve().body(Map.class); }
        catch(org.springframework.web.client.HttpClientErrorException.NotFound e) { throw new ApiException(404,"Source not found"); }
    }
    @Transactional
    public Map<String,Object> create(String project,String source,Map<String,Object> definition,String input,String generation,String command,String mode) {
        ApiException.id(command);
        String hash=Json.sha(Json.write(Map.of("source",source,"definition",definition,"generation",generation,"mode",mode)));
        String job=Json.id(project,command);
        int inserted=db.update("""
            INSERT INTO collection_job(job_id,project_id,source_id,source_type,command_id,request_hash,source_config,input_key,generation,mode)
            VALUES (?,?,?,?,?,?,?::jsonb,?,?,?) ON CONFLICT(project_id,command_id) DO NOTHING
            """,job,project,source,definition.get("type"),command,hash,Json.write(definition.get("config")),input,generation,mode);
        var row=db.queryForMap("SELECT * FROM collection_job WHERE project_id=? AND command_id=?",project,command);
        ApiException.require(hash.equals(row.get("request_hash")),409,"Idempotency key was used for another collection");
        if(inserted==1) event(job,"CollectionRequested",Map.of("source_id",source,"source_type",definition.get("type")));
        return view(project,job);
    }
    public Map<String,Object> view(String project,String job) {
        var rows=db.queryForList("SELECT job_id,project_id,source_id,source_type,mode,status,checkpoint,accepted_count,attempts,error,created_at,completed_at FROM collection_job WHERE project_id=? AND job_id=?",project,job);
        ApiException.require(!rows.isEmpty(),404,"Collection not found");return rows.getFirst();
    }
    // Caller holds the job lock and transaction. Service-local journal order is explicitly scoped.
    void event(String job,String type,Map<String,Object> payload) {
        var row=db.queryForMap("UPDATE collection_job SET event_version=event_version+1 WHERE job_id=? RETURNING project_id,event_version",job);
        // Allocate revisions only after serializing commits within this project's ingestion journal.
        // A bare sequence can commit out of order and cause afterRevision readers to miss events.
        db.update("INSERT INTO collection_journal_head VALUES (?) ON CONFLICT DO NOTHING",row.get("project_id"));
        db.queryForObject("SELECT project_id FROM collection_journal_head WHERE project_id=? FOR UPDATE",String.class,row.get("project_id"));
        long sequence=db.queryForObject("SELECT nextval(pg_get_serial_sequence('collection_event','sequence'))",Long.class);
        String id=UUID.randomUUID().toString(),now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS).toString(),project=row.get("project_id").toString();
        var event=new LinkedHashMap<String,Object>();
        event.put("schema_version","1.0");event.put("record_id",id);event.put("revision_id",id);event.put("project_id",project);
        event.put("origin","PLATFORM");event.put("kind","PLATFORM_EVENT");event.put("event_type",type);event.put("operation","APPLY");
        event.put("source",Map.of("id","platform-ingestion","type","PLATFORM","generation","journal-1","native_record_key",job+":"+row.get("event_version"),"locator",Map.of("journal","collection_event")));
        event.put("time",Map.of("shape","INSTANT","basis","PLATFORM_ACTION","precision","MICROSECOND","at",now));
        event.put("observed_at",now);event.put("recorded_at",now);event.put("identifiers",List.of());event.put("payload",payload);event.put("evidence",List.of());
        event.put("provenance",Map.of("method","SYSTEM","parser_version","ingestion-1","pipeline_version","ingestion-1","extraction_slot",id,"quality_flags",List.of()));
        event.put("actor",Map.of("id","ingestion-service","type","SERVICE"));event.put("aggregate",Map.of("type","Collection","id",job,"version",row.get("event_version")));
        event.put("project_revision",sequence);event.put("command_id",id);
        db.update("INSERT INTO collection_event VALUES (?,?,?,?,?,?::jsonb)",sequence,id,project,job,row.get("event_version"),Json.write(event));
        Messaging.enqueue(db,id,Messaging.PLATFORM,project+"|ingestion",event);
    }
}
