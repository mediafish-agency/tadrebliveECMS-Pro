#!/usr/bin/env bash
# Deploy .deploy/ to the app VPS: rsync → migrate all DBs → switch symlink → restart → health check (auto-rollback).
# Usage: scripts/deploy.sh [--skip-build]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:-root@162.243.84.124}
TS=$(date +%Y%m%d%H%M%S); REL=/srv/ecms/releases/$TS
SSH=(ssh -o BatchMode=yes "$HOST")

[[ "${1:-}" == "--skip-build" ]] || bash scripts/release.sh
[[ -f .deploy/VERSION ]] || { echo "no .deploy/ — run scripts/release.sh"; exit 1; }

echo "→ upload $(head -n1 .deploy/VERSION) [$(sed -n 's/^markers=//p' .deploy/VERSION)] to $REL"
rsync -az --delete .deploy/ "$HOST:$REL/"
"${SSH[@]}" "chown -R root:root $REL && chmod -R a+rX,go-w $REL"

echo "→ migrate platform + all centers"
"${SSH[@]}" "cd $REL/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/migrate.js --all"

echo "→ switch + restart"
"${SSH[@]}" bash -s -- "$REL" <<'REMOTE'
set -e
REL=$1; PREV=$(readlink -f /srv/ecms/current || true)
ln -sfn "$REL" /srv/ecms/current
systemctl restart ecms-api
for i in $(seq 1 30); do
  if curl -fs http://127.0.0.1:3000/api/public/health >/dev/null 2>&1; then
    ls -1dt /srv/ecms/releases/2* 2>/dev/null | tail -n +6 | xargs -r rm -rf
    echo "healthy: $(head -n1 "$REL/VERSION")"; exit 0
  fi
  sleep 1
done
echo "UNHEALTHY → rollback to $PREV"; journalctl -u ecms-api -n 40 --no-pager || true
if [ -n "$PREV" ] && [ -d "$PREV/api" ]; then ln -sfn "$PREV" /srv/ecms/current && systemctl restart ecms-api; fi
exit 1
REMOTE
echo "✓ deployed"
