CREATE TABLE project(project_id text PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE journal_head(project_id text PRIMARY KEY REFERENCES project, revision bigint NOT NULL DEFAULT 0);
CREATE TABLE aggregate_head(project_id text NOT NULL REFERENCES project, aggregate_type text NOT NULL, aggregate_id text NOT NULL, version bigint NOT NULL DEFAULT 0,
    PRIMARY KEY(project_id,aggregate_type,aggregate_id));
CREATE TABLE platform_event(
    event_id text PRIMARY KEY, project_id text NOT NULL REFERENCES project, project_revision bigint NOT NULL,
    aggregate_type text NOT NULL, aggregate_id text NOT NULL, aggregate_version bigint NOT NULL,
    envelope jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(project_id,project_revision), UNIQUE(project_id,aggregate_type,aggregate_id,aggregate_version));
CREATE TABLE command_receipt(project_id text NOT NULL, command_id text NOT NULL, request_hash text NOT NULL, result jsonb NOT NULL,
    PRIMARY KEY(project_id,command_id));
CREATE TABLE source(source_id text NOT NULL, project_id text NOT NULL REFERENCES project, name text NOT NULL, type text NOT NULL,
    config jsonb NOT NULL, version bigint NOT NULL, PRIMARY KEY(project_id,source_id));
CREATE FUNCTION immutable_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Platform events are append-only'; END $$;
CREATE TRIGGER platform_event_immutable BEFORE UPDATE OR DELETE ON platform_event FOR EACH ROW EXECUTE FUNCTION immutable_event();
