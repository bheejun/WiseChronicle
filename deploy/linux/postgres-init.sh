#!/usr/bin/env bash
set -euo pipefail
# Runs only on a new PostgreSQL volume. Passwords never appear in command arguments.
for role in wc_control wc_ingestion wc_history wc_mapping; do
    export WC_ROLE_PASSWORD
    WC_ROLE_PASSWORD="$(cat "/run/secrets/${role}-password")"
    psql -q -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres --set="role=$role" <<'SQL'
\getenv role_password WC_ROLE_PASSWORD
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role', :'role_password') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'role', :'role') \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', :'role') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'role', :'role') \gexec
SQL
    unset WC_ROLE_PASSWORD
done
