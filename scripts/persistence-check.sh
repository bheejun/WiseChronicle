#!/bin/sh
# Run after scripts/auth-smoke.mjs. Recreates every container while keeping the named volumes and
# checks that application data, an active session and Kafka messages/offsets survive.
set -eu
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
compose() { docker compose --profile apps "$@"; }
kafka() {
    tool=$1; shift
    compose exec -T -e KAFKA_HEAP_OPTS='-Xms32m -Xmx128m' kafka "/opt/kafka/bin/$tool.sh" --bootstrap-server localhost:29092 "$@"
}
: "${WC_TEST_PASSWORD:=$(compose exec -T control sh -c 'cat /run/secrets/admin-password')}"
export WC_TEST_PASSWORD
mkdir -p .local/secrets
chmod 700 .local/secrets

topic="wc.persistence.probe.$(date +%s)"
marker="keep-after-restart-$topic"
node scripts/persistence-check.mjs seed
kafka kafka-topics --create --topic "$topic" --partitions 1 --replication-factor 1 > /dev/null
echo "$marker" | kafka kafka-console-producer --topic "$topic" --producer-property acks=all
kafka kafka-console-consumer --topic "$topic" --group "$topic" --from-beginning --max-messages 1 --timeout-ms 15000 | grep -q "$marker"

compose down
compose up -d --wait --wait-timeout 300

# Read without the group so verification does not move its committed offset.
kafka kafka-console-consumer --topic "$topic" --partition 0 --offset 0 --max-messages 1 --timeout-ms 15000 | grep -q "$marker" ||
    { echo 'Kafka message was lost' >&2; exit 1; }
kafka kafka-consumer-groups --describe --group "$topic" | awk -v t="$topic" '$2 == t && $3 == 0 && $4 == 1 { found = 1 } END { exit !found }' ||
    { echo 'Committed Kafka offset was lost' >&2; exit 1; }
node scripts/persistence-check.mjs verify
echo 'PASS Kafka messages and committed offsets survived recreating all containers'
