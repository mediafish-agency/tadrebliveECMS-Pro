#!/usr/bin/env bash
# The campaign kit end to end (docs/CAMPAIGNS.md §1):
#   music (fetch + sha256) → copy checks → CSVs / CAMPAIGNS.md / LICENSES.md current → statics, logos, videos → kit check → zip
# Usage: scripts/campaign/run.sh [--only <name part>] [--workers N] [--no-videos] [--tour]
#   --only renders the matching files again and keeps the others (the kit check and the zip still need every file)
#   --tour also renders the ~3-minute tour (tour.ts, docs/CAMPAIGNS.md §3.4) after the kit
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
cd "$ROOT"
RENDER=()
TOUR=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --only) RENDER+=(--only "$2"); shift 2 ;;
    --workers) RENDER+=(--workers "$2"); shift 2 ;;
    --no-videos) RENDER+=(--statics); shift ;;
    --tour) TOUR=(--workers 4); shift ;;
    *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
done
[[ -d node_modules/playwright && -d node_modules/@fontsource-variable/rubik ]] || { echo "run npm ci first" >&2; exit 1; }
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || { echo "ffmpeg / ffprobe are needed (with libx264)" >&2; exit 1; }
[[ -x /usr/bin/google-chrome ]] || { echo "Google Chrome is needed (/usr/bin/google-chrome)" >&2; exit 1; }
[[ -f node_modules/@ecms/shared/dist/index.js ]] || npm run build:shared >/dev/null
npx tsx scripts/campaign/music.ts fetch
npx tsx scripts/campaign/check.ts
npx tsx scripts/campaign/docs.ts --check
npx tsx scripts/campaign/render.ts "${RENDER[@]}"
npx tsx scripts/campaign/check.ts --kit
npx tsx scripts/campaign/zip.ts
if [[ ${#TOUR[@]} -gt 0 ]]; then npx tsx scripts/campaign/tour.ts "${TOUR[@]}"; fi
