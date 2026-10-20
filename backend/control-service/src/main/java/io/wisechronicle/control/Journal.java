package io.wisechronicle.control;

import io.wisechronicle.common.*;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Journal {
    private final JdbcTemplate db;
    public Journal(JdbcTemplate db) { this.db=db; }
    @Transactional
    public Map<String,Object> append(String project, String type, String aggregate, long expected, String eventType,
            Map<String,Object> payload, String command) {
        ApiException.id(project); ApiException.id(aggregate); ApiException.id(command); ApiException.id(type); ApiException.id(eventType);
        ApiException.require(Json.write(payload).length()<=262144,413,"Event payload is too large");
        ApiException.require(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM project WHERE project_id=?)",Boolean.class,project)),404,"Project not found");
        db.update("INSERT INTO journal_head(project_id) VALUES (?) ON CONFLICT DO NOTHING",project);
        long revision=db.queryForObject("SELECT revision FROM journal_head WHERE project_id=? FOR UPDATE",Long.class,project);
        String hash=Json.sha(Json.write(Map.of("type",type,"aggregate",aggregate,"expected",expected,"eventType",eventType,"payload",payload)));
        var existing=db.queryForList("SELECT request_hash,result FROM command_receipt WHERE project_id=? AND command_id=?",project,command);
        if(!existing.isEmpty()) {
            ApiException.require(hash.equals(existing.getFirst().get("request_hash")),409,"Idempotency key was used for another command");
            return Json.object(existing.getFirst().get("result").toString());
        }
        db.update("INSERT INTO aggregate_head(project_id,aggregate_type,aggregate_id) VALUES (?,?,?) ON CONFLICT DO NOTHING",project,type,aggregate);
        long version=db.queryForObject("SELECT version FROM aggregate_head WHERE project_id=? AND aggregate_type=? AND aggregate_id=?",Long.class,project,type,aggregate);
        ApiException.require(version==expected,412,"Aggregate version changed; reload before editing");
        String eventId=UUID.randomUUID().toString(), now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS).toString();
        Map<String,Object> event=new LinkedHashMap<>();
        event.put("schema_version","1.0"); event.put("record_id",eventId); event.put("revision_id",eventId); event.put("project_id",project);
        event.put("origin","PLATFORM"); event.put("kind","PLATFORM_EVENT"); event.put("event_type",eventType); event.put("operation","APPLY");
        event.put("source",Map.of("id","platform-control","type","PLATFORM","generation","journal-1","native_record_key",type+":"+aggregate+":"+(version+1),"locator",Map.of("journal","platform_event")));
        event.put("time",Map.of("shape","INSTANT","basis","PLATFORM_ACTION","precision","MICROSECOND","at",now));
        event.put("observed_at",now); event.put("recorded_at",now); event.put("identifiers",List.of()); event.put("payload",payload); event.put("evidence",List.of());
        event.put("provenance",Map.of("method","SYSTEM","parser_version","platform-1","pipeline_version","platform-1","extraction_slot",eventId,"quality_flags",List.of()));
        event.put("actor",Map.of("id","local-api-principal","type","SERVICE"));
        event.put("aggregate",Map.of("type",type,"id",aggregate,"version",version+1));
        event.put("project_revision",revision+1); event.put("command_id",command);
        db.update("INSERT INTO platform_event(event_id,project_id,project_revision,aggregate_type,aggregate_id,aggregate_version,envelope) VALUES (?,?,?,?,?,?,?::jsonb)",
            eventId,project,revision+1,type,aggregate,version+1,Json.write(event));
        db.update("UPDATE journal_head SET revision=? WHERE project_id=?",revision+1,project);
        db.update("UPDATE aggregate_head SET version=? WHERE project_id=? AND aggregate_type=? AND aggregate_id=?",version+1,project,type,aggregate);
        db.update("INSERT INTO command_receipt VALUES (?,?,?,?::jsonb)",project,command,hash,Json.write(event));
        Messaging.enqueue(db,eventId,Messaging.PLATFORM,project,event);
        return event;
    }
}
