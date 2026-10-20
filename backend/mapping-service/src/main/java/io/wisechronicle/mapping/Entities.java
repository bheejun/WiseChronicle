package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class Entities {
    public record Context(String entityId,String version,List<Map<String,Object>> mappings,List<Map<String,Object>> scopes) {
        Map<String,Object> query(String snapshot,String cursor,int limit,List<String> revisions) {
            return Map.of("entityId",entityId,"mappingVersion",version,"scopes",scopes,"snapshot",snapshot,"cursor",cursor,"limit",limit,"revisions",revisions);
        }
        Map<String,Object> basis(String snapshot) {
            return Map.of("entity_id",entityId,"mapping_version",version,"mappings",mappings,"scopes",scopes,"snapshot_id",snapshot);
        }
    }
    private final JdbcTemplate db;
    private final HistoryGateway history;
    public Entities(JdbcTemplate db,HistoryGateway history) { this.db=db; this.history=history; }
    public Context context(String project,String entity) {
        ApiException.id(project); ApiException.id(entity);
        var rows=db.queryForList("SELECT mapping_id,version,evidence FROM mapping_link WHERE project_id=? AND entity_id=? AND status='APPROVED' ORDER BY mapping_id LIMIT 101",project,entity);
        ApiException.require(rows.size()<=100,422,"이 MVP는 대상당 승인 연결 100개까지 조회할 수 있습니다.");
        var refs=new ArrayList<Map<String,Object>>(); var scopes=new ArrayList<Map<String,Object>>();
        for(var r:rows) {
            refs.add(Map.of("mapping_id",r.get("mapping_id"),"version",r.get("version")));
            var proof=Json.object(r.get("evidence").toString());
            for(var side:List.of("database","log")) {
                var e=Json.map(Json.map(proof.get(side)).get("identifier"));
                var scope=Map.<String,Object>of("sourceId",e.get("sourceId"),"namespace",e.get("namespace"),"value",e.get("value"),"role",side.equals("database")?"DATABASE":"LOG");
                if(!scopes.contains(scope)) scopes.add(scope);
            }
        }
        return new Context(entity,Json.sha(Json.write(refs)),refs,scopes);
    }
    public Object list(String project,String after,int limit) {
        ApiException.id(project); if(!after.isBlank()) ApiException.id(after);
        int size=Math.clamp(limit,1,100);
        var rows=db.queryForList("""
            SELECT m.entity_id,(array_agg(m.evidence->'database'->'identifier' ORDER BY m.sequence))[1] AS identifier,
                count(*) FILTER(WHERE m.status='APPROVED') AS approved_links
            FROM mapping_link m WHERE m.project_id=? AND m.entity_id>?
            GROUP BY m.entity_id
            HAVING count(*) FILTER(WHERE m.status='APPROVED')>0 OR EXISTS(
                SELECT 1 FROM annotation a WHERE a.project_id=? AND a.entity_id=m.entity_id)
            ORDER BY m.entity_id LIMIT ?
            """,project,after,project,size+1);
        boolean more=rows.size()>size; if(more) rows=rows.subList(0,size);
        var items=rows.stream().map(r->Map.of("entity_id",r.get("entity_id"),"identifier",Json.object(r.get("identifier").toString()),"approved_links",r.get("approved_links"))).toList();
        return Map.of("items",items,"next_after",more?items.getLast().get("entity_id"):"");
    }
    public Object timeline(String project,String entity,String version,String snapshot,String cursor,int limit) {
        var current=context(project,entity);
        if(!snapshot.isBlank()) ApiException.require(current.version.equals(version),409,"승인된 연결이 변경되었습니다. 최신 타임라인을 여세요.");
        if(current.scopes.isEmpty()) return Map.of("items",List.of(),"snapshot_id","","next_cursor","","mapping_version",current.version,"mappings",List.of(),"scopes",List.of(),"active",false);
        var result=new LinkedHashMap<>(history.query(project,"search",current.query(snapshot,cursor,limit,List.of())));
        ApiException.require(context(project,entity).version.equals(current.version),409,"조회 중 연결이 변경되었습니다. 다시 조회하세요.");
        result.put("mapping_version",current.version); result.put("mappings",current.mappings); result.put("scopes",current.scopes); result.put("active",true);
        return result;
    }
}
