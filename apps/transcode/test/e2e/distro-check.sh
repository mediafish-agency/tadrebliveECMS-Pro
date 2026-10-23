#!/usr/bin/env bash
# apps/transcode's specs against a distribution's OWN ffmpeg and node (docs/OPS.md §16.1): an `ubuntu:<release>`
# container with `apt-get install --no-install-recommends ffmpeg nodejs npm` (what the VPS installs), this worktree
# mounted READ-ONLY and copied in (node_modules linked entry by entry), then `vitest run` of apps/transcode. With
# BENCH=<a video file> it also runs `node dist/main.js bench` on it at one core / 700 MB (the unit's quota and cap) in
# the container — compare with the same command on the host. Nothing on the VPS; the image is local (ecms-transcode-check).
# Usage: apps/transcode/test/e2e/distro-check.sh [<ubuntu release, default 26.04>] [vitest args…]
# Needs: docker, `npm ci` and `npm run build:shared` done here.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
REL=${1:-26.04}; shift || true
[[ $REL =~ ^[0-9]{2}\.[0-9]{2}$ ]] || { echo "usage: $0 [<release like 26.04>] [vitest args…]"; exit 2; }
IMG=ecms-transcode-check:$REL
docker build -q -t "$IMG" - <<DOCKER >/dev/null
FROM ubuntu:$REL
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg nodejs npm ca-certificates procps && rm -rf /var/lib/apt/lists/*
DOCKER
INNER='set -e
mkdir -p /work/apps /work/packages /work/scripts /work/deploy /work/node_modules
cp -a /src/package.json /src/tsconfig.base.json /work/
cp -a /src/apps/transcode /work/apps/transcode && rm -rf /work/apps/transcode/dist
cp -a /src/packages/shared /work/packages/shared
cp -a /src/scripts/deploy-transcode.sh /work/scripts/ && cp -a /src/deploy/systemd /work/deploy/
for e in /src/node_modules/* /src/node_modules/.bin; do ln -s "$e" "/work/node_modules/$(basename "$e")"; done
cd /work
echo "$(grep PRETTY_NAME /etc/os-release) · node $(node -v) · $(ffmpeg -hide_banner -version | head -1)"
npx vitest run --config apps/transcode/vitest.config.ts "$@"'
docker run --rm -v "$ROOT:/src:ro" "$IMG" bash -c "$INNER" distro-check "$@"
if [[ -n ${BENCH:-} ]]; then
  (cd "$ROOT" && npx tsc -p apps/transcode/tsconfig.build.json)
  docker run --rm --cpus=1 --memory=700m --memory-swap=700m -e TRANSCODE_WORK_DIR=/tmp/work \
    -v "$ROOT/apps/transcode/dist:/app/dist:ro" -v "$(realpath "$BENCH"):/in/source:ro" "$IMG" \
    bash -c 'cd /app && echo "{\"type\":\"module\"}" > package.json && node dist/main.js bench --source /in/source --renditions 720p,480p,360p --threads 1'
fi
