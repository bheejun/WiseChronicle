package io.wisechronicle.common;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

public class SessionAccessFilter extends OncePerRequestFilter {
    private final LocalIdentity local; private final String control; private final ServiceCredential service;
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    public SessionAccessFilter(LocalIdentity local,String control,ServiceCredential service) { this.local=local;this.control=control;this.service=service; }
    public static boolean internal(String path,String method) {
        return method.equals("GET") && path.matches("/internal/v1/projects/[^/]+/(sources/[^/]+|records/[^/]+(?:/evidence)?)")
            || method.equals("POST") && path.matches("/internal/v1/projects/[^/]+/entity-records/(search|verify)");
    }
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
        String path=request.getRequestURI();
        try {
            if(path.startsWith("/internal/")) {
                ApiException.require(internal(path,request.getMethod()) && service.matches(request.getHeader("X-Service-Key")),401,"서비스 인증이 필요합니다.");
            } else if(!path.equals("/api/v1/auth/login") && !path.equals("/api/v1/auth/csrf") && !path.startsWith("/actuator/health") && !path.equals("/error")) {
                CurrentUser user;
                if(local!=null) {
                    var authentication=SecurityContextHolder.getContext().getAuthentication();
                    ApiException.require(authentication!=null && authentication.isAuthenticated(),401,"로그인이 필요합니다.");
                    user=local.user(authentication.getName());
                } else {
                    String cookie=Arrays.stream(Optional.ofNullable(request.getCookies()).orElse(new Cookie[0]))
                        .filter(c->c.getName().equals("WCSESSION")).map(c->c.getName()+"="+c.getValue()).findFirst().orElse("");
                    ApiException.require(!cookie.isBlank(),401,"로그인이 필요합니다.");
                    HttpResponse<String> result;
                    try { result=client.send(HttpRequest.newBuilder(URI.create(control+"/api/v1/auth/me")).timeout(Duration.ofSeconds(5)).header("Cookie",cookie).GET().build(),HttpResponse.BodyHandlers.ofString()); }
                    catch(InterruptedException e) { Thread.currentThread().interrupt(); throw new ApiException(503,"인증 서비스에 연결할 수 없습니다."); }
                    catch(Exception e) { throw new ApiException(503,"인증 서비스에 연결할 수 없습니다."); }
                    ApiException.require(result.statusCode()!=401,401,"로그인이 만료되었습니다.");
                    ApiException.require(result.statusCode()==200,503,"인증 상태를 확인할 수 없습니다.");
                    var identity=Json.object(result.body()); user=CurrentUser.from(Json.map(identity.get("user")));
                    if(!Set.of("GET","HEAD","OPTIONS").contains(request.getMethod())) {
                        String token=request.getHeader("X-CSRF-TOKEN"), expected=Objects.toString(identity.get("csrf"),"");
                        ApiException.require(token!=null && !expected.isBlank() && MessageDigest.isEqual(token.getBytes(StandardCharsets.UTF_8),expected.getBytes(StandardCharsets.UTF_8)),403,"보안 토큰이 만료되었습니다. 화면을 새로고침하세요.");
                    }
                }
                var context=SecurityContextHolder.createEmptyContext();
                context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user,null,List.of()));
                SecurityContextHolder.setContext(context);
            }
            chain.doFilter(request,response);
        } catch(ApiException e) { response.setStatus(e.status);response.setContentType("application/json;charset=UTF-8");response.getWriter().write(Json.write(Map.of("message",e.getMessage()))); }
    }
}
