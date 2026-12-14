package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import static io.wisechronicle.common.ApiException.require;

@Service
public class ResourceStudio {
    public record Field(String name,String type,boolean required) {}
    public record TypeInput(String name,List<Field> fields) {}
    public record ObjectInput(String id,long version,String typeId,String code,String name,Map<String,Object> attributes) {}
    public record EdgeInput(String subject,String predicate,String target) {}
    public record LinkInput(String revisionId,String objectId,String labelId,String reason) {}
    public record PublishInput(String name,List<String> linkIds) {}
    private record Change(String event,String aggregate,Map<String,Object> data,List<String> revisions) {
        Change(String event,String aggregate,Map<String,Object> data) { this(event,aggregate,data,List.of()); }
    }
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final HistoryGateway history;
    private final Mappings mappings;
    private final Annotations journal;
    public ResourceStudio(JdbcTemplate db,TransactionTemplate tx,HistoryGateway history,Mappings mappings,Annotations journal) {
        this.db=db; this.tx=tx; this.history=history; this.mappings=mappings; this.journal=journal;
    }
    private static String text(String input,int max) {
        require(input!=null&&!input.isBlank()&&input.length()<=max&&input.indexOf(0)<0,400,"필수 입력값과 길이를 확인하세요.");
        return input.strip();
    }
    private static String newId() { return UUID.randomUUID().toString(); }
    private static Map<String,Object> one(List<Map<String,Object>> rows) {
        require(!rows.isEmpty(),404,"프로젝트에서 요청한 항목을 찾을 수 없습니다.");
        return rows.getFirst();
    }
    private List<Map<String,Object>> read(String sql,Object... args) {
        return db.query("SELECT to_jsonb(result)::text FROM ("+sql+") result",(rs,n)->Json.object(rs.getString(1)),args);
    }
    private static long version(Map<String,Object> row) { return ((Number)row.getOrDefault("version",1)).longValue(); }

    // Resolve remote evidence before taking the same project lock used by the mapping journal.
    private Map<String,Object> write(String p,String key,Object request,Supplier<Change> work) {
        String hash=CurrentUser.commandHash(request);
        return tx.execute(status -> {
            mappings.lock(p);
            var prior=journal.receipt(p,key,hash);
            if(prior!=null) return prior;
            var change=work.get();
            return journal.finish(p,change.data.get("id").toString(),version(change.data),change.event,change.aggregate,
                change.data,change.revisions,key,hash);
        });
    }

    private static final String DATASETS="SELECT id,name,version,publisher,created_at,row_count,checksum FROM resource_dataset WHERE project_id=?";
    public Object catalog(String p) {
        return Map.of("types",read("SELECT * FROM resource_type WHERE project_id=? ORDER BY name",p),
            "objects",read("SELECT * FROM resource_object WHERE project_id=? ORDER BY name,id",p),
            "relations",read("SELECT * FROM resource_relation WHERE project_id=? AND ended_at IS NULL ORDER BY started_at",p),
            "datasets",read(DATASETS+" ORDER BY created_at DESC",p));
    }
    public Object createType(String p,String key,TypeInput q) {
        String name=text(q.name,80);
        require(q.fields!=null&&q.fields.size()<=32,400,"유형별 필드는 최대 32개입니다.");
        var names=new HashSet<String>();
        for(var f:q.fields) {
            require(f!=null&&text(f.name,60).equals(f.name)&&names.add(f.name.toLowerCase(Locale.ROOT))
                &&f.type!=null&&Set.of("TEXT","NUMBER","DATE","BOOLEAN").contains(f.type),400,"필드 이름이나 형식이 잘못되었거나 중복되었습니다.");
        }
        return write(p,key,List.of("type",q),()->{
            String id=newId();
            require(db.update("INSERT INTO resource_type VALUES (?,?,?,?::jsonb) ON CONFLICT DO NOTHING",p,id,name,Json.write(q.fields))==1,409,"이미 등록된 유형 이름입니다.");
            return new Change("ResourceTypeCreated","ResourceType",one(read("SELECT * FROM resource_type WHERE project_id=? AND id=?",p,id)));
        });
    }
    private void validateAttributes(String p,String type,Map<String,Object> values) {
        require(values!=null&&Json.write(values).length()<=16000,400,"객체 속성 크기를 확인하세요.");
        var rows=db.queryForList("SELECT fields::text FROM resource_type WHERE project_id=? AND id=?",String.class,p,type);
        require(!rows.isEmpty(),404,"객체 유형이 없습니다.");
        var extra=new HashSet<>(values.keySet());
        for(var field:Json.MAPPER.readValue(rows.getFirst(),Field[].class)) {
            extra.remove(field.name);
            Object v=values.get(field.name);
            if(v==null||v instanceof String s&&s.isBlank()) {
                require(!field.required,400,field.name+" 필드는 필수입니다."); continue;
            }
            boolean valid=switch(field.type) {
                case "TEXT" -> v instanceof String s&&s.length()<=2000;
                case "NUMBER" -> v instanceof Number n&&Double.isFinite(n.doubleValue());
                case "BOOLEAN" -> v instanceof Boolean;
                case "DATE" -> {
                    try { LocalDate.parse(v.toString()); yield true; } catch(DateTimeException ex) { yield false; }
                }
                default -> false;
            };
            require(valid,400,field.name+" 필드의 형식이 맞지 않습니다.");
        }
        require(extra.isEmpty(),400,"유형에 정의되지 않은 필드가 있습니다.");
    }
    private Map<String,Object> object(String p,String id) {
        return one(read("SELECT * FROM resource_object WHERE project_id=? AND id=?",p,ApiException.id(id)));
    }
    public Object saveObject(String p,String key,ObjectInput q) {
        String name=text(q.name,120),code=text(q.code,128),type=ApiException.id(q.typeId);
        return write(p,key,List.of("object",q),()->{
            validateAttributes(p,type,q.attributes);
            boolean create=q.id==null;
            String id=create?newId():ApiException.id(q.id);
            if(create) {
                require(db.update("INSERT INTO resource_object(project_id,id,type_id,code,name,attributes) VALUES (?,?,?,?,?,?::jsonb) ON CONFLICT DO NOTHING",
                    p,id,type,code,name,Json.write(q.attributes))==1,409,"같은 유형의 객체 코드가 이미 있습니다.");
            } else {
                require(db.update("UPDATE resource_object SET name=?,attributes=?::jsonb,version=version+1 WHERE project_id=? AND id=? AND type_id=? AND code=? AND version=?",
                    name,Json.write(q.attributes),p,id,type,code,q.version)==1,412,"유형·코드 또는 객체 버전이 달라졌습니다.");
            }
            return new Change(create?"ResourceObjectCreated":"ResourceObjectUpdated","ResourceObject",object(p,id));
        });
    }
    public Object relate(String p,String key,EdgeInput q) {
        return write(p,key,List.of("edge",q),()->{
            object(p,q.subject); object(p,q.target);
            require(!q.subject.equals(q.target),400,"서로 다른 두 객체를 고르세요.");
            String id=newId();
            require(db.update("INSERT INTO resource_relation(project_id,id,subject,predicate,target) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
                p,id,q.subject,text(q.predicate,80),q.target)==1,409,"이미 등록된 관계입니다.");
            return new Change("ResourceRelationCreated","ResourceRelation",one(read("SELECT * FROM resource_relation WHERE project_id=? AND id=?",p,id)));
        });
    }
    public Object end(String p,String key,String id) {
        return write(p,key,List.of("end",id),()->{
            require(db.update("UPDATE resource_relation SET ended_at=now() WHERE project_id=? AND id=? AND ended_at IS NULL",p,id)==1,409,"활성 관계를 찾을 수 없습니다.");
            return new Change("ResourceRelationEnded","ResourceRelation",one(read("SELECT *,2 AS version FROM resource_relation WHERE project_id=? AND id=?",p,id)));
        });
    }

    private static final String LINKS="""
        SELECT r.*,o.name AS object_name,o.code AS object_code,l.name AS label_name
        FROM resource_link r LEFT JOIN resource_object o ON o.project_id=r.project_id AND o.id=r.object_id
        LEFT JOIN label_definition l ON l.project_id=r.project_id AND l.label_id=r.label_id
        WHERE r.project_id=?
        """;
    private Map<String,Object> link(String p,String id) {
        return one(read(LINKS+" AND r.id=?",p,ApiException.id(id)));
    }
    public Object links(String p,String status,String objectId,long before) {
        String sql=LINKS;
        var args=new ArrayList<Object>(List.of(p));
        if(!status.isBlank()) { sql+=" AND r.status=?"; args.add(status); }
        if(!objectId.isBlank()) { sql+=" AND r.object_id=?"; args.add(ApiException.id(objectId)); }
        if(before>0) { sql+=" AND r.sequence<?"; args.add(before); }
        var rows=read(sql+" ORDER BY r.sequence DESC LIMIT 101",args.toArray());
        boolean more=rows.size()>100;
        if(more) rows.removeLast();
        return Map.of("items",rows,"next_before",more?rows.getLast().get("sequence"):0);
    }
    public Object propose(String p,String key,LinkInput q) {
        var request=List.of("link",q);
        var prior=journal.receipt(p,key,CurrentUser.commandHash(request));
        if(prior!=null) return prior;
        String revision=ApiException.id(q.revisionId),reason=text(q.reason,2000);
        require(q.objectId!=null||q.labelId!=null,400,"연결할 객체나 라벨을 선택하세요.");
        var record=history.get(p,revision,false);
        var raw=history.get(p,revision,true);
        var evidence=new LinkedHashMap<String,Object>();
        for(var k:List.of("record_id","revision_id","event_type","kind","time","observed_at","provenance"))
            evidence.put(k,record.get(k));
        evidence.put("source_id",Json.map(record.get("source")).get("id"));
        evidence.put("checksum",raw.get("checksum"));
        return write(p,key,request,()->{
            if(q.objectId!=null) {
                var target=object(p,q.objectId);
                evidence.put("object_version",version(target));
            }
            if(q.labelId!=null) one(read("SELECT label_id FROM label_definition WHERE project_id=? AND label_id=?",p,ApiException.id(q.labelId)));
            String id=newId();
            require(db.update("""
                INSERT INTO resource_link(project_id,id,revision_id,object_id,label_id,evidence,reason,author,status)
                VALUES (?,?,?,?,?,?::jsonb,?,?::jsonb,'PROPOSED') ON CONFLICT DO NOTHING
                """,p,id,revision,q.objectId,q.labelId,Json.write(evidence),reason,Json.write(CurrentUser.actor()))==1,
                409,"같은 기록과 객체·라벨의 제안 또는 승인이 이미 있습니다.");
            return new Change("ResourceLinkProposed","ResourceLink",link(p,id),List.of(revision));
        });
    }
    private void verifyRaw(String p,Map<String,Object> link) {
        var raw=history.get(p,link.get("revision_id").toString(),true);
        require(raw.get("checksum").equals(Json.map(link.get("evidence")).get("checksum")),409,"원본 근거가 달라졌습니다.");
    }
    private void currentObject(String p,Map<String,Object> link) {
        if(link.get("object_id")==null) return;
        var current=object(p,link.get("object_id").toString());
        long expected=((Number)Json.map(link.get("evidence")).get("object_version")).longValue();
        require(version(current)==expected,409,"객체가 변경되었습니다. 기존 판단을 거절 또는 철회하고 다시 제안하세요.");
    }
    public Object decide(String p,String key,String id,long expected,Mappings.Decision q) {
        var request=List.of("decision",id,expected,q);
        var prior=journal.receipt(p,key,CurrentUser.commandHash(request));
        if(prior!=null) return prior;
        String action=text(q.action(),20), reason=text(q.reason(),2000);
        if("APPROVE".equals(action)) verifyRaw(p,link(p,id));
        return write(p,key,request,()->{
            var old=link(p,id);
            require(version(old)==expected,412,"다른 검수자가 먼저 처리했습니다. 새로고침하세요.");
            String next=MappingState.transition(old.get("status").toString(),action);
            if(next.equals("APPROVED")) currentObject(p,old);
            var decision=Map.of("actor",CurrentUser.actor(),"reason",reason,"at",Instant.now().toString(),"action",action);
            db.update("UPDATE resource_link SET status=?,version=version+1,decision=?::jsonb WHERE project_id=? AND id=?",
                next,Json.write(decision),p,id);
            return new Change("ResourceLinkDecided","ResourceLink",link(p,id),List.of(old.get("revision_id").toString()));
        });
    }

    // Freeze the selected revisions, decisions, typed attributes and parser provenance into one reproducible file.
    public Object publish(String p,String key,PublishInput q) {
        String name=text(q.name,100);
        var request=List.of("publish",q);
        var prior=journal.receipt(p,key,CurrentUser.commandHash(request));
        if(prior!=null) return prior;
        require(q.linkIds!=null&&!q.linkIds.isEmpty()&&q.linkIds.size()<=100&&new HashSet<>(q.linkIds).size()==q.linkIds.size(),400,"승인된 판단을 중복 없이 1~100개 선택하세요.");
        var records=new LinkedHashMap<String,Map<String,Object>>();
        long size=0;
        for(String id:q.linkIds) {
            var link=link(p,id);
            require("APPROVED".equals(link.get("status")),409,"승인된 판단만 발행할 수 있습니다.");
            String revision=link.get("revision_id").toString();
            if(!records.containsKey(revision)) {
                verifyRaw(p,link);
                records.put(revision,history.get(p,revision,false));
            }
            size+=Json.write(records.get(revision)).getBytes(StandardCharsets.UTF_8).length;
            require(size<=8_000_000,413,"발행할 기록을 여러 묶음으로 나누세요.");
        }
        return write(p,key,request,()->{
            String id=newId();
            long version=db.queryForObject("SELECT coalesce(max(version),0)+1 FROM resource_dataset WHERE project_id=? AND name=?",Long.class,p,name);
            var manifest=Map.of("schema_version","1.0","project_id",p,"dataset_id",id,"name",name,"version",version,
                "published_at",Instant.now().toString(),"publisher",CurrentUser.actor());
            var body=new StringBuilder();
            for(String linkId:q.linkIds) {
                var link=link(p,linkId);
                require("APPROVED".equals(link.get("status")),409,"선택한 판단이 철회되었습니다.");
                currentObject(p,link);
                var line=new LinkedHashMap<String,Object>();
                line.put("dataset",manifest); line.put("record",records.get(link.get("revision_id"))); line.put("annotation",link);
                if(link.get("object_id")!=null) {
                    var object=object(p,link.get("object_id").toString());
                    line.put("object",object);
                    line.put("object_type",one(read("SELECT * FROM resource_type WHERE project_id=? AND id=?",p,object.get("type_id"))));
                }
                if(link.get("label_id")!=null)
                    line.put("label",one(read("SELECT label_id,name,description FROM label_definition WHERE project_id=? AND label_id=?",p,link.get("label_id"))));
                body.append(Json.write(line)).append('\n');
            }
            String content=body.toString();
            require(content.getBytes(StandardCharsets.UTF_8).length<=10_000_000,413,"발행본은 10 MB까지 지원합니다.");
            db.update("""
                INSERT INTO resource_dataset(project_id,id,name,version,publisher,row_count,checksum,content)
                VALUES (?,?,?,?,?::jsonb,?,?,?)
                """,p,id,name,version,Json.write(CurrentUser.actor()),q.linkIds.size(),Json.sha(content),content);
            var result=one(read(DATASETS+" AND id=?",p,id));
            result.put("link_ids",q.linkIds);
            return new Change("ResourceDatasetPublished","ResourceDataset",result,List.copyOf(records.keySet()));
        });
    }
    public byte[] download(String p,String id) {
        var row=one(db.queryForList("SELECT content,checksum FROM resource_dataset WHERE project_id=? AND id=?",p,id));
        byte[] bytes=row.get("content").toString().getBytes(StandardCharsets.UTF_8);
        require(Json.sha(bytes).equals(row.get("checksum")),409,"발행본 무결성 검사에 실패했습니다.");
        return bytes;
    }
}
