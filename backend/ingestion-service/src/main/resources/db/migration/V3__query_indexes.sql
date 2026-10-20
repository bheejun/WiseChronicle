CREATE INDEX outbox_ready ON outbox(sequence) WHERE published_at IS NULL;
CREATE INDEX collection_event_project ON collection_event(project_id,sequence);
CREATE INDEX collection_job_project ON collection_job(project_id,created_at DESC);
CREATE INDEX raw_batch_job ON raw_batch(job_id);
