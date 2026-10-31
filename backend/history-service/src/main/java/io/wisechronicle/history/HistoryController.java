package io.wisechronicle.history;

import io.wisechronicle.common.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/projects/{project}","/internal/v1/projects/{project}"})
public class HistoryController {
    private final JdbcTemplate db;private final TransactionTemplate tx;private final BlobStore blobs;
    public HistoryController(JdbcTemplate db,TransactionTemplate tx,BlobStore blobs) { this.db=db;this.tx=tx;this.blobs=blobs; }
    @GetMapping("/timeline")
    public Object timeline(@PathVariable String project,@RequestParam(defaultValue="") String source,
        @RequestParam(defaultValue="") String snapshot,@RequestParam(defaultValue="") String cursor,@RequestParam(defaultValue="100") int limit) {
        ApiException.id(project);
        String snapshotId=snapshot;
        if(snapshotId.isBlank()) {
            ApiException.require(cursor.isBlank(),400,"Cursor requires its snapshot");
            snapshotId=UUID.randomUUID().toString();String finalId=snapshotId;
            tx.executeWithoutResult(status -> {
                db.update("INSERT INTO read_snapshot(snapshot_id,project_id,source_id) VALUES (?,?,?)",finalId,project,source);
                db.update("INSERT INTO snapshot_batch SELECT ?,batch_id FROM accepted_batch WHERE project_id=?",finalId,project);
            });
        }
        var snapshots=db.queryForList("SELECT * FROM read_snapshot WHERE snapshot_id=? AND project_id=? AND source_id=? AND query_hash='' AND expires_at>now()",snapshotId,project,source);
        ApiException.require(!snapshots.isEmpty(),410,"Timeline snapshot expired or does not match this query");
        String afterTime="0001-01-01T00:00:00Z";long afterSequence=0;
        if(!cursor.isBlank()) {
            var decoded=Json.object(new String(Base64.getUrlDecoder().decode(cursor),StandardCharsets.UTF_8));
            ApiException.require(snapshotId.equals(decoded.get("snapshot")),400,"Cursor snapshot mismatch");
            afterTime=decoded.get("time").toString();afterSequence=((Number)decoded.get("sequence")).longValue();
        }
        int size=Math.clamp(limit,1,200);
        var rows=db.queryForList("""
            SELECT h.sequence,h.sort_time,h.envelope FROM history_record h JOIN snapshot_batch b ON b.batch_id=h.batch_id
            WHERE b.snapshot_id=? AND h.project_id=? AND (?='' OR h.source_id=?)
            AND (h.sort_time,h.sequence)>(?::timestamptz,?) ORDER BY h.sort_time,h.sequence LIMIT ?
            """,snapshotId,project,source,source,afterTime,afterSequence,size+1);
        boolean more=rows.size()>size;if(more) rows=rows.subList(0,size);
        String next="";
        if(more) {
            var last=rows.getLast();
            next=Base64.getUrlEncoder().withoutPadding().encodeToString(Json.write(Map.of("snapshot",snapshotId,"time",((java.sql.Timestamp)last.get("sort_time")).toInstant().toString(),"sequence",last.get("sequence"))).getBytes(StandardCharsets.UTF_8));
        }
        return Map.of("snapshot_id",snapshotId,"items",rows.stream().map(r->Json.object(r.get("envelope").toString())).toList(),"next_cursor",next,
            "coverage","PARTIAL","note","수집된 관측과 원천의 시간 주장입니다. 전체 과거 이력이 아닐 수 있습니다.");
    }
    @GetMapping("/history-stats")
    public Object stats(@PathVariable String project) {
        return Map.of("records",db.queryForObject("SELECT count(*) FROM history_record WHERE project_id=?",Long.class,project),
            "batches",db.queryForObject("SELECT count(*) FROM accepted_batch WHERE project_id=?",Long.class,project),
            "quarantined",db.queryForObject("SELECT count(*) FROM quarantine WHERE project_id=?",Long.class,project));
    }
    @GetMapping("/quarantine")
    public Object quarantine(@PathVariable String project) { return db.queryForList("SELECT id,message_id,raw_id,reason,created_at FROM quarantine WHERE project_id=? ORDER BY id DESC LIMIT 100",project); }
    @GetMapping("/records/{revision}/evidence")
    public Object evidence(@PathVariable String project,@PathVariable String revision) throws Exception {
        var rows=db.queryForList("SELECT raw_id,object_key,checksum FROM history_record WHERE project_id=? AND revision_id=?",project,revision);
        ApiException.require(!rows.isEmpty(),404,"Record not found");var row=rows.getFirst();
        try(var input=blobs.open(row.get("object_key").toString())) {
            byte[] bytes=input.readNBytes(2_100_000);ApiException.require(Json.sha(bytes).equals(row.get("checksum")),409,"Evidence checksum mismatch");
            for(String line:new String(bytes,StandardCharsets.UTF_8).split("\n")) {
                var raw=Json.object(line);if(row.get("raw_id").equals(raw.get("raw_id"))) return Map.of("raw",raw,"checksum",row.get("checksum"));
            }
        }
        throw new ApiException(404,"Evidence is unavailable");
    }
    @Scheduled(fixedDelay=60000)
    public void expireSnapshots() { db.update("DELETE FROM read_snapshot WHERE expires_at<now()"); }
}
