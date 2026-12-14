package io.wisechronicle.common;

import java.util.*;
import jakarta.servlet.http.*;
import org.springframework.web.servlet.*;

/** Enforces permissions on MVC's resolved route and decoded project, never on client-supplied role headers. */
public class AccessPolicy implements HandlerInterceptor {
    @Override public boolean preHandle(HttpServletRequest request,HttpServletResponse response,Object handler) {
        String route=String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        if(route.startsWith("/internal/") || route.equals("/api/v1/auth/csrf") || route.equals("/api/v1/auth/login") || route.startsWith("/actuator/health") || route.equals("/error")) return true;
        if(!route.startsWith("/api/")) return true;
        CurrentUser user=CurrentUser.get();
        if(route.startsWith("/api/v1/admin/")) {
            ApiException.require(user.administrator(),403,"사용자 관리는 시스템 관리자만 할 수 있습니다."); return true;
        }
        @SuppressWarnings("unchecked") var variables=(Map<String,String>)request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE);
        if(variables==null || !variables.containsKey("project")) return true;
        String project=ApiException.id(variables.get("project")), role=user.role(project);
        ApiException.require(!role.isBlank(),403,"이 프로젝트에 접근할 권한이 없습니다.");
        if(route.contains("/members") || route.contains("/access-events")) {
            ApiException.require(role.equals("ADMIN"),403,"프로젝트 관리자 권한이 필요합니다."); return true;
        }
        if(Set.of("GET","HEAD","OPTIONS").contains(request.getMethod())) return true;
        boolean allowed;
        if(route.endsWith("/decisions") || route.endsWith("/studio/datasets")) allowed=Set.of("ADMIN","REVIEWER").contains(role);
        else if(route.endsWith("/mappings") || route.endsWith("/annotations") || route.endsWith("/withdraw") || route.endsWith("/labels") || route.endsWith("/studio/links"))
            allowed=Set.of("ADMIN","REVIEWER","ANNOTATOR").contains(role);
        else allowed=role.equals("ADMIN");
        ApiException.require(allowed,403,"이 작업을 수행할 프로젝트 권한이 없습니다.");
        return true;
    }
}
