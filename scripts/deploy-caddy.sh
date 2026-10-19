#!/usr/bin/env bash
# Ship the Caddy configuration to the app VPS (scripts/deploy.sh never touches Caddy): deploy/Caddyfile AND its snippet
# directory deploy/caddy/ (the rules, the static fallback page) go up together as one set → caddy validate → the
# M1.0 pre-flight → back up the live set (Caddyfile.bak-<ts> + caddy.bak-<ts>/) → swap → systemctl reload caddy →
# probe the live hosts → on ANY failure restore the backup and reload again. Everything after the upload runs on the
# VPS in one script that bash reads whole before running it and that ignores SIGHUP and SIGPIPE: a connection dropped
# halfway never stops it (it runs to the end, probes and restore included), and from the swap on its output also goes
# to /etc/caddy/deploy-caddy-<timestamp>.log, to read afterwards.
# Usage: scripts/deploy-caddy.sh [--dry-run] [--rollback Caddyfile.bak-<timestamp>]
#   --dry-run    upload, validate, pre-flight and show the diff against the live set; nothing is swapped or reloaded
#   --rollback   ship a backup already on the VPS (/etc/caddy/Caddyfile.bak-<…>, with its caddy.bak-<…>/ when it has
#                one) instead of deploy/, the same way: validate, back up the live set, swap, reload, probe, restore
# Pre-flight (refused before anything changes, docs/OPS.md §4.2, §4.7): a set with the console's /admin 308s needs the
# live release's VERSION to carry `admin-base-capable`; a set that routes the platform to ecms-site needs ecms-site to
# answer `/` with 200 HTML first; a set that routes the centers' sites to ecms-site (center_site) needs the live release
# to carry `center-sites` and ecms-site to answer a center's `/` with 200 HTML — the live release's index.html byte for
# byte when that center has no published site; a set with wildcard TLS needs CF_API_TOKEN in Caddy's env file; a set
# with the console's own block (Phase 7, platform_console: `"ecms_surface":"console"`) needs the live release to carry
# `console-host` and the API to boot that host as the console (CONSOLE_HOST set in api.env, docs/OPS.md §4.8); a set
# that moves the console off the platform host (platform_marketing) must carry the console's block too.
# Probes: the health ones always (SPA, API, noindex, X-Frame-Options, immutable chunk); a feature's (/__site/* → 404,
# robots.txt, www, /files/*, /__preview/*, the portal's noindex) only when the shipped set has its rule, so an older Caddyfile ships (or
# rolls back) too; in the M1.0 state the platform's `/` must be ecms-site's (X-ECMS-Renderer: site), /site.css a
# stylesheet and its old console paths 308 to /admin; in the center-site state a center's `/` and robots.txt must be
# ecms-site's (its fallback: the live index.html byte for byte); a center's /__preview/* must be the API's whenever the
# set routes it there (center_site, or a (center) snippet importing the preview). Phase 7: with the console's block, its
# /login is the SPA with noindex, its old /admin paths 308 without the prefix, its boot is the console's (the first
# probe waits up to 60 s for the host's certificate); in the marketing state the platform's /admin/login 308s to the
# console origin and clears the old refresh cookie, /signup carries COOP, and its /api/auth/refresh and
# /api/platform/health are 404s (the API allowlist).
# Env: DEPLOY_HOST (root@162.243.84.124), PLATFORM_HOST (ecms.tadreb.live), PROBE_CENTER (demo.ecms.tadreb.live: a live
# center), PROBE_CONSOLE (admin.<PLATFORM_HOST>: the console's own host), CONSOLE_ORIGIN (https://<PROBE_CONSOLE>: the
# marketing state's 308 target), CADDY_ETC (/etc/caddy), RELEASE_DIR (/srv/ecms/current), SITE_UPSTREAM
# (127.0.0.1:3001), API_UPSTREAM (127.0.0.1:3000), CADDY_ENV_FILE (/etc/caddy/caddy.env); CADDYFILE (deploy/Caddyfile; the caddy/ directory next to it ships with it), PROBE_SCHEME /
# PROBE_PORT (https / 443) only for a local rehearsal (scripts/test/caddy.spec.ts). Rollback order: docs/OPS.md §5.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:-root@162.243.84.124}
SSH=(ssh -o BatchMode=yes "$HOST")
usage() { echo "usage: $0 [--dry-run] [--rollback Caddyfile.bak-<timestamp>]"; exit 2; }
DRY=0
BACKUP=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --rollback) [[ $# -ge 2 ]] || usage; BACKUP=$2; shift ;;
    *) usage ;;
  esac
  shift
done
# a backup's name only (it is quoted into a remote command): no path, no quote, no space
[[ -z "$BACKUP" || "$BACKUP" =~ ^Caddyfile\.bak-[A-Za-z0-9._-]+$ ]] || { echo "--rollback takes a name such as Caddyfile.bak-20261008120000"; exit 2; }
SRC=${CADDYFILE:-deploy/Caddyfile}
SNIPS=$(dirname "$SRC")/caddy
[[ -n "$BACKUP" || -f "$SRC" ]] || { echo "no $SRC"; exit 1; }

TS=$(date +%Y%m%d%H%M%S)
ETC=${CADDY_ETC:-/etc/caddy}
STAGE=$ETC/ship-$TS

if [[ -n "$BACKUP" ]]; then
  echo "→ rollback: $HOST:$ETC/$BACKUP (and ${BACKUP/Caddyfile/caddy}/ if there) becomes the candidate $STAGE"
  "${SSH[@]}" "test -f '$ETC/$BACKUP' || { echo 'no $ETC/$BACKUP: nothing changed'; exit 1; }; mkdir -m 0755 '$STAGE' && cp -p '$ETC/$BACKUP' '$STAGE/Caddyfile' &&
    if [ -d '$ETC/${BACKUP/Caddyfile/caddy}' ]; then cp -a '$ETC/${BACKUP/Caddyfile/caddy}' '$STAGE/caddy'; fi"
else
  echo "→ upload $SRC$([[ -d $SNIPS ]] && echo " + $SNIPS/") to $HOST:$STAGE"
  PACK=$(mktemp -d); trap 'rm -rf "$PACK"' EXIT
  cp "$SRC" "$PACK/Caddyfile"
  [[ -d $SNIPS ]] && cp -R "$SNIPS" "$PACK/caddy"
  tar -C "$PACK" -cf - . | "${SSH[@]}" "mkdir -m 0755 '$STAGE' && tar --no-same-owner -C '$STAGE' -xf - && chmod -R u=rwX,go=rX '$STAGE'"
fi

echo "→ validate$([[ $DRY == 1 ]] && echo ', pre-flight (dry run)' || echo ', pre-flight, back up, swap, reload, probe')"
"${SSH[@]}" bash -s -- "$STAGE" "$ETC" "$TS" "$DRY" "${PLATFORM_HOST:-ecms.tadreb.live}" "${PROBE_CENTER:-demo.ecms.tadreb.live}" \
  "${PROBE_SCHEME:-https}" "${PROBE_PORT:-443}" "${RELEASE_DIR:-/srv/ecms/current}" "${SITE_UPSTREAM:-127.0.0.1:3001}" \
  "${CADDY_ENV_FILE:-/etc/caddy/caddy.env}" "${PROBE_CONSOLE:-admin.${PLATFORM_HOST:-ecms.tadreb.live}}" "${API_UPSTREAM:-127.0.0.1:3000}" \
  "${CONSOLE_ORIGIN:-https://${PROBE_CONSOLE:-admin.${PLATFORM_HOST:-ecms.tadreb.live}}}" <<'REMOTE'
set -uo pipefail
# a dropped connection: no SIGHUP, and writes to the gone reader fail instead of killing the script
trap '' HUP PIPE
# one function, called on the last line: bash runs nothing before it has read all of it
main() {
STAGE=$1; ETC=$2; TS=$3; DRY=$4; PLATFORM=$5; CENTER=$6; SCHEME=$7; PORT=$8; RELEASE=$9; SITE=${10}; CADDY_ENV=${11}
CONSOLE_HOST=${12}; API=${13}; CONSOLE_ORIGIN=${14}
NEW=$STAGE/Caddyfile; NEW_SNIPS=$STAGE/caddy
LIVE=$ETC/Caddyfile; LIVE_SNIPS=$ETC/caddy
BAK=$ETC/Caddyfile.bak-$TS; BAK_SNIPS=$ETC/caddy.bak-$TS; LOG=$ETC/deploy-caddy-$TS.log
TMP=$(mktemp -d /tmp/deploy-caddy-XXXXXX) || { echo "no temp directory: nothing changed"; rm -rf "$STAGE"; exit 1; }
trap 'rm -rf "$TMP"' EXIT
drop() { rm -rf "$STAGE"; }

# run caddy as the caddy user when there is one (the log files it opens keep their owner), as Release 0 did
if id caddy >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then AS=(sudo -u caddy); else AS=(); fi
# the candidate's effective config (JSON): what it really routes, whatever the files look like (a snippet file that is
# never imported routes nothing). adapt loads no module; a set it cannot adapt fails validate below.
"${AS[@]}" caddy adapt --config "$NEW" --adapter caddyfile >"$TMP/new.json" 2>/dev/null || : >"$TMP/new.json"
# wildcard TLS: the Cloudflare provider checks its token when the config loads, validate included. Read from Caddy's env
# file into this shell only (never an argument, never printed); every caddy output below is redacted.
WILDCARD=0
if grep -qF '"name":"cloudflare"' "$TMP/new.json"; then
  WILDCARD=1
  if [ -r "$CADDY_ENV" ]; then
    while IFS= read -r line || [ -n "$line" ]; do case $line in CF_API_TOKEN=?*) export CF_API_TOKEN="${line#CF_API_TOKEN=}" ;; esac; done < "$CADDY_ENV"
  fi
  # the token must reach `caddy validate`: sudo resets the environment (and sudo / sudo-rs differ on --preserve-env);
  # runuser (util-linux) keeps it, never an argument
  if [ ${#AS[@]} -gt 0 ]; then AS=(runuser -u caddy --); fi
fi
redact() { awk '{ t = ENVIRON["CF_API_TOKEN"]; if (t != "") while ((i = index($0, t)) > 0) $0 = substr($0, 1, i - 1) "<redacted>" substr($0, i + length(t)); print }'; }
refuse() { echo "REFUSED: $1: nothing changed"; drop; exit 1; }
if [ "$WILDCARD" = 1 ] && [ -z "${CF_API_TOKEN:-}" ]; then
  refuse "this set has wildcard TLS, but $CADDY_ENV has no CF_API_TOKEN (docs/OPS.md §4.4)"
fi

if ! "${AS[@]}" caddy validate --config "$NEW" --adapter caddyfile >"$TMP/validate.log" 2>&1; then
  tail -20 "$TMP/validate.log" | redact; drop
  echo "INVALID: nothing changed"; exit 1
fi
echo "valid"
REDIRECTS=0; grep -qF '"/admin{http.request.uri}"' "$TMP/new.json" && REDIRECTS=1
# the platform_site snippet marks its ecms-site route (vars ecms_upstream site), center_site its own (vars
# ecms_upstream center); a set may also dial $SITE without either (then it is the platform's, as before Phase 3)
MARKED=0; grep -qF '"ecms_upstream":"site"' "$TMP/new.json" && MARKED=1
CENTERS=0; grep -qF '"ecms_upstream":"center"' "$TMP/new.json" && CENTERS=1
DIALS=0; grep -qF "\"dial\":\"$SITE\"" "$TMP/new.json" && DIALS=1
# the builder's draft preview on center hosts: center_site routes it, and so does a (center) snippet that imports it
# (Phase 3: the preview and share links work while the center-site switch is off)
CENTER_PREVIEW=$CENTERS
if [ "$CENTER_PREVIEW" = 0 ] && [ -f "$NEW_SNIPS/center.caddy" ] && awk '/^\(center\) \{/{on=1; next} on && /^\}/{on=0} on && /import preview/{f=1} END{exit !f}' "$NEW_SNIPS/center.caddy"; then
  CENTER_PREVIEW=1
fi
TO_SITE=0; { [ "$MARKED" = 1 ] || { [ "$DIALS" = 1 ] && [ "$CENTERS" = 0 ]; }; } && TO_SITE=1
IDX=$RELEASE/web/index.html
# Phase 7: the console's own block (platform_console) and the marketing state (platform_marketing) mark themselves
CONSOLE=0; grep -qF '"ecms_surface":"console"' "$TMP/new.json" && CONSOLE=1
MARKETING=0; grep -qF '"ecms_surface":"marketing"' "$TMP/new.json" && MARKETING=1
API_DIALS=0; grep -qF "\"dial\":\"$API\"" "$TMP/new.json" && API_DIALS=1

# ── pre-flight: nothing has changed yet ──
if [ "$MARKED" = 1 ] && [ "$DIALS" = 0 ]; then
  refuse "this set routes the platform to ecms-site, but not at $SITE (SITE_UPSTREAM): the pre-flight would check another process"
fi
if [ "$CENTERS" = 1 ] && [ "$DIALS" = 0 ]; then
  refuse "this set routes the centers' sites to ecms-site, but not at $SITE (SITE_UPSTREAM): the pre-flight would check another process"
fi
if [ "$REDIRECTS" = 1 ] && ! grep -Eqs '^markers=(.* )?admin-base-capable( |$)' "$RELEASE/VERSION"; then
  refuse "this set redirects the console's old paths to /admin, but the live release ($RELEASE/VERSION) is not admin-base-capable (docs/OPS.md §3)"
fi
if [ "$TO_SITE" = 1 ]; then
  site_code=$(curl -sS -o "$TMP/site.html" -D "$TMP/site.h" -w '%{http_code}' --max-time 10 -H "Host: $PLATFORM" "http://$SITE/" 2>/dev/null || true)
  site_type=$(tr -d '\r' < "$TMP/site.h" 2>/dev/null | grep -i '^content-type:' | head -1)
  if [ "$site_code" != 200 ] || [[ "$site_type" != *text/html* ]] || ! tr -d '\r' < "$TMP/site.h" | grep -qi '^x-ecms-renderer: site$'; then
    refuse "this set routes the platform to ecms-site, but $SITE answers $PLATFORM/ with HTTP $site_code (${site_type:-no content type}): deploy the code and start ecms-site first (docs/OPS.md §4.2)"
  fi
  echo "pre-flight: ecms-site answers $PLATFORM/ (200 HTML)"
fi
# the centers' sites (center_site): the code first — a release with the center renderer — and an ecms-site whose
# fallback is the live SPA (it reads index.html at its start: one left running on an older release would hand out an
# index.html whose chunks are gone)
if [ "$CENTERS" = 1 ]; then
  if ! grep -Eqs '^markers=(.* )?center-sites( |$)' "$RELEASE/VERSION"; then
    refuse "this set routes the centers' sites to ecms-site, but the live release ($RELEASE/VERSION) has no center-sites marker: deploy the code first (docs/OPS.md §4.7)"
  fi
  c_code=$(curl -sS -o "$TMP/center.html" -D "$TMP/center.h" -w '%{http_code}' --max-time 10 -H "Host: $CENTER" "http://$SITE/" 2>/dev/null || true)
  c_type=$(tr -d '\r' < "$TMP/center.h" 2>/dev/null | grep -i '^content-type:' | head -1)
  if [ "$c_code" != 200 ] || [[ "$c_type" != *text/html* ]] || ! tr -d '\r' < "$TMP/center.h" | grep -qi '^x-ecms-renderer: site$'; then
    refuse "this set routes the centers' sites to ecms-site, but $SITE answers $CENTER/ with HTTP $c_code (${c_type:-no content type}): deploy the code and start ecms-site first (docs/OPS.md §4.7)"
  fi
  if grep -q '<ecms-root' "$TMP/center.html"; then
    cmp -s "$TMP/center.html" "$IDX" ||
      refuse "this set routes the centers' sites to ecms-site, but its answer for $CENTER/ (the SPA's fallback) is not the live release's $IDX: restart ecms-site (docs/OPS.md §4.7)"
    echo "pre-flight: ecms-site answers $CENTER/ (200 HTML: the SPA's index.html, byte for byte)"
  else
    echo "pre-flight: ecms-site answers $CENTER/ (200 HTML: its published site)"
  fi
fi
# the console on its own host (Phase 7, docs/OPS.md §4.8): the code first (console-host), then the API booting that host
# as the console (CONSOLE_HOST in api.env + a restart); the marketing state never ships without the console's block
if [ "$MARKETING" = 1 ] && [ "$CONSOLE" = 0 ]; then
  refuse "this set moves the console off $PLATFORM (platform_marketing) but has no console block (platform_console): the console would be unreachable"
fi
if [ "$CONSOLE" = 1 ]; then
  if ! grep -Eqs '^markers=(.* )?console-host( |$)' "$RELEASE/VERSION"; then
    refuse "this set serves the console on its own host, but the live release ($RELEASE/VERSION) has no console-host marker: deploy the code first (docs/OPS.md §4.8)"
  fi
  if [ "$API_DIALS" = 0 ]; then
    refuse "this set serves the console on its own host, but routes no API at $API (API_UPSTREAM): the pre-flight would check another process"
  fi
  boot=$(curl -sS --max-time 10 -H "Host: $CONSOLE_HOST" "http://$API/api/boot" 2>/dev/null || true)
  case $boot in
    *'"surface":"console"'*) echo "pre-flight: the API boots $CONSOLE_HOST as the console" ;;
    *) refuse "this set serves the console on $CONSOLE_HOST, but the API at $API does not boot it as the console: set CONSOLE_HOST in /etc/ecms/api.env and restart ecms-api first (docs/OPS.md §4.8)" ;;
  esac
fi
if [ "$DRY" = 1 ]; then
  diff -ru --label "live/Caddyfile" --label "new/Caddyfile" "$LIVE" "$NEW" && echo "(Caddyfile: no difference from the live file)"
  if [ -d "$LIVE_SNIPS" ] || [ -d "$NEW_SNIPS" ]; then
    mkdir -p "$TMP/none"
    diff -ru "$([ -d "$LIVE_SNIPS" ] && echo "$LIVE_SNIPS" || echo "$TMP/none")" "$([ -d "$NEW_SNIPS" ] && echo "$NEW_SNIPS" || echo "$TMP/none")" \
      && echo "(caddy/: no difference from the live snippets)"
  fi
  drop; echo "dry run: nothing swapped"; exit 0
fi

# from here on the output also goes to $LOG (tee -p: a gone reader never stops the log)
exec > >(tee -p -a "$LOG") 2>&1
echo "log: $LOG"

restore() {
  echo "FAILED: $1 → restoring $BAK$([ -d "$BAK_SNIPS" ] && echo " + $BAK_SNIPS/")"
  if cp -p "$BAK" "$LIVE" && rm -rf "$LIVE_SNIPS" && { [ ! -d "$BAK_SNIPS" ] || cp -a "$BAK_SNIPS" "$LIVE_SNIPS"; } && systemctl reload caddy; then
    echo "restored and reloaded"
  else
    echo "RESTORE FAILED: fix $LIVE by hand (backup $BAK, snippets $BAK_SNIPS)"
  fi
  drop; exit 1
}
cp -p "$LIVE" "$BAK" || { echo "cannot back up $LIVE: nothing changed"; drop; exit 1; }
if [ -d "$LIVE_SNIPS" ]; then
  cp -a "$LIVE_SNIPS" "$BAK_SNIPS" || { rm -f "$BAK"; echo "cannot back up $LIVE_SNIPS: nothing changed"; drop; exit 1; }
fi
echo "backup: $BAK$([ -d "$BAK_SNIPS" ] && echo " + $BAK_SNIPS/")"
mv -f "$NEW" "$LIVE" || restore "swap"
rm -rf "$LIVE_SNIPS" || restore "swap (snippets)"
if [ -d "$NEW_SNIPS" ]; then mv "$NEW_SNIPS" "$LIVE_SNIPS" || restore "swap (snippets)"; fi
drop
systemctl reload caddy || restore "systemctl reload caddy"

# ── probes (straight at this Caddy: --resolve skips DNS and Cloudflare) ──
H=$TMP/probe.h; B=$TMP/probe.b
# fetch HOST PATH [METHOD] → the status code; headers in $H, body in $B
fetch() {
  curl -sS -o "$B" -D "$H" -w '%{http_code}' --max-time 15 --path-as-is --resolve "$1:$PORT:127.0.0.1" -X "${3:-GET}" \
    "$SCHEME://$1:$PORT$2" 2>/dev/null || true # curl writes 000 itself when it gets no answer
}
header() { tr -d '\r' < "$H" | grep -i "^$1:" | head -1 | cut -d: -f2- | sed 's/^ *//'; }
FAILS=()
check() { # LABEL WANTED-STATUS GOT-STATUS [WHAT-IS-WRONG CONDITION-STATUS (0 = fine)]
  if [ "$3" != "$2" ]; then FAILS+=("$1: HTTP $3, expected $2"); echo "  ✗ $1 ($3)"; return; fi
  if [ $# -ge 5 ] && [ "$5" != 0 ]; then FAILS+=("$1: $4"); echo "  ✗ $1 ($4)"; return; fi
  echo "  ✓ $1"
}
has() { grep -q "$1" "$B"; echo $?; }
spa() { grep -q '<ecms-root' "$B"; echo $?; }
notspa() { grep -q '<ecms-root' "$B" && echo 1 || echo 0; }
site() { [ "$(header X-ECMS-Renderer)" = site ]; echo $?; }
# a feature's probes run only when the shipped (now live) set routes it: its effective config (a snippet defined but
# never imported routes nothing), else the files' text
feature() {
  if [ -s "$TMP/new.json" ]; then grep -qF -- "$1" "$TMP/new.json" && return 0; else grep -rqsF -- "$3" "$LIVE" "$LIVE_SNIPS" && return 0; fi
  echo "  - $2 probes skipped: the shipped set has no $2 rule"; return 1
}

sleep 1
# health: whatever the file's age
if [ "$TO_SITE" = 1 ]; then
  s=$(fetch "$PLATFORM" /); [ "$(site)" = 0 ] && [[ "$(header Content-Type)" == text/html* ]]
  check "platform / (ecms-site)" 200 "$s" "X-ECMS-Renderer '$(header X-ECMS-Renderer)', Content-Type '$(header Content-Type)'" $?
else
  s=$(fetch "$PLATFORM" /); check "platform /" 200 "$s"
fi
if [ "$MARKETING" = 1 ]; then
  # Phase 7: the console's old mount point 308s to the console origin and clears the old refresh cookie
  s=$(fetch "$PLATFORM" /admin/login); loc=$(header Location); ck=$(tr -d '\r' < "$H" | grep -ci '^set-cookie: __Host-ecms_rt=; Max-Age=0')
  [ "$loc" = "$CONSOLE_ORIGIN/login" ] && [ "$ck" -ge 1 ]
  check "platform /admin/login → 308 $CONSOLE_ORIGIN/login (cookie cleared)" 308 "$s" "Location '$loc', cookie clearings $ck" $?
  # the SPA's pages left there (the signup wizard: COOP); its index names the hashed main bundle probed below
  s=$(fetch "$PLATFORM" /signup); [ "$(spa)" = 0 ] && [ "$(header Cross-Origin-Opener-Policy)" = same-origin ]
  check "platform /signup (SPA, COOP same-origin)" 200 "$s" "not the SPA, or COOP '$(header Cross-Origin-Opener-Policy)'" $?
else
  s=$(fetch "$PLATFORM" /admin/login); check "platform /admin/login (SPA)" 200 "$s" "not the SPA" "$(spa)"
fi
MAIN=$(grep -o 'main-[0-9A-Za-z_-]*\.js' "$B" | head -1)
if [ "$TO_SITE" = 1 ]; then
  # the stylesheet every site page links (a file of the SPA's build, served by Caddy)
  s=$(fetch "$PLATFORM" /site.css); [[ "$(header Content-Type)" == text/css* ]]
  check "platform /site.css" 200 "$s" "Content-Type '$(header Content-Type)'" $?
fi
s=$(fetch "$PLATFORM" /api/public/health); check "platform /api/public/health" 200 "$s" "no ok:true" "$(has '"ok":true')"
if [ "$CENTERS" = 1 ]; then
  # ecms-site's answer: the center's published home, or (no site) the live index.html byte for byte
  s=$(fetch "$CENTER" /); [ "$(site)" = 0 ] && [[ "$(header Content-Type)" == text/html* ]] && { [ "$(spa)" != 0 ] || cmp -s "$B" "$IDX"; }
  check "center / (ecms-site)" 200 "$s" "X-ECMS-Renderer '$(header X-ECMS-Renderer)', Content-Type '$(header Content-Type)', or a fallback that is not $IDX" $?
else
  s=$(fetch "$CENTER" /); check "center / (SPA)" 200 "$s" "not the SPA" "$(spa)"
fi
s=$(fetch "$CENTER" /admin/login); check "center /admin/login (SPA)" 200 "$s" "not the SPA" "$(spa)"
s=$(fetch "$CENTER" /login); check "center /login (SPA)" 200 "$s" "not the SPA" "$(spa)"
xfo=$(header X-Frame-Options); [ "$xfo" = DENY ]; check "center page X-Frame-Options DENY" 200 "$s" "X-Frame-Options '$xfo'" $?
s=$(fetch "$CENTER" /r/x); [[ "$(header X-Robots-Tag)" == noindex* ]]; check "center /r/x (noindex)" 200 "$s" "no X-Robots-Tag" $?
s=$(fetch "$CENTER" /s/x); [[ "$(header X-Robots-Tag)" == noindex* ]]; check "center /s/x (noindex)" 200 "$s" "no X-Robots-Tag" $?
s=$(fetch "$CENTER" /api/public/health); check "center /api/public/health" 200 "$s"
if [ -n "$MAIN" ]; then
  s=$(fetch "$PLATFORM" "/$MAIN"); [[ "$(header Cache-Control)" == *immutable* ]]
  check "hashed /$MAIN immutable" 200 "$s" "Cache-Control '$(header Cache-Control)'" $?
else
  FAILS+=("no main-<hash>.js in the SPA's index.html"); echo "  ✗ hashed asset (none found)"
fi
# the M1.0 state: the console's old paths go to /admin (query kept), /downloads (exact) is still the SPA's
if [ "$REDIRECTS" = 1 ]; then
  s=$(fetch "$PLATFORM" "/m/tenant?q=1"); [ "$(header Location)" = "/admin/m/tenant?q=1" ]
  check "platform /m/tenant → 308 /admin/m/tenant" 308 "$s" "Location '$(header Location)'" $?
  s=$(fetch "$PLATFORM" /downloads); check "platform /downloads (SPA)" 200 "$s" "not the SPA" "$(spa)"
fi
# Phase 7: the console's own host (its certificate comes in the background after the reload: the first probe waits for
# it, up to 60 s), and the marketing state's API allowlist and 308s
if [ "$CONSOLE" = 1 ]; then
  for i in $(seq 1 12); do s=$(fetch "$CONSOLE_HOST" /login); [ "$s" != 000 ] && break; sleep 5; done
  [ "$(spa)" = 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
  check "console /login (SPA, noindex)" 200 "$s" "not the SPA, or X-Robots-Tag '$(header X-Robots-Tag)'" $?
  s=$(fetch "$CONSOLE_HOST" "/admin/m/tenant?q=1"); [ "$(header Location)" = "/m/tenant?q=1" ]
  check "console /admin/m/tenant → 308 /m/tenant" 308 "$s" "Location '$(header Location)'" $?
  s=$(fetch "$CONSOLE_HOST" /api/boot); check "console /api/boot (surface console)" 200 "$s" "not the console's boot" "$(has '"surface":"console"')"
fi
if [ "$MARKETING" = 1 ]; then
  s=$(fetch "$PLATFORM" /api/auth/refresh POST); check "platform POST /api/auth/refresh → 404" 404 "$s"
  s=$(fetch "$PLATFORM" /api/platform/health); check "platform /api/platform/health → 404" 404 "$s"
  # the platform's own boot (surface site, or both while CONSOLE_ALSO_ON_PLATFORM is still on: R2 step 3)
  s=$(fetch "$PLATFORM" /api/boot); check "platform /api/boot (the API: allowlisted)" 200 "$s" "not the platform's boot" "$(has '"kind":"platform"')"
  s=$(fetch "$PLATFORM" "/m/tenant?q=1"); [ "$(header Location)" = "$CONSOLE_ORIGIN/m/tenant?q=1" ]
  check "platform /m/tenant → 308 $CONSOLE_ORIGIN/m/tenant" 308 "$s" "Location '$(header Location)'" $?
fi
# features: only when the shipped set has them
if feature '"path":["/__site/*"]' '/__site/*' 'import site_internal'; then
  for h in "$PLATFORM" "$CENTER"; do
    label=$([ "$h" = "$PLATFORM" ] && echo platform || echo center)
    s=$(fetch "$h" /__site/purge); check "$label GET /__site/purge" 404 "$s"
    s=$(fetch "$h" /__site/purge POST); check "$label POST /__site/purge" 404 "$s"
  done
fi
# the same rule on the path as sent (Caddy's matchers clean /__site/health/.. to /__site; it is proxied as sent)
if feature '"name":"siteInternalAsSent"' '/__site (as sent)' '@siteInternalAsSent'; then
  for h in "$PLATFORM" "$CENTER"; do
    label=$([ "$h" = "$PLATFORM" ] && echo platform || echo center)
    s=$(fetch "$h" /__site/health/..); check "$label GET /__site/health/.. (as sent)" 404 "$s"
  done
fi
if feature '"path":["/robots.txt"]' robots.txt 'handle /robots.txt'; then
  if [ "$TO_SITE" = 1 ]; then
    s=$(fetch "$PLATFORM" /robots.txt); check "platform /robots.txt (ecms-site)" 200 "$s" "not ecms-site's" "$(site)"
  else
    s=$(fetch "$PLATFORM" /robots.txt); check "platform /robots.txt" 200 "$s" "not Disallow: /" "$(has '^Disallow: /$')"
  fi
  if [ "$CENTERS" = 1 ]; then
    s=$(fetch "$CENTER" /robots.txt); [ "$(site)" = 0 ] && grep -q '^User-agent: ' "$B"
    check "center /robots.txt (ecms-site)" 200 "$s" "not ecms-site's" $?
  else
    s=$(fetch "$CENTER" /robots.txt); check "center /robots.txt" 200 "$s" "not Disallow: /" "$(has '^Disallow: /$')"
  fi
fi
if feature '"path":["/files/*"]' '/files/*' 'handle_path /files/*'; then
  for h in "$PLATFORM" "$CENTER"; do
    label=$([ "$h" = "$PLATFORM" ] && echo platform || echo center)
    s=$(fetch "$h" /files/p/00/missing-probe.webp); check "$label /files/ miss → 404" 404 "$s" "the SPA answered" "$(notspa)"
    s=$(fetch "$h" /files/probe.svg); check "$label /files/*.svg → 404" 404 "$s" "the SPA answered" "$(notspa)"
  done
fi
if feature '"path":["/__preview/*"]' '/__preview/*' 'handle /__preview/*'; then
  if [ "$MARKETING" = 1 ]; then
    # the preview lives on the console's host (P7-Q): the API answers there; the marketing host's is Caddy's own 404
    s=$(fetch "$CONSOLE_HOST" /__preview/x); [ "$s" != 000 ] && [ "$(notspa)" = 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
    check "console /__preview/x (API, noindex)" "$s" "$s" "no answer, the SPA answered or no X-Robots-Tag" $?
    s=$(fetch "$PLATFORM" /__preview/x); [ "$(notspa)" = 0 ] && [ "$(site)" != 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
    check "platform /__preview/x → 404 (the preview is the console's)" 404 "$s" "the SPA or ecms-site answered, or no X-Robots-Tag" $?
  else
    # the API answers (its status for an unknown token is its own), never the SPA, and never indexed
    s=$(fetch "$PLATFORM" /__preview/x); [ "$s" != 000 ] && [ "$(notspa)" = 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
    check "platform /__preview/x (API, noindex)" "$s" "$s" "no answer, the SPA answered or no X-Robots-Tag" $?
  fi
  if [ "$CENTER_PREVIEW" = 1 ]; then
    # the builder's preview frame runs on the center's own host (both center states)
    s=$(fetch "$CENTER" /__preview/x); [ "$s" != 000 ] && [ "$(notspa)" = 0 ] && [ "$(site)" != 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
    check "center /__preview/x (API, noindex)" "$s" "$s" "no answer, the SPA or ecms-site answered, or no X-Robots-Tag" $?
  fi
fi
# the portal (Phase 4): its pages are the SPA's, never indexed (the login page never in the access log: not probed)
if feature '"/portal/login*"' 'the portal' '@portalLogin'; then
  s=$(fetch "$CENTER" /portal/login); [ "$(spa)" = 0 ] && [[ "$(header X-Robots-Tag)" == noindex* ]]
  check "center /portal/login (SPA, noindex)" 200 "$s" "not the SPA or no X-Robots-Tag" $?
fi
# www gets its certificate in the background after the reload: a warning only, retried for 30 s
if feature "\"host\":[\"www.$PLATFORM\"]" www "www.$PLATFORM"; then
  for i in $(seq 1 6); do
    s=$(fetch "www.$PLATFORM" "/m/x?y=1"); [ "$s" = 308 ] && break; sleep 5
  done
  if [ "$s" = 308 ] && [ "$(header Location)" = "https://$PLATFORM/m/x?y=1" ]; then echo "  ✓ www → 308 https://$PLATFORM{uri}"
  else echo "  ! WARN www.$PLATFORM: HTTP $s Location '$(header Location)' (DNS or its certificate not ready yet?)"; fi
fi

[ ${#FAILS[@]} -eq 0 ] || { printf '  %s\n' "${FAILS[@]}"; restore "probes"; }
echo "live: $LIVE$([ -d "$LIVE_SNIPS" ] && echo " + $LIVE_SNIPS/") (backup $BAK)"
}
main "$@"
REMOTE
echo "✓ caddy$([[ $DRY == 1 ]] && echo ' config valid (dry run)' || echo ' deployed')"
