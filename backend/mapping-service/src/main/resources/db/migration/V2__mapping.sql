CREATE TABLE mapping_head(project_id text PRIMARY KEY, revision bigint NOT NULL DEFAULT 0);
CREATE TABLE mapping_link (
    sequence bigserial PRIMARY KEY,
    mapping_id text NOT NULL UNIQUE,
    project_id text NOT NULL,
    entity_id text NOT NULL,
    db_key text NOT NULL,
    log_key text NOT NULL,
    status text NOT NULL CHECK(status IN ('PROPOSED','APPROVED','REJECTED','WITHDRAWN')),
    version bigint NOT NULL,
    evidence jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);
CREATE INDEX mapping_project_page ON mapping_link(project_id,sequence);
CREATE INDEX mapping_status_page ON mapping_link(project_id,status,sequence);
CREATE INDEX mapping_entity ON mapping_link(project_id,entity_id) WHERE status='APPROVED';
CREATE UNIQUE INDEX mapping_open_pair ON mapping_link(project_id,db_key,log_key)
    WHERE status IN ('PROPOSED','APPROVED');
CREATE UNIQUE INDEX mapping_approved_identifier ON mapping_link(project_id,log_key)
    WHERE status='APPROVED';
CREATE TABLE mapping_event (
    event_id text PRIMARY KEY,
    mapping_id text NOT NULL REFERENCES mapping_link(mapping_id),
    project_id text NOT NULL,
    project_revision bigint NOT NULL,
    version bigint NOT NULL,
    envelope jsonb NOT NULL,
    UNIQUE(project_id,project_revision),
    UNIQUE(mapping_id,version)
);
CREATE TABLE mapping_receipt (
    project_id text NOT NULL,command_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
    PRIMARY KEY(project_id,command_id)
);
CREATE FUNCTION immutable_mapping_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Mapping decisions are append-only'; END $$;
CREATE TRIGGER mapping_event_immutable BEFORE UPDATE OR DELETE ON mapping_event
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_event();
CREATE FUNCTION immutable_mapping_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Mapping proposals cannot be deleted'; END IF;
    IF ROW(NEW.mapping_id,NEW.project_id,NEW.entity_id,NEW.db_key,NEW.log_key,NEW.evidence,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.mapping_id,OLD.project_id,OLD.entity_id,OLD.db_key,OLD.log_key,OLD.evidence,OLD.created_at)
    THEN RAISE EXCEPTION 'Mapping evidence is immutable'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER mapping_evidence_immutable BEFORE UPDATE OR DELETE ON mapping_link
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_evidence();
