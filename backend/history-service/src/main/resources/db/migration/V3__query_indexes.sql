CREATE INDEX outbox_ready ON outbox(sequence) WHERE published_at IS NULL;
CREATE INDEX accepted_batch_project ON accepted_batch(project_id,batch_id);
CREATE INDEX history_record_batch ON history_record(batch_id);
CREATE INDEX quarantine_project ON quarantine(project_id,id DESC);
CREATE INDEX read_snapshot_expiry ON read_snapshot(expires_at);
