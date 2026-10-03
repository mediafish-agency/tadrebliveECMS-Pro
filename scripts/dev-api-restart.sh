#!/usr/bin/env bash
# Rebuild and restart the local dev API (port from apps/api/.env, default 3300). Logs: apps/api/.data/api.log
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
PORT=$(grep -E '^PORT=' apps/api/.env | cut -d= -f2); PORT=${PORT:-3300}
npm run build:shared >/dev/null
(cd apps/api && rm -rf dist && npx tsc -p tsconfig.build.json)
fuser -k "$PORT/tcp" >/dev/null 2>&1 || true; sleep 1
mkdir -p apps/api/.data
(cd apps/api && nohup node --env-file=.env dist/main.js > .data/api.log 2>&1 &)
for i in $(seq 1 20); do curl -fs "http://127.0.0.1:$PORT/api/public/health" >/dev/null 2>&1 && { echo "api up on $PORT"; exit 0; }; sleep 0.5; done
echo "api failed to start"; tail -30 apps/api/.data/api.log; exit 1
