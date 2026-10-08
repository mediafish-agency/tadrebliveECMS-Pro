#!/usr/bin/env bash
# Ship deploy/Caddyfile to the app VPS (scripts/deploy.sh never touches Caddy): upload → caddy validate → back up the
# live /etc/caddy/Caddyfile (Caddyfile.bak-<timestamp>) → swap → systemctl reload caddy → probe the live hosts →
# on ANY failure restore the backup and reload again. Everything after the upload runs on the VPS in one script, so a
# dropped connection never leaves a half-done swap behind.
# Usage: scripts/deploy-caddy.sh [--dry-run]
#   --dry-run   upload, validate and show the diff against the live file; nothing is swapped or reloaded
# Env: DEPLOY_HOST (root@162.243.84.124), PLATFORM_HOST (ecms.tadreb.live), PROBE_CENTER (demo.ecms.tadreb.live: a live
# center), CADDY_ETC (/etc/caddy); CADDYFILE (deploy/Caddyfile), PROBE_SCHEME / PROBE_PORT (https / 443) only for a
# local rehearsal (scripts/test/caddy.spec.ts). Rollback order and the probes: docs/OPS.md.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:-root@162.243.84.124}
SSH=(ssh -o BatchMode=yes "$HOST")
DRY=0
case "${1:-}" in
  --dry-run) DRY=1 ;;
  '') ;;
  *) echo "usage: $0 [--dry-run]"; exit 2 ;;
esac
SRC=${CADDYFILE:-deploy/Caddyfile}
[[ -f "$SRC" ]] || { echo "no $SRC"; exit 1; }

TS=$(date +%Y%m%d%H%M%S)
ETC=${CADDY_ETC:-/etc/caddy}
NEW=$ETC/Caddyfile.new-$TS

echo "→ upload $SRC to $HOST:$NEW"
"${SSH[@]}" "cat > '$NEW' && chmod 0644 '$NEW'" < "$SRC"

echo "→ validate$([[ $DRY == 1 ]] && echo ' (dry run)' || echo ', back up, swap, reload, probe')"
"${SSH[@]}" bash -s -- "$NEW" "$ETC" "$TS" "$DRY" "${PLATFORM_HOST:-ecms.tadreb.live}" "${PROBE_CENTER:-demo.ecms.tadreb.live}" \
  "${PROBE_SCHEME:-https}" "${PROBE_PORT:-443}" <<'REMOTE'
set -uo pipefail
NEW=$1; ETC=$2; TS=$3; DRY=$4; PLATFORM=$5; CENTER=$6; SCHEME=$7; PORT=$8
LIVE=$ETC/Caddyfile; BAK=$ETC/Caddyfile.bak-$TS

# validate as the caddy user when there is one (the log files it opens keep their owner)
if id caddy >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then AS=(sudo -u caddy); else AS=(); fi
if ! "${AS[@]}" caddy validate --config "$NEW" --adapter caddyfile >/tmp/caddy-validate-$TS.log 2>&1; then
  tail -20 /tmp/caddy-validate-$TS.log; rm -f "$NEW" /tmp/caddy-validate-$TS.log
  echo "INVALID: nothing changed"; exit 1
fi
rm -f /tmp/caddy-validate-$TS.log
echo "valid"
if [ "$DRY" = 1 ]; then
  diff -u "$LIVE" "$NEW" && echo "(no difference from the live file)"
  rm -f "$NEW"; echo "dry run: nothing swapped"; exit 0
fi

cp -p "$LIVE" "$BAK"
mv -f "$NEW" "$LIVE"
echo "backup: $BAK"

restore() {
  echo "FAILED: $1 → restoring $BAK"
  cp -p "$BAK" "$LIVE" && systemctl reload caddy && echo "restored and reloaded" || echo "RESTORE FAILED: fix $LIVE by hand (backup $BAK)"
  exit 1
}
systemctl reload caddy || restore "systemctl reload caddy"

# ── probes (straight at this Caddy: --resolve skips DNS and Cloudflare) ──
H=/tmp/caddy-probe-h-$TS; B=/tmp/caddy-probe-b-$TS
trap 'rm -f "$H" "$B"' EXIT
# fetch HOST PATH [METHOD] → the status code; headers in $H, body in $B
fetch() {
  curl -sS -o "$B" -D "$H" -w '%{http_code}' --max-time 15 --resolve "$1:$PORT:127.0.0.1" -X "${3:-GET}" \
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

sleep 1
s=$(fetch "$PLATFORM" /); check "platform /" 200 "$s"
s=$(fetch "$PLATFORM" /admin/login); check "platform /admin/login (SPA)" 200 "$s" "not the SPA" "$(spa)"
MAIN=$(grep -o 'main-[0-9A-Za-z_-]*\.js' "$B" | head -1)
s=$(fetch "$PLATFORM" /api/public/health); check "platform /api/public/health" 200 "$s" "no ok:true" "$(has '"ok":true')"
s=$(fetch "$PLATFORM" /robots.txt); check "platform /robots.txt" 200 "$s" "not Disallow: /" "$(has '^Disallow: /$')"
s=$(fetch "$PLATFORM" /__site/purge); check "platform GET /__site/purge" 404 "$s"
s=$(fetch "$PLATFORM" /__site/purge POST); check "platform POST /__site/purge" 404 "$s"
s=$(fetch "$CENTER" /login); check "center /login (SPA)" 200 "$s" "not the SPA" "$(spa)"
xfo=$(header X-Frame-Options); [ "$xfo" = DENY ]; check "center page X-Frame-Options DENY" 200 "$s" "X-Frame-Options '$xfo'" $?
s=$(fetch "$CENTER" /r/x); [[ "$(header X-Robots-Tag)" == noindex* ]]; check "center /r/x (noindex)" 200 "$s" "no X-Robots-Tag" $?
s=$(fetch "$CENTER" /s/x); [[ "$(header X-Robots-Tag)" == noindex* ]]; check "center /s/x (noindex)" 200 "$s" "no X-Robots-Tag" $?
s=$(fetch "$CENTER" /robots.txt); check "center /robots.txt" 200 "$s" "not Disallow: /" "$(has '^Disallow: /$')"
s=$(fetch "$CENTER" /__site/purge); check "center GET /__site/purge" 404 "$s"
s=$(fetch "$CENTER" /__site/purge POST); check "center POST /__site/purge" 404 "$s"
s=$(fetch "$CENTER" /api/public/health); check "center /api/public/health" 200 "$s"
if [ -n "$MAIN" ]; then
  s=$(fetch "$PLATFORM" "/$MAIN"); [[ "$(header Cache-Control)" == *immutable* ]]
  check "hashed /$MAIN immutable" 200 "$s" "Cache-Control '$(header Cache-Control)'" $?
else
  FAILS+=("no main-<hash>.js in the SPA's index.html"); echo "  ✗ hashed asset (none found)"
fi
# www gets its certificate in the background after the reload: a warning only, retried for 30 s
for i in $(seq 1 6); do
  s=$(fetch "www.$PLATFORM" "/m/x?y=1"); [ "$s" = 308 ] && break; sleep 5
done
if [ "$s" = 308 ] && [ "$(header Location)" = "https://$PLATFORM/m/x?y=1" ]; then echo "  ✓ www → 308 https://$PLATFORM{uri}"
else echo "  ! WARN www.$PLATFORM: HTTP $s Location '$(header Location)' (DNS or its certificate not ready yet?)"; fi

[ ${#FAILS[@]} -eq 0 ] || { printf '  %s\n' "${FAILS[@]}"; restore "probes"; }
echo "live: $LIVE (backup $BAK)"
REMOTE
echo "✓ caddy$([[ $DRY == 1 ]] && echo ' config valid (dry run)' || echo ' deployed')"
