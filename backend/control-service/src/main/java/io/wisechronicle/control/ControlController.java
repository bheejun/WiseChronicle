package io.wisechronicle.control;

import io.wisechronicle.common.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1","/internal/v1"})
public class ControlController {
    private final JdbcTemplate db; private final Catalog catalog; private final Journal journal;
    public ControlController(JdbcTemplate db,Catalog catalog,Journal journal) { this.db=db;this.catalog=catalog;this.journal=journal; }
    public record ProjectRequest(String projectId,String name) {}
    public record SourceRequest(String sourceId,String name,String type,Map<String,Object> config) {}
    public record EventRequest(String aggregateType,String aggregateId,String eventType,Map<String,Object> payload) {}
    @GetMapping("/projects")
    public Object projects() { return db.queryForList("SELECT p.*,m.role,coalesce(h.revision,0) AS revision FROM project p JOIN project_membership m USING(project_id) LEFT JOIN journal_head h USING(project_id) WHERE m.user_id=? AND m.role<>'REMOVED' ORDER BY p.created_at",CurrentUser.get().id()); }
    @PostMapping("/projects")
    public Object createProject(@RequestBody ProjectRequest r,@RequestHeader("Idempotency-Key") String key) { return catalog.project(r.projectId,r.name,key); }
    @GetMapping("/projects/{project}/sources")
    public Object sources(@PathVariable String project) {
        return db.query("SELECT * FROM source WHERE project_id=? ORDER BY source_id",(rs,n)->Map.of("source_id",rs.getString("source_id"),"name",rs.getString("name"),"type",rs.getString("type"),"config",Json.object(rs.getString("config")),"version",rs.getLong("version")),project);
    }
    @GetMapping("/projects/{project}/sources/{source}")
    public Object source(@PathVariable String project,@PathVariable String source) {
        var rows=db.queryForList("SELECT * FROM source WHERE project_id=? AND source_id=?",project,source);
        ApiException.require(!rows.isEmpty(),404,"Source not found");
        var row=new LinkedHashMap<>(rows.getFirst());row.put("config",Json.object(row.get("config").toString()));return row;
    }
    @PostMapping("/projects/{project}/sources")
    public Object createSource(@PathVariable String project,@RequestBody SourceRequest r,@RequestHeader("Idempotency-Key") String key) {
        return catalog.source(project,r.sourceId,r.name,r.type,r.config,key);
    }
    @GetMapping("/projects/{project}/platform-events")
    public Object events(@PathVariable String project,@RequestParam(defaultValue="0") long afterRevision,@RequestParam(defaultValue="100") int limit) {
        return db.query("SELECT envelope FROM platform_event WHERE project_id=? AND project_revision>? ORDER BY project_revision LIMIT ?",
            (rs,n)->Json.object(rs.getString(1)),project,afterRevision,Math.clamp(limit,1,500));
    }
    @PostMapping("/projects/{project}/events")
    public Object append(@PathVariable String project,@RequestBody EventRequest r,@RequestHeader("Idempotency-Key") String key,@RequestHeader("If-Match") String version) {
        ApiException.require(r.payload!=null,400,"Payload required");
        return journal.append(project,r.aggregateType,r.aggregateId,Long.parseLong(version.replace("\"","")),r.eventType,r.payload,key);
    }
}
