#!/usr/bin/env bash
# The local front door (deploy/local-caddy/Caddyfile, docs/OPS.md §4.6): production's Caddy rules on plain http, in
# front of this worktree's API, ecms-site and production web build.
# Usage: deploy/local-caddy/run.sh [--background | --stop | --validate | --print-env]
#   (none)        run in the foreground (Ctrl+C stops it)
#   --background  start, wait until it answers, write .tmp/front-door/caddy.pid
#   --stop        stop the one --background started (that pid only)
#   --validate    caddy validate with these settings; nothing starts
#   --print-env   the settings it would use
# Env (default):
#   ECMS_DOOR_PORT  the front door's port (4400)
#   ECMS_API        the API (127.0.0.1:<PORT of apps/api/.env, else 3300>)
#   ECMS_SITE       ecms-site (127.0.0.1:<SITE_PORT of apps/api/.env, else 3001>)
#   ECMS_WEB        a PRODUCTION `ng build` (apps/web/dist/web/browser): hashed chunks, the production CSP applies
#   ECMS_FILES      uploaded media (FILES_DIR of apps/api/.env, relative to apps/api; else apps/api/.data/files)
#   ECMS_DOWNLOADS  desktop installers (.tmp/front-door/downloads, created empty)
#   ECMS_STATIC     the static pages (deploy/caddy/static)
#   ECMS_PLATFORM   platform_marketing (Phase 7: the console on admin.ecms.localhost), platform_site (M1.0: ecms-site at
#                   the root, the console under /admin) or platform_spa (Release 0); default: production's, read from
#                   deploy/Caddyfile's platform block — the door mirrors what ships
#   ECMS_CONSOLE_ORIGIN  where platform_marketing's console paths 308 to (http://admin.ecms.localhost:<ECMS_DOOR_PORT>)
#   ECMS_CENTER     center_site (Phase 3: the centers' SITE_PATHS → ecms-site, fail-open to the SPA) or center (Release 0);
#                   default: production's, the word in deploy/Caddyfile's (centers) — the door mirrors what ships
#   ECMS_MEDIA_ORIGIN  the media CDN's origin the SPA's CSP allows in img-src (empty: today's policy); production's comes
#                   from /etc/caddy/caddy.env (scripts/ops/media-setup.sh)
#   ECMS_MEDIA_CDN  where a stored media file missing from ECMS_FILES is redirected (empty: a 404): an origin, followed
#                   by the media prefix's path with MEDIA_S3_PREFIX (MEDIA_CDN_BASE's value); for a MEDIA_STORAGE=spaces
#                   run, the fake CDN of apps/api/test/fakes/fake-s3.ts (http://127.0.0.1:<cdn port>[/<prefix>])
#   ECMS_LEARNING   Phase 9 «التعلّم»: `on` gives the centers' SPA the learning CSP (common.caddy (learn_csp): lessons'
#                   frames from https platforms, workers); empty: today's CSP. Production's comes from /etc/caddy/caddy.env (docs/OPS.md §15)
#   ECMS_LEARN_S3_ORIGIN, ECMS_LEARN_CDN_ORIGIN  with ECMS_LEARNING=on, the learning bucket's endpoint and its CDN, bare
#                   origins, both or neither (empty: no bucket — the API's own disk store); set, the learning CSP gains
#                   them — for a run against the fake S3 / CDN of apps/api/test/fakes/fake-s3.ts
#   ECMS_APP_LINKS_DIR  Phase 8: the directory of the «ECMS Pro» app's two well-known files (common.caddy `@appLinks`):
#                   default the repo's deploy/caddy/static/well-known (the templates: their placeholder ids open no app),
#                   so the door serves them as production will from R3 (e2e/mobile-api.spec.ts); set it empty for the
#                   state before R3 (production's /etc/caddy/caddy.env has no ECMS_APP_LINKS_DIR until then)
#   CADDY_BIN       the Caddy binary (.tmp/caddy-bin/caddy, the pinned one of docs/OPS.md §4.6; else `caddy` on PATH)
#   ECMS_DOOR_STATE its pid file, logs and Caddy's own state (.tmp/front-door)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
STATE=${ECMS_DOOR_STATE:-$ROOT/.tmp/front-door}
MODE=${1:-}
case "$MODE" in ''|--background|--stop|--validate|--print-env) ;; *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac
mkdir -p "$STATE"
PIDFILE=$STATE/caddy.pid

if [[ $MODE == --stop ]]; then
  if [[ -f $PIDFILE ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    PID=$(cat "$PIDFILE"); kill "$PID"
    # gone, and its port free, before this returns: a start right after it must not meet the old one
    for _ in $(seq 1 50); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
    echo "stopped $PID"
  else echo "not running"; fi
  rm -f "$PIDFILE"; exit 0
fi

# one key of apps/api/.env (non-secret keys only: ports and a directory)
envkey() { [[ -f $ROOT/apps/api/.env ]] && sed -n "s/^$1=//p" "$ROOT/apps/api/.env" | tail -1 | tr -d '\r"' || true; }
API_PORT=$(envkey PORT); SITE_PORT=$(envkey SITE_PORT); FILES=$(envkey FILES_DIR)
[[ -z $FILES || $FILES == /* ]] || FILES=$ROOT/apps/api/$FILES

export ECMS_DOOR_PORT=${ECMS_DOOR_PORT:-4400}
export ECMS_API=${ECMS_API:-127.0.0.1:${API_PORT:-3300}}
export ECMS_SITE=${ECMS_SITE:-127.0.0.1:${SITE_PORT:-3001}}
export ECMS_WEB=${ECMS_WEB:-$ROOT/apps/web/dist/web/browser}
export ECMS_FILES=${ECMS_FILES:-${FILES:-$ROOT/apps/api/.data/files}}
export ECMS_DOWNLOADS=${ECMS_DOWNLOADS:-$STATE/downloads}
export ECMS_STATIC=${ECMS_STATIC:-$ROOT/deploy/caddy/static}
# the platform's state production ships (docs/OPS.md §4.8): `import prod_marketing` = platform_marketing, else the word
PROD_PLATFORM=$(awk '/^ecms\.tadreb\.live \{/{on=1; next} on && /^\}/{exit} on && /^\timport prod_marketing$/{print "platform_marketing"; exit} on && /^\timport prod platform_(spa|site)$/{print $3; exit}' "$ROOT/deploy/Caddyfile")
export ECMS_PLATFORM=${ECMS_PLATFORM:-${PROD_PLATFORM:-platform_site}}
export ECMS_CONSOLE_ORIGIN=${ECMS_CONSOLE_ORIGIN:-http://admin.ecms.localhost:$ECMS_DOOR_PORT}
# the centers' state production ships (docs/OPS.md §4.7): the door follows the switch when it flips
PROD_CENTERS=$(sed -n 's/^\timport prod \(center_site\|center\)$/\1/p' "$ROOT/deploy/Caddyfile" | head -1)
export ECMS_CENTER=${ECMS_CENTER:-${PROD_CENTERS:-center}}
export ECMS_MEDIA_ORIGIN=${ECMS_MEDIA_ORIGIN:-} ECMS_MEDIA_CDN=${ECMS_MEDIA_CDN:-}
export ECMS_LEARNING=${ECMS_LEARNING:-} ECMS_LEARN_S3_ORIGIN=${ECMS_LEARN_S3_ORIGIN:-} ECMS_LEARN_CDN_ORIGIN=${ECMS_LEARN_CDN_ORIGIN:-}
# Phase 8: unset → the repo's templates; set to '' → none (`-`, not `:-`: an explicit empty value stays empty)
export ECMS_APP_LINKS_DIR=${ECMS_APP_LINKS_DIR-$ROOT/deploy/caddy/static/well-known}
export ECMS_ACCESS_LOG=$STATE/access.log
# Caddy's own state (autosave, storage) stays in the worktree, never the developer's home
export XDG_DATA_HOME=$STATE/xdg-data XDG_CONFIG_HOME=$STATE/xdg-config

if [[ $MODE == --print-env ]]; then
  env | grep -E '^ECMS_(DOOR_PORT|API|SITE|WEB|FILES|DOWNLOADS|STATIC|PLATFORM|CONSOLE_ORIGIN|CENTER|ACCESS_LOG|MEDIA_ORIGIN|MEDIA_CDN|LEARNING|LEARN_S3_ORIGIN|LEARN_CDN_ORIGIN|APP_LINKS_DIR)=' | sort; exit 0
fi

CADDY=${CADDY_BIN:-}
[[ -n $CADDY ]] || { [[ -x $ROOT/.tmp/caddy-bin/caddy ]] && CADDY=$ROOT/.tmp/caddy-bin/caddy; } || CADDY=$(command -v caddy || true)
[[ -n $CADDY && -x $CADDY ]] || { echo "no Caddy binary: download the pinned one (docs/OPS.md §4.6) into .tmp/caddy-bin/"; exit 1; }

fail() { echo "front door: $*" >&2; exit 1; }
[[ $ECMS_DOOR_PORT =~ ^[0-9]+$ ]] || fail "ECMS_DOOR_PORT must be a port"
for v in ECMS_API ECMS_SITE; do [[ ${!v} =~ ^[A-Za-z0-9.-]+:[0-9]+$ ]] || fail "$v must be host:port (got '${!v}')"; done
[[ $ECMS_PLATFORM == platform_marketing || $ECMS_PLATFORM == platform_site || $ECMS_PLATFORM == platform_spa ]] ||
  fail "ECMS_PLATFORM: platform_marketing, platform_site or platform_spa"
# pasted into the Caddyfile as it is read (a 308's target): an http(s) origin, nothing else
[[ $ECMS_CONSOLE_ORIGIN =~ ^https?://[a-z0-9.-]+(:[0-9]{1,5})?$ ]] || fail "ECMS_CONSOLE_ORIGIN must be an http(s) origin (got '$ECMS_CONSOLE_ORIGIN')"
[[ $ECMS_CENTER == center_site || $ECMS_CENTER == center ]] || fail "ECMS_CENTER: center_site or center"
# pasted into the Caddyfile as it is read: ECMS_MEDIA_ORIGIN a bare origin (a CSP source); ECMS_MEDIA_CDN an origin,
# optionally followed by the media prefix's path (lowercase segments: no quote, space, brace, dot, // or trailing /)
[[ -z $ECMS_MEDIA_ORIGIN || $ECMS_MEDIA_ORIGIN =~ ^https?://[a-z0-9.-]+(:[0-9]{1,5})?$ ]] || fail "ECMS_MEDIA_ORIGIN must be an http(s) origin (got '$ECMS_MEDIA_ORIGIN')"
[[ -z $ECMS_MEDIA_CDN || ( $ECMS_MEDIA_CDN =~ ^https?://[a-z0-9.-]+(:[0-9]{1,5})?(/[a-z0-9_-]+)*$ && ${#ECMS_MEDIA_CDN} -le 400 ) ]] ||
  fail "ECMS_MEDIA_CDN must be an http(s) origin, optionally followed by the media prefix's path (got '$ECMS_MEDIA_CDN')"
# Phase 9: the learning switch and origins go into the CSP the same way (common.caddy (learn_csp)): `on` or nothing; bare
# origins, only together, and only with the switch on (without it they would change nothing)
[[ -z $ECMS_LEARNING || $ECMS_LEARNING == on ]] || fail "ECMS_LEARNING: on, or empty (got '$ECMS_LEARNING')"
for v in ECMS_LEARN_S3_ORIGIN ECMS_LEARN_CDN_ORIGIN; do
  [[ -z ${!v} || ${!v} =~ ^https?://[a-z0-9.-]+(:[0-9]{1,5})?$ ]] || fail "$v must be an http(s) origin (got '${!v}')"
done
[[ -z $ECMS_LEARN_S3_ORIGIN && -z $ECMS_LEARN_CDN_ORIGIN || -n $ECMS_LEARN_S3_ORIGIN && -n $ECMS_LEARN_CDN_ORIGIN ]] ||
  fail "ECMS_LEARN_S3_ORIGIN and ECMS_LEARN_CDN_ORIGIN: both or neither (the learning bucket's two origins)"
[[ -z $ECMS_LEARN_S3_ORIGIN || $ECMS_LEARNING == on ]] || fail "the learning bucket's origins need ECMS_LEARNING=on (they change nothing without it)"
# Phase 8: pasted into the Caddyfile as it is read (a `root` inside quotes): an absolute directory holding both files
if [[ -n $ECMS_APP_LINKS_DIR ]]; then
  [[ $ECMS_APP_LINKS_DIR =~ ^/[A-Za-z0-9._/-]+$ ]] || fail "ECMS_APP_LINKS_DIR must be an absolute directory (got '$ECMS_APP_LINKS_DIR')"
  for f in apple-app-site-association assetlinks.json; do [[ -f $ECMS_APP_LINKS_DIR/$f ]] || fail "no $ECMS_APP_LINKS_DIR/$f"; done
fi
[[ -f $ECMS_WEB/index.html ]] || fail "no web build at $ECMS_WEB (cd apps/web && npx ng build --configuration production)"
shopt -s nullglob; MAINS=("$ECMS_WEB"/main-*.js); shopt -u nullglob
[[ ${#MAINS[@]} -gt 0 && ${MAINS[0]##*/} =~ ^main-[0-9A-Za-z_-]{8}\.js$ ]] || fail "$ECMS_WEB is not a production build (no main-<hash>.js)"
[[ -f $ECMS_STATIC/site-fallback.html ]] || fail "no $ECMS_STATIC/site-fallback.html"
mkdir -p "$ECMS_FILES" "$ECMS_DOWNLOADS"

CONF=$ROOT/deploy/local-caddy/Caddyfile
if [[ $MODE == --validate ]]; then exec "$CADDY" validate --config "$CONF" --adapter caddyfile; fi

if (exec 3<>"/dev/tcp/127.0.0.1/$ECMS_DOOR_PORT") 2>/dev/null; then fail "port $ECMS_DOOR_PORT is taken"; fi
echo "front door: http://ecms.localhost:$ECMS_DOOR_PORT ($ECMS_PLATFORM), http://admin.ecms.localhost:$ECMS_DOOR_PORT (the console) and http://<slug>.ecms.localhost:$ECMS_DOOR_PORT ($ECMS_CENTER) → API $ECMS_API, site $ECMS_SITE, web $ECMS_WEB"
if [[ $MODE != --background ]]; then exec "$CADDY" run --config "$CONF" --adapter caddyfile; fi

"$CADDY" run --config "$CONF" --adapter caddyfile </dev/null >"$STATE/caddy.log" 2>&1 &
echo $! > "$PIDFILE"
for _ in $(seq 1 50); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$ECMS_DOOR_PORT") 2>/dev/null; then echo "running (pid $(cat "$PIDFILE"); log $STATE/caddy.log)"; exit 0; fi
  kill -0 "$(cat "$PIDFILE")" 2>/dev/null || break
  sleep 0.1
done
tail -5 "$STATE/caddy.log" >&2; rm -f "$PIDFILE"; fail "did not start"
