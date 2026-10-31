#!/bin/sh
# Prepares local development state once and never overwrites it.
# The Compose `init` service runs this before the backend starts; the Linux package CI runs the
# git-fixture mode on the host.
#   init-local.sh secrets DIR [OWNER]      service key and initial administrator password
#   init-local.sh git-fixture DIR [OWNER]  sample Git repository for the GIT collector
set -eu
mode=${1:?mode}
dir=${2:?directory}
owner=${3:-}

case "$mode" in
secrets)
    umask 077
    mkdir -p "$dir"
    for name in service-key admin-password; do
        [ -e "$dir/$name" ] && continue
        # Write to a temporary name first so an interrupted run never leaves a partial secret.
        head -c 32 /dev/urandom | base64 | tr -d '\n' > "$dir/.$name.tmp"
        mv "$dir/.$name.tmp" "$dir/$name"
    done
    if [ -n "$owner" ]; then chown "$owner" "$dir/service-key" "$dir/admin-password"; fi
    chmod 400 "$dir/service-key" "$dir/admin-password"
    # The password itself is never printed.
    echo 'Secrets ready. Initial administrator: WC_BOOTSTRAP_ADMIN_USER (default bheejun).'
    ;;
git-fixture)
    if [ ! -d "$dir/.git" ]; then
        mkdir -p "$dir"
        git() { command git -c safe.directory='*' -c user.name=Fixture -c user.email=fixture@example.invalid -C "$dir" "$@"; }
        git init -q -b main
        echo 'Payment service: initial version' > "$dir/payment.txt"
        git add payment.txt
        git commit -q -m 'Initialize payment service fixture'
        echo 'Retry failed payments with a correlation id.' >> "$dir/payment.txt"
        git add payment.txt
        git commit -q -m 'Add payment retry correlation'
    fi
    if [ -n "$owner" ]; then chown -R "$owner" "$dir"; fi
    echo "Git fixture ready: $dir"
    ;;
*)
    echo "Unknown mode: $mode" >&2
    exit 2
    ;;
esac
