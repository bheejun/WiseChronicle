package io.wisechronicle.mapping;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/projects/{project}")
public class MappingController {
    private final Mappings mappings;
    public MappingController(Mappings mappings) { this.mappings=mappings; }
    @GetMapping("/mappings")
    public Object list(@PathVariable String project,@RequestParam(defaultValue="") String status,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="30") int limit) {
        return mappings.list(project,status,after,limit);
    }
    @GetMapping("/mappings/{id}")
    public Object get(@PathVariable String project,@PathVariable String id) { return mappings.get(project,id); }
    @PostMapping("/mappings")
    public Object propose(@PathVariable String project,@RequestBody Mappings.Proposal request,
            @RequestHeader("Idempotency-Key") String command) { return mappings.propose(project,request,command); }
    @PostMapping("/mappings/{id}/decisions")
    public Object decide(@PathVariable String project,@PathVariable String id,@RequestBody Mappings.Decision request,
            @RequestHeader("Idempotency-Key") String command,@RequestHeader("If-Match") String version) {
        return mappings.decide(project,id,request,Long.parseLong(version.replace("\"","")),command);
    }
    @GetMapping("/mapping-events")
    public Object events(@PathVariable String project,@RequestParam(defaultValue="") String mappingId,
            @RequestParam(defaultValue="0") long afterRevision,@RequestParam(defaultValue="100") int limit) {
        return mappings.events(project,mappingId,afterRevision,limit);
    }
    @GetMapping("/mapping-resolutions")
    public Object resolve(@PathVariable String project,@RequestParam String source,@RequestParam String namespace,@RequestParam String value) {
        return mappings.resolve(project,source,namespace,value);
    }
}
