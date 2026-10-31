package io.wisechronicle.history;

import io.wisechronicle.common.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/projects/{project}","/internal/v1/projects/{project}"})
public class IdentifierController {
    private final JdbcTemplate db;
    public IdentifierController(JdbcTemplate db) { this.db = db; }

    @GetMapping("/records/{revision}")
    public Map<String,Object> record(@PathVariable String project, @PathVariable String revision) {
        ApiException.id(project); ApiException.id(revision);
        var rows = db.query("SELECT envelope FROM history_record WHERE project_id=? AND revision_id=?",
            (rs,n) -> Json.object(rs.getString(1)), project, revision);
        ApiException.require(!rows.isEmpty(),404,"기록을 찾을 수 없습니다.");
        return rows.getFirst();
    }

    @GetMapping("/identifiers")
    public Object identifiers(@PathVariable String project, @RequestParam String source,
            @RequestParam(defaultValue="") String value, @RequestParam(defaultValue="") String namespace,
            @RequestParam(defaultValue="0") long after, @RequestParam(defaultValue="30") int limit) {
        ApiException.id(project); ApiException.id(source);
        ApiException.require(after >= 0 && value.length() <= 4096 && namespace.length() <= 1024,400,"잘못된 식별자 검색 조건입니다.");
        StringBuilder sql = new StringBuilder("""
            SELECT i.sequence,i.namespace,i.value,i.field_path,h.envelope
            FROM history_identifier i JOIN history_record h ON h.revision_id=i.revision_id
            WHERE i.project_id=? AND i.source_id=? AND i.sequence>? AND h.kind IN ('STATE_SNAPSHOT','LOG_ENTRY')
            """);
        var args = new ArrayList<Object>(List.of(project,source,after));
        if (!value.isEmpty()) { sql.append(" AND md5(i.value)=md5(?) AND i.value=?"); args.add(value); args.add(value); }
        if (!namespace.isEmpty()) { sql.append(" AND md5(i.namespace)=md5(?) AND i.namespace=?"); args.add(namespace); args.add(namespace); }
        int size = Math.clamp(limit,1,100);
        sql.append(" ORDER BY i.sequence LIMIT ?"); args.add(size+1);
        var rows = db.query(sql.toString(), (rs,n) -> Map.<String,Object>of(
            "sequence",rs.getLong("sequence"),"namespace",rs.getString("namespace"),
            "value",rs.getString("value"),"field_path",rs.getString("field_path"),
            "record",Json.object(rs.getString("envelope"))), args.toArray());
        boolean more = rows.size() > size;
        var items = more ? rows.subList(0,size) : rows;
        return Map.of("items",items,"next_after",more ? items.getLast().get("sequence") : 0);
    }
}
