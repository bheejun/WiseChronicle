package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class Mappings {
    public record Endpoint(String sourceId,String revisionId,String namespace,String value,String fieldPath) {}
    public record Proposal(Endpoint database,Endpoint log,String reason) {}
    public record Decision(String action,String reason) {}
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final HistoryGateway history;
    public Mappings(JdbcTemplate db,TransactionTemplate tx,HistoryGateway history) {
        this.db=db; this.tx=tx; this.history=history;
    }
    private String reason(String reason) {
        ApiException.require(reason!=null&&!reason.isBlank()&&reason.length()<=2000,400,"연결 판단의 이유를 1~2000자로 입력하세요.");
        return reason.strip();
    }
    private void validate(Endpoint e) {
        ApiException.require(e!=null,400,"DB와 로그의 식별자를 모두 선택하세요.");
        ApiException.id(e.sourceId); ApiException.id(e.revisionId);
        ApiException.require(e.namespace!=null&&!e.namespace.isBlank()&&e.namespace.length()<=1024
            && e.value!=null&&!e.value.isBlank()&&e.value.length()<=4096
            && e.fieldPath!=null&&e.fieldPath.length()<=1024,400,"잘못된 식별자입니다.");
    }
    private String identity(String project,Endpoint e) { return Json.sha(Json.write(List.of(project,e.sourceId,e.namespace,e.value))); }

    private Map<String,Object> evidence(String project,Endpoint e,boolean database) {
        var record=history.get(project,e.revisionId,false);
        var source=Json.map(record.get("source"));
        ApiException.require(project.equals(record.get("project_id"))&&e.sourceId.equals(source.get("id")),400,"식별자의 원천이 근거 기록과 다릅니다.");
        ApiException.require(database ? "POSTGRESQL".equals(source.get("type"))&&"STATE_SNAPSHOT".equals(record.get("kind"))
            : Set.of("LOG_FILE","CSV").contains(source.get("type"))&&"LOG_ENTRY".equals(record.get("kind")),400,"DB 관측 기록과 로그 기록을 선택하세요.");
        boolean found=false;
        if(record.get("identifiers") instanceof List<?> list) {
            for(Object item:list) {
                var i=Json.map(item);
                if(e.namespace.equals(i.get("namespace"))&&e.value.equals(i.get("value"))&&e.fieldPath.equals(i.get("field_path"))) found=true;
            }
        }
        ApiException.require(found,400,"선택한 식별자가 근거 기록에 없습니다.");
        var raw=history.get(project,e.revisionId,true);
        return Map.of("identifier",e,"record_id",record.get("record_id"),"revision_id",e.revisionId,
            "checksum",raw.get("checksum"),"time",record.get("time"),"event_type",record.get("event_type"),
            "observed_at",record.get("observed_at"),"quality_flags",Json.map(record.get("provenance")).get("quality_flags"));
    }
    public Map<String,Object> propose(String project,Proposal request,String command) {
        ApiException.id(project); ApiException.id(command);
        ApiException.require(request!=null,400,"연결 제안이 필요합니다.");
        validate(request.database); validate(request.log); String reason=reason(request.reason);
        String hash=Json.sha(Json.write(Map.of("operation","PROPOSE","request",request)));
        var previous=receipt(project,command,hash); if(previous!=null) return previous;
        // Network and raw checksum checks precede the short decision transaction.
        var evidence=Map.of("database",evidence(project,request.database,true),"log",evidence(project,request.log,false));
        String dbKey=identity(project,request.database),logKey=identity(project,request.log);
        return tx.execute(status -> {
            lock(project);
            var duplicate=receipt(project,command,hash); if(duplicate!=null) return duplicate;
            ApiException.require(!exists("SELECT EXISTS(SELECT 1 FROM mapping_link WHERE project_id=? AND db_key=? AND log_key=? AND status IN ('PROPOSED','APPROVED'))",project,dbKey,logKey),
                409,"같은 식별자 쌍의 제안 또는 승인된 연결이 이미 있습니다.");
            String id=UUID.randomUUID().toString(),entity=Json.id(project,"db-entity",dbKey),now=Instant.now().toString();
            db.update("""
                INSERT INTO mapping_link(mapping_id,project_id,entity_id,db_key,log_key,status,version,evidence,reason,created_at,updated_at)
                VALUES (?,?,?,?,?,'PROPOSED',1,?::jsonb,?,?::timestamptz,?::timestamptz)
                """,id,project,entity,dbKey,logKey,Json.write(evidence),reason,now,now);
            return finish(project,id,command,hash,"MappingProposed","",reason);
        });
    }
    public Map<String,Object> decide(String project,String id,Decision request,long expected,String command) {
        ApiException.id(project); ApiException.id(id); ApiException.id(command);
        ApiException.require(request!=null&&request.action!=null&&expected>=1,400,"결정과 현재 버전이 필요합니다.");
        String reason=reason(request.reason);
        String hash=Json.sha(Json.write(Map.of("operation","DECIDE","id",id,"expected",expected,"request",request)));
        var previous=receipt(project,command,hash); if(previous!=null) return previous;
        var before=get(project,id);
        ApiException.require(((Number)before.get("version")).longValue()==expected,412,"다른 요청에서 연결 상태가 변경되었습니다. 다시 확인하세요.");
        MappingState.transition(before.get("status").toString(),request.action);
        if(request.action.equals("APPROVE")) {
            for(String side:List.of("database","log")) {
                var proof=Json.map(Json.map(before.get("evidence")).get(side));
                var raw=history.get(project,proof.get("revision_id").toString(),true);
                ApiException.require(proof.get("checksum").equals(raw.get("checksum")),409,"제안 이후 원본 근거가 달라졌습니다.");
            }
        }
        return tx.execute(status -> {
            lock(project);
            var duplicate=receipt(project,command,hash); if(duplicate!=null) return duplicate;
            var current=get(project,id);
            ApiException.require(((Number)current.get("version")).longValue()==expected,412,"다른 요청에서 연결 상태가 변경되었습니다. 다시 확인하세요.");
            String from=current.get("status").toString(),to=MappingState.transition(from,request.action);
            if(to.equals("APPROVED")) {
                var row=db.queryForMap("SELECT log_key FROM mapping_link WHERE mapping_id=? AND project_id=?",id,project);
                ApiException.require(!exists("SELECT EXISTS(SELECT 1 FROM mapping_link WHERE project_id=? AND log_key=? AND status='APPROVED')",project,row.get("log_key")),
                    409,"이 로그 식별자는 이미 다른 DB 대상에 승인되어 있습니다. 기존 연결을 검토하고 철회한 후 승인하세요.");
            }
            db.update("UPDATE mapping_link SET status=?,version=version+1,reason=?,updated_at=now() WHERE project_id=? AND mapping_id=?",to,reason,project,id);
            String type=switch(to) { case "APPROVED" -> "MappingApproved"; case "REJECTED" -> "MappingRejected"; default -> "MappingWithdrawn"; };
            return finish(project,id,command,hash,type,from,reason);
        });
    }
    private boolean exists(String sql,Object... args) { return Boolean.TRUE.equals(db.queryForObject(sql,Boolean.class,args)); }
    private void lock(String project) {
        db.update("INSERT INTO mapping_head(project_id) VALUES (?) ON CONFLICT DO NOTHING",project);
        db.queryForObject("SELECT revision FROM mapping_head WHERE project_id=? FOR UPDATE",Long.class,project);
    }
    private Map<String,Object> receipt(String project,String command,String hash) {
        var rows=db.queryForList("SELECT request_hash,result FROM mapping_receipt WHERE project_id=? AND command_id=?",project,command);
        if(rows.isEmpty()) return null;
        ApiException.require(hash.equals(rows.getFirst().get("request_hash")),409,"같은 멱등 키가 다른 요청에 사용되었습니다.");
        return Json.object(rows.getFirst().get("result").toString());
    }
    private Map<String,Object> finish(String project,String id,String command,String hash,String type,String from,String reason) {
        var result=get(project,id);
        long revision=db.queryForObject("UPDATE mapping_head SET revision=revision+1 WHERE project_id=? RETURNING revision",Long.class,project);
        String eventId=UUID.randomUUID().toString(),now=Instant.now().truncatedTo(ChronoUnit.MICROS).toString();
        var event=new LinkedHashMap<String,Object>();
        event.put("schema_version","1.0"); event.put("record_id",eventId); event.put("revision_id",eventId); event.put("project_id",project);
        event.put("origin","PLATFORM"); event.put("kind","PLATFORM_EVENT"); event.put("event_type",type); event.put("operation","APPLY");
        event.put("source",Map.of("id","platform-mapping","type","PLATFORM","generation","journal-1","native_record_key",id+":"+result.get("version"),"locator",Map.of("journal","mapping_event")));
        event.put("time",Map.of("shape","INSTANT","basis","PLATFORM_ACTION","precision","MICROSECOND","at",now));
        event.put("observed_at",now); event.put("recorded_at",now); event.put("identifiers",List.of());
        event.put("payload",Map.of("mapping",result,"from_status",from,"to_status",result.get("status"),"reason",reason));
        var proof=Json.map(result.get("evidence"));
        event.put("evidence",List.of(Map.of("parent_revision_id",Json.map(proof.get("database")).get("revision_id"),"role","SUPPORTING"),
            Map.of("parent_revision_id",Json.map(proof.get("log")).get("revision_id"),"role","SUPPORTING")));
        event.put("provenance",Map.of("method","SYSTEM","parser_version","mapping-1","pipeline_version","mapping-1","extraction_slot",eventId,"quality_flags",List.of()));
        event.put("actor",Map.of("id","local-api-principal","type","SERVICE"));
        event.put("aggregate",Map.of("type","Mapping","id",id,"version",result.get("version")));
        event.put("project_revision",revision); event.put("command_id",command);
        db.update("INSERT INTO mapping_event VALUES (?,?,?,?,?,?::jsonb)",eventId,id,project,revision,result.get("version"),Json.write(event));
        db.update("INSERT INTO mapping_receipt VALUES (?,?,?,?::jsonb)",project,command,hash,Json.write(result));
        Messaging.enqueue(db,eventId,Messaging.PLATFORM,project+"|mapping",event);
        return result;
    }
    private Map<String,Object> view(Map<String,Object> row) {
        var result=new LinkedHashMap<String,Object>();
        for(String key:List.of("sequence","mapping_id","project_id","entity_id","status","version","reason")) result.put(key,row.get(key));
        for(String key:List.of("created_at","updated_at")) result.put(key,((java.sql.Timestamp)row.get(key)).toInstant().toString());
        result.put("evidence",Json.object(row.get("evidence").toString()));
        return result;
    }
    public Map<String,Object> get(String project,String id) {
        ApiException.id(project); ApiException.id(id);
        var rows=db.queryForList("SELECT * FROM mapping_link WHERE project_id=? AND mapping_id=?",project,id);
        ApiException.require(!rows.isEmpty(),404,"연결을 찾을 수 없습니다.");
        return view(rows.getFirst());
    }
    public Object list(String project,String status,long after,int limit) {
        ApiException.id(project);
        ApiException.require(after>=0&&(status.isEmpty()||Set.of("PROPOSED","APPROVED","REJECTED","WITHDRAWN").contains(status)),400,"잘못된 목록 조건입니다.");
        int size=Math.clamp(limit,1,100);
        String sql="SELECT * FROM mapping_link WHERE project_id=?";
        var args=new ArrayList<Object>(List.of(project));
        if(after>0) { sql+=" AND sequence<?"; args.add(after); }
        if(!status.isEmpty()) { sql+=" AND status=?"; args.add(status); }
        sql+=" ORDER BY sequence DESC LIMIT ?"; args.add(size+1);
        var rows=db.queryForList(sql,args.toArray()); boolean more=rows.size()>size;
        var items=(more?rows.subList(0,size):rows).stream().map(this::view).toList();
        return Map.of("items",items,"next_after",more?items.getLast().get("sequence"):0);
    }
    public Object events(String project,String id,long after,int limit) {
        ApiException.id(project);
        if(!id.isEmpty()) get(project,id);
        String sql="SELECT envelope FROM mapping_event WHERE project_id=? AND project_revision>?";
        var args=new ArrayList<Object>(List.of(project,after));
        if(!id.isEmpty()) { sql+=" AND mapping_id=?"; args.add(id); }
        sql+=" ORDER BY project_revision LIMIT ?"; args.add(Math.clamp(limit,1,500));
        return db.query(sql,(rs,n)->Json.object(rs.getString(1)),args.toArray());
    }
    public Object resolve(String project,String source,String namespace,String value) {
        ApiException.id(project); ApiException.id(source);
        ApiException.require(namespace!=null&&!namespace.isBlank()&&namespace.length()<=1024
            &&value!=null&&!value.isBlank()&&value.length()<=4096,400,"이름공간과 식별자 값이 필요합니다.");
        String key=Json.sha(Json.write(List.of(project,source,namespace,value)));
        var entities=db.queryForList("""
            SELECT DISTINCT entity_id FROM mapping_link
            WHERE project_id=? AND status='APPROVED' AND (db_key=? OR log_key=?)
            """,String.class,project,key,key);
        return Map.of("entity_ids",entities,"status",entities.isEmpty()?"UNRESOLVED":"RESOLVED");
    }
}
