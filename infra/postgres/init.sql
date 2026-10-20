CREATE ROLE wc_control LOGIN PASSWORD 'local-control';
CREATE ROLE wc_ingestion LOGIN PASSWORD 'local-ingestion';
CREATE ROLE wc_history LOGIN PASSWORD 'local-history';
CREATE ROLE wc_reader LOGIN PASSWORD 'local-reader';
CREATE DATABASE wc_control OWNER wc_control;
CREATE DATABASE wc_ingestion OWNER wc_ingestion;
CREATE DATABASE wc_history OWNER wc_history;
CREATE DATABASE wc_fixture;
CREATE ROLE wc_mapping LOGIN PASSWORD 'local-mapping';
CREATE DATABASE wc_mapping OWNER wc_mapping;
REVOKE CONNECT ON DATABASE wc_mapping FROM PUBLIC;
GRANT CONNECT ON DATABASE wc_mapping TO wc_mapping;
REVOKE CONNECT ON DATABASE wc_control FROM PUBLIC;
REVOKE CONNECT ON DATABASE wc_ingestion FROM PUBLIC;
REVOKE CONNECT ON DATABASE wc_history FROM PUBLIC;
REVOKE CONNECT ON DATABASE wc_fixture FROM PUBLIC;
GRANT CONNECT ON DATABASE wc_control TO wc_control;
GRANT CONNECT ON DATABASE wc_ingestion TO wc_ingestion;
GRANT CONNECT ON DATABASE wc_history TO wc_history;
GRANT CONNECT ON DATABASE wc_fixture TO wc_reader;
\connect wc_fixture
CREATE TABLE orders(id text PRIMARY KEY,status text NOT NULL,amount numeric(12,2),created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL);
INSERT INTO orders VALUES
('O-123','PAID',12500,'2026-10-20T10:00:00+09:00','2026-10-20T10:05:00+09:00'),
('O-124','PENDING',28000,'2026-10-20T10:07:00+09:00','2026-10-20T10:07:00+09:00');
GRANT USAGE ON SCHEMA public TO wc_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO wc_reader;
