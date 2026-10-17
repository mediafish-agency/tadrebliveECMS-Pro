#!/usr/bin/env bash
# The whole showcase pipeline, end to end, from a clean stack (docs/SHOWCASE.md):
#   stack up --fresh → seed → shots (ar-desk, en-desk, ar-phone, en-phone) → clips → encode → prepare (manifest + contact sheet)
# Usage: scripts/showcase/run.sh [--anchor YYYY-MM-DD] [--no-clips]
#   (default anchor: today in Cairo; the anchor should be the capture's day: the server decides «today» by its clock)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
cd "$ROOT"
ANCHOR=(); CLIPS=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --anchor) ANCHOR=(--anchor "$2"); shift 2 ;;
    --no-clips) CLIPS=0; shift ;;
    *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
done
rm -rf .tmp/showcase/shots .tmp/showcase/clips .tmp/showcase/failed
bash scripts/showcase/stack.sh up --fresh
npx tsx scripts/showcase/seed.ts "${ANCHOR[@]}"
# the shots of every view (a view's failures do not stop the next one; the run fails at the end)
status=0
for view in ar-desk en-desk ar-phone en-phone; do
  npx playwright test -c e2e/showcase/showcase.config.ts --project="$view" || status=1
done
if [[ $CLIPS == 1 ]]; then
  npx playwright test -c e2e/showcase/showcase.config.ts --project=clips || status=1
  npx tsx scripts/showcase/encode.ts
fi
npx tsx scripts/showcase/prepare.ts
exit $status
