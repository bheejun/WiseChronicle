package io.wisechronicle.control;

import io.wisechronicle.common.*;
import jakarta.servlet.http.*;
import java.util.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.*;

@RestController
@RequestMapping("/api/v1")
public class AuthController {
    private final Accounts accounts; private final SecurityContextRepository contexts;
    public AuthController(Accounts accounts,SecurityContextRepository contexts) { this.accounts=accounts;this.contexts=contexts; }
    public record Login(String username,String password) {}
    public record NewUser(String username,String displayName,String password) {}
    public record Password(String currentPassword,String newPassword) {}
    public record Member(String username,String role) {}
    @GetMapping("/auth/csrf") public Object csrf(CsrfToken token) { return Map.of("csrf",token.getToken()); }
    @PostMapping("/auth/login") public Object login(@RequestBody Login login,HttpServletRequest request,HttpServletResponse response) {
        var user=accounts.authenticate(login.username,login.password,request.getRemoteAddr());
        var previous=request.getSession(false); if(previous!=null) previous.invalidate();
        request.getSession(true);
        var context=SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user.id(),null,List.of()));
        SecurityContextHolder.setContext(context);contexts.saveContext(context,request,response);
        // A clean session also rotates the CSRF token; clients fetch /auth/me after login.
        accounts.audit("LoginSucceeded",user.id(),Map.of());
        return Map.of("user",user.view());
    }
    @GetMapping("/auth/me") public Object me(CsrfToken token) { return Map.of("user",CurrentUser.get().view(),"csrf",token.getToken()); }
    @PostMapping("/auth/logout") public Object logout(HttpServletRequest request) {
        accounts.audit("LoggedOut",CurrentUser.get().id(),Map.of());
        var session=request.getSession(false);if(session!=null) session.invalidate();
        SecurityContextHolder.clearContext();return Map.of("ok",true);
    }
    @PostMapping("/auth/password") public Object password(@RequestBody Password password,HttpServletRequest request) {
        accounts.changePassword(password.currentPassword,password.newPassword);
        var session=request.getSession(false);if(session!=null) session.invalidate();
        SecurityContextHolder.clearContext();return Map.of("ok",true);
    }
    @GetMapping("/admin/users") public Object users() { return accounts.users(); }
    @PostMapping("/admin/users") public Object create(@RequestBody NewUser user) { return accounts.create(user.username,user.displayName,user.password,false); }
    @GetMapping("/projects/{project}/members") public Object members(@PathVariable String project) { return accounts.members(project); }
    @PostMapping("/projects/{project}/members") public Object member(@PathVariable String project,@RequestBody Member member,@RequestHeader("If-Match") long version,@RequestHeader("Idempotency-Key") String command) {
        return accounts.membership(project,member.username,member.role,version,command);
    }
}
