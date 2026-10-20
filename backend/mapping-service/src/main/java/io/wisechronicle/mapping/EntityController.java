package io.wisechronicle.mapping;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/projects/{project}")
public class EntityController {
    private final Entities entities; private final Annotations annotations;
    public EntityController(Entities entities,Annotations annotations) { this.entities=entities; this.annotations=annotations; }
    @GetMapping("/entities")
    public Object entities(@PathVariable String project,@RequestParam(defaultValue="") String after,@RequestParam(defaultValue="30") int limit) { return entities.list(project,after,limit); }
    @GetMapping("/entities/{entity}/timeline")
    public Object timeline(@PathVariable String project,@PathVariable String entity,@RequestParam(defaultValue="") String mappingVersion,
            @RequestParam(defaultValue="") String snapshot,@RequestParam(defaultValue="") String cursor,@RequestParam(defaultValue="50") int limit) {
        return entities.timeline(project,entity,mappingVersion,snapshot,cursor,limit);
    }
    @GetMapping("/labels")
    public Object labels(@PathVariable String project,@RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="100") int limit) { return annotations.labels(project,after,limit); }
    @PostMapping("/labels")
    public Object label(@PathVariable String project,@RequestBody Annotations.LabelRequest request,@RequestHeader("Idempotency-Key") String command) { return annotations.createLabel(project,request,command); }
    @GetMapping("/entities/{entity}/annotations")
    public Object annotations(@PathVariable String project,@PathVariable String entity,@RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="30") int limit) { return annotations.list(project,entity,after,limit); }
    @PostMapping("/entities/{entity}/annotations")
    public Object apply(@PathVariable String project,@PathVariable String entity,@RequestBody Annotations.ApplyRequest request,@RequestHeader("Idempotency-Key") String command) { return annotations.apply(project,entity,request,command); }
    @GetMapping("/annotations/{id}")
    public Object annotation(@PathVariable String project,@PathVariable String id) { return annotations.get(project,id); }
    @PostMapping("/annotations/{id}/withdraw")
    public Object withdraw(@PathVariable String project,@PathVariable String id,@RequestBody Annotations.WithdrawRequest request,@RequestHeader("Idempotency-Key") String command,@RequestHeader("If-Match") String version) {
        return annotations.withdraw(project,id,request,Long.parseLong(version.replace("\"","")),command);
    }
    @GetMapping("/annotation-events")
    public Object events(@PathVariable String project,@RequestParam(defaultValue="") String annotationId,@RequestParam(defaultValue="0") long afterRevision,@RequestParam(defaultValue="100") int limit) { return annotations.events(project,annotationId,afterRevision,limit); }
}
