#!/usr/bin/env bash
# The worker end to end against the LOCAL STACK (docs/OPS.md §16.6; docs/PHASE9-LMS-PLAN.md §13.2 L-V2's gate): a
# throw-away platform DB + one center, video-core's API (dist/main.js) with the fake bucket + CDN
# (apps/api/test/fakes/fake-s3.ts) as the learning bucket, a 2-minute 1080p30 sample uploaded by the center's owner
# through the API (POST /api/learning/uploads → the presigned PUT → complete: the job is queued), then THIS worker
# (apps/transcode/dist/main.js) under the unit's limits (systemd-run --user: CPUQuota=100%, MemoryHigh=550M,
# MemoryMax=700M, MemorySwapMax=0, and the unit's seccomp / address-family / no-new-privileges rules), until the media is
# `ready`. Then test/e2e/verify.mjs checks what a player would get: the manifest, the sealed keys, every object public-read
# and immutable in the bucket, every rendition decrypted from the CDN plays (ffprobe), the poster.
#
# Usage: apps/transcode/test/e2e/local-stack.sh [run | down]
#   run   everything (built first), then down — even on failure; prints the summary and the unit's CPU / memory peak
#   down  stops what run started and drops its databases
# Env (default): E2E_API_PORT 3462, E2E_S3_PORT 3562, E2E_CDN_PORT 3662, E2E_PLATFORM_DB ecms_platform_9b2,
#   E2E_SLUG wk9b, E2E_MINUTES 2, E2E_KEEP=1 (leave the stack up after run), E2E_GUARDS=real (this machine's load and
#   CPU pressure pause the worker as they would on the VPS; default: those two out of reach — the machine is shared)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
STATE=$ROOT/.tmp/transcode-e2e
API_PORT=${E2E_API_PORT:-3462}; S3_PORT=${E2E_S3_PORT:-3562}; CDN_PORT=${E2E_CDN_PORT:-3662}
DB=${E2E_PLATFORM_DB:-ecms_platform_9b2}; SLUG=${E2E_SLUG:-wk9b}; MINUTES=${E2E_MINUTES:-2}
UNIT=ecms-transcode-e2e
[[ $DB =~ ^ecms_platform_[a-z0-9_]+$ && $DB != ecms_platform ]] || { echo "E2E_PLATFORM_DB must be ecms_platform_<name>"; exit 2; }
PSQL=(docker exec -i int-db-1 psql -v ON_ERROR_STOP=1 -q -At -U ecms_app)

down() {
  systemctl --user stop "$UNIT" 2>/dev/null || true
  systemctl --user reset-failed "$UNIT" 2>/dev/null || true
  for p in api s3; do
    if [[ -f $STATE/$p.pid ]]; then kill "$(cat "$STATE/$p.pid")" 2>/dev/null || true; rm -f "$STATE/$p.pid"; fi
  done
  local tdb
  tdb=$("${PSQL[@]}" -d "$DB" -c "select db_name from tenants" 2>/dev/null || true)
  for d in $tdb; do [[ $d =~ ^ecms_t_[a-z0-9_]+$ ]] && "${PSQL[@]}" -d postgres -c "drop database if exists $d with (force)"; done
  "${PSQL[@]}" -d postgres -c "drop database if exists $DB with (force)"
  echo "down: stopped, $DB and its centers dropped"
}

wait_port() { for _ in $(seq 1 60); do (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0; sleep 0.5; done; echo "port $1 never opened"; return 1; }

run() {
  rm -rf "$STATE"; mkdir -p "$STATE"/{data,files,work,run}
  echo "→ build (shared, API, worker)"
  (cd "$ROOT" && npm run build:shared >/dev/null && npm run build:api >/dev/null && npx tsc -p apps/transcode/tsconfig.build.json)

  echo "→ the API's env (local values only)"
  local token sha
  token=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')
  sha=$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)
  umask 077
  cat > "$STATE/api.env" <<EOF
NODE_ENV=development
PORT=$API_PORT
BIND=127.0.0.1
PLATFORM_HOST=ecms.localhost
TENANT_BASE_DOMAIN=ecms.localhost
DEV_WEB_PORT=4462
PLATFORM_DB=$DB
JWT_SECRET=$(node -e 'process.stdout.write(require("crypto").randomBytes(36).toString("base64url"))')
ECMS_SECRET_KEY=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64"))')
DATA_DIR=$STATE/data
FILES_DIR=$STATE/files
CONSOLE_HOST=admin.ecms.localhost
LEARN_S3_ENDPOINT=http://127.0.0.1:$S3_PORT
LEARN_S3_REGION=fra1
LEARN_S3_BUCKET=ecms-learn
LEARN_S3_KEY=FAKEKEY00000000000000
LEARN_S3_SECRET=fakesecret0000000000000000000000000000000
LEARN_CDN_BASE=http://127.0.0.1:$CDN_PORT
LEARN_WORKER_TOKEN_SHA256=$sha
EOF
  cat > "$STATE/transcode.env" <<EOF
ECMS_API_URL=http://admin.ecms.localhost:$API_PORT
WORKER_ID=local1
WORKER_TOKEN=$token
LEARN_S3_ENDPOINT=http://127.0.0.1:$S3_PORT
TRANSCODE_WORK_DIR=$STATE/work
TRANSCODE_RUN_DIR=$STATE/run
FFMPEG_BIN=$(command -v ffmpeg)
FFPROBE_BIN=$(command -v ffprobe)
TRANSCODE_PAUSE_UNITS=
EOF
  if [[ ${E2E_GUARDS:-} != real ]]; then
    printf 'TRANSCODE_LOAD_PAUSE=64\nTRANSCODE_LOAD_RESUME=63\nTRANSCODE_CPU_PSI_PAUSE=100\nTRANSCODE_CPU_PSI_RESUME=99\n' >> "$STATE/transcode.env"
  fi
  umask 022

  echo "→ $DB + center $SLUG"
  "${PSQL[@]}" -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
  local api=$ROOT/apps/api
  (cd "$api" && node --env-file="$STATE/api.env" dist/cli/migrate.js --platform | tail -1)
  local pw=Wk9b#Owner2026
  (cd "$api" && node --env-file="$STATE/api.env" dist/cli/provision.js --slug "$SLUG" --name-ar "مركز النور التعليمي" --name-en "Al Nour" \
    --owner-name "أحمد" --owner-phone 01012345678 --owner-password "$pw") > "$STATE/provision.txt"
  local tid login tdb
  tid=$(sed -n "s/.*ready (id \([0-9]*\)).*/\1/p" "$STATE/provision.txt")
  login=$(sed -n 's/^ *login: *//p' "$STATE/provision.txt")
  tdb=$("${PSQL[@]}" -d "$DB" -c "select db_name from tenants where id = $tid")
  echo "  center $tid ($tdb), owner $login"
  # «التعلّم» with protected video for this center (the console's setting), the center's learning switched on
  (cd "$api" && node --env-file="$STATE/api.env" --input-type=module -e "
    import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
    import { putSetting } from './dist/commerce/settings/platform-settings.js';
    import { platformDb } from './dist/db/platform-db.js';
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [$tid], video: { allCenters: false, tenantIds: [$tid] } }, platformDb());
    process.exit(0);")
  "${PSQL[@]}" -d "$tdb" -c "update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true"

  echo "→ the fake bucket + CDN, the API"
  (cd "$ROOT" && exec nohup node apps/api/test/fakes/fake-s3.ts --port "$S3_PORT" --cdn-port "$CDN_PORT" </dev/null >"$STATE/s3.log" 2>&1) & echo $! > "$STATE/s3.pid"
  wait_port "$S3_PORT"
  curl -fsS -X POST -H 'content-type: application/json' -d '{"bucket":"ecms-learn"}' "http://127.0.0.1:$S3_PORT/__env" >/dev/null
  (cd "$api" && exec nohup node --env-file="$STATE/api.env" dist/main.js </dev/null >"$STATE/api.log" 2>&1) & echo $! > "$STATE/api.pid"
  wait_port "$API_PORT"

  echo "→ a ${MINUTES}-minute 1080p30 sample (a moving test card, a tone: phone-like H.264 High + AAC)"
  ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=1920x1080:r=30:d=$((MINUTES * 60))" \
    -f lavfi -i "sine=frequency=220:sample_rate=48000:d=$((MINUTES * 60))" -vf "noise=alls=4:allf=t,format=yuv420p" \
    -c:v libx264 -preset veryfast -crf 21 -profile:v high -g 60 -c:a aac -b:a 128k -movflags +faststart "$STATE/lecture.mp4"
  echo "  $(stat -c %s "$STATE/lecture.mp4") bytes"

  echo "→ the owner uploads it (the API queues the job)"
  local media
  media=$(cd "$ROOT" && node --input-type=module -e "
    import { readFileSync, statSync } from 'node:fs';
    const base = 'http://$SLUG.ecms.localhost:$API_PORT';
    const j = async (r) => { const t = await r.text(); if (!r.ok) throw new Error(r.status + ' ' + t.slice(0, 300)); return t ? JSON.parse(t) : null; };
    const { accessToken } = await j(await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: '$login', password: '$pw' }) }));
    const auth = { authorization: 'Bearer ' + accessToken, 'content-type': 'application/json' };
    const file = '$STATE/lecture.mp4';
    const s = await j(await fetch(base + '/api/learning/uploads', { method: 'POST', headers: auth, body: JSON.stringify({ kind: 'video', name: 'lecture.mp4', bytes: statSync(file).size, mime: 'video/mp4' }) }));
    const bytes = readFileSync(file);
    const parts = [];
    if (s.mode === 'single') {
      const put = await fetch(s.url, { method: 'PUT', headers: s.headers, body: bytes });
      if (!put.ok) throw new Error('PUT ' + put.status);
    } else {
      // the browser's way (§5.1 step 1): 16 MiB parts, the first 20 URLs in the start answer, more on request
      let urls = s.parts;
      for (let n = 1; n <= s.partCount; n++) {
        let u = urls.find((x) => x.n === n);
        if (!u) {
          urls = (await j(await fetch(base + '/api/learning/uploads/' + s.mediaId + '/parts', { method: 'POST', headers: auth, body: JSON.stringify({ from: n, count: 20 }) }))).parts;
          u = urls.find((x) => x.n === n);
        }
        const body = bytes.subarray((n - 1) * s.partSize, Math.min(bytes.length, n * s.partSize));
        const put = await fetch(u.url, { method: 'PUT', body });
        if (!put.ok) throw new Error('PUT part ' + n + ': ' + put.status);
        parts.push({ n, bytes: body.length });
      }
    }
    await j(await fetch(base + '/api/learning/uploads/' + s.mediaId + '/complete', { method: 'POST', headers: auth, body: JSON.stringify({ parts }) }));
    process.stdout.write(String(s.mediaId));")
  echo "  media $media queued: $("${PSQL[@]}" -d "$DB" -c "select status || ' attempt ' || attempt from learning_jobs order by id desc limit 1")"

  echo "→ the worker under the unit's limits ($UNIT)"
  systemd-run --user --unit="$UNIT" --collect -q \
    -p CPUQuota=100% -p CPUWeight=10 -p IOWeight=10 -p MemoryHigh=550M -p MemoryMax=700M -p MemorySwapMax=0 \
    -p Nice=19 -p CPUSchedulingPolicy=batch -p IOSchedulingClass=idle -p OOMScoreAdjust=900 -p TasksMax=64 -p LimitNOFILE=4096 \
    -p LimitCORE=0 -p UMask=0077 -p KillMode=mixed -p TimeoutStopSec=30 -p NoNewPrivileges=yes -p LockPersonality=yes -p RestrictRealtime=yes \
    -p RestrictSUIDSGID=yes -p "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX" -p SystemCallArchitectures=native \
    -p SystemCallFilter=@system-service -p SystemCallErrorNumber=EPERM \
    -p EnvironmentFile="$STATE/transcode.env" -p WorkingDirectory="$ROOT/apps/transcode" \
    "$(command -v node)" --max-old-space-size=128 dist/main.js
  local t0=$SECONDS st=''
  for _ in $(seq 1 1440); do
    # a blip of the shared local Postgres (it restarts under the team's parallel tests) is not the worker's failure
    st=$("${PSQL[@]}" -d "$tdb" -c "select status from lrn_media where id = $media" 2>/dev/null || true)
    [[ $st == ready || $st == failed ]] && break
    sleep 5
  done
  local wall=$((SECONDS - t0))
  echo "  media $media: $st after ${wall} s"
  local peak cpu
  peak=$(systemctl --user show "$UNIT" -p MemoryPeak --value 2>/dev/null || true)
  cpu=$(systemctl --user show "$UNIT" -p CPUUsageNSec --value 2>/dev/null || true)
  echo "  the unit: memory peak $((${peak:-0} / 1048576)) MB (MemoryMax 700M), CPU $((${cpu:-0} / 1000000000)) s, wall ${wall} s"
  systemctl --user stop "$UNIT"
  journalctl --user -u "$UNIT" --no-pager -o cat > "$STATE/worker.log" 2>/dev/null || true
  echo "  worker log: $(wc -l < "$STATE/worker.log") lines → $STATE/worker.log"
  [[ $st == ready ]] || { echo "FAILED: the media is $st"; tail -20 "$STATE/worker.log"; return 1; }

  echo "→ verify (manifest, keys, bucket, CDN, decrypt + ffprobe)"
  (cd "$api" && node --env-file="$STATE/api.env" "$ROOT/apps/transcode/test/e2e/verify.mjs" --tenant-db "$tdb" --media "$media" \
    --s3 "http://127.0.0.1:$S3_PORT" --cdn "http://127.0.0.1:$CDN_PORT" --out "$STATE" --token "$token" --log "$STATE/worker.log")
}

case ${1:-run} in
  run)
    if [[ -z ${E2E_KEEP:-} ]]; then trap down EXIT; fi
    run ;;
  down) down ;;
  *) echo "usage: $0 [run | down]"; exit 2 ;;
esac
