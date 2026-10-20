CREATE INDEX outbox_ready ON outbox(sequence) WHERE published_at IS NULL;
