package io.wisechronicle.control;

import io.wisechronicle.common.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.scheduling.annotation.Scheduled;

@Service
public class Accounts implements LocalIdentity {
    private final JdbcTemplate db; private final PasswordEncoder passwords; private final TransactionTemplate tx; private final Journal journal;
    private final String dummyHash;
    public Accounts(JdbcTemplate db,PasswordEncoder passwords,TransactionTemplate tx,Journal journal) { this.db=db;this.passwords=passwords;this.tx=tx;this.journal=journal;dummyHash=passwords.encode(UUID.randomUUID().toString()); }
    @Override public CurrentUser user(String id) {
        var rows=db.queryForList("SELECT user_id,username,display_name,administrator FROM app_user WHERE user_id=? AND enabled",id);
        ApiException.require(!rows.isEmpty(),401,"로그인이 만료되었거나 비활성화된 사용자입니다.");
        var row=rows.getFirst(); var memberships=new HashMap<String,String>();
        db.queryForList("SELECT project_id,role FROM project_membership WHERE user_id=? AND role<>'REMOVED'",id).forEach(r->memberships.put(r.get("project_id").toString(),r.get("role").toString()));
        return new CurrentUser(id,row.get("username").toString(),row.get("display_name").toString(),(Boolean)row.get("administrator"),Map.copyOf(memberships));
    }
    public CurrentUser authenticate(String username,String password,String address) {
        String name=username==null?"":username.strip().toLowerCase(Locale.ROOT);
        ApiException.require(name.length()<=80 && password!=null && password.getBytes(StandardCharsets.UTF_8).length<=72,401,"사용자명 또는 비밀번호가 올바르지 않습니다.");
        String bucket=Json.sha("login:"+name+":"+address);
        // Count attempts before the expensive password comparison; the database coordinates multiple instances.
        int attempts=db.queryForObject("""
            INSERT INTO login_throttle VALUES (?,1,now()+interval '5 minutes')
            ON CONFLICT(key_hash) DO UPDATE SET failures=CASE WHEN login_throttle.expires_at<now() THEN 1 ELSE login_throttle.failures+1 END,
                expires_at=CASE WHEN login_throttle.expires_at<now() THEN now()+interval '5 minutes' ELSE login_throttle.expires_at END
            RETURNING failures
            """,Integer.class,bucket);
        ApiException.require(attempts<=10,429,"로그인 시도가 많습니다. 5분 후 다시 시도하세요.");
        var rows=db.queryForList("SELECT user_id,password_hash,enabled FROM app_user WHERE username=?",name);
        boolean match=passwords.matches(password,rows.isEmpty()?dummyHash:rows.getFirst().get("password_hash").toString());
        ApiException.require(match&&!rows.isEmpty()&&Boolean.TRUE.equals(rows.getFirst().get("enabled")),401,"사용자명 또는 비밀번호가 올바르지 않습니다.");
        db.update("DELETE FROM login_throttle WHERE key_hash=?",bucket);
        return user(rows.getFirst().get("user_id").toString());
    }
    public static void password(String password) { ApiException.require(password!=null&&password.length()>=12&&password.getBytes(StandardCharsets.UTF_8).length<=72,400,"비밀번호는 12자 이상, UTF-8 72바이트 이하로 입력하세요."); }
    public Map<String,Object> create(String username,String display,String password,boolean admin) {
        String name=username==null?"":username.strip().toLowerCase(Locale.ROOT);
        ApiException.require(name.matches("[a-z0-9][a-z0-9._-]{2,63}")&&display!=null&&!display.isBlank()&&display.length()<=80,400,"사용자명은 영문·숫자·._- 3~64자, 표시 이름은 1~80자입니다.");
        password(password); String hash=passwords.encode(password),id=UUID.randomUUID().toString();
        return tx.execute(status->{
            int inserted=db.update("INSERT INTO app_user(user_id,username,display_name,password_hash,administrator) VALUES (?,?,?,?,?) ON CONFLICT(username) DO NOTHING",id,name,display.strip(),hash,admin);
            ApiException.require(inserted==1,409,"이미 등록된 사용자명입니다.");
            audit("UserCreated",id,Map.of("username",name,"administrator",admin));
            return user(id).view();
        });
    }
    public Object users() { return db.queryForList("SELECT user_id,username,display_name,administrator,enabled,created_at FROM app_user ORDER BY username"); }
    public void audit(String type,String subject,Map<String,Object> detail) {
        db.update("INSERT INTO security_event(event_type,actor_id,subject_id,detail) VALUES (?,?,?,?::jsonb)",type,type.equals("LoginSucceeded")?subject:CurrentUser.actor().get("id"),subject,Json.write(detail));
    }
    public Object members(String project) { return db.queryForList("SELECT m.user_id,u.username,u.display_name,m.role,m.version,u.enabled FROM project_membership m JOIN app_user u USING(user_id) WHERE project_id=? ORDER BY u.username",project); }
    public Object membership(String project,String username,String role,long expected,String command) {
        ApiException.require(username!=null&&!username.isBlank()&&role!=null&&Set.of("ADMIN","ANNOTATOR","REVIEWER","VIEWER","REMOVE").contains(role)&&expected>=0,400,"올바른 사용자명·역할·버전이 필요합니다.");
        return tx.execute(status->{
            // Serialize membership changes to keep at least one project administrator.
            db.queryForObject("SELECT project_id FROM project WHERE project_id=? FOR NO KEY UPDATE",String.class,project);
            ApiException.require("ADMIN".equals(user(CurrentUser.get().id()).role(project)),403,"프로젝트 관리자 권한이 필요합니다.");
            var users=db.queryForList("SELECT user_id FROM app_user WHERE username=? AND enabled",username.toLowerCase(Locale.ROOT));
            ApiException.require(!users.isEmpty(),404,"활성 사용자를 찾을 수 없습니다.");String id=users.getFirst().get("user_id").toString();
            var rows=db.queryForList("SELECT role,version FROM project_membership WHERE project_id=? AND user_id=?",project,id);
            long actual=rows.isEmpty()?0:((Number)rows.getFirst().get("version")).longValue();
            // Journal receipt handles retries before checking the current projection version.
            var event=journal.append(project,"Membership",id,expected,"ProjectMembershipChanged",Map.of("user_id",id,"username",username,"role",role),command);
            if(actual>expected) return event;
            ApiException.require(actual==expected,412,"멤버 권한이 변경되었습니다. 새로고침하세요.");
            if(!rows.isEmpty() && rows.getFirst().get("role").equals("ADMIN") && !role.equals("ADMIN"))
                ApiException.require(db.queryForObject("SELECT count(*) FROM project_membership WHERE project_id=? AND role='ADMIN'",Integer.class,project)>1,409,"마지막 프로젝트 관리자는 제거할 수 없습니다.");
            db.update("INSERT INTO project_membership VALUES (?,?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role,version=excluded.version",project,id,role.equals("REMOVE")?"REMOVED":role,expected+1);
            return event;
        });
    }
    public void changePassword(String oldPassword,String newPassword) {
        var user=CurrentUser.get();password(newPassword);
        String old=db.queryForObject("SELECT password_hash FROM app_user WHERE user_id=?",String.class,user.id());
        ApiException.require(oldPassword!=null&&oldPassword.getBytes(StandardCharsets.UTF_8).length<=72&&passwords.matches(oldPassword,old),403,"현재 비밀번호가 올바르지 않습니다.");
        String hash=passwords.encode(newPassword);
        tx.executeWithoutResult(status->{
            ApiException.require(db.update("UPDATE app_user SET password_hash=? WHERE user_id=? AND password_hash=?",hash,user.id(),old)==1,409,"비밀번호가 변경되었습니다. 다시 로그인하세요.");
            db.update("DELETE FROM spring_session WHERE principal_name=?",user.id());audit("PasswordChanged",user.id(),Map.of());
        });
    }
    @Scheduled(fixedDelay=300000) public void cleanupThrottle() { db.update("DELETE FROM login_throttle WHERE expires_at<now()"); }
}
