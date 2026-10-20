-- Add the mapping service to an existing local cluster without replaying init.sql.
SELECT 'CREATE ROLE wc_mapping LOGIN PASSWORD ''local-mapping'''
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='wc_mapping') \gexec
SELECT 'CREATE DATABASE wc_mapping OWNER wc_mapping'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='wc_mapping') \gexec
REVOKE CONNECT ON DATABASE wc_mapping FROM PUBLIC;
GRANT CONNECT ON DATABASE wc_mapping TO wc_mapping;
