#!/bin/sh
# Cold backup of the Compose development volumes, and an isolated restore check.
#   backup.sh create DIR   stop writers, record row counts, archive every volume, restart
#   backup.sh verify DIR   check checksums, restore PostgreSQL into a scratch volume, compare row counts
# Backups contain the service key and administrator password; keep them access-controlled.
set -eu
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
project=${COMPOSE_PROJECT_NAME:-wisechronicle}
image=postgres:18
volumes='postgres-data kafka-data raw-data secrets git-fixture'
databases='wc_control wc_ingestion wc_history wc_mapping wc_fixture'
compose() { docker compose --profile apps "$@"; }
# Docker Desktop on Windows needs a native path for bind mounts; Git Bash provides pwd -W.
absolute() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
# Prints "database<TAB>table<TAB>rows" for every public table, using the psql given as arguments.
counts() {
    for db in $databases; do
        "$@" -d "$db" -AtF "$(printf '\t')" -c "SELECT '$db', tablename, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', tablename), false, true, '')))[1]::text FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
    done
}
in_backup() { docker run --rm --mount "type=bind,src=$(absolute "$dir"),dst=/backup" -w /backup "$@"; }

mode=${1:?create or verify}
dir=${2:?backup directory}
case "$mode" in
create)
    if [ -e "$dir" ] && [ -n "$(ls -A "$dir")" ]; then echo "Use a new, empty backup directory: $dir" >&2; exit 1; fi
    mkdir -p "$dir"
    chmod 700 "$dir"
    trap 'compose up -d --wait --wait-timeout 300' EXIT
    compose stop init control ingestion collector-files collector-db history normalizer mapping web
    counts compose exec -T postgres psql -U postgres > "$dir/row-counts.tsv"
    compose stop postgres kafka
    for volume in $volumes; do
        in_backup --mount "type=volume,src=${project}_$volume,dst=/volume,readonly" "$image" tar -czpf "$volume.tar.gz" -C /volume .
    done
    in_backup "$image" sh -c 'sha256sum *.tar.gz row-counts.tsv > SHA256SUMS'
    echo "Backup complete: $dir"
    ;;
verify)
    in_backup "$image" sha256sum -c --quiet SHA256SUMS
    scratch="wc-restore-verify-$(date +%s)-$$"
    trap 'docker rm -f "$scratch" > /dev/null 2>&1; docker volume rm "$scratch" > /dev/null 2>&1' EXIT
    docker volume create "$scratch" > /dev/null
    in_backup --mount "type=volume,src=$scratch,dst=/restore" "$image" tar -xzpf postgres-data.tar.gz -C /restore
    docker run -d --name "$scratch" --network none --mount "type=volume,src=$scratch,dst=/var/lib/postgresql" "$image" > /dev/null
    tries=0
    until docker exec "$scratch" pg_isready -U postgres -q; do
        tries=$((tries + 1)); [ "$tries" -lt 60 ] || { echo 'Restored PostgreSQL did not start' >&2; exit 1; }
        sleep 1
    done
    counts docker exec "$scratch" psql -U postgres | diff "$dir/row-counts.tsv" - ||
        { echo 'Restored row counts differ from the backup' >&2; exit 1; }
    echo "PASS $(wc -l < "$dir/row-counts.tsv" | tr -d ' ') table counts and $(wc -l < "$dir/SHA256SUMS" | tr -d ' ') checksums"
    ;;
*) echo "Unknown mode: $mode" >&2; exit 2 ;;
esac
