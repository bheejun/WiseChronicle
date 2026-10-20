CREATE TABLE collection_job(
    job_id text PRIMARY KEY, project_id text NOT NULL, source_id text NOT NULL, source_type text NOT NULL,
    command_id text NOT NULL, request_hash text NOT NULL, source_config jsonb NOT NULL, input_key text,
    generation text NOT NULL, mode text NOT NULL DEFAULT 'SNAPSHOT',
    status text NOT NULL DEFAULT 'PENDING', checkpoint bigint NOT NULL DEFAULT 0, accepted_count bigint NOT NULL DEFAULT 0,
    owner text, fencing_token bigint NOT NULL DEFAULT 0, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
    error text, event_version bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
    UNIQUE(project_id,command_id)
);
CREATE INDEX claimable_jobs ON collection_job(source_type,status,created_at);
CREATE TABLE raw_batch(batch_id text PRIMARY KEY, project_id text NOT NULL, job_id text NOT NULL REFERENCES collection_job,
    object_key text NOT NULL, checksum text NOT NULL, record_count integer NOT NULL, last_ordinal bigint NOT NULL);
CREATE TABLE source_checkpoint(project_id text NOT NULL, source_id text NOT NULL, updated_at_value text,
    PRIMARY KEY(project_id,source_id));
CREATE TABLE collection_journal_head(project_id text PRIMARY KEY);
CREATE TABLE collection_event(sequence bigserial PRIMARY KEY,event_id text NOT NULL UNIQUE,project_id text NOT NULL,job_id text NOT NULL,
    version bigint NOT NULL,envelope jsonb NOT NULL,UNIQUE(job_id,version));
CREATE FUNCTION immutable_collection_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Collection events are append-only'; END $$;
CREATE TRIGGER collection_event_immutable BEFORE UPDATE OR DELETE ON collection_event FOR EACH ROW EXECUTE FUNCTION immutable_collection_event();
