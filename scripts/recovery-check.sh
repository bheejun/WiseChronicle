#!/bin/sh
# Run after scripts/smoke.mjs. Stops the history consumers, ingests while they are offline, then
# checks that the restarted consumers apply the Kafka backlog.
set -eu
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
compose() { docker compose --profile apps "$@"; }
: "${WC_TEST_PASSWORD:=$(compose exec -T control sh -c 'cat /run/secrets/admin-password')}"
export WC_TEST_PASSWORD

compose stop history normalizer
trap 'compose up -d --wait --wait-timeout 300 history normalizer' EXIT
node scripts/recovery.mjs enqueue
compose up -d --wait --wait-timeout 300 history normalizer
trap - EXIT
node scripts/recovery.mjs verify
