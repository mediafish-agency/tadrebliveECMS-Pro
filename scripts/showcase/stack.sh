#!/usr/bin/env bash
# The showcase stack (docs/SHOWCASE.md, docs/PHASE7-PLAN.md §D): an ISOLATED copy of production's shape on this
# worktree's own ports and databases, with every outside party faked, for the screenshot and clip pipeline. Dev only:
# nothing here ships.
#
#   front door  http://ecms.localhost:4490 and http://alnour.ecms.localhost:4490 (deploy/local-caddy, center_site)
#   API         127.0.0.1:3390  NODE_ENV=development, DEV_ALLOW_RESERVED_SLUGS=alnour (the console may provision the
#                               reserved example slug), OTP_DELIVERY=log, the links it builds carry the door's port,
#                               MOBILE_DEV_ORIGINS=http://localhost:4492 (the app's web build for its screenshots)
#   ecms-site   127.0.0.1:3490  production mode (Caddy serves its assets)
#   fake Odoo   127.0.0.1:3590  billing on in the PRODUCTION environment (the screens show no «البيئة التجريبية»), signed
#                               callbacks to the API, the keys stored by the CLI
#   fake Meta   127.0.0.1:3690  the WhatsApp Cloud API (apps/api/test/fakes/fake-meta-graph.ts), the API's WA_GRAPH_URL
#   fake LMS    127.0.0.1:3691  the LMS developer API (apps/api/test/lms/fake-lms-server.ts), the API's LMS_API_URL
#   databases   ecms_platform_showcase + the centers it provisions, named ecms_t_sc_<…> (TENANT_DB_PREFIX), so a drop
#               can never touch another stack's centers
#
# Usage: scripts/showcase/stack.sh up [--fresh] | down | status | drop | env
#   up        write the stack's env file when missing, create + migrate the platform DB when missing (--fresh: drop it
#             and its centers first), start the fakes, store the fake Odoo's keys, start the API, ecms-site and the door
#             (each kept when its port already answers)
#   down      stop what `up` started (its pid files only; never a pattern kill)
#   status    what answers
#   drop      down, then drop the platform DB and every center DB it provisioned
#   env       the settings (no secrets) as KEY=value lines, for the seed and the Playwright config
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
# the «ECMS Pro» app's web build for its store screenshots (e2e/showcase/app-shots.spec.ts serves it there): an origin
# the API allows outside production (MOBILE_DEV_ORIGINS; the CORS rule still needs the center listed in `apps.mobile`)
APP_PORT=${SHOWCASE_APP_PORT:-4492}
DB=ecms_platform_showcase
PREFIX=ecms_t_sc_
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
ENV
}

# ecms-site runs in production mode, which refuses the dev-only keys and plain-http outside parties: its own copy of the
# settings without them (it calls none of those parties)
write_site_env() {
  grep -vE '^(NODE_ENV|LMS_API_URL|ODOO_API_URL|ODOO_ENV|WA_GRAPH_URL|DEV_ALLOW_RESERVED_SLUGS|OTP_DELIVERY|MOBILE_DEV_ORIGINS)=' "$ENV_FILE" >"$SITE_ENV_FILE"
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
    printf 'SHOWCASE_PLATFORM_DB=%s\nSHOWCASE_API=http://127.0.0.1:%s\nSHOWCASE_SITE=http://127.0.0.1:%s\nSHOWCASE_ODOO=http://127.0.0.1:%s\nSHOWCASE_META=http://127.0.0.1:%s\nSHOWCASE_LMS=http://127.0.0.1:%s\nSHOWCASE_DOOR=http://ecms.localhost:%s\nSHOWCASE_CENTER=http://%s.ecms.localhost:%s\nSHOWCASE_SLUG=%s\nSHOWCASE_PLATFORM_EMAIL=%s\n' \
      "$DB" "$API_PORT" "$SITE_PORT" "$ODOO_PORT" "$META_PORT" "$LMS_PORT" "$DOOR_PORT" "$SLUG" "$DOOR_PORT" "$SLUG" "$EMAIL" ;;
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
        ECMS_SITE=127.0.0.1:$SITE_PORT ECMS_FILES=$FILES ECMS_CENTER=center_site bash "$ROOT/deploy/local-caddy/run.sh" --background
    fi
    bash "$0" status ;;
  down)
    if [[ -f $STATE/door/caddy.pid ]]; then ECMS_DOOR_STATE=$STATE/door bash "$ROOT/deploy/local-caddy/run.sh" --stop; fi
    stop site; stop api; stop fake-odoo; stop fake-lms; stop fake-meta ;;
  drop)
    bash "$0" down; drop_db ;;
  status)
    ok=0
    for f in "fake Meta:$META_PORT" "fake LMS:$LMS_PORT" "fake Odoo:$ODOO_PORT"; do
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
