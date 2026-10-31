package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class Annotations {
    public record LabelRequest(String name,String description) {}
    public record ApplyRequest(String labelId,String mappingVersion,String snapshotId,List<String> revisionIds,String reason) {}
    public record WithdrawRequest(String reason) {}
    private final JdbcTemplate db; private final TransactionTemplate tx; private final Mappings mappings;
    private final Entities entities; private final HistoryGateway history;
    public Annotations(JdbcTemplate db,TransactionTemplate tx,Mappings mappings,Entities entities,HistoryGateway history) {
        this.db=db; this.tx=tx; this.mappings=mappings; this.entities=entities; this.history=history;
    }
    private String reason(String text) {
        ApiException.require(text!=null&&!text.isBlank()&&text.length()<=2000,400,"라벨 판단의 이유를 1~2000자로 입력하세요."); return text.strip();
    }
    private Map<String,Object> receipt(String project,String command,String hash) {
        ApiException.id(project); ApiException.id(command);
        var rows=db.queryForList("SELECT request_hash,result FROM annotation_receipt WHERE project_id=? AND command_id=?",project,command);
        if(rows.isEmpty()) return null;
        ApiException.require(hash.equals(rows.getFirst().get("request_hash")),409,"같은 멱등 키가 다른 요청에 사용되었습니다.");
        return Json.object(rows.getFirst().get("result").toString());
    }
    public Object labels(String project,long after,int limit) {
        ApiException.id(project); ApiException.require(after>=0,400,"잘못된 목록 조건입니다."); int size=Math.clamp(limit,1,100);
        var rows=db.queryForList("SELECT sequence,label_id,name,description FROM label_definition WHERE project_id=? AND sequence>? ORDER BY sequence LIMIT ?",project,after,size+1);
        boolean more=rows.size()>size; if(more) rows=rows.subList(0,size);
        return Map.of("items",rows,"next_after",more?rows.getLast().get("sequence"):0);
    }
    public Map<String,Object> createLabel(String project,LabelRequest q,String command) {
        ApiException.require(q!=null&&q.name!=null&&!q.name.isBlank()&&q.name.strip().length()<=80&&q.description!=null&&q.description.length()<=1000,400,"라벨 이름(1~80자)과 설명(최대 1000자)을 확인하세요.");
        String hash=CurrentUser.commandHash(List.of("CREATE_LABEL",q)); var previous=receipt(project,command,hash); if(previous!=null) return previous;
        return tx.execute(status -> {
            mappings.lock(project); var duplicate=receipt(project,command,hash); if(duplicate!=null) return duplicate;
            ApiException.require(!Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM label_definition WHERE project_id=? AND lower(name)=lower(?))",Boolean.class,project,q.name.strip())),409,"같은 이름의 라벨이 있습니다.");
            String id=UUID.randomUUID().toString();
            long seq=db.queryForObject("INSERT INTO label_definition(label_id,project_id,name,description) VALUES (?,?,?,?) RETURNING sequence",Long.class,id,project,q.name.strip(),q.description.strip());
            var result=Map.<String,Object>of("sequence",seq,"label_id",id,"name",q.name.strip(),"description",q.description.strip());
            return finish(project,id,1,"LabelCreated","Label",result,List.of(),command,hash);
        });
    }
    public Map<String,Object> apply(String project,String entity,ApplyRequest q,String command) {
        ApiException.id(entity); ApiException.require(q!=null,400,"라벨 요청이 필요합니다."); ApiException.id(q.labelId);
        String reason=reason(q.reason); String hash=CurrentUser.commandHash(List.of("APPLY",entity,q));
        var previous=receipt(project,command,hash); if(previous!=null) return previous;
        ApiException.require(q.revisionIds!=null&&!q.revisionIds.isEmpty()&&q.revisionIds.size()<=100&&new HashSet<>(q.revisionIds).size()==q.revisionIds.size(),400,"중복 없이 1~100개 기록을 선택하세요.");
        q.revisionIds.forEach(ApiException::id); ApiException.id(q.snapshotId);
        var context=entities.context(project,entity);
        ApiException.require(!context.scopes().isEmpty()&&context.version().equals(q.mappingVersion),409,"승인된 연결이 변경되었습니다. 최신 타임라인에서 다시 선택하세요.");
        var verified=history.query(project,"verify",context.query(q.snapshotId,"",100,q.revisionIds));
        return tx.execute(status -> {
            // Same short project lock as mapping decisions closes the withdrawal/apply race.
            mappings.lock(project); var duplicate=receipt(project,command,hash); if(duplicate!=null) return duplicate;
            ApiException.require(entities.context(project,entity).version().equals(context.version()),409,"라벨 적용 전에 연결이 변경되었습니다. 다시 조회하세요.");
            var labels=db.queryForList("SELECT name FROM label_definition WHERE project_id=? AND label_id=?",project,q.labelId);
            ApiException.require(!labels.isEmpty(),404,"이 프로젝트의 라벨을 찾을 수 없습니다.");
            String placeholders=String.join(",",Collections.nCopies(q.revisionIds.size(),"?"));
            var args=new ArrayList<Object>(List.of(project,entity,q.labelId)); args.addAll(q.revisionIds);
            ApiException.require(db.queryForObject("SELECT count(*) FROM annotation_record WHERE project_id=? AND entity_id=? AND label_id=? AND active AND revision_id IN ("+placeholders+")",Long.class,args.toArray())==0,409,"선택한 기록에 같은 라벨이 이미 적용되어 있습니다. 기존 라벨을 철회하거나 선택을 바꾸세요.");
            String id=UUID.randomUUID().toString();
            db.update("INSERT INTO annotation(annotation_id,project_id,entity_id,label_id,label_name,status,version,reason,basis,records,created_by) VALUES (?,?,?,?,?,'ACTIVE',1,?,?::jsonb,?::jsonb,?)",
                id,project,entity,q.labelId,labels.getFirst().get("name"),reason,Json.write(context.basis(q.snapshotId)),Json.write(verified.get("records")),CurrentUser.get().id());
            for(var revision:q.revisionIds) db.update("INSERT INTO annotation_record VALUES (?,?,?,?,?,true)",id,project,entity,q.labelId,revision);
            return finish(project,id,1,"AnnotationApplied","Annotation",get(project,id),q.revisionIds,command,hash);
        });
    }
    public Map<String,Object> withdraw(String project,String id,WithdrawRequest q,long expected,String command) {
        ApiException.id(id); ApiException.require(q!=null&&expected>=1,400,"철회 이유와 현재 버전이 필요합니다."); String reason=reason(q.reason);
        String hash=CurrentUser.commandHash(List.of("WITHDRAW",id,expected,q)); var previous=receipt(project,command,hash); if(previous!=null) return previous;
        return tx.execute(status -> {
            mappings.lock(project); var duplicate=receipt(project,command,hash); if(duplicate!=null) return duplicate;
            var current=get(project,id);
            ApiException.require(!CurrentUser.get().role(project).equals("ANNOTATOR") || CurrentUser.get().id().equals(current.get("created_by")),403,"작업자는 자신이 적용한 라벨만 철회할 수 있습니다.");
            ApiException.require(((Number)current.get("version")).longValue()==expected,412,"라벨 상태가 변경되었습니다. 다시 확인하세요.");
            ApiException.require(current.get("status").equals("ACTIVE"),409,"이미 철회한 라벨입니다.");
            db.update("UPDATE annotation SET status='WITHDRAWN',version=version+1,reason=?,updated_at=now() WHERE project_id=? AND annotation_id=?",reason,project,id);
            db.update("UPDATE annotation_record SET active=false WHERE annotation_id=?",id);
            var revisions=db.queryForList("SELECT revision_id FROM annotation_record WHERE annotation_id=? ORDER BY revision_id",String.class,id);
            return finish(project,id,expected+1,"AnnotationWithdrawn","Annotation",get(project,id),revisions,command,hash);
        });
    }
    private Map<String,Object> view(Map<String,Object> row) {
        var result=new LinkedHashMap<String,Object>();
        for(var key:List.of("sequence","annotation_id","project_id","entity_id","label_id","label_name","status","version","reason","created_by")) result.put(key,row.get(key));
        result.put("basis",Json.object(row.get("basis").toString())); result.put("records",Json.MAPPER.readValue(row.get("records").toString(),List.class));
        for(var key:List.of("created_at","updated_at")) result.put(key,((java.sql.Timestamp)row.get(key)).toInstant().toString());
        return result;
    }
    public Map<String,Object> get(String project,String id) {
        ApiException.id(project); ApiException.id(id);
        var rows=db.queryForList("SELECT * FROM annotation WHERE project_id=? AND annotation_id=?",project,id);
        ApiException.require(!rows.isEmpty(),404,"라벨 적용 기록을 찾을 수 없습니다."); return view(rows.getFirst());
    }
    public Object list(String project,String entity,long after,int limit) {
        var context=entities.context(project,entity); ApiException.require(after>=0,400,"잘못된 목록 조건입니다."); int size=Math.clamp(limit,1,100);
        var rows=db.queryForList("SELECT * FROM annotation WHERE project_id=? AND entity_id=? AND sequence>? ORDER BY sequence LIMIT ?",project,entity,after,size+1);
        boolean more=rows.size()>size; if(more) rows=rows.subList(0,size);
        var items=rows.stream().map(this::view).toList();
        for(var item:items) item.put("basis_current",context.version().equals(Json.map(item.get("basis")).get("mapping_version")));
        return Map.of("items",items,"next_after",more?items.getLast().get("sequence"):0,"mapping_version",context.version());
    }
    public Object events(String project,String id,long after,int limit) {
        ApiException.id(project); ApiException.require(after>=0,400,"잘못된 저널 조건입니다.");
        if(!id.isBlank()) ApiException.id(id);
        return db.query("SELECT envelope FROM annotation_event WHERE project_id=? AND (?='' OR aggregate_id=?) AND project_revision>? ORDER BY project_revision LIMIT ?",(rs,n)->Json.object(rs.getString(1)),project,id,id,after,Math.clamp(limit,1,500));
    }
    private Map<String,Object> finish(String project,String id,long version,String type,String aggregate,Map<String,Object> result,List<String> revisions,String command,String hash) {
        long revision=db.queryForObject("UPDATE mapping_head SET revision=revision+1 WHERE project_id=? RETURNING revision",Long.class,project);
        String eventId=UUID.randomUUID().toString(),now=Instant.now().truncatedTo(ChronoUnit.MICROS).toString();
        var event=new LinkedHashMap<String,Object>();
        event.put("schema_version","1.0"); event.put("record_id",eventId); event.put("revision_id",eventId); event.put("project_id",project);
        event.put("origin","PLATFORM"); event.put("kind","PLATFORM_EVENT"); event.put("event_type",type); event.put("operation","APPLY");
        event.put("source",Map.of("id","platform-annotation","type","PLATFORM","generation","journal-1","native_record_key",id+":"+version,"locator",Map.of("journal","annotation_event")));
        event.put("time",Map.of("shape","INSTANT","basis","PLATFORM_ACTION","precision","MICROSECOND","at",now));
        event.put("observed_at",now); event.put("recorded_at",now); event.put("identifiers",List.of()); event.put("payload",result);
        event.put("evidence",revisions.stream().map(r->Map.of("parent_revision_id",r,"role","SUPPORTING")).toList());
        event.put("provenance",Map.of("method","SYSTEM","parser_version","annotation-1","pipeline_version","annotation-1","extraction_slot",eventId,"quality_flags",List.of()));
        event.put("actor",CurrentUser.actor()); event.put("aggregate",Map.of("type",aggregate,"id",id,"version",version));
        event.put("project_revision",revision); event.put("command_id",command);
        db.update("INSERT INTO annotation_event VALUES (?,?,?,?,?,?::jsonb)",eventId,project,id,revision,version,Json.write(event));
        db.update("INSERT INTO annotation_receipt VALUES (?,?,?,?::jsonb)",project,command,hash,Json.write(result));
        Messaging.enqueue(db,eventId,Messaging.PLATFORM,project+"|mapping",event); return result;
    }
}
