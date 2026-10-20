CREATE TABLE outbox (
    sequence bigserial PRIMARY KEY,
    message_id text NOT NULL UNIQUE,
    topic text NOT NULL,
    stream_key text NOT NULL,
    body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    retry_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX outbox_pending ON outbox(topic,stream_key,sequence) WHERE published_at IS NULL;
CREATE TABLE inbox (
    consumer text NOT NULL,
    message_id text NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(consumer,message_id)
);
