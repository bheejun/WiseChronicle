package io.wisechronicle.control;

import io.wisechronicle.common.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.session.web.http.DefaultCookieSerializer;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class IdentityBootstrap implements ApplicationRunner {
    private final Accounts accounts;private final JdbcTemplate db;private final TransactionTemplate tx;private final Journal journal;
    private final String username,passwordFile;
    public IdentityBootstrap(Accounts accounts,JdbcTemplate db,TransactionTemplate tx,Journal journal,
            @Value("${WC_BOOTSTRAP_ADMIN_USER:bheejun}") String username,@Value("${WC_BOOTSTRAP_ADMIN_PASSWORD_FILE:}") String passwordFile) {
        this.accounts=accounts;this.db=db;this.tx=tx;this.journal=journal;this.username=username;this.passwordFile=passwordFile;
    }
    @Override public void run(ApplicationArguments args) throws Exception {
        // A transaction-level lock makes first boot safe with multiple control instances.
        if(db.queryForObject("SELECT count(*) FROM app_user",Long.class)>0) return;
        if(passwordFile.isBlank()) throw new IllegalStateException("WC_BOOTSTRAP_ADMIN_PASSWORD_FILE is required on first startup");
        String password=Files.readString(Path.of(passwordFile)).strip();
        tx.executeWithoutResult(status->{
            db.execute("SELECT pg_advisory_xact_lock(719482301)");
            if(db.queryForObject("SELECT count(*) FROM app_user",Long.class)>0) return;
            var created=accounts.create(username,username,password,true);String id=created.get("id").toString();
            // Existing local projects receive an explicitly audited owner; historical actors remain untouched.
            for(String project:db.queryForList("SELECT project_id FROM project ORDER BY project_id",String.class)) {
                db.update("INSERT INTO project_membership VALUES (?,?,'ADMIN',1)",project,id);
                journal.append(project,"Membership",id,0,"LegacyProjectOwnerAssigned",Map.of("user_id",id,"role","ADMIN","reason","Existing local project migrated to authenticated ownership"),Json.id("bootstrap-owner",project,id));
            }
        });
    }
    @Bean static DefaultCookieSerializer sessionCookie(@Value("${WC_COOKIE_SECURE:false}") boolean secure) {
        var cookie=new DefaultCookieSerializer();cookie.setCookieName("WCSESSION");cookie.setCookiePath("/");cookie.setUseHttpOnlyCookie(true);cookie.setSameSite("Strict");cookie.setUseSecureCookie(secure);return cookie;
    }
}
