package io.wisechronicle.common;

import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.config.annotation.*;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.*;
import org.springframework.security.web.csrf.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.core.userdetails.*;

@Configuration
public class WebConfiguration implements WebMvcConfigurer {
    @Override public void addInterceptors(InterceptorRegistry registry) { registry.addInterceptor(new AccessPolicy()); }
    @Bean PasswordEncoder passwords() { return new BCryptPasswordEncoder(12); }
    @Bean UserDetailsService noDefaultAccount() { return username -> { throw new UsernameNotFoundException("Use the session login API"); }; }
    @Bean SecurityContextRepository securityContextRepository() { return new HttpSessionSecurityContextRepository(); }
    @Bean
    SecurityFilterChain security(HttpSecurity http,ObjectProvider<LocalIdentity> identities,ServiceCredential credential,
            @Value("${wc.control-url:http://127.0.0.1:8081}") String control,SecurityContextRepository contexts) throws Exception {
        LocalIdentity local=identities.getIfAvailable();
        http.httpBasic(b->b.disable()).formLogin(f->f.disable()).logout(l->l.disable()).requestCache(c->c.disable());
        http.sessionManagement(s->s.sessionCreationPolicy(local==null?SessionCreationPolicy.STATELESS:SessionCreationPolicy.IF_REQUIRED));
        http.securityContext(c->c.requireExplicitSave(true).securityContextRepository(local==null?new NullSecurityContextRepository():contexts));
        if(local==null) http.csrf(c->c.disable());
        else http.csrf(c->c.csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()).ignoringRequestMatchers(r->r.getRequestURI().startsWith("/internal/")));
        http.addFilterBefore(new SessionAccessFilter(local,control,credential),CsrfFilter.class);
        http.authorizeHttpRequests(a->a.anyRequest().permitAll()); // Authentication filter + resolved-route AccessPolicy enforce access.
        http.exceptionHandling(e->e.accessDeniedHandler((r,s,x)->{s.setStatus(403);s.setContentType("application/json;charset=UTF-8");s.getWriter().write(Json.write(Map.of("message","보안 토큰 또는 접근 권한을 확인하세요.")));}));
        return http.build();
    }
    @RestControllerAdvice
    public static class Errors {
        @ExceptionHandler(ApiException.class)
        ResponseEntity<?> api(ApiException e) { return ResponseEntity.status(e.status).body(Map.of("message", e.getMessage())); }
        @ExceptionHandler({IllegalArgumentException.class, tools.jackson.core.JacksonException.class})
        ResponseEntity<?> badInput(Exception e) { return ResponseEntity.badRequest().body(Map.of("message","Invalid request data")); }
    }
}
