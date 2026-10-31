CREATE TABLE app_user (
    user_id text PRIMARY KEY,
    username text NOT NULL UNIQUE CHECK (username = lower(username)),
    display_name text NOT NULL,
    password_hash text NOT NULL,
    administrator boolean NOT NULL DEFAULT false,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE project_membership (
    project_id text NOT NULL REFERENCES project,
    user_id text NOT NULL REFERENCES app_user,
    role text NOT NULL CHECK (role IN ('ADMIN','ANNOTATOR','REVIEWER','VIEWER','REMOVED')),
    version bigint NOT NULL DEFAULT 1,
    PRIMARY KEY(project_id,user_id)
);
CREATE INDEX membership_user_projects ON project_membership(user_id,project_id);
CREATE TABLE security_event (
    sequence bigserial PRIMARY KEY,
    event_type text NOT NULL,
    actor_id text NOT NULL,
    subject_id text NOT NULL,
    detail jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER security_event_immutable BEFORE UPDATE OR DELETE ON security_event FOR EACH ROW EXECUTE FUNCTION immutable_event();
CREATE TABLE login_throttle (
    key_hash text PRIMARY KEY,
    failures integer NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX login_throttle_expiry ON login_throttle(expires_at);

-- Spring Session JDBC schema. Managed by Flyway, never recreated on application startup.
CREATE TABLE SPRING_SESSION (
    PRIMARY_ID CHAR(36) NOT NULL PRIMARY KEY,
    SESSION_ID CHAR(36) NOT NULL,
    CREATION_TIME BIGINT NOT NULL,
    LAST_ACCESS_TIME BIGINT NOT NULL,
    MAX_INACTIVE_INTERVAL INT NOT NULL,
    EXPIRY_TIME BIGINT NOT NULL,
    PRINCIPAL_NAME VARCHAR(100)
);
CREATE UNIQUE INDEX SPRING_SESSION_IX1 ON SPRING_SESSION(SESSION_ID);
CREATE INDEX SPRING_SESSION_IX2 ON SPRING_SESSION(EXPIRY_TIME);
CREATE INDEX SPRING_SESSION_IX3 ON SPRING_SESSION(PRINCIPAL_NAME);
CREATE TABLE SPRING_SESSION_ATTRIBUTES (
    SESSION_PRIMARY_ID CHAR(36) NOT NULL REFERENCES SPRING_SESSION(PRIMARY_ID) ON DELETE CASCADE,
    ATTRIBUTE_NAME VARCHAR(200) NOT NULL,
    ATTRIBUTE_BYTES BYTEA NOT NULL,
    PRIMARY KEY(SESSION_PRIMARY_ID,ATTRIBUTE_NAME)
);
