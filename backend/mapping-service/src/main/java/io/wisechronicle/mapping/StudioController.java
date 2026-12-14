package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/projects/{project}/studio")
public class StudioController {
    private final ResourceStudio studio;
    public StudioController(ResourceStudio studio) { this.studio=studio; }

    @GetMapping
    public Object catalog(@PathVariable String project) { return studio.catalog(project); }

    @GetMapping("/links")
    public Object links(@PathVariable String project, @RequestParam(defaultValue="") String status,
                        @RequestParam(defaultValue="") String objectId, @RequestParam(defaultValue="0") long before) {
        return studio.links(project,status,objectId,before);
    }

    @PostMapping("/types")
    public Object type(@PathVariable String project,@RequestHeader("Idempotency-Key") String key,
                       @RequestBody ResourceStudio.TypeInput input) {
        return studio.createType(project,key,input);
    }
    @PostMapping("/objects")
    public Object object(@PathVariable String project,@RequestHeader("Idempotency-Key") String key,
                         @RequestBody ResourceStudio.ObjectInput input) {
        return studio.saveObject(project,key,input);
    }
    @PostMapping("/relations")
    public Object relation(@PathVariable String project,@RequestHeader("Idempotency-Key") String key,
                           @RequestBody ResourceStudio.EdgeInput input) {
        return studio.relate(project,key,input);
    }
    @PostMapping("/relations/{id}/end")
    public Object end(@PathVariable String project,@PathVariable String id,@RequestHeader("Idempotency-Key") String key) {
        return studio.end(project,key,id);
    }
    @PostMapping("/links")
    public Object propose(@PathVariable String project,@RequestHeader("Idempotency-Key") String key,
                          @RequestBody ResourceStudio.LinkInput input) {
        return studio.propose(project,key,input);
    }
    @PostMapping("/links/{id}/decisions")
    public Object decide(@PathVariable String project,@PathVariable String id,@RequestHeader("Idempotency-Key") String key,
                         @RequestHeader("If-Match") long version,@RequestBody Mappings.Decision input) {
        return studio.decide(project,key,id,version,input);
    }
    @PostMapping("/datasets")
    public Object publish(@PathVariable String project,@RequestHeader("Idempotency-Key") String key,
                          @RequestBody ResourceStudio.PublishInput input) {
        return studio.publish(project,key,input);
    }
    @GetMapping("/datasets/{id}/download")
    public ResponseEntity<byte[]> download(@PathVariable String project,@PathVariable String id) {
        byte[] content=studio.download(project,ApiException.id(id));
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/x-ndjson"))
            .header("Content-Disposition","attachment; filename=wisechronicle-"+id+".jsonl")
            .header("X-Checksum-SHA256",Json.sha(content)).cacheControl(CacheControl.noStore()).body(content);
    }
}
