CREATE TABLE accepted_batch(batch_id text PRIMARY KEY,project_id text NOT NULL,accepted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE history_record(
    sequence bigserial PRIMARY KEY,revision_id text NOT NULL UNIQUE,record_id text NOT NULL,
    project_id text NOT NULL,source_id text NOT NULL,kind text NOT NULL,batch_id text NOT NULL REFERENCES accepted_batch,
    sort_time timestamptz NOT NULL,envelope jsonb NOT NULL,raw_id text NOT NULL,object_key text NOT NULL,checksum text NOT NULL);
CREATE INDEX timeline_source ON history_record(project_id,source_id,sort_time,sequence);
CREATE INDEX timeline_project ON history_record(project_id,sort_time,sequence);
CREATE TABLE quarantine(id bigserial PRIMARY KEY,project_id text NOT NULL,message_id text NOT NULL,raw_id text,
    reason text NOT NULL,reference jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE read_snapshot(snapshot_id text PRIMARY KEY,project_id text NOT NULL,source_id text NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes');
CREATE TABLE snapshot_batch(snapshot_id text NOT NULL REFERENCES read_snapshot ON DELETE CASCADE,batch_id text NOT NULL,
    PRIMARY KEY(snapshot_id,batch_id));
CREATE FUNCTION immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'History revisions are append-only'; END $$;
CREATE TRIGGER history_record_immutable BEFORE UPDATE OR DELETE ON history_record FOR EACH ROW EXECUTE FUNCTION immutable_history();
