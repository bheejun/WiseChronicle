package io.wisechronicle.common;

import java.util.*;
import org.springframework.security.core.context.SecurityContextHolder;

public record CurrentUser(String id,String username,String displayName,boolean administrator,Map<String,String> memberships) implements java.security.Principal {
    @Override public String getName() { return id; }
    public static CurrentUser get() {
        var authentication=SecurityContextHolder.getContext().getAuthentication();
        ApiException.require(authentication!=null && authentication.getPrincipal() instanceof CurrentUser,401,"로그인이 필요합니다.");
        return (CurrentUser)authentication.getPrincipal();
    }
    public static Map<String,Object> actor() {
        var authentication=SecurityContextHolder.getContext().getAuthentication();
        if(authentication!=null && authentication.getPrincipal() instanceof CurrentUser user)
            return Map.of("id",user.id,"type","HUMAN","display_name",user.displayName);
        return Map.of("id","wisechronicle-system","type","SERVICE");
    }
    public static String commandHash(Object request) { return Json.sha(Json.write(List.of(actor().get("id"),request))); }
    public String role(String project) { return memberships.getOrDefault(project,""); }
    public Map<String,Object> view() { return Map.of("id",id,"username",username,"displayName",displayName,"administrator",administrator,"memberships",memberships); }
    public static CurrentUser from(Map<String,Object> map) {
        var memberships=new HashMap<String,String>(); Json.map(map.get("memberships")).forEach((k,v)->memberships.put(k,v.toString()));
        return new CurrentUser(map.get("id").toString(),map.get("username").toString(),map.get("displayName").toString(),Boolean.TRUE.equals(map.get("administrator")),Map.copyOf(memberships));
    }
}
