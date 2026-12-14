package io.wisechronicle.control;

import io.wisechronicle.common.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Catalog {
    private final JdbcTemplate db; private final Journal journal;
    public Catalog(JdbcTemplate db, Journal journal) { this.db=db; this.journal=journal; }
    @Transactional
    public Map<String,Object> project(String id,String name,String command) {
        ApiException.id(id); ApiException.require(name!=null&&!name.isBlank()&&name.length()<=120,400,"Project name required");
        var user=CurrentUser.get();
        int inserted=db.update("INSERT INTO project(project_id,name) VALUES (?,?) ON CONFLICT DO NOTHING",id,name);
        if(inserted==0) ApiException.require(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM project_membership WHERE project_id=? AND user_id=? AND role='ADMIN')",Boolean.class,id,user.id())),403,"이미 존재하는 프로젝트입니다.");
        var event=journal.append(id,"Project",id,0,"ProjectCreated",Map.of("name",name),command);
        if(inserted==1) {
            db.update("INSERT INTO project_membership VALUES (?,?,'ADMIN',1)",id,user.id());
            journal.append(id,"Membership",user.id(),0,"ProjectMembershipChanged",Map.of("user_id",user.id(),"role","ADMIN"),Json.id(command,"owner"));
        }
        return event;
    }
    @Transactional
    public Map<String,Object> source(String project,String id,String name,String type,Map<String,Object> config,String command) {
        ApiException.id(id); ApiException.require(name!=null&&!name.isBlank()&&name.length()<=120,400,"Source name required");
        ApiException.require(type!=null&&Set.of("LOG_FILE","CSV","POSTGRESQL","GIT","API").contains(type),400,"Unsupported source type");
        if("API".equals(type)) ApiException.require(config!=null && Set.of("EVENT","CDC").contains(Json.text(config,"format","EVENT")),400,"API 형식은 EVENT 또는 CDC입니다.");
        ApiException.require(config!=null&&!Json.write(config).toLowerCase(Locale.ROOT).matches("(?s).*(password|jdbc:|secret|access_key).*"),400,"Credentials must be configured on the server");
        if(config.containsKey("idFields")) {
            ApiException.require(config.get("idFields") instanceof Map,400,"idFields must map field names to identifier namespaces");
            Json.map(config.get("idFields")).forEach((field,namespace) -> ApiException.require(!field.isBlank()&&namespace instanceof String&&!namespace.toString().isBlank(),400,"Identifier fields and namespaces must be non-empty strings"));
        }
        var event=journal.append(project,"Source",id,0,"SourceRegistered",Map.of("source_id",id,"name",name,"type",type,"config",config),command);
        db.update("INSERT INTO source VALUES (?,?,?,?,?::jsonb,1) ON CONFLICT DO NOTHING",id,project,name,type,Json.write(config));
        return event;
    }
}
