#!/usr/bin/env bash
# Install / update the transcoding worker «ecms-transcode» on the app VPS (docs/OPS.md §16; docs/PHASE9-LMS-PLAN.md
# §5.8 step 4). Nothing is built on the VPS: apps/transcode is built HERE (zero runtime dependencies: dist/ + a
# package.json saying ESM + VERSION), then:
#   pre-flight (read-only): node 22 at NODE_BIN, ffmpeg / ffprobe ≥ 6, the user, /etc/ecms/transcode.env (root:root
#     0600 — systemd reads it as root — with ECMS_API_URL and WORKER_ID, and WITHOUT WORKER_TOKEN: key names only, never a
#     value), /etc/ecms/transcode.token (root:root 0600, one 43-character line: the unit hands it over on standard
#     input), kernel.yama.ptrace_scope ≥ 1 (ffmpeg, the worker's child as the same user, cannot read the worker's
#     memory), the flag directory root's (0755, no symlink), the work directory, the unit (security review #8);
#   upload to <home>/releases/.upload-<ts>, renamed releases/<ts> once complete (a cut-short upload is never a release);
#   the release's own `--version` as the worker's user;
#   when the unit is installed: the DRAIN flag (<run>/drain: the worker finishes its job and claims nothing new), a wait
#     until state.json says no job (up to IDLE_WAIT, default 2 h; else exit 1: the old release keeps running, the new
#     one is removed), the switch of `current`, a restart, and the check (within HEALTH_WAIT the unit is active and its
#     MainPID wrote state.json); a failed check switches back and restarts the previous release;
#   without the unit: the switch only (install the unit next: docs/OPS.md §16.3).
# The drain flag (in /run/ecms-transcode-flags, root's: root never writes into the worker's own /run/ecms-transcode, whose
# state.json it reads as the worker's user) is removed on EVERY exit path (trap); the worker ignores one older than 3 h.
# Keeps 3 releases (the live one, the one before it, the newest other).
# Usage: scripts/deploy-transcode.sh [--dry-run] [--skip-build]
#        scripts/deploy-transcode.sh --rollback [<release timestamp>] [--dry-run]
#   --dry-run   the build and the pre-flight only (and what would happen): nothing uploaded, switched or restarted
# Env: DEPLOY_HOST (root@162.243.84.124); for a local rehearsal only (apps/transcode/test/deploy-transcode.spec.ts):
#   TRANSCODE_HOME (/srv/ecms-transcode), TRANSCODE_RUN (/run/ecms-transcode), TRANSCODE_FLAGS (/run/ecms-transcode-flags),
#   TRANSCODE_ENV (/etc/ecms/transcode.env), TRANSCODE_TOKEN (/etc/ecms/transcode.token), TRANSCODE_USER (ecms-transcode),
#   ENV_OWNER / ENV_GROUP (root / root), PTRACE_SCOPE_FILE (/proc/sys/kernel/yama/ptrace_scope), TRANSCODE_WORK
#   (/var/lib/ecms-transcode/work), NODE_BIN (/usr/bin/node), IDLE_WAIT (7200 s), HEALTH_WAIT (60 s), POLL (30 s),
#   DEPLOY_SRC (.tmp/deploy-transcode: gitignored).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:-root@162.243.84.124}
SSH=(ssh -o BatchMode=yes "$HOST")
HOME_DIR=${TRANSCODE_HOME:-/srv/ecms-transcode}
TS=$(date +%Y%m%d%H%M%S)
MODE=deploy TARGET= DRY=0 BUILD=1
while [[ $# -gt 0 ]]; do
  case $1 in
    --dry-run) DRY=1 ;;
    --skip-build) BUILD=0 ;;
    --rollback) MODE=rollback; if [[ ${2:-} =~ ^[0-9]{14}$ ]]; then TARGET=$2; shift; fi ;;
    *) echo "usage: $0 [--dry-run] [--skip-build] | --rollback [<release timestamp>] [--dry-run]"; exit 2 ;;
  esac
  shift
done

remote() { # STEP REL — the VPS part (below), one script bash reads whole, deaf to SIGHUP / SIGPIPE
  local cmd
  printf -v cmd '%q ' bash -s -- "$1" "${2:-}" "$HOME_DIR" "${TRANSCODE_RUN:-/run/ecms-transcode}" "${TRANSCODE_ENV:-/etc/ecms/transcode.env}" \
    "${TRANSCODE_USER:-ecms-transcode}" "${ENV_OWNER:-root}" "${TRANSCODE_WORK:-/var/lib/ecms-transcode/work}" "${NODE_BIN:-/usr/bin/node}" \
    "${IDLE_WAIT:-7200}" "${HEALTH_WAIT:-60}" "${POLL:-30}" "$DRY" "$TS" "${TRANSCODE_FLAGS:-/run/ecms-transcode-flags}" \
    "${TRANSCODE_TOKEN:-/etc/ecms/transcode.token}" "${ENV_GROUP:-root}" "${PTRACE_SCOPE_FILE:-/proc/sys/kernel/yama/ptrace_scope}"
  "${SSH[@]}" "$cmd" <<'REMOTE'
set -uo pipefail
trap '' HUP PIPE
main() {
STEP=$1; REL=$2; HOME_DIR=$3; RUN=$4; ENV=$5; USER_=$6; OWNER=$7; WORK=$8; NODE=$9; IDLE_WAIT=${10}; HEALTH_WAIT=${11}; POLL=${12}; DRY=${13}; TS=${14}
FLAGS=${15}; TOKEN=${16}; OGROUP=${17}; YAMA=${18}
RELEASES=$HOME_DIR/releases; CUR=$HOME_DIR/current
LIVE=$(readlink -f "$CUR" 2>/dev/null || true)
UNIT=0; systemctl cat ecms-transcode >/dev/null 2>&1 && UNIT=1
envkey() { sed -n "s/^$1=//p" "$ENV" 2>/dev/null | tail -1 | tr -d '\r"'"'"; }

if [ "$STEP" = preflight ]; then
  bad=0
  fail() { echo "REFUSED: $*"; bad=1; }
  v=$("$NODE" -v 2>/dev/null || true)
  case $v in v22.*) echo "node $v ($NODE)" ;; *) fail "node 22 is needed at $NODE (found: ${v:-none})" ;; esac
  id "$USER_" >/dev/null 2>&1 && echo "user $USER_" || fail "no user $USER_ (docs/OPS.md §16.2: useradd --system …)"
  if [ -f "$ENV" ] && [ ! -L "$ENV" ]; then
    perm=$(stat -c '%U:%G %a' "$ENV")
    [ "$perm" = "$OWNER:$OGROUP 600" ] && echo "$ENV $perm" || fail "$ENV is $perm: it must be $OWNER:$OGROUP 600 (systemd reads it as root)"
    for k in ECMS_API_URL WORKER_ID; do grep -Eq "^$k=." "$ENV" || fail "$ENV sets no $k"; done
    grep -Eq '^[[:space:]]*(export[[:space:]]+)?WORKER_TOKEN=' "$ENV" && fail "$ENV sets WORKER_TOKEN: the token belongs in $TOKEN only — never in the worker's environment (docs/OPS.md §16.2)"
    case $(envkey ECMS_API_URL) in https://*) ;; *) echo "! WARN ECMS_API_URL is not https (local only)" ;; esac
  else
    fail "no $ENV (docs/OPS.md §16.2)"
  fi
  # the token: handed over on standard input by the unit (StandardInput=file:), never in an environment
  if [ -f "$TOKEN" ] && [ ! -L "$TOKEN" ]; then
    perm=$(stat -c '%U:%G %a' "$TOKEN")
    [ "$perm" = "$OWNER:$OGROUP 600" ] && echo "$TOKEN $perm" || fail "$TOKEN is $perm: it must be $OWNER:$OGROUP 600"
    { [ "$(wc -l < "$TOKEN")" -le 1 ] && grep -Eqx '[A-Za-z0-9_-]{43}' "$TOKEN"; } || fail "$TOKEN must hold one line: the 43-character token (docs/OPS.md §16.2)"
  else
    fail "no $TOKEN (docs/OPS.md §16.2)"
  fi
  ys=$(cat "$YAMA" 2>/dev/null || true)
  case $ys in [1-3]) echo "kernel.yama.ptrace_scope $ys" ;; *) fail "kernel.yama.ptrace_scope is ${ys:-unknown}: 1 or more is needed (ffmpeg, the worker's child, must not read the worker's memory)" ;; esac
  if [ -e "$FLAGS" ] || [ -L "$FLAGS" ]; then
    fp=$(stat -c '%U:%G %a' "$FLAGS")
    { [ -d "$FLAGS" ] && [ ! -L "$FLAGS" ] && [ "$fp" = "$OWNER:$OGROUP 755" ]; } && echo "flag directory $FLAGS $fp" || fail "$FLAGS is $fp: it must be a directory $OWNER:$OGROUP 755 (the unit creates it)"
  else
    echo "flag directory $FLAGS: not there yet (the unit's first start creates it)"
  fi
  ff=$(envkey FFMPEG_BIN); ff=${ff:-/usr/bin/ffmpeg}
  fp=$(envkey FFPROBE_BIN); fp=${fp:-/usr/bin/ffprobe}
  fv=$("$ff" -hide_banner -version 2>/dev/null | head -1 | awk '{print $3}')
  case $fv in [6-9].*|[1-9][0-9].*) echo "ffmpeg $fv ($ff)" ;; *) fail "ffmpeg ≥ 6 is needed at $ff (found: ${fv:-none}; docs/OPS.md §16.1)" ;; esac
  "$fp" -hide_banner -version >/dev/null 2>&1 && echo "ffprobe ($fp)" || fail "no ffprobe at $fp"
  if [ -d "$WORK" ]; then echo "work directory $WORK ($(stat -c '%U %a' "$WORK"), $(df -h --output=avail "$WORK" | tail -1 | tr -d ' ') free)"
  else echo "! WARN no $WORK yet (the unit's ExecStartPre creates it)"; fi
  echo "unit ecms-transcode: $([ $UNIT = 1 ] && echo "installed ($(systemctl is-active ecms-transcode 2>/dev/null || true))" || echo 'not installed')"
  echo "live release: ${LIVE:-none}"
  st=$(sudo -u "$USER_" cat "$RUN/state.json" 2>/dev/null | tr -d '\n' | head -c 300 || true)
  [ -n "$st" ] && echo "state.json: $st"
  exit $bad
fi

# ── switch: deploy / rollback ──
if [ "$STEP" = rollback ]; then
  if [ -z "$REL" ]; then
    REL=$(ls -1d "$RELEASES"/2* 2>/dev/null | sort | awk -v live="$LIVE" '$0 < live' | tail -1)
    [ -n "$REL" ] || { echo "no release older than ${LIVE:-none}: nothing changed"; exit 1; }
  else
    REL=$RELEASES/$REL
  fi
  [ -f "$REL/dist/main.js" ] || { echo "no release $REL: nothing changed"; exit 1; }
  [ "$REL" != "$LIVE" ] || { echo "$REL is already live: nothing changed"; exit 1; }
fi
[ -e "$REL" ] && REL=$(readlink -f "$REL")
PREV=$LIVE
echo "→ $STEP: ${PREV:-none} → $REL"
if [ "$DRY" = 1 ]; then
  echo "(dry run) would: $([ $UNIT = 1 ] && echo "drop $FLAGS/drain, wait until state.json says no job (≤ ${IDLE_WAIT} s), ")switch current, $([ $UNIT = 1 ] && echo 'restart ecms-transcode and check it' || echo 'leave the unit to be installed')"
  exit 0
fi
# the release's own entry point loads under node 22, as the worker's user (it reads nothing of the env yet)
v=$(sudo -u "$USER_" "$NODE" "$REL/dist/main.js" --version 2>&1) || { echo "the release does not start: $v"; [ "$STEP" = deploy ] && rm -rf "$REL"; exit 1; }
echo "release: worker $v ($(head -n1 "$REL/VERSION" 2>/dev/null))"

# the worker's own file, read as the worker (root never follows what the worker may have put there)
state() { sudo -u "$USER_" cat "$RUN/state.json" 2>/dev/null | tr -d '\n' || true; }
job_of() { state | sed -n 's/.*"job":\([0-9a-z]*\).*/\1/p'; }
pid_of() { state | sed -n 's/.*"pid":\([0-9]*\).*/\1/p'; }

if [ "$UNIT" = 1 ]; then
  # the drain: the job in hand finishes, nothing new is claimed; the flag goes on every exit path
  trap 'rm -f "$FLAGS/drain"' EXIT
  if [ -d "$FLAGS" ] && [ ! -L "$FLAGS" ] && [ "$(stat -c %U "$FLAGS")" = "$OWNER" ]; then touch "$FLAGS/drain"; fi
  waited=0
  while systemctl is-active --quiet ecms-transcode && [ -n "$(job_of)" ] && [ "$(job_of)" != null ]; do
    if [ "$waited" -ge "$IDLE_WAIT" ]; then
      echo "the worker is still on job $(job_of) after ${IDLE_WAIT} s: nothing switched (the old release keeps running); try again later"
      [ "$STEP" = deploy ] && rm -rf "$REL" && echo "removed $REL"
      exit 1
    fi
    [ "$waited" = 0 ] && echo "waiting for job $(job_of) to finish (state.json; ≤ ${IDLE_WAIT} s)…"
    sleep "$POLL"; waited=$((waited + POLL))
  done
fi

# The learning bucket's endpoint as this droplet resolves it: DigitalOcean answers its own droplets with an internal
# address inside 10/8, which the unit's IPAddressDeny refuses, so a drop-in allows exactly those addresses (an allow
# entry wins over a deny entry); rewritten on every deploy (2026-10-23: the first job's source download failed until
# it existed — docs/OPS.md §16.3).
spaces_dropin() {
  local host ips f=/etc/systemd/system/ecms-transcode.service.d/spaces.conf
  host=$(envkey LEARN_S3_ENDPOINT | sed -E 's#^[a-z]+://##; s#[/:].*$##')
  [ -n "$host" ] || { echo "no LEARN_S3_ENDPOINT in $ENV: the spaces drop-in left as it is"; return 0; }
  ips=$(getent ahosts "$host" | awk '{print $1}' | sort -u)
  [ -n "$ips" ] || { echo "$host does not resolve: the spaces drop-in left as it is"; return 0; }
  mkdir -p "${f%/*}"
  { echo "# written by scripts/deploy-transcode.sh $(date -Is): $host as this droplet resolves it (docs/OPS.md §16.3)"
    echo "[Service]"
    for ip in $ips; do case $ip in *:*) echo "IPAddressAllow=$ip/128" ;; *) echo "IPAddressAllow=$ip/32" ;; esac; done
  } > "$f.new" && mv "$f.new" "$f"
  systemctl daemon-reload
  echo "spaces drop-in: $(grep -c '^IPAddressAllow=' "$f") address(es) of $host allowed"
}

activate() { # TARGET → 0 when the worker runs it
  ln -sfn "$1" "$CUR"
  [ "$UNIT" = 1 ] && spaces_dropin
  [ "$UNIT" = 1 ] || { echo "current → $1 (the unit is not installed: docs/OPS.md §16.3)"; return 0; }
  systemctl restart ecms-transcode
  local i main
  for i in $(seq 1 "$HEALTH_WAIT"); do
    main=$(systemctl show -p MainPID --value ecms-transcode 2>/dev/null || true)
    if systemctl is-active --quiet ecms-transcode && [ -n "$main" ] && [ "$main" != 0 ] && [ "$(pid_of)" = "$main" ]; then
      echo "ecms-transcode runs $1 (pid $main): $(state | head -c 200)"; return 0
    fi
    sleep 1
  done
  echo "ecms-transcode UNHEALTHY on $1"; journalctl -u ecms-transcode -n 30 --no-pager 2>/dev/null; return 1
}

if activate "$REL"; then
  if [ "$STEP" = deploy ]; then
    # keep 3: this one, the one before it, the newest other
    ls -1d "$RELEASES"/2* 2>/dev/null | sort -r | grep -vxF -e "$REL" -e "${PREV:-/none}" | tail -n +2 | xargs -r rm -rf
  fi
  echo "live: $REL"; exit 0
fi
if [ -n "$PREV" ] && [ -f "$PREV/dist/main.js" ]; then
  echo "FAILED on $REL → back to $PREV"
  if activate "$PREV"; then
    echo "rolled back: $PREV"
    [ "$STEP" = deploy ] && rm -rf "$REL" && echo "removed $REL"
  else
    echo "ROLLBACK UNHEALTHY too: systemctl status ecms-transcode (docs/OPS.md §16.7)"
  fi
else
  echo "FAILED on $REL, no previous release: systemctl disable --now ecms-transcode, then look (docs/OPS.md §16.7)"
fi
exit 1
}
main "$@"
REMOTE
}

q() { printf '%q' "$1"; }

if [[ $MODE == rollback ]]; then
  echo "→ pre-flight"
  remote preflight || exit 1
  echo "→ rollback to ${TARGET:-the release before the live one}"
  remote rollback "$TARGET"
  exit 0
fi

SRC=${DEPLOY_SRC:-.tmp/deploy-transcode}
if [[ $BUILD == 1 ]]; then
  echo "→ build apps/transcode"
  export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
  rm -rf apps/transcode/dist "$SRC"
  npx tsc -p apps/transcode/tsconfig.build.json
  mkdir -p "$SRC"
  cp -a apps/transcode/dist "$SRC/dist"
  printf '{"name":"ecms-transcode","private":true,"type":"module"}\n' > "$SRC/package.json"
  printf '%s %s\nworker=%s\n' "$TS" "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)" "$(node "$SRC/dist/main.js" --version)" > "$SRC/VERSION"
fi
[[ -f $SRC/VERSION && -f $SRC/dist/main.js ]] || { echo "no $SRC/ — run without --skip-build"; exit 1; }

echo "→ pre-flight"
remote preflight || exit 1
REL=$HOME_DIR/releases/$TS
UP=$HOME_DIR/releases/.upload-$TS
if [[ $DRY == 1 ]]; then
  echo "(dry run) would upload $(head -n1 "$SRC/VERSION") to $REL"
  remote deploy "$REL" 2>/dev/null | grep -v '^release:' || true
  echo "✓ dry run: nothing changed"; exit 0
fi
echo "→ upload $(head -n1 "$SRC/VERSION") to $REL"
"${SSH[@]}" "mkdir -p $(q "$HOME_DIR/releases") && rm -rf $(q "$HOME_DIR/releases")/.upload-* && mkdir -p $(q "$UP")"
rsync -az --delete "$SRC/" "$HOST:$UP/"
"${SSH[@]}" "chown -R root:root $(q "$UP") && chmod -R a+rX,go-w $(q "$UP") && [ ! -e $(q "$REL") ] && mv $(q "$UP") $(q "$REL")"
echo "→ switch + restart"
remote deploy "$REL"
echo "✓ deployed"
