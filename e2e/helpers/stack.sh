#!/usr/bin/env bash
# The Phase 1 e2e stack (docs/QA.md): a throw-away platform DB, the fake Odoo, the API, ecms-site and the local front
# door (deploy/local-caddy/run.sh), all on this worktree's ports, so the front-door Playwright project runs against
# production's Caddy rules, a production web build and ecms-site in production mode.
#
# Usage: e2e/helpers/stack.sh up [--fresh] | down | status | drop | reset-limits | dev | dev-stop | env
#   up        create + migrate + seed the e2e platform DB when it is missing (--fresh: drop it and its centers first),
#             then start the fake Odoo, the API, ecms-site and the front door (each skipped when already answering)
#   down      stop what `up` started (its pid files only; never a pattern kill)
#   status    what answers
#   drop      down, then drop the e2e platform DB and every center DB it provisioned
#   reset-limits  move the e2e DB's rate-limit history (lead contacts, signups, OTP sends) a day back; the door project runs it
#   dev       ng serve on DEV_WEB_PORT with a proxy to this stack's API / ecms-site (the existing specs' dev setup)
#   dev-stop  stop that ng serve
#   env       the settings (no secrets)
# Env (default):
#   E2E_PLATFORM_DB        the e2e platform DB (ecms_platform_e2e); `ecms_platform` is refused
#   E2E_PLATFORM_EMAIL     its owner (admin@e2e.local), E2E_PLATFORM_PASSWORD (E2e#Owner2026) — a local test account
#   ECMS_DOOR_PORT         the front door (4400); E2E_SITE_PORT ecms-site (PORT+100); E2E_ODOO_PORT the fake Odoo (PORT+200)
#   API port = PORT of apps/api/.env (3300); web dev port = DEV_WEB_PORT of apps/api/.env (4300)
#   E2E_LINK_PORT          the port the API writes into the links it builds (the door's; the dev server's port for the
#                          existing suites on `ng serve`, e.g. E2E_LINK_PORT=4300)
#   E2E_WA_GRAPH_URL       the API's WA_GRAPH_URL (Phase 5: the fake Meta Graph, apps/api/test/fakes/fake-meta-graph.ts,
#                          for the WhatsApp suites' part B); the API only — ecms-site runs in production mode (https only)
#   E2E_FCM_URL            the API's FCM_API_BASE (Phase 8 P8-A3: the fake FCM, apps/api/test/fakes/fake-fcm.ts, for
#                          e2e/mobile-api.spec.ts's push test); the API only — ecms-site gets neither FCM_API_BASE nor
#                          GOOGLE_TOKEN_URL (its production env refuses an http URL there)
#   E2E_CONSOLE_HOST       the console's own host (Phase 7, docs/PHASE7-PLAN.md §A: the API's CONSOLE_HOST; default
#                          admin.ecms.localhost, the door's console block); `off` = no console host: the API as before Phase 7
#                          and the door in platform_site (the console under /admin) — run the suites with the same value
#   E2E_CONSOLE_ALSO_ON_PLATFORM  the transition flag (default false); both keys go to the API AND ecms-site (Phase 7: the
#                          browser-tag invariant consoleIsolated() is read in ecms-site)
#   GA4_MP_URL, TIKTOK_EVENTS_URL, WA_GRAPH_URL  passed to the API as they are when set (P7-B's door specs point them
#                          at fakes; unset = the API's defaults)
# The API runs NODE_ENV=development: OTP_DELIVERY=log is refused in production, and the links it builds (the signup
# handoff, receipt links) carry the door's port only in development. ecms-site runs NODE_ENV=production (Caddy serves
# its assets; canonical URLs name https://<PLATFORM_HOST>). Needs a production web build made by the npm script, which
# syncs the Taiga icons first (npm run build -w @ecms/web -- --configuration production; a bare `ng build` ships none),
# and the API built (npm run build:shared && npm run build:api && npm run build:site).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
CMD=${1:-}; FRESH=${2:-}
STATE=$ROOT/.tmp/e2e-stack
mkdir -p "$STATE"

envkey() { [[ -f $ROOT/apps/api/.env ]] && sed -n "s/^$1=//p" "$ROOT/apps/api/.env" | tail -1 | tr -d '\r"' || true; }
API_PORT=$(envkey PORT); API_PORT=${API_PORT:-3300}
WEB_PORT=$(envkey DEV_WEB_PORT); WEB_PORT=${WEB_PORT:-4300}
PREFIX=$(envkey TENANT_DB_PREFIX); PREFIX=${PREFIX:-ecms_t_}
SITE_PORT=${E2E_SITE_PORT:-$((API_PORT + 100))}
ODOO_PORT=${E2E_ODOO_PORT:-$((API_PORT + 200))}
DOOR_PORT=${ECMS_DOOR_PORT:-4400}
LINK_PORT=${E2E_LINK_PORT:-$DOOR_PORT}
DB=${E2E_PLATFORM_DB:-ecms_platform_e2e}
EMAIL=${E2E_PLATFORM_EMAIL:-admin@e2e.local}
PASSWORD=${E2E_PLATFORM_PASSWORD:-E2e#Owner2026}
FILES=$STATE/files
CONSOLE=${E2E_CONSOLE_HOST:-admin.ecms.localhost}; [[ $CONSOLE == off ]] && CONSOLE=
[[ -z $CONSOLE || $CONSOLE =~ ^[a-z0-9.-]+$ ]] || { echo "E2E_CONSOLE_HOST must be a host name or off"; exit 2; }
ALSO=${E2E_CONSOLE_ALSO_ON_PLATFORM:-false}
# ecms-site's DB URL: E2E_SITE_DATABASE_URL (the SELECT-only role ecms_site_ro, as production runs it), else empty = the
# app's connection with read-only sessions (docs/SITE.md §2). The API reads SITE_DATABASE_URL only to know a site process
# runs: without it cms/site-purge.ts sends no purge and a publish waits for ecms-site's 15 s poll, so the API always gets
# one (never used to connect), and publishes reach the site at once as in production.
SITE_DB_URL=${E2E_SITE_DATABASE_URL:-}
API_SITE_DB_URL=${E2E_SITE_DATABASE_URL:-postgres://ecms_site_ro@127.0.0.1:5433/$DB}

[[ $DB =~ ^ecms_platform_[a-z0-9_]+$ ]] || { echo "E2E_PLATFORM_DB must be ecms_platform_<name> (never the shared ecms_platform)"; exit 2; }
PSQL=(docker compose -f "$ROOT/docker-compose.yml" exec -T db psql -v ON_ERROR_STOP=1 -q -U ecms_app)

answers() { curl -fsS -o /dev/null --max-time 2 "$@" 2>/dev/null; }
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# start <name> <port> <dir> <cmd…>: background process with its pid file and log; waits for the port
start() {
  local name=$1 port=$2 dir=$3; shift 3
  if port_open "$port"; then echo "$name: port $port already answers (kept)"; return 0; fi
  # the subshell execs the server: the pid file holds the server itself, and no shell keeps the caller's stdout open
  (cd "$dir" && exec nohup "$@" </dev/null >"$STATE/$name.log" 2>&1) &
  echo $! >"$STATE/$name.pid"
  for _ in $(seq 1 120); do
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
}

create_db() {
  "${PSQL[@]}" -d postgres -c "create database \"$DB\" template template0 encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8'"
  (cd "$ROOT/apps/api" && PLATFORM_DB=$DB node --env-file=.env dist/cli/migrate.js --platform | tail -2)
  (cd "$ROOT/apps/api" && PLATFORM_DB=$DB node --env-file=.env dist/cli/platform-admin.js create --email "$EMAIL" --name "E2E Owner" --password "$PASSWORD" | head -1)
}

case "$CMD" in
  env)
    printf 'E2E_PLATFORM_DB=%s\nAPI=127.0.0.1:%s\nSITE=127.0.0.1:%s\nODOO=127.0.0.1:%s\nDOOR=http://ecms.localhost:%s\nCONSOLE=%s\nWEB_DEV=http://ecms.localhost:%s\nLINKS_PORT=%s\nE2E_PLATFORM_EMAIL=%s\n' \
      "$DB" "$API_PORT" "$SITE_PORT" "$ODOO_PORT" "$DOOR_PORT" "${CONSOLE:+http://$CONSOLE:$DOOR_PORT}" "$WEB_PORT" "$LINK_PORT" "$EMAIL" ;;
  up)
    [[ -f $ROOT/apps/api/dist/main.js && -f $ROOT/apps/api/dist/site/main.js ]] || { echo "build the API first: npm run build:shared && npm run build:api"; exit 1; }
    [[ -f $ROOT/apps/web/dist/web/browser/assets/taiga-ui/icons/check.svg ]] \
      || { echo "no production web build with the Taiga icons: npm run build -w @ecms/web -- --configuration production"; exit 1; }
    if [[ $FRESH == --fresh ]]; then bash "$0" down; drop_db; fi
    db_exists || create_db
    mkdir -p "$FILES"
    start fake-odoo "$ODOO_PORT" "$ROOT" node apps/api/test/fakes/fake-odoo-server.ts --port "$ODOO_PORT"
    start api "$API_PORT" "$ROOT/apps/api" env PLATFORM_DB="$DB" SITE_PORT="$SITE_PORT" SITE_DATABASE_URL="$API_SITE_DB_URL" FILES_DIR="$FILES" DEV_WEB_PORT="$LINK_PORT" \
      OTP_DELIVERY=log ODOO_API_URL="http://127.0.0.1:$ODOO_PORT/ecms/api/v1" ODOO_ENV=test ECMS_INSTANCE_ID=e2e \
      CONSOLE_HOST="$CONSOLE" CONSOLE_ALSO_ON_PLATFORM="$ALSO" \
      ${GA4_MP_URL:+GA4_MP_URL=$GA4_MP_URL} ${TIKTOK_EVENTS_URL:+TIKTOK_EVENTS_URL=$TIKTOK_EVENTS_URL} ${WA_GRAPH_URL:+WA_GRAPH_URL=$WA_GRAPH_URL} \
      ${E2E_WA_GRAPH_URL:+WA_GRAPH_URL=$E2E_WA_GRAPH_URL} ${E2E_FCM_URL:+FCM_API_BASE=$E2E_FCM_URL} \
      ${E2E_LMS_API_URL:+LMS_API_URL=$E2E_LMS_API_URL LMS_OFF_GRACE_SEC=0 LMS_SWEEP_MS=2000} node --env-file=.env dist/main.js
    # ecms-site never gets the API's fake vendor URLs (its production env refuses plain http there)
    start site "$SITE_PORT" "$ROOT/apps/api" env -u GA4_MP_URL -u TIKTOK_EVENTS_URL -u WA_GRAPH_URL -u FCM_API_BASE -u GOOGLE_TOKEN_URL NODE_ENV=production PLATFORM_DB="$DB" SITE_PORT="$SITE_PORT" SITE_DATABASE_URL="$SITE_DB_URL" FILES_DIR="$FILES" \
      WEB_DIST_DIR="$ROOT/apps/web/dist/web/browser" OTP_DELIVERY=off LMS_API_URL=https://lms.invalid/lms/api/developer \
      CONSOLE_HOST="$CONSOLE" CONSOLE_ALSO_ON_PLATFORM="$ALSO" \
      node --env-file=.env dist/site/main.js
    if port_open "$DOOR_PORT"; then echo "door: port $DOOR_PORT already answers (kept)"; else
      # Phase 7: with a console host the door runs production's platform state (run.sh: platform_marketing), without one
      # the console under /admin (platform_site); the console origin is the door's port on that host
      ECMS_DOOR_PORT=$DOOR_PORT ECMS_DOOR_STATE=$STATE/door ECMS_API=127.0.0.1:$API_PORT ECMS_SITE=127.0.0.1:$SITE_PORT ECMS_FILES=$FILES \
        ECMS_PLATFORM=${ECMS_PLATFORM:-$([[ -n $CONSOLE ]] || echo platform_site)} ECMS_CONSOLE_ORIGIN=http://${CONSOLE:-admin.ecms.localhost}:$DOOR_PORT \
        bash "$ROOT/deploy/local-caddy/run.sh" --background
    fi
    bash "$0" status ;;
  down)
    if [[ -f $STATE/door/caddy.pid ]]; then ECMS_DOOR_STATE=$STATE/door bash "$ROOT/deploy/local-caddy/run.sh" --stop; fi
    stop site; stop api; stop fake-odoo ;;
  drop)
    bash "$0" down; drop_db ;;
  reset-limits)
    # every request through the door comes from 127.0.0.1, so the API's per-IP limits (counted in the DB: leads 5 /
    # hour, signup starts 10 / hour, OTP sends 20 / hour) would refuse a third run within the hour; this moves the e2e
    # DB's earlier rows a day back (only this DB; the limits themselves are covered by the API's integration specs)
    db_exists || { echo "no $DB"; exit 0; }
    "${PSQL[@]}" -d "$DB" -c "
      update lead_activities set at = at - interval '25 hours' where kind = 'inbound' and at > now() - interval '25 hours';
      update signups set created_at = created_at - interval '25 hours' where created_at > now() - interval '25 hours';
      update otp_challenges set created_at = created_at - interval '25 hours', last_sent_at = last_sent_at - interval '25 hours'
        where created_at > now() - interval '25 hours';"
    echo "rate-limit history of $DB moved back a day" ;;
  status)
    ok=0
    answers "http://127.0.0.1:$ODOO_PORT/__health" && echo "fake Odoo   ok   127.0.0.1:$ODOO_PORT" || { echo "fake Odoo   DOWN 127.0.0.1:$ODOO_PORT"; ok=1; }
    answers "http://127.0.0.1:$API_PORT/api/public/health" && echo "API         ok   127.0.0.1:$API_PORT" || { echo "API         DOWN 127.0.0.1:$API_PORT"; ok=1; }
    answers -H 'Host: ecms.localhost' "http://127.0.0.1:$SITE_PORT/" && echo "ecms-site   ok   127.0.0.1:$SITE_PORT" || { echo "ecms-site   DOWN 127.0.0.1:$SITE_PORT"; ok=1; }
    if curl -fsSI --max-time 2 -H 'Host: ecms.localhost' "http://127.0.0.1:$DOOR_PORT/" 2>/dev/null | grep -qi '^x-ecms-renderer: site'; then
      echo "front door  ok   http://ecms.localhost:$DOOR_PORT (X-ECMS-Renderer: site)"; else echo "front door  DOWN http://ecms.localhost:$DOOR_PORT"; ok=1; fi
    if [[ -n $CONSOLE ]]; then
      if curl -fsS --max-time 2 -H "Host: $CONSOLE" "http://127.0.0.1:$API_PORT/api/boot" 2>/dev/null | grep -q '"surface":"console"'; then
        echo "console     ok   http://$CONSOLE:$DOOR_PORT (CONSOLE_HOST)"; else echo "console     DOWN http://$CONSOLE:$DOOR_PORT (the API does not boot it as the console)"; ok=1; fi
    else echo "console     off  under http://ecms.localhost:$DOOR_PORT/admin (E2E_CONSOLE_HOST=off)"; fi
    answers "http://ecms.localhost:$WEB_PORT/" && echo "web dev     ok   http://ecms.localhost:$WEB_PORT" || echo "web dev     off  http://ecms.localhost:$WEB_PORT (e2e/helpers/stack.sh dev)"
    exit $ok ;;
  dev)
    cat >"$STATE/proxy.json" <<JSON
{
  "/api": { "target": "http://127.0.0.1:$API_PORT", "secure": false, "changeOrigin": false },
  "/files": { "target": "http://127.0.0.1:$SITE_PORT", "secure": false, "changeOrigin": false },
  "/__preview": { "target": "http://127.0.0.1:$API_PORT", "secure": false, "changeOrigin": false },
  "/downloads/": { "target": "http://127.0.0.1:$API_PORT", "secure": false, "changeOrigin": false }
}
JSON
    start web-dev "$WEB_PORT" "$ROOT/apps/web" "$ROOT/node_modules/.bin/ng" serve --port "$WEB_PORT" --proxy-config "$STATE/proxy.json" ;;
  dev-stop)
    stop web-dev ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 2 ;;
esac
