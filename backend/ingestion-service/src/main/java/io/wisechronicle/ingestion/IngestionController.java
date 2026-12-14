package io.wisechronicle.ingestion;

import io.wisechronicle.common.*;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/projects/{project}")
public class IngestionController {
    private final Jobs jobs; private final BlobStore blobs; private final org.springframework.jdbc.core.JdbcTemplate db;
    public IngestionController(Jobs jobs,BlobStore blobs,org.springframework.jdbc.core.JdbcTemplate db) { this.jobs=jobs;this.blobs=blobs;this.db=db; }
    @PostMapping(value="/sources/{source}/push",consumes={"application/json","application/x-ndjson"})
    public ResponseEntity<?> push(@PathVariable String project,@PathVariable String source,
            @RequestHeader("Idempotency-Key") String command,jakarta.servlet.http.HttpServletRequest request) throws IOException {
        ApiException.id(command);
        var definition=jobs.source(project,source);
        ApiException.require("API".equals(definition.get("type")),400,"API 원천만 이벤트를 수신할 수 있습니다.");
        byte[] bytes=request.getInputStream().readNBytes(4_000_001);
        ApiException.require(bytes.length<=4_000_000,413,"요청당 최대 4 MB입니다.");
        boolean lines=request.getContentType().toLowerCase(Locale.ROOT).startsWith("application/x-ndjson");
        PushRecords.parse(bytes,lines,Json.map(definition.get("config")));
        String sha=Json.sha(bytes),key=Json.id(project)+"/"+Json.id(source)+"/push/"+sha;
        Path temporary=Files.createTempFile("wisechronicle-push-",".data");
        try { Files.write(temporary,bytes); blobs.put(key,temporary); }
        finally { Files.deleteIfExists(temporary); }
        var job=jobs.create(project,source,definition,key,Json.id(command,sha),command,lines?"NDJSON":"JSON");
        return ResponseEntity.accepted().header("Location","/api/v1/projects/"+project+"/jobs/"+job.get("job_id")).body(job);
    }
    @PostMapping(value="/sources/{source}/uploads",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> upload(@PathVariable String project,@PathVariable String source,@RequestPart("file") MultipartFile file,@RequestHeader("Idempotency-Key") String command) throws Exception {
        ApiException.id(command);
        var definition=jobs.source(project,source);
        ApiException.require(Set.of("LOG_FILE","CSV").contains(definition.get("type")),400,"This source does not accept files");
        ApiException.require(!file.isEmpty(),400,"File is empty");
        Path temporary=Files.createTempFile("wisechronicle-upload-",".data");
        try {
            file.transferTo(temporary);
            var digest=MessageDigest.getInstance("SHA-256");
            try(var stream=new DigestInputStream(Files.newInputStream(temporary),digest)) { stream.transferTo(OutputStream.nullOutputStream()); }
            String sha=HexFormat.of().formatHex(digest.digest()),key=Json.id(project)+"/"+Json.id(source)+"/uploads/"+sha;
            blobs.put(key,temporary);
            var job=jobs.create(project,source,definition,key,sha,command,"FILE");
            return ResponseEntity.accepted().header("Location","/api/v1/projects/"+project+"/jobs/"+job.get("job_id")).body(job);
        } finally { Files.deleteIfExists(temporary); }
    }
    @PostMapping("/sources/{source}/collections")
    public ResponseEntity<?> collect(@PathVariable String project,@PathVariable String source,@RequestHeader("Idempotency-Key") String command,@RequestBody(required=false) Map<String,Object> body) {
        var definition=jobs.source(project,source);
        ApiException.require(Set.of("POSTGRESQL","GIT").contains(definition.get("type")),400,"Upload a file for this source");
        String mode=Json.text(body==null?Map.of():body,"mode","SNAPSHOT");
        ApiException.require(Set.of("SNAPSHOT","INCREMENTAL").contains(mode),400,"Unsupported collection mode");
        var job=jobs.create(project,source,definition,null,Json.id(project,command),command,mode);
        return ResponseEntity.accepted().header("Location","/api/v1/projects/"+project+"/jobs/"+job.get("job_id")).body(job);
    }
    @GetMapping("/jobs")
    public Object list(@PathVariable String project) { return db.queryForList("SELECT job_id,source_id,source_type,status,accepted_count,checkpoint,attempts,error,created_at FROM collection_job WHERE project_id=? ORDER BY created_at DESC LIMIT 100",project); }
    @GetMapping("/jobs/{job}")
    public Object get(@PathVariable String project,@PathVariable String job) { return jobs.view(project,job); }
    @GetMapping("/collection-events")
    public Object events(@PathVariable String project,@RequestParam(defaultValue="0") long afterRevision) {
        return db.query("SELECT envelope FROM collection_event WHERE project_id=? AND sequence>? ORDER BY sequence LIMIT 200",(rs,n)->Json.object(rs.getString(1)),project,afterRevision);
    }
}
