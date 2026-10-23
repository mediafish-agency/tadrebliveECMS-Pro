#!/usr/bin/env bash
# Deploy .deploy/ to the app VPS: pre-flight → rsync → migrate all DBs → switch the symlink → restart ecms-api, health
# check → restart ecms-site, health check with the site key → once Caddy routes the platform to ecms-site, its `/` must
# answer 200 HTML → keep 5 releases. Any failure after the switch puts BOTH processes back on the previous release.
# Usage: scripts/deploy.sh [--skip-build]
#        scripts/deploy.sh --rollback [<release timestamp>]   back to an older release (default: the one before the
#                                                             live one), with the same floors and checks; no build
# Floors (docs/OPS.md §5), for a rollback and the automatic one alike: while the live Caddy config redirects the
# console's old paths to /admin, never below a release with the `admin-base-capable` marker; while it routes the
# platform or the centers' sites to ecms-site, never to a release without dist/site/main.js; while it routes the
# centers' sites to ecms-site (center_site), never below a release with the `center-sites` marker (the center
# renderer); while it serves the console on its own host (Phase 7: the `"ecms_surface":"console"` mark of
# (platform_console)), never below a release with the `console-host` marker — and after the switch the API must boot
# that host as the console (`surface: "console"`: CONSOLE_HOST set in api.env). Roll Caddy back first
# (deploy-caddy.sh --rollback), then the code.
# Pre-flight (before the upload): refused while Caddy routes to an ecms-site whose unit is not installed (or SITE_SERVES=1
# asks for a check of an ecms-site that has no unit), while the unit is installed without SITE_DATABASE_URL, while the
# nightly backup runs (its pg_dump holds the locks a migration waits for), and for a release that stores uploaded media
# (api/dist/core/media) while api.env has no absolute FILES_DIR that exists and the app's user can write (the API may
# write only /var/lib/ecms: docs/OPS.md §12.4), or while a directory under it (the platform's p/, a center's t<id>/,
# two levels deep) is not writable by the app's user or not readable by Caddy's (CADDY_USER, when it exists): Caddy
# serves /files/* from there. With MEDIA_STORAGE=spaces in api.env (Phase 5: uploads go to the media bucket) those
# FILES_DIR checks only warn.
# The upload goes to releases/.upload-<ts> and becomes releases/<ts> only once complete: a cut-short upload is never a
# release (`--rollback` picks among releases/<ts>, and refuses one without VERSION, api/dist/main.js or web/index.html).
# Everything on the VPS runs as one script that bash reads whole first and that ignores SIGHUP / SIGPIPE: a dropped
# connection never stops it halfway (switch, checks and rollback included); its output also goes to
# /srv/ecms/deploy-<ts>.log.
# Once Caddy routes the centers' sites to ecms-site, ecms-site must also answer a center's `/` (PROBE_CENTER) with 200 HTML.
# ecms-site restarts right after the switch, not after the API's health wait: it hands out the SPA's index.html it read
# at its start as the centers' fallback, and the previous release's index.html names chunks the new one no longer has.
# Phase 9b (docs/OPS.md §16.5): while the migrations, the switch and the checks run, the transcoding worker is paused —
# the flag <TRANSCODE_RUN>/pause (it stops ffmpeg within 2 s and claims nothing; the deploy waits up to 5 s for its
# state.json to say so), dropped only when the worker's runtime directory exists on the box, and removed after the
# checks AND on every exit path (a trap). A flag a dropped connection leaves behind is ignored by the worker after 60 min.
# Env: DEPLOY_HOST (root@162.243.84.124), PLATFORM_HOST (ecms.tadreb.live), PROBE_CENTER (demo.ecms.tadreb.live: a live
# center), PROBE_CONSOLE (admin.<PLATFORM_HOST>: the console's own host), SITE_SERVES (1 = check ecms-site's `/` even
# before Caddy routes to it, e.g. the deploy right before the M1.0 switch; it never turns the check off); for a local
# rehearsal only (scripts/test/deploy.spec.ts): CADDY_USER (caddy: who must read FILES_DIR), ECMS_HOME
# (/srv/ecms), API_ENV (/etc/ecms/api.env), CADDY_ADMIN (http://127.0.0.1:2019), CADDY_CONFIG (/etc/caddy/Caddyfile),
# API_HEALTH (http://127.0.0.1:3000/api/public/health), RUN_AS (ecms), HEALTH_WAIT (30), DEPLOY_SRC (.deploy),
# TRANSCODE_RUN (/run/ecms-transcode: the worker's state.json), TRANSCODE_FLAGS (/run/ecms-transcode-flags: root's flags).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:-root@162.243.84.124}
SSH=(ssh -o BatchMode=yes "$HOST")
HOME_DIR=${ECMS_HOME:-/srv/ecms}
TS=$(date +%Y%m%d%H%M%S)
MODE=deploy TARGET=
case "${1:-}" in
  ''|--skip-build) ;;
  --rollback) MODE=rollback; TARGET=${2:-} ;;
  *) echo "usage: $0 [--skip-build] | --rollback [<release timestamp>]"; exit 2 ;;
esac
# a release name only (it is quoted into a remote command)
[[ -z "$TARGET" || "$TARGET" =~ ^[0-9]{14}$ ]] || { echo "--rollback takes a release timestamp such as 20261008120000"; exit 2; }

remote() { # MODE REL [NEED_FILES] — the VPS part (below). ssh joins its arguments into one command line: each is quoted
  # (%q), so an empty one (no REL, SITE_SERVES unset) keeps its place
  local cmd
  printf -v cmd '%q ' bash -s -- "$1" "$2" "$HOME_DIR" "${API_ENV:-/etc/ecms/api.env}" "${CADDY_ADMIN:-http://127.0.0.1:2019}" \
    "${CADDY_CONFIG:-/etc/caddy/Caddyfile}" "${API_HEALTH:-http://127.0.0.1:3000/api/public/health}" "${RUN_AS:-ecms}" \
    "${PLATFORM_HOST:-ecms.tadreb.live}" "${SITE_SERVES:-}" "${HEALTH_WAIT:-30}" "$TS" "${3:-}" "${PROBE_CENTER:-demo.ecms.tadreb.live}" \
    "${CADDY_USER:-caddy}" "${PROBE_CONSOLE:-admin.${PLATFORM_HOST:-ecms.tadreb.live}}"
  "${SSH[@]}" "$cmd" <<'REMOTE'
set -uo pipefail
trap '' HUP PIPE
main() {
MODE=$1; REL=$2; HOME_DIR=$3; API_ENV=$4; CADDY_ADMIN=$5; CADDY_CONFIG=$6; API_HEALTH=$7; RUN_AS=$8; PLATFORM=$9
SITE_SERVES=${10}; WAIT=${11}; TS=${12}; NEED_FILES=${13}; CENTER=${14}; CADDY_USER=${15}; CONSOLE_HOST=${16}
# canonical paths: the live release is compared with release paths
HOME_DIR=$(readlink -f "$HOME_DIR"); [ -n "$REL" ] && [ -d "$REL" ] && REL=$(readlink -f "$REL")
CUR_LINK=$HOME_DIR/current; RELEASES=$HOME_DIR/releases
LIVE=$(readlink -f "$CUR_LINK" || true)
if [ "$MODE" = rollback ]; then
  if [ -z "$REL" ]; then
    # the newest release older than the live one
    REL=$(ls -1d "$RELEASES"/2* 2>/dev/null | sort | awk -v live="$LIVE" '$0 < live' | tail -1)
    [ -n "$REL" ] || { echo "no release older than $LIVE: nothing changed"; exit 1; }
  else
    REL=$RELEASES/$REL
  fi
  [ -d "$REL/api" ] || { echo "no release $REL: nothing changed"; exit 1; }
  [ "$REL" != "$LIVE" ] || { echo "$REL is already live: nothing changed"; exit 1; }
fi

# ── what the live Caddy routes (its running config: the admin API, else the adapted file) ──
CFG=$(curl -fsS --max-time 5 "$CADDY_ADMIN/config/" 2>/dev/null || caddy adapt --config "$CADDY_CONFIG" --adapter caddyfile 2>/dev/null || true)
SITE_PORT=$(sed -n 's/^SITE_PORT=//p' "$API_ENV" 2>/dev/null | tail -1 | tr -d '\r"'); SITE_PORT=${SITE_PORT:-3001}
if [ -z "$CFG" ]; then
  # unknown: the floors assume the worst
  echo "! WARN the live Caddy config could not be read: assuming the /admin redirects, the ecms-site routes and the console's host are on"
  REDIRECTS=1; TO_SITE=1; TO_CENTERS=1; CONSOLE=1; CONSOLE_SEEN=0
else
  REDIRECTS=0; case $CFG in *'"/admin{http.request.uri}"'*) REDIRECTS=1 ;; esac
  # the platform_site snippet marks its ecms-site route (vars ecms_upstream site), center_site its own (vars
  # ecms_upstream center), whatever port they dial; a set dialing ecms-site unmarked is the platform's (before Phase 3)
  TO_CENTERS=0; case $CFG in *'"ecms_upstream":"center"'*) TO_CENTERS=1 ;; esac
  TO_SITE=0; case $CFG in *'"ecms_upstream":"site"'*) TO_SITE=1 ;; esac
  # Phase 7: (platform_console) marks its set (vars ecms_surface console): the console on its own host
  CONSOLE=0; case $CFG in *'"ecms_surface":"console"'*) CONSOLE=1 ;; esac
  CONSOLE_SEEN=$CONSOLE
  if [ "$TO_CENTERS" = 0 ]; then case $CFG in *"\"dial\":\"127.0.0.1:$SITE_PORT\""*) TO_SITE=1 ;; esac; fi
fi
SERVES=$TO_SITE; [ "$SITE_SERVES" = 1 ] && SERVES=1
# Caddy routes something to ecms-site: the platform, the centers' sites, or both
NEEDS_SITE=0; { [ "$TO_SITE" = 1 ] || [ "$TO_CENTERS" = 1 ]; } && NEEDS_SITE=1
SITE_UNIT=0; systemctl cat ecms-site >/dev/null 2>&1 && SITE_UNIT=1
echo "live Caddy: /admin redirects $([ $REDIRECTS = 1 ] && echo on || echo off), platform → ecms-site $([ $TO_SITE = 1 ] && echo on || echo off), center sites → ecms-site $([ $TO_CENTERS = 1 ] && echo on || echo off), console host $([ $CONSOLE = 1 ] && echo on || echo off); ecms-site unit $([ $SITE_UNIT = 1 ] && echo installed || echo 'not installed')"
# the unit drops DB_PASSWORD: without SITE_DATABASE_URL ecms-site cannot reach its database (key name only, never a value)
if [ "$SITE_UNIT" = 1 ] && ! grep -Eq '^SITE_DATABASE_URL=.' "$API_ENV" 2>/dev/null; then
  echo "REFUSED: the ecms-site unit is installed, but $API_ENV sets no SITE_DATABASE_URL (docs/OPS.md §12.2): nothing changed"; exit 1
fi

# what the live Caddy sends to ecms-site, for the messages
routed() { if [ "$TO_SITE" = 1 ] && [ "$TO_CENTERS" = 1 ]; then echo "the platform and the centers' sites"; elif [ "$TO_SITE" = 1 ]; then echo "the platform"; else echo "the centers' sites"; fi; }

# floor TARGET → 0 when TARGET may be live with this Caddy config (and is a whole release)
floor() {
  local f
  for f in VERSION api/dist/main.js web/index.html; do
    [ -f "$1/$f" ] || { echo "REFUSED: $1 is not a complete release (no $f)"; return 1; }
  done
  if [ "$REDIRECTS" = 1 ] && ! grep -Eqs '^markers=(.* )?admin-base-capable( |$)' "$1/VERSION"; then
    echo "REFUSED: $1 is below the admin-base-capable marker while Caddy redirects the console to /admin: roll Caddy back first (docs/OPS.md §5)"; return 1
  fi
  if [ "$NEEDS_SITE" = 1 ] && [ ! -f "$1/api/dist/site/main.js" ]; then
    echo "REFUSED: $1 has no ecms-site (dist/site/main.js) while Caddy routes $(routed) to it: roll Caddy back first (docs/OPS.md §5)"; return 1
  fi
  if [ "$TO_CENTERS" = 1 ] && ! grep -Eqs '^markers=(.* )?center-sites( |$)' "$1/VERSION"; then
    echo "REFUSED: $1 is below the center-sites marker while Caddy routes the centers' sites to ecms-site: roll Caddy back first (docs/OPS.md §5)"; return 1
  fi
  if [ "$NEEDS_SITE" = 1 ] && [ "$SITE_UNIT" = 0 ]; then
    echo "REFUSED: Caddy routes $(routed) to ecms-site, but its unit is not installed (docs/OPS.md §12.2)"; return 1
  fi
  # Phase 7: an older API answers the console's host as an unknown center (and the marketing host's /admin 308s there)
  if [ "$CONSOLE" = 1 ] && ! grep -Eqs '^markers=(.* )?console-host( |$)' "$1/VERSION"; then
    echo "REFUSED: $1 is below the console-host marker while Caddy serves the console on its own host: roll Caddy back first (docs/OPS.md §5, §4.8)"; return 1
  fi
  return 0
}

# the site bundles (site-<sha8>.js, site-tags-<sha8>.js: scripts/site-bundles.mjs) of the release live NOW into TARGET's
# web/, before the switch: until ecms-site restarts, the old process still links its own (with their SRI), and a page
# rendered just before keeps asking for them — Caddy serves current/web, so they must be there. Content-addressed: a
# copy never replaces other bytes. Only the live release's own pair (its site.js / site-tags.js hash), so nothing piles up.
carry_bundles() {
  local from; from=$(readlink -f "$CUR_LINK" 2>/dev/null || true)
  [ -n "$from" ] && [ "$from" != "$1" ] && [ -d "$from/web" ] && [ -d "$1/web" ] || return 0
  local f h name
  for f in site.js site-tags.js; do
    [ -f "$from/web/$f" ] || continue
    h=$(sha256sum "$from/web/$f" | cut -c1-8); name=${f%.js}-$h.js
    if [ -f "$from/web/$name" ] && [ ! -e "$1/web/$name" ]; then
      cp -p "$from/web/$name" "$1/web/$name" && echo "site bundle carried: $name"
    fi
  done
  return 0
}

# activate TARGET → 0 when both processes are healthy on it
activate() {
  carry_bundles "$1"
  ln -sfn "$1" "$CUR_LINK"
  systemctl restart ecms-api
  # ecms-site at once, not after the API's health wait: until it restarts it hands out, as the centers' fallback, the
  # index.html of the release before, whose chunks this one no longer has (while it restarts Caddy's fail-open
  # answers with this release's own)
  local site=0
  if [ "$SITE_UNIT" = 1 ]; then
    if [ -f "$1/api/dist/site/main.js" ]; then
      systemctl restart ecms-site; site=1
    else
      # an older release without the renderer (Caddy does not route to it: the floor)
      systemctl stop ecms-site; echo "ecms-site stopped: $1 has no renderer"
    fi
  fi
  local ok=0
  for _ in $(seq 1 "$WAIT"); do curl -fs "$API_HEALTH" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
  [ $ok = 1 ] || { echo "ecms-api UNHEALTHY on $1"; journalctl -u ecms-api -n 40 --no-pager 2>/dev/null; return 1; }
  echo "ecms-api healthy: $(head -n1 "$1/VERSION")"
  if [ "$site" = 1 ]; then
    local check=$1/ops/site-check.mjs; [ -f "$check" ] || check=$NEWEST_CHECK
    # as the app's user, like the migrations: release code never runs as root
    if ! sudo -u "$RUN_AS" node --env-file="$API_ENV" "$check" --release "$1" --wait "$WAIT"; then
      echo "ecms-site UNHEALTHY on $1"; journalctl -u ecms-site -n 40 --no-pager 2>/dev/null; return 1
    fi
  fi
  local got
  if [ "$SERVES" = 1 ]; then
    got=$(curl -sS -o /dev/null -w '%{http_code} %{content_type}' --max-time 10 -H "Host: $PLATFORM" "http://127.0.0.1:$SITE_PORT/" 2>/dev/null || true)
    case $got in
      "200 text/html"*) echo "ecms-site serves $PLATFORM/ (200 HTML)" ;;
      *) echo "ecms-site does NOT serve $PLATFORM/: HTTP ${got:-no answer}"; return 1 ;;
    esac
  fi
  # Phase 7: Caddy serves the console on its own host — the API must boot it as the console (CONSOLE_HOST in api.env);
  # else the console is unreachable (the marketing host's /admin 308s there)
  if [ "$CONSOLE_SEEN" = 1 ]; then
    local boot; boot=$(curl -sS --max-time 10 -H "Host: $CONSOLE_HOST" "${API_HEALTH%/api/public/health}/api/boot" 2>/dev/null || true)
    case $boot in
      *'"surface":"console"'*) echo "ecms-api boots $CONSOLE_HOST as the console" ;;
      *) echo "ecms-api does NOT boot $CONSOLE_HOST as the console (CONSOLE_HOST in $API_ENV?): $(printf '%s' "$boot" | head -c 200)"; return 1 ;;
    esac
  fi
  # the centers' sites: a center's published home, or (no site) the SPA's index.html of THIS release, byte for byte
  if [ "$TO_CENTERS" = 1 ]; then
    local body; body=$(mktemp)
    got=$(curl -sS -o "$body" -w '%{http_code} %{content_type}' --max-time 10 -H "Host: $CENTER" "http://127.0.0.1:$SITE_PORT/" 2>/dev/null || true)
    case $got in
      "200 text/html"*)
        if grep -q '<ecms-root' "$body" && ! cmp -s "$body" "$1/web/index.html"; then
          rm -f "$body"; echo "ecms-site's fallback for $CENTER/ is not $1/web/index.html (WEB_DIST_DIR?)"; return 1
        fi
        echo "ecms-site serves $CENTER/ (200 HTML)" ;;
      *) rm -f "$body"; echo "ecms-site does NOT serve $CENTER/: HTTP ${got:-no answer}"; return 1 ;;
    esac
    rm -f "$body"
  fi
  return 0
}

# restamp TARGET: TARGET's own `migrate --all`, before it goes (back) live. migrate.js stamps tenants.schema_version with
# its release's newest migration, and a release's jobs (monthly billing, the attendance sweep, LMS sync) take only the
# centers stamped with exactly theirs: an older release put back after a newer one migrated would skip every center until
# the next deploy. On a database ahead of TARGET it applies nothing (expand-only migrations) and only re-stamps. A
# failure is reported and never stops the way back.
restamp() {
  if ( cd "$1/api" && sudo -u "$RUN_AS" node --env-file="$API_ENV" dist/cli/migrate.js --all ); then
    echo "schema versions re-stamped by $1"
  else
    echo "! WARN the schema versions were not re-stamped by $1: its jobs may skip the centers until the next deploy (run its dist/cli/migrate.js --all by hand, docs/OPS.md §5)"
  fi
}

# the site check script of the newest release that has one (an older target may predate it)
NEWEST_CHECK=$(ls -1d "$RELEASES"/2*/ops/site-check.mjs 2>/dev/null | sort | tail -1)

if [ "$MODE" = preflight ]; then
  # before the upload: a deploy must not start when Caddy routes to an ecms-site this box cannot run
  if [ "$NEEDS_SITE" = 1 ] && [ "$SITE_UNIT" = 0 ]; then echo "REFUSED: Caddy routes $(routed) to ecms-site, but its unit is not installed (docs/OPS.md §12.2): nothing changed"; exit 1; fi
  if [ "$SITE_SERVES" = 1 ] && [ "$SITE_UNIT" = 0 ]; then echo "REFUSED: SITE_SERVES=1 checks ecms-site's \`/\`, but its unit is not installed (docs/OPS.md §12.2): nothing changed"; exit 1; fi
  # the nightly pg_dump holds a share lock on every table it dumps: a migration's ALTER would wait behind it (live
  # requests queued behind the ALTER) until lock_timeout, then fail the deploy
  case $(systemctl is-active ecms-backup 2>/dev/null) in
    active|activating|reloading|deactivating) echo "REFUSED: the nightly backup (ecms-backup) is running; deploy once it has ended (systemctl status ecms-backup): nothing changed"; exit 1 ;;
  esac
  # uploaded media: the default ./.data/files lies inside the release, which ecms-api cannot write (ProtectSystem=strict)
  # and which goes with the next deploy. A path, no secret: printed.
  if [ "$NEED_FILES" = 1 ]; then
    FILES=$(sed -n 's/^FILES_DIR=//p' "$API_ENV" 2>/dev/null | tail -1 | tr -d "\r\"'")
    # Phase 5 (docs/OPS.md §12.4): with MEDIA_STORAGE=spaces the API writes uploads to the bucket; FILES_DIR only serves
    # what is still on disk (until media-migrate --prune-local, and Caddy's 302 to the CDN covers a miss), so what is
    # wrong there is a warning, never a refusal
    STORAGE=$(sed -n 's/^MEDIA_STORAGE=//p' "$API_ENV" 2>/dev/null | tail -1 | tr -d "\r\"' ")
    media_fail() {
      if [ "$STORAGE" = spaces ]; then echo "WARN: ${1%: nothing changed} — MEDIA_STORAGE=spaces: uploads go to the bucket, the deploy goes on"; return 0; fi
      echo "REFUSED: $1"; exit 1
    }
    FILES_OK=1
    case $FILES in
      /*) [ -d "$FILES" ] || { media_fail "FILES_DIR=$FILES does not exist: create it as docs/OPS.md §12.4 says: nothing changed"; FILES_OK=0; }
          [ "$FILES_OK" = 0 ] || sudo -u "$RUN_AS" test -w "$FILES" || media_fail "FILES_DIR=$FILES is not writable by $RUN_AS (docs/OPS.md §12.4): nothing changed" ;;
      *) media_fail "this release stores uploaded media, but $API_ENV sets no absolute FILES_DIR (production: FILES_DIR=/var/lib/ecms/files, docs/OPS.md §12.4): nothing changed"; FILES_OK=0 ;;
    esac
    # what lies under it: the platform's p/<aa>/ and each center's t<id>/<aa>/ (docs/SAAS-DESIGN.md §6). The API writes
    # new files into them (a directory restored or created as root would refuse every upload of that center), Caddy
    # reads them for /files/* (one it cannot enter is a 404 for every image there)
    if [ "$FILES_OK" = 1 ]; then
      bad=$(sudo -u "$RUN_AS" find "$FILES" -mindepth 1 -maxdepth 2 -type d ! -writable -print -quit 2>/dev/null)
      [ -z "$bad" ] || media_fail "$bad (under FILES_DIR) is not writable by $RUN_AS: chown -R $RUN_AS it (docs/OPS.md §12.4): nothing changed"
      if id "$CADDY_USER" >/dev/null 2>&1; then
        bad=$(sudo -u "$CADDY_USER" find "$FILES" -type d \( ! -readable -o ! -executable \) -print -quit 2>/dev/null)
        [ -z "$bad" ] || media_fail "$bad (under FILES_DIR) cannot be read by $CADDY_USER, which serves /files/* (docs/OPS.md §12.4): nothing changed"
      fi
    fi
    if [ "$STORAGE" = spaces ]; then echo "uploaded media: the bucket (MEDIA_STORAGE=spaces); FILES_DIR=${FILES:-unset}"
    else echo "uploaded media: FILES_DIR=$FILES"; fi
  fi
  exit 0
fi

# the log holds journal lines: readable by root only
(umask 077 && : >> "$HOME_DIR/deploy-$TS.log")
exec > >(tee -p -a "$HOME_DIR/deploy-$TS.log") 2>&1
echo "log: $HOME_DIR/deploy-$TS.log"
floor "$REL" || exit 1
PREV=$LIVE
echo "→ $MODE: $PREV → $REL"
# a deploy migrated with REL itself (before the switch); a rollback puts back a release that did not
[ "$MODE" = rollback ] && restamp "$REL"
if activate "$REL"; then
  if [ "$MODE" = deploy ]; then
    # keep 5 releases: this one, the one before it and the 3 newest others (names are upload timestamps)
    ls -1d "$RELEASES"/2* 2>/dev/null | sort -r | grep -vxF -e "$REL" -e "$PREV" | tail -n +4 | xargs -r rm -rf
  fi
  echo "live: $(head -n1 "$REL/VERSION") [$(sed -n 's/^markers=//p' "$REL/VERSION")]"; exit 0
fi
echo "FAILED on $REL → back to $PREV"
if [ -n "$PREV" ] && [ -d "$PREV/api" ] && floor "$PREV"; then
  restamp "$PREV"
  if activate "$PREV"; then
    echo "rolled back: $(head -n1 "$PREV/VERSION")"
    # a release that failed its checks never stays where a later --rollback would pick it (this log keeps the story)
    [ "$MODE" = deploy ] && rm -rf "$REL" && echo "removed $REL"
  else
    echo "ROLLBACK UNHEALTHY too: check by hand (docs/OPS.md §5)"
  fi
else
  echo "NOT rolled back: $REL stays live; fix forward or roll Caddy back first (docs/OPS.md §5)"
fi
exit 1
}
main "$@"
REMOTE
}

# ── the transcoding worker's pause (Phase 9b, docs/OPS.md §16.5) ──
TRANSCODE_RUN=${TRANSCODE_RUN:-/run/ecms-transcode}
TRANSCODE_FLAGS=${TRANSCODE_FLAGS:-/run/ecms-transcode-flags}
# $1 pause | resume, $2 the worker's runtime directory (its state.json, only read), $3 root's flag directory (the unit
# creates it root:root 0755: root never writes into a directory the worker owns, security review #8b); exit 3 = no
# worker on this box (nothing to do)
TRANSCODE_SH='R=$2 F=$3
{ [ -d "$F" ] && [ ! -L "$F" ]; } || exit 3
if [ "$1" = pause ]; then
  touch "$F/pause"
  for _ in $(seq 1 25); do [ ! -L "$R/state.json" ] && grep -qs "\"state\":\"paused\"" "$R/state.json" && { echo "ecms-transcode paused"; exit 0; }; sleep 0.2; done
  echo "ecms-transcode: pause flag set (its state.json does not say paused: the worker is stopped or busy starting)"
else
  rm -f "$F/pause" && echo "ecms-transcode resumed"
fi'
WORKER_PAUSED=0
transcode() { local cmd; printf -v cmd '%q ' bash -c "$TRANSCODE_SH" transcode "$1" "$TRANSCODE_RUN" "$TRANSCODE_FLAGS"; "${SSH[@]}" "$cmd"; }
pause_worker() { if transcode pause; then WORKER_PAUSED=1; fi; }
resume_worker() {
  [[ $WORKER_PAUSED == 1 ]] || return 0
  WORKER_PAUSED=0
  transcode resume || echo "! WARN the transcoding worker's pause flag stayed: rm $TRANSCODE_FLAGS/pause on the VPS (the worker ignores it after 60 min)"
}
trap resume_worker EXIT

if [[ $MODE == rollback ]]; then
  echo "→ rollback to ${TARGET:-the release before the live one}"
  pause_worker
  remote rollback "$TARGET"
  resume_worker
  echo "✓ rolled back"; exit 0
fi

[[ "${1:-}" == "--skip-build" ]] || bash scripts/release.sh
SRC=${DEPLOY_SRC:-.deploy}
[[ -f $SRC/VERSION ]] || { echo "no $SRC/ — run scripts/release.sh"; exit 1; }
REL=$HOME_DIR/releases/$TS
UP=$HOME_DIR/releases/.upload-$TS
q() { printf '%q' "$1"; } # a path inside a remote command line

echo "→ pre-flight"
NEED_FILES=0; [[ -d $SRC/api/dist/core/media ]] && NEED_FILES=1
remote preflight "" "$NEED_FILES"

echo "→ upload $(head -n1 "$SRC/VERSION") [$(sed -n 's/^markers=//p' "$SRC/VERSION")] to $REL"
# into a staging name, renamed once complete: an upload cut short never looks like a release (an earlier one's
# leftovers go first)
"${SSH[@]}" "rm -rf $(q "$HOME_DIR/releases")/.upload-* && mkdir -p $(q "$UP")"
rsync -az --delete "$SRC/" "$HOST:$UP/"
"${SSH[@]}" "chown -R root:root $(q "$UP") && chmod -R a+rX,go-w $(q "$UP") && [ ! -e $(q "$REL") ] && mv $(q "$UP") $(q "$REL")"

pause_worker
echo "→ migrate platform + all centers"
if ! "${SSH[@]}" "cd $(q "$REL/api") && sudo -u $(q "${RUN_AS:-ecms}") node --env-file=$(q "${API_ENV:-/etc/ecms/api.env}") dist/cli/migrate.js --all"; then
  # migrations are expand-only: the live release keeps running on what did apply
  "${SSH[@]}" "rm -rf $(q "$REL")" && echo "MIGRATION FAILED: nothing switched, $REL removed" ||
    echo "MIGRATION FAILED: nothing switched; remove $REL by hand (never made live)"
  # the centers that did migrate carry the new schema version: the live release's jobs would skip them (the remote
  # restamp() above, for the live release)
  if "${SSH[@]}" "[ -f $(q "$HOME_DIR/current/api/dist/cli/migrate.js") ]"; then
    "${SSH[@]}" "cd $(q "$HOME_DIR/current/api") && sudo -u $(q "${RUN_AS:-ecms}") node --env-file=$(q "${API_ENV:-/etc/ecms/api.env}") dist/cli/migrate.js --all" \
      && echo "schema versions re-stamped by the live release" \
      || echo "! WARN the schema versions were not re-stamped by the live release: run its dist/cli/migrate.js --all by hand (docs/OPS.md §5)"
  fi
  exit 1
fi

echo "→ switch + restart (ecms-api, ecms-site)"
remote deploy "$REL"
resume_worker
echo "✓ deployed"
