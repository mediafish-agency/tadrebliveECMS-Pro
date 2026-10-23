#!/usr/bin/env bash
# The showcase stack (docs/SHOWCASE.md, docs/PHASE7-PLAN.md §D): an ISOLATED copy of production's shape on this
# worktree's own ports and databases, with every outside party faked, for the screenshot and clip pipeline. Dev only:
# nothing here ships.
#
#   front door  http://ecms.localhost:4490 and http://alnour.ecms.localhost:4490 (deploy/local-caddy, center_site); the
#               console on its own host http://admin.ecms.localhost:4490 (the API's CONSOLE_HOST, production's shape)
#   API         127.0.0.1:3390  NODE_ENV=development, DEV_ALLOW_RESERVED_SLUGS=alnour (the console may provision the
#                               reserved example slug), OTP_DELIVERY=log, the links it builds carry the door's port,
#                               MOBILE_DEV_ORIGINS=http://localhost:4492 (the app's web build for its screenshots)
#   ecms-site   127.0.0.1:3490  production mode (Caddy serves its assets)
#   fake Odoo   127.0.0.1:3590  billing on in the PRODUCTION environment (the screens show no «البيئة التجريبية»), signed
#                               callbacks to the API, the keys stored by the CLI
#   fake Meta   127.0.0.1:3690  the WhatsApp Cloud API (apps/api/test/fakes/fake-meta-graph.ts), the API's WA_GRAPH_URL
#   fake LMS    127.0.0.1:3691  the LMS developer API (apps/api/test/lms/fake-lms-server.ts), the API's LMS_API_URL
#   learning    127.0.0.1:3692  «التعلّم»'s bucket (apps/api/test/fakes/fake-s3.ts, the API's LEARN_S3_*), its CDN on 3693
#   bucket                      behind a CORS front on 3694 (LEARN_CDN_BASE: the player fetches the segments cross-origin,
#                               as from the real CDN); the door carries the learning CSP with both origins
#   transcode   (on demand)     the REAL worker (apps/transcode/dist/main.js, `worker-start` / `worker-stop`) with a fixed
#                               development token, on the console host
#   databases   ecms_platform_showcase + the centers it provisions, named ecms_t_sc_<…> (TENANT_DB_PREFIX), so a drop
#               can never touch another stack's centers (SHOWCASE_DB / SHOWCASE_TENANT_PREFIX: another pair, both ecms_…)
#
# Every port moves with its SHOWCASE_*_PORT (API, SITE, ODOO, DOOR, META, LMS, APP, S3, CDN, CDN_FRONT): a second stack
# beside another worktree's (e2e/showcase/lib/world.ts reads the same variables).
#
# Usage: scripts/showcase/stack.sh up [--fresh] | down | status | drop | env | worker-start | worker-stop
#   up        write the stack's env file when missing, create + migrate the platform DB when missing (--fresh: drop it
#             and its centers first), start the fakes, store the fake Odoo's keys, start the API, ecms-site and the door
#             (each kept when its port already answers)
#   down      stop what `up` started (its pid files only; never a pattern kill)
#   status    what answers
#   drop      down, then drop the platform DB and every center DB it provisioned
#   env       the settings (no secrets) as KEY=value lines, for the seed and the Playwright config
#   worker-start / worker-stop  the transcode worker (the seed runs it until its videos are ready, then stops it)
# Needs the builds: npm run build:shared && npm run build:api && npm run build:site, and a production web build with
# the Taiga icons (npm run build -w @ecms/web -- --configuration production). The pinned Caddy in .tmp/caddy-bin/
# (docs/OPS.md §4.6) or CADDY_BIN.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
CMD=${1:-}; FRESH=${2:-}
STATE=$ROOT/.tmp/showcase/stack
mkdir -p "$STATE"

API_PORT=${SHOWCASE_API_PORT:-3390}
SITE_PORT=${SHOWCASE_SITE_PORT:-3490}
ODOO_PORT=${SHOWCASE_ODOO_PORT:-3590}
DOOR_PORT=${SHOWCASE_DOOR_PORT:-4490}
META_PORT=${SHOWCASE_META_PORT:-3690}
LMS_PORT=${SHOWCASE_LMS_PORT:-3691}
S3_PORT=${SHOWCASE_S3_PORT:-3692}
CDN_PORT=${SHOWCASE_CDN_PORT:-3693}
CDN_FRONT_PORT=${SHOWCASE_CDN_FRONT_PORT:-3694}
# the «ECMS Pro» app's web build for its store screenshots (e2e/showcase/app-shots.spec.ts serves it there): an origin
# the API allows outside production (MOBILE_DEV_ORIGINS; the CORS rule still needs the center listed in `apps.mobile`)
APP_PORT=${SHOWCASE_APP_PORT:-4492}
DB=${SHOWCASE_DB:-ecms_platform_showcase}
PREFIX=${SHOWCASE_TENANT_PREFIX:-ecms_t_sc_}
[[ $DB =~ ^ecms_[a-z0-9_]+$ && $DB != ecms_platform && $PREFIX =~ ^ecms_[a-z0-9_]+_$ && $PREFIX != ecms_t_ ]] \
  || { echo "SHOWCASE_DB / SHOWCASE_TENANT_PREFIX: this stack's own ecms_… names (got $DB / $PREFIX)"; exit 2; }
EMAIL=admin@showcase.local
PASSWORD='Showcase#Owner2026'
SLUG=${SHOWCASE_SLUG:-alnour}
INSTANCE=showcase
# the fake Odoo's rule: any pk_ecms_<32 hex> and any secret but `wrong-secret`; the callback secret is shared with the
# fake through its /__env control endpoint (never a real secret)
ODOO_PUBLIC_KEY=pk_ecms_5c0a5e0000000000000000000000d7d7
ODOO_CB_SECRET=showcase-callback-secret
ODOO_URL="http://127.0.0.1:$ODOO_PORT/ecms/api/v1"
FILES=$STATE/files
ENV_FILE=$STATE/api.env
SITE_ENV_FILE=$STATE/site.env
WORKER_ENV_FILE=$STATE/transcode.env
# the transcode worker's token: a fixed DEVELOPMENT value, 32 bytes in base64url as the worker wants it (base64url of
# sha256("ecms-showcase-worker"); the API keeps its sha256 only)
WORKER_TOKEN=$(printf 'ecms-showcase-worker' | sha256sum | cut -d' ' -f1 | xxd -r -p | base64 | tr '+/' '-_' | tr -d '=')
LEARN_BUCKET=ecms-learn

PSQL=(docker compose -f "$ROOT/docker-compose.yml" exec -T db psql -v ON_ERROR_STOP=1 -q -U ecms_app)

answers() { curl -fsS -o /dev/null --max-time 2 "$@" 2>/dev/null; }
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# The API's settings: fixed DEVELOPMENT values (never a real secret; fixed so that a rerun builds the same data). The
# key below is base64 of sha256("ecms-showcase-dev"), the DB password the local docker's (deploy/local-init.sql).
write_env() {
  local key
  key=$(printf 'ecms-showcase-dev' | sha256sum | cut -d' ' -f1 | xxd -r -p | base64)
  cat >"$ENV_FILE" <<ENV
NODE_ENV=development
PORT=$API_PORT
BIND=127.0.0.1
PLATFORM_HOST=ecms.localhost
CONSOLE_HOST=admin.ecms.localhost
TENANT_BASE_DOMAIN=ecms.localhost
PUBLIC_IP=127.0.0.1
DEV_WEB_PORT=$DOOR_PORT
DB_HOST=localhost
DB_PORT=5433
DB_USER=ecms_app
DB_PASSWORD=ecms_dev_pw
DB_SSL=disable
PLATFORM_DB=$DB
TENANT_DB_PREFIX=$PREFIX
JWT_SECRET=showcase-dev-jwt-secret-not-a-secret-0123456789abcdef
TENANT_POOL_MAX=3
TENANT_POOLS_MAX=30
DATA_DIR=$STATE/data
IMPORT_DIR=$STATE/data/imports
ECMS_SECRET_KEY=$key
SITE_PORT=$SITE_PORT
FILES_DIR=$FILES
LMS_API_URL=http://127.0.0.1:$LMS_PORT/lms/api/developer
LMS_OFF_GRACE_SEC=0
LMS_SWEEP_MS=2000
WA_GRAPH_URL=http://127.0.0.1:$META_PORT
ODOO_API_URL=$ODOO_URL
ODOO_ENV=production
ECMS_INSTANCE_ID=$INSTANCE
OTP_DELIVERY=log
DEV_ALLOW_RESERVED_SLUGS=$SLUG
MOBILE_DEV_ORIGINS=http://localhost:$APP_PORT
LEARN_S3_ENDPOINT=http://127.0.0.1:$S3_PORT
LEARN_S3_REGION=fra1
LEARN_S3_BUCKET=$LEARN_BUCKET
LEARN_S3_KEY=FAKEKEY00000000000000
LEARN_S3_SECRET=fakesecret0000000000000000000000000000000
LEARN_CDN_BASE=http://127.0.0.1:$CDN_FRONT_PORT
LEARN_WORKER_TOKEN_SHA256=$(printf '%s' "$WORKER_TOKEN" | sha256sum | cut -d' ' -f1)
ENV
  # the worker's own settings (docs/OPS.md §16): the console host, the bucket; this machine's load and CPU pressure out
  # of reach (the machine is shared: apps/transcode/test/e2e/local-stack.sh does the same), no unit to pause for
  cat >"$WORKER_ENV_FILE" <<ENV
ECMS_API_URL=http://admin.ecms.localhost:$API_PORT
WORKER_ID=showcase1
WORKER_TOKEN=$WORKER_TOKEN
LEARN_S3_ENDPOINT=http://127.0.0.1:$S3_PORT
TRANSCODE_WORK_DIR=$STATE/transcode/work
TRANSCODE_RUN_DIR=$STATE/transcode/run
TRANSCODE_FLAG_DIR=$STATE/transcode/flags
FFMPEG_BIN=$(command -v ffmpeg)
FFPROBE_BIN=$(command -v ffprobe)
TRANSCODE_PAUSE_UNITS=
TRANSCODE_THREADS=2
TRANSCODE_DAY_DUTY=1
TRANSCODE_MIN_FREE_DISK_GB=1
TRANSCODE_LOAD_PAUSE=64
TRANSCODE_LOAD_RESUME=63
TRANSCODE_CPU_PSI_PAUSE=100
TRANSCODE_CPU_PSI_RESUME=99
TRANSCODE_MEM_PSI_PAUSE=100
TRANSCODE_MEM_PSI_RESUME=99
TRANSCODE_MEM_AVAIL_PAUSE_MB=64
TRANSCODE_MEM_AVAIL_RESUME_MB=96
ENV
}

# ecms-site runs in production mode, which refuses the dev-only keys and plain-http outside parties: its own copy of the
# settings without them (it calls none of those parties)
write_site_env() {
  grep -vE '^(NODE_ENV|LMS_API_URL|ODOO_API_URL|ODOO_ENV|WA_GRAPH_URL|DEV_ALLOW_RESERVED_SLUGS|OTP_DELIVERY|MOBILE_DEV_ORIGINS|LEARN_[A-Z0-9_]+)=' "$ENV_FILE" >"$SITE_ENV_FILE"
  printf 'NODE_ENV=production\nOTP_DELIVERY=off\nLMS_API_URL=https://lms.invalid/lms/api/developer\n' >>"$SITE_ENV_FILE"
}

# node with the stack's env file, from apps/api (the CLIs and the servers resolve their paths from there)
napi() { (cd "$ROOT/apps/api" && node --env-file="$ENV_FILE" "$@"); }

# start <name> <port> <dir> <cmd…>: background process with its pid file and log; waits for the port
start() {
  local name=$1 port=$2 dir=$3; shift 3
  if port_open "$port"; then echo "$name: port $port already answers (kept)"; return 0; fi
  (cd "$dir" && exec nohup "$@" </dev/null >"$STATE/$name.log" 2>&1) &
  echo $! >"$STATE/$name.pid"
  for _ in $(seq 1 240); do
    port_open "$port" && { echo "$name: up on $port (log $STATE/$name.log)"; return 0; }
    kill -0 "$(cat "$STATE/$name.pid")" 2>/dev/null || break
    sleep 0.25
  done
  echo "$name did not start:"; tail -20 "$STATE/$name.log"; exit 1
}

stop() {
  local name=$1
  if [[ -f $STATE/$name.pid ]] && kill -0 "$(cat "$STATE/$name.pid")" 2>/dev/null; then kill "$(cat "$STATE/$name.pid")"; echo "$name: stopped"; fi
  rm -f "$STATE/$name.pid"
}

db_exists() { "${PSQL[@]}" -d postgres -Atc "select 1 from pg_database where datname='$DB'" | grep -q 1; }

drop_db() {
  if db_exists; then
    local centers
    centers=$("${PSQL[@]}" -d "$DB" -Atc "select db_name from tenants" 2>/dev/null || true)
    for c in $centers; do
      [[ $c == "$PREFIX"* ]] && "${PSQL[@]}" -d postgres -c "drop database if exists \"$c\" with (force)" && echo "dropped $c"
    done
    "${PSQL[@]}" -d postgres -c "drop database if exists \"$DB\" with (force)"; echo "dropped $DB"
  fi
  # a center DB left behind by an interrupted provisioning (no tenants row yet): only this stack's prefix
  for c in $("${PSQL[@]}" -d postgres -Atc "select datname from pg_database where datname like '${PREFIX//_/\\_}%'"); do
    "${PSQL[@]}" -d postgres -c "drop database if exists \"$c\" with (force)" && echo "dropped $c"
  done
  rm -rf "$FILES" "$STATE/data"
}

create_db() {
  "${PSQL[@]}" -d postgres -c "create database \"$DB\" template template0 encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8'"
  napi dist/cli/migrate.js --platform | tail -2
  napi dist/cli/platform-admin.js create --email "$EMAIL" --name "مالك المنصة" --password "$PASSWORD" | head -1
}

case "$CMD" in
  env)
    printf 'SHOWCASE_PLATFORM_DB=%s\nSHOWCASE_TENANT_PREFIX=%s\nSHOWCASE_API=http://127.0.0.1:%s\nSHOWCASE_SITE=http://127.0.0.1:%s\nSHOWCASE_ODOO=http://127.0.0.1:%s\nSHOWCASE_META=http://127.0.0.1:%s\nSHOWCASE_LMS=http://127.0.0.1:%s\nSHOWCASE_S3=http://127.0.0.1:%s\nSHOWCASE_CDN=http://127.0.0.1:%s\nSHOWCASE_DOOR=http://ecms.localhost:%s\nSHOWCASE_CENTER=http://%s.ecms.localhost:%s\nSHOWCASE_SLUG=%s\nSHOWCASE_PLATFORM_EMAIL=%s\n' \
      "$DB" "$PREFIX" "$API_PORT" "$SITE_PORT" "$ODOO_PORT" "$META_PORT" "$LMS_PORT" "$S3_PORT" "$CDN_FRONT_PORT" "$DOOR_PORT" "$SLUG" "$DOOR_PORT" "$SLUG" "$EMAIL" ;;
  up)
    [[ -f $ROOT/apps/api/dist/main.js && -f $ROOT/apps/api/dist/site/main.js ]] || { echo "build the API first: npm run build:shared && npm run build:api && npm run build:site"; exit 1; }
    [[ -f $ROOT/apps/web/dist/web/browser/assets/taiga-ui/icons/check.svg ]] \
      || { echo "no production web build with the Taiga icons: npm run build -w @ecms/web -- --configuration production"; exit 1; }
    write_env
    if [[ $FRESH == --fresh ]]; then bash "$0" down; drop_db; fi
    db_exists || create_db
    mkdir -p "$FILES" "$STATE/data/imports"
    start fake-meta "$META_PORT" "$ROOT" node apps/api/test/fakes/fake-meta-graph.ts --port "$META_PORT"
    start fake-lms "$LMS_PORT" "$ROOT" node apps/api/test/lms/fake-lms-server.ts --port "$LMS_PORT"
    start fake-odoo "$ODOO_PORT" "$ROOT" node apps/api/test/fakes/fake-odoo-server.ts --port "$ODOO_PORT"
    # «التعلّم»'s bucket and CDN (the fake keeps its bucket name in memory: set every time), the CDN's CORS front
    start fake-s3 "$S3_PORT" "$ROOT" node apps/api/test/fakes/fake-s3.ts --port "$S3_PORT" --cdn-port "$CDN_PORT"
    curl -fsS -o /dev/null -X POST -H 'content-type: application/json' "http://127.0.0.1:$S3_PORT/__env" -d "{\"bucket\":\"$LEARN_BUCKET\"}"
    start cdn-front "$CDN_FRONT_PORT" "$ROOT" node scripts/showcase/lib/cors-front.mjs --port "$CDN_FRONT_PORT" --upstream "http://127.0.0.1:$CDN_PORT"
    # the fake keeps its settings in memory: point its callbacks at the API every time
    curl -fsS -o /dev/null -X POST -H 'content-type: application/json' "http://127.0.0.1:$ODOO_PORT/__env" \
      -d "{\"callbackUrl\":\"http://127.0.0.1:$API_PORT/api/public/billing/odoo-events\",\"callbackSecret\":\"$ODOO_CB_SECRET\"}"
    printf '%s\nSecret: showcase-fake-odoo-secret\nCallback secret: %s\n' "$ODOO_PUBLIC_KEY" "$ODOO_CB_SECRET" \
      | napi dist/cli/odoo-credentials.js --stdin | grep -E '^(public key|environment|connection test|saved)' || true
    start api "$API_PORT" "$ROOT/apps/api" node --env-file="$ENV_FILE" dist/main.js
    write_site_env
    start site "$SITE_PORT" "$ROOT/apps/api" env WEB_DIST_DIR="$ROOT/apps/web/dist/web/browser" node --env-file="$SITE_ENV_FILE" dist/site/main.js
    if port_open "$DOOR_PORT"; then echo "door: port $DOOR_PORT already answers (kept)"; else
      CADDY_BIN=${CADDY_BIN:-$ROOT/.tmp/caddy-bin/caddy} ECMS_DOOR_PORT=$DOOR_PORT ECMS_DOOR_STATE=$STATE/door ECMS_API=127.0.0.1:$API_PORT \
        ECMS_SITE=127.0.0.1:$SITE_PORT ECMS_FILES=$FILES ECMS_CENTER=center_site ECMS_LEARNING=on ECMS_LEARN_S3_ORIGIN=http://127.0.0.1:$S3_PORT \
        ECMS_LEARN_CDN_ORIGIN=http://127.0.0.1:$CDN_FRONT_PORT bash "$ROOT/deploy/local-caddy/run.sh" --background
    fi
    bash "$0" status ;;
  down)
    if [[ -f $STATE/door/caddy.pid ]]; then ECMS_DOOR_STATE=$STATE/door bash "$ROOT/deploy/local-caddy/run.sh" --stop; fi
    stop worker; stop site; stop api; stop cdn-front; stop fake-s3; stop fake-odoo; stop fake-lms; stop fake-meta ;;
  worker-start)
    [[ -f $ROOT/apps/transcode/dist/main.js ]] || { echo "build the worker first: npx tsc -p apps/transcode/tsconfig.build.json"; exit 1; }
    [[ -f $WORKER_ENV_FILE ]] || { echo "no worker env: stack.sh up first"; exit 1; }
    if [[ -f $STATE/worker.pid ]] && kill -0 "$(cat "$STATE/worker.pid")" 2>/dev/null; then echo "worker: running (kept)"; exit 0; fi
    mkdir -p "$STATE/transcode/work" "$STATE/transcode/run" "$STATE/transcode/flags"; chmod 700 "$STATE/transcode/work"; chmod 555 "$STATE/transcode/flags"
    (cd "$ROOT/apps/transcode" && exec nohup node --env-file="$WORKER_ENV_FILE" dist/main.js </dev/null >>"$STATE/worker.log" 2>&1) &
    echo $! >"$STATE/worker.pid"; sleep 1
    kill -0 "$(cat "$STATE/worker.pid")" 2>/dev/null && echo "worker: started (log $STATE/worker.log)" || { echo "worker did not start:"; tail -20 "$STATE/worker.log"; exit 1; } ;;
  worker-stop)
    stop worker ;;
  drop)
    bash "$0" down; drop_db ;;
  status)
    ok=0
    for f in "fake Meta:$META_PORT" "fake LMS:$LMS_PORT" "fake Odoo:$ODOO_PORT" "fake S3:$S3_PORT" "CDN front:$CDN_FRONT_PORT"; do
      answers "http://127.0.0.1:${f##*:}/__health" && printf '%-11s ok   127.0.0.1:%s\n' "${f%%:*}" "${f##*:}" || { printf '%-11s DOWN 127.0.0.1:%s\n' "${f%%:*}" "${f##*:}"; ok=1; }
    done
    answers "http://127.0.0.1:$API_PORT/api/public/health" && echo "API         ok   127.0.0.1:$API_PORT" || { echo "API         DOWN 127.0.0.1:$API_PORT"; ok=1; }
    answers -H 'Host: ecms.localhost' "http://127.0.0.1:$SITE_PORT/" && echo "ecms-site   ok   127.0.0.1:$SITE_PORT" || { echo "ecms-site   DOWN 127.0.0.1:$SITE_PORT"; ok=1; }
    if curl -fsSI --max-time 2 -H 'Host: ecms.localhost' "http://127.0.0.1:$DOOR_PORT/" 2>/dev/null | grep -qi '^x-ecms-renderer: site'; then
      echo "front door  ok   http://ecms.localhost:$DOOR_PORT (X-ECMS-Renderer: site)"; else echo "front door  DOWN http://ecms.localhost:$DOOR_PORT"; ok=1; fi
    exit $ok ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 2 ;;
esac
