package io.wisechronicle.history;

import io.wisechronicle.common.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

/** Internal, authenticated query API. Mapping owns approvals; history owns record access. */
@RestController
@RequestMapping("/internal/v1/projects/{project}/entity-records")
public class EntityRecordsController {
    public record Scope(String sourceId,String namespace,String value,String role) {}
    public record Query(String entityId,String mappingVersion,List<Scope> scopes,String snapshot,String cursor,Integer limit,List<String> revisions) {}
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    public EntityRecordsController(JdbcTemplate db,TransactionTemplate tx) { this.db=db; this.tx=tx; }
    private String validate(String project,Query q) {
        ApiException.id(project); ApiException.require(q!=null,400,"대상 조회 조건이 필요합니다."); ApiException.id(q.entityId);
        ApiException.require(q.mappingVersion!=null&&q.mappingVersion.matches("[a-f0-9]{64}")&&q.scopes!=null&&!q.scopes.isEmpty()&&q.scopes.size()<=101,400,"잘못된 연결 범위입니다.");
        for(var s:q.scopes) {
            ApiException.require(s!=null,400,"잘못된 식별자입니다."); ApiException.id(s.sourceId);
            ApiException.require(s.namespace!=null&&!s.namespace.isBlank()&&s.namespace.length()<=1024&&s.value!=null&&!s.value.isBlank()&&s.value.length()<=4096
                &&Set.of("DATABASE","LOG").contains(s.role==null?"":s.role),400,"잘못된 식별자입니다.");
        }
        return Json.sha(Json.write(List.of(project,q.entityId,q.mappingVersion,q.scopes)));
    }
    private void snapshot(String project,String id,String hash) {
        ApiException.require(id!=null&&!id.isBlank(),400,"조회 스냅샷이 필요합니다.");
        ApiException.require(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM read_snapshot WHERE snapshot_id=? AND project_id=? AND query_hash=? AND expires_at>now())",Boolean.class,id,project,hash)),410,"조회가 만료됐거나 연결 범위가 변경되었습니다. 최신 타임라인을 여세요.");
    }
    private String match(String project,Scope s,List<Object> args) {
        args.addAll(List.of(project,s.sourceId,s.namespace,s.namespace,s.value,s.value));
        return "i.project_id=? AND i.source_id=? AND md5(i.namespace)=md5(?) AND i.namespace=? AND md5(i.value)=md5(?) AND i.value=? AND "
            +(s.role.equals("DATABASE")?"h.kind IN ('STATE_SNAPSHOT','TIME_MARKER') AND h.envelope->'source'->>'type'='POSTGRESQL'":"h.kind='LOG_ENTRY' AND h.envelope->'source'->>'type' IN ('LOG_FILE','CSV')");
    }
    @PostMapping("/search")
    public Object search(@PathVariable String project,@RequestBody Query q) {
        String hash=validate(project,q),id=q.snapshot==null?"":q.snapshot;
        if(id.isBlank()) {
            ApiException.require(q.cursor==null||q.cursor.isBlank(),400,"커서에는 스냅샷이 필요합니다.");
            id=UUID.randomUUID().toString(); String fresh=id;
            tx.executeWithoutResult(status -> {
                db.update("INSERT INTO read_snapshot(snapshot_id,project_id,source_id,query_hash) VALUES (?,?,'',?)",fresh,project,hash);
                db.update("INSERT INTO snapshot_batch SELECT ?,batch_id FROM accepted_batch WHERE project_id=?",fresh,project);
            });
        }
        snapshot(project,id,hash);
        String time="0001-01-01T00:00:00Z"; long sequence=0;
        if(q.cursor!=null&&!q.cursor.isBlank()) {
            try {
                var c=Json.object(new String(Base64.getUrlDecoder().decode(q.cursor),StandardCharsets.UTF_8));
                ApiException.require(id.equals(c.get("snapshot")),400,"커서의 스냅샷이 다릅니다.");
                time=java.time.Instant.parse(c.get("time").toString()).toString(); sequence=((Number)c.get("sequence")).longValue();
                ApiException.require(sequence>=0,400,"잘못된 커서입니다.");
            } catch(ApiException e) { throw e; } catch(Exception e) { throw new ApiException(400,"잘못된 커서입니다."); }
        }
        int size=Math.clamp(q.limit==null?50:q.limit,1,100);
        var parts=new ArrayList<String>(); var args=new ArrayList<Object>();
        // Limit each indexed identity range before merging. DISTINCT handles multiple paths to one revision.
        for(var s:q.scopes) {
            args.add(id);
            String predicate=match(project,s,args);
            parts.add("(SELECT DISTINCT i.sort_time,i.history_sequence,i.revision_id FROM history_identifier i JOIN history_record h ON h.revision_id=i.revision_id JOIN snapshot_batch b ON b.batch_id=h.batch_id AND b.snapshot_id=? WHERE "+predicate
                +" AND (i.sort_time,i.history_sequence)>(?::timestamptz,?) ORDER BY i.sort_time,i.history_sequence,i.revision_id LIMIT ?)");
            args.addAll(List.of(time,sequence,size+1));
        }
        args.add(size+1);
        var rows=db.queryForList("WITH candidates AS ("+String.join(" UNION ",parts)+"), page AS (SELECT * FROM candidates ORDER BY sort_time,history_sequence LIMIT ?) SELECT p.history_sequence,p.sort_time,h.envelope FROM page p JOIN history_record h ON h.revision_id=p.revision_id ORDER BY p.sort_time,p.history_sequence",args.toArray());
        boolean more=rows.size()>size; if(more) rows=rows.subList(0,size);
        String next="";
        if(more) { var last=rows.getLast(); next=Base64.getUrlEncoder().withoutPadding().encodeToString(Json.write(Map.of("snapshot",id,"time",((java.sql.Timestamp)last.get("sort_time")).toInstant().toString(),"sequence",last.get("history_sequence"))).getBytes(StandardCharsets.UTF_8)); }
        return Map.of("snapshot_id",id,"next_cursor",next,"items",rows.stream().map(r->Json.object(r.get("envelope").toString())).toList());
    }
    @PostMapping("/verify")
    public Object verify(@PathVariable String project,@RequestBody Query q) {
        String hash=validate(project,q); snapshot(project,q.snapshot,hash);
        ApiException.require(q.revisions!=null&&!q.revisions.isEmpty()&&q.revisions.size()<=100&&new HashSet<>(q.revisions).size()==q.revisions.size(),400,"중복 없이 1~100개 기록을 선택하세요.");
        q.revisions.forEach(ApiException::id);
        var args=new ArrayList<Object>(List.of(q.snapshot,project));
        String ids=String.join(",",Collections.nCopies(q.revisions.size(),"?")); args.addAll(q.revisions);
        var predicates=new ArrayList<String>(); for(var s:q.scopes) predicates.add("("+match(project,s,args)+")");
        var rows=db.queryForList("SELECT h.revision_id,h.record_id,h.checksum,h.source_id FROM history_record h JOIN snapshot_batch b ON b.batch_id=h.batch_id AND b.snapshot_id=? WHERE h.project_id=? AND h.revision_id IN ("+ids+") AND EXISTS(SELECT 1 FROM history_identifier i WHERE i.revision_id=h.revision_id AND ("+String.join(" OR ",predicates)+")) ORDER BY h.revision_id",args.toArray());
        ApiException.require(rows.size()==q.revisions.size(),409,"선택한 기록이 이 대상의 조회 범위에 없습니다. 최신 타임라인에서 다시 선택하세요.");
        return Map.of("records",rows);
    }
}
