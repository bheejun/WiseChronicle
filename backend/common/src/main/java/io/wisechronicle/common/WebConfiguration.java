package io.wisechronicle.common;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
public class WebConfiguration {
    @Bean
    OncePerRequestFilter apiKeyFilter(@Value("${wc.api-key}") String key) {
        if (key.isBlank()) throw new IllegalStateException("WC_API_KEY is required");
        return new OncePerRequestFilter() {
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                    throws ServletException, IOException {
                if (request.getRequestURI().startsWith("/actuator/health")) { chain.doFilter(request,response); return; }
                String actual = request.getHeader("X-Api-Key");
                if (actual == null || !MessageDigest.isEqual(key.getBytes(StandardCharsets.UTF_8), actual.getBytes(StandardCharsets.UTF_8))) {
                    response.setStatus(401); response.setContentType("application/json");
                    response.getWriter().write("{\"message\":\"Authentication required\"}"); return;
                }
                chain.doFilter(request,response);
            }
        };
    }
    @RestControllerAdvice
    public static class Errors {
        @ExceptionHandler(ApiException.class)
        ResponseEntity<?> api(ApiException e) { return ResponseEntity.status(e.status).body(Map.of("message", e.getMessage())); }
        @ExceptionHandler({IllegalArgumentException.class, tools.jackson.core.JacksonException.class})
        ResponseEntity<?> badInput(Exception e) { return ResponseEntity.badRequest().body(Map.of("message","Invalid request data")); }
    }
}
