#!/usr/bin/env bash
# The billing e2e stack (W4, e2e/subscription-billing.spec.ts): a throw-away platform DB, the FAKE Odoo
# (apps/api/test/fakes/fake-odoo-server.ts) with signed callbacks to the API, the API on ODOO_ENV=test with the fake's
# keys stored through the real CLI (stdin), and `ng serve` with a proxy to that API — on this worktree's ports.
# No production build, no front door: the billing pages need only the SPA and the API.
#
# Usage: e2e/helpers/billing-stack.sh up [--fresh] [--cart] [--v13] | mode cart|invoice | lines on|off | down | status | drop | env
#   up        create + migrate + seed the platform DB when it is missing (--fresh: drop it and its centers first), start
#             the fake Odoo (its callbacks pointed at the API), store the Odoo keys, start the API and ng serve;
#             --cart: then switch the platform to cart payments (`billing.mode = cart`, e2e/subscription-cart.spec.ts)
#             --v13: then make the fake a v1.3 mediafish (`lines off`)
#   mode      set `platform_settings.billing.mode` (cart payments, docs/CART-PAYMENTS-PLAN.md) — billing enabled — in
#             the stack's platform DB: `cart` (an Odoo order, every Fawry method hosted in ECMS) or `invoice` (Phase 2)
#   lines     the fake mediafish's order lines (v1.4, docs/ODOO-ECMS-API.md §24.8 `/__env {lines}`): `on` (the default
#             of a fresh fake: packs and mid-period changes offered) or `off` (a v1.3 mediafish: plan-only orders). The
#             fake keeps it in memory (a restart = on); ECMS reads it at its next get_config — ping after a switch
#             («اختبار الاتصال», or the e2e specs' `odooPing`)
#   The API's log ($ROOT/.tmp/billing-stack/api.log) is what e2e/helpers/pci-scan.ts scans after the card flows.
#   down      stop what `up` started (its pid files only; never a pattern kill)
#   drop      down, then drop the platform DB and every center DB it provisioned
# Env (default):
#   E2E_PLATFORM_DB        ecms_platform_w4e2e (never the shared ecms_platform)
#   E2E_PLATFORM_EMAIL     admin@e2e.local, E2E_PLATFORM_PASSWORD E2e#Owner2026 (a local test account)
#   E2E_ODOO_PORT          the fake Odoo (API port + 100)
#   API port = PORT of apps/api/.env; web port = DEV_WEB_PORT of apps/api/.env
# Run the spec with:
#   E2E_PLATFORM_URL=http://ecms.localhost:<web port> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
#   E2E_ODOO_URL=http://127.0.0.1:<odoo port> npx playwright test --project=chromium e2e/subscription-billing.spec.ts
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
CMD=${1:-}; FRESH=; CART=; MODE_ARG=; V13=; LINES_ARG=
for a in "${@:2}"; do
  case $a in
    --fresh) FRESH=--fresh ;;
    --cart) CART=1 ;;
    --v13) V13=1 ;;
    cart|invoice) MODE_ARG=$a ;;
    on|off) LINES_ARG=$a ;;
  esac
done
STATE=$ROOT/.tmp/billing-stack
mkdir -p "$STATE"

envkey() { [[ -f $ROOT/apps/api/.env ]] && sed -n "s/^$1=//p" "$ROOT/apps/api/.env" | tail -1 | tr -d '\r"' || true; }
API_PORT=$(envkey PORT); API_PORT=${API_PORT:-3300}
WEB_PORT=$(envkey DEV_WEB_PORT); WEB_PORT=${WEB_PORT:-4300}
PREFIX=$(envkey TENANT_DB_PREFIX); PREFIX=${PREFIX:-ecms_t_}
ODOO_PORT=${E2E_ODOO_PORT:-$((API_PORT + 100))}
DB=${E2E_PLATFORM_DB:-ecms_platform_w4e2e}
EMAIL=${E2E_PLATFORM_EMAIL:-admin@e2e.local}
PASSWORD=${E2E_PLATFORM_PASSWORD:-E2e#Owner2026}
INSTANCE=${E2E_INSTANCE_ID:-w4e2e}
# fake keys: any pk_ecms_<32 hex> and any secret but `wrong-secret` (the fake's rule); the callback secret is shared
# with the fake through its /__env control endpoint (never a real secret)
PUBLIC_KEY=pk_ecms_0123456789abcdef0123456789abcdef
CB_SECRET=e2e-callback-secret-w4
ODOO_URL="http://127.0.0.1:$ODOO_PORT/ecms/api/v1"
FILES=$STATE/files

[[ $DB =~ ^ecms_platform_[a-z0-9_]+$ ]] || { echo "E2E_PLATFORM_DB must be ecms_platform_<name> (never the shared ecms_platform)"; exit 2; }
PSQL=(docker compose -f "$ROOT/docker-compose.yml" exec -T db psql -v ON_ERROR_STOP=1 -q -U ecms_app)

answers() { curl -fsS -o /dev/null --max-time 2 "$@" 2>/dev/null; }
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# start <name> <port> <dir> <cmd…>: background process with its pid file and log; waits for the port
start() {
  local name=$1 port=$2 dir=$3; shift 3
  if port_open "$port"; then echo "$name: port $port already answers (kept)"; return 0; fi
  (cd "$dir" && exec nohup "$@" </dev/null >"$STATE/$name.log" 2>&1) &
  echo $! >"$STATE/$name.pid"
  for _ in $(seq 1 480); do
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

odoo_env() { env PLATFORM_DB="$DB" ODOO_API_URL="$ODOO_URL" ODOO_ENV=test ECMS_INSTANCE_ID="$INSTANCE" "$@"; }

# billing.mode (cart payments): read by the API on every request (no cache), so no restart is needed
set_mode() {
  local m=$1
  "${PSQL[@]}" -d "$DB" -c "insert into platform_settings (key, value) values ('billing', jsonb_build_object('enabled', true, 'testTenantIds', '[]'::jsonb, 'mode', '$m'))
    on conflict (key) do update set value = platform_settings.value || jsonb_build_object('mode', '$m'), version = platform_settings.version + 1, updated_at = now()"
  echo "billing.mode = $m ($DB)"
}

# v1.4 order lines on the fake (§24.8): on = a v1.4 cart addon (lines[] taken), off = a v1.3 one
set_lines() {
  local on=true; [[ $1 == off ]] && on=false
  curl -fsS -o /dev/null -X POST -H 'content-type: application/json' "http://127.0.0.1:$ODOO_PORT/__env" -d "{\"lines\":$on}"
  echo "fake mediafish order lines: $1 (127.0.0.1:$ODOO_PORT)"
}

case "$CMD" in
  env)
    printf 'E2E_PLATFORM_DB=%s\nAPI=127.0.0.1:%s\nODOO=http://127.0.0.1:%s\nWEB=http://ecms.localhost:%s\nE2E_PLATFORM_EMAIL=%s\n' "$DB" "$API_PORT" "$ODOO_PORT" "$WEB_PORT" "$EMAIL" ;;
  up)
    [[ -f $ROOT/apps/api/dist/main.js ]] || { echo "build the API first: npm run build:shared && npm run build:api"; exit 1; }
    if [[ $FRESH == --fresh ]]; then bash "$0" down; drop_db; fi
    db_exists || create_db
    mkdir -p "$FILES"
    start fake-odoo "$ODOO_PORT" "$ROOT" node apps/api/test/fakes/fake-odoo-server.ts --port "$ODOO_PORT"
    # the fake keeps its settings in memory: point its callbacks at the API every time
    curl -fsS -o /dev/null -X POST -H 'content-type: application/json' "http://127.0.0.1:$ODOO_PORT/__env" \
      -d "{\"callbackUrl\":\"http://127.0.0.1:$API_PORT/api/public/billing/odoo-events\",\"callbackSecret\":\"$CB_SECRET\"}"
    printf '%s\nSecret: e2e-fake-odoo-secret-0001\nCallback secret: %s\n' "$PUBLIC_KEY" "$CB_SECRET" \
      | (cd "$ROOT/apps/api" && odoo_env node --env-file=.env dist/cli/odoo-credentials.js --stdin | grep -E '^(public key|environment|connection test|saved)' || true)
    start api "$API_PORT" "$ROOT/apps/api" env FILES_DIR="$FILES" OTP_DELIVERY=log \
      PLATFORM_DB="$DB" ODOO_API_URL="$ODOO_URL" ODOO_ENV=test ECMS_INSTANCE_ID="$INSTANCE" node --env-file=.env dist/main.js
    cat >"$STATE/proxy.json" <<JSON
{
  "/api": { "target": "http://127.0.0.1:$API_PORT", "secure": false, "changeOrigin": false },
  "/files": { "target": "http://127.0.0.1:$API_PORT", "secure": false, "changeOrigin": false }
}
JSON
    start web "$WEB_PORT" "$ROOT/apps/web" "$ROOT/node_modules/.bin/ng" serve --port "$WEB_PORT" --proxy-config "$STATE/proxy.json"
    [[ -n $CART ]] && set_mode cart
    [[ -n $V13 ]] && set_lines off
    bash "$0" status ;;
  lines)
    [[ -n $LINES_ARG ]] || { echo "usage: $0 lines on|off"; exit 2; }
    answers "http://127.0.0.1:$ODOO_PORT/__health" || { echo "the fake mediafish is not running: run up first"; exit 1; }
    set_lines "$LINES_ARG" ;;
  mode)
    [[ -n $MODE_ARG ]] || { echo "usage: $0 mode cart|invoice"; exit 2; }
    db_exists || { echo "$DB does not exist: run up first"; exit 1; }
    set_mode "$MODE_ARG" ;;
  down)
    stop web; stop api; stop fake-odoo ;;
  drop)
    bash "$0" down; drop_db ;;
  status)
    ok=0
    answers "http://127.0.0.1:$ODOO_PORT/__health" && echo "fake Odoo   ok   127.0.0.1:$ODOO_PORT ($(curl -fsS --max-time 2 "http://127.0.0.1:$ODOO_PORT/__env" | grep -o '"lines":[a-z]*' | sed 's/"lines":true/v1.4 lines on/; s/"lines":false/v1.3: lines off/'))" || { echo "fake Odoo   DOWN 127.0.0.1:$ODOO_PORT"; ok=1; }
    answers "http://127.0.0.1:$API_PORT/api/public/health" && echo "API         ok   127.0.0.1:$API_PORT" || { echo "API         DOWN 127.0.0.1:$API_PORT"; ok=1; }
    answers "http://ecms.localhost:$WEB_PORT/" && echo "web         ok   http://ecms.localhost:$WEB_PORT" || { echo "web         DOWN http://ecms.localhost:$WEB_PORT"; ok=1; }
    exit $ok ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 2 ;;
esac
