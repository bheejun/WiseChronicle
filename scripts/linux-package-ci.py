#!/usr/bin/env python3
"""Synthetic fixtures and Kafka assertions for the isolated Linux CI installation only."""
import argparse
import importlib.util
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("wc_install", ROOT / "deploy/linux/manage.py")
wc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wc)

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("mode", choices=["fixture", "kafka-seed", "kafka-verify"])
parser.add_argument("--state-dir", required=True)
args = parser.parse_args()
installation = wc.Installation(args.state_dir)
installation.load()
if not installation.config["WC_PROJECT_NAME"].startswith("wc-ci-"):
    raise ValueError("Test helpers only accept wc-ci-* installations.")
installation.assert_owned()

def kafka(command, *arguments, stdin=None):
    return installation.dc("exec", "-T", "-e", "KAFKA_HEAP_OPTS=-Xms32m -Xmx128m", "kafka", "/opt/kafka/bin/" + command + ".sh", *arguments, stdin=stdin).stdout.decode()

if args.mode == "fixture":
    # This never runs in the delivered installation package.
    sql = r"""
CREATE ROLE wc_reader LOGIN PASSWORD 'local-reader';
CREATE DATABASE wc_fixture;
REVOKE CONNECT ON DATABASE wc_fixture FROM PUBLIC;
GRANT CONNECT ON DATABASE wc_fixture TO wc_reader;
\connect wc_fixture
CREATE TABLE orders(id text PRIMARY KEY,status text NOT NULL,amount numeric(12,2),created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL);
INSERT INTO orders VALUES
('O-123','PAID',12500,'2026-10-20T10:00:00+09:00','2026-10-20T10:05:00+09:00'),
('O-124','PENDING',28000,'2026-10-20T10:07:00+09:00','2026-10-20T10:07:00+09:00');
GRANT USAGE ON SCHEMA public TO wc_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO wc_reader;
"""
    import tempfile
    with tempfile.TemporaryFile() as handle:
        handle.write(sql.encode()); handle.seek(0)
        installation.dc("exec", "-T", "postgres", "psql", "-q", "-U", "postgres", "-v", "ON_ERROR_STOP=1", stdin=handle)
    installation.config["WC_COLLECTOR_TYPES"] = "LOG_FILE,CSV,POSTGRESQL,GIT,API"
    installation.config["WC_SOURCE_DB_URL"] = "jdbc:postgresql://postgres:5432/wc_fixture"
    installation.config["WC_SOURCE_DB_USER"] = "wc_reader"
    installation.config["WC_GIT_PATH"] = str(ROOT / "fixtures/git")
    wc.write_private(installation.state / "secrets/source-db-password", "local-reader", 0o644)
    installation.save()
elif args.mode == "kafka-seed":
    import tempfile
    kafka("kafka-topics", "--bootstrap-server", "kafka:9092", "--create", "--topic", "wc.package.probe", "--partitions", "1", "--replication-factor", "1")
    with tempfile.TemporaryFile() as handle:
        handle.write(b"keep-this-after-restore\n"); handle.seek(0)
        kafka("kafka-console-producer", "--bootstrap-server", "kafka:9092", "--topic", "wc.package.probe", "--producer-property", "acks=all", stdin=handle)
    output = kafka("kafka-console-consumer", "--bootstrap-server", "kafka:9092", "--topic", "wc.package.probe", "--group", "wc.package.consumer", "--from-beginning", "--max-messages", "1", "--timeout-ms", "15000")
    assert "keep-this-after-restore" in output
else:
    # Read without the persisted group so its saved offset is not changed by verification.
    output = kafka("kafka-console-consumer", "--bootstrap-server", "kafka:9092", "--topic", "wc.package.probe", "--partition", "0", "--offset", "0", "--max-messages", "1", "--timeout-ms", "15000")
    assert "keep-this-after-restore" in output
    groups = kafka("kafka-consumer-groups", "--bootstrap-server", "kafka:9092", "--describe", "--group", "wc.package.consumer")
    rows = [line.split() for line in groups.splitlines() if line.strip().startswith("wc.package.consumer")]
    assert any(row[1:4] == ["wc.package.probe", "0", "1"] for row in rows), "Committed Kafka offset was lost"
print("PASS isolated Linux package " + args.mode)
