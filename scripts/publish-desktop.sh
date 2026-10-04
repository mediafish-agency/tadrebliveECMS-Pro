#!/usr/bin/env bash
# Publish the desktop installers: stage ASCII-safe copies + SHA256SUMS + manifest.json (scripts/desktop-manifest.mjs),
# then rsync them to /srv/ecms/downloads on the app VPS. Caddy serves that folder at /downloads/* on every host
# (deploy/Caddyfile), and the «تطبيق الكمبيوتر» page (/download) reads /downloads/manifest.json.
#
# Usage: bash scripts/publish-desktop.sh [SRC_DIR] [--yes | --dry-run] [--published-at <ISO>]
#   SRC_DIR       Tauri bundles + SHA256SUMS (default: /mnt/D/tadrebliveECMS-Pro/dist-desktop)
#   --dry-run     the default: stage and print what would be uploaded; nothing leaves this machine
#   --yes         upload for real (installers first, manifest.json next, then prune older versions)
# Env: DEPLOY_HOST (root@162.243.84.124), DOWNLOADS_DIR (/srv/ecms/downloads), PUBLIC_URL (https://ecms.tadreb.live),
#      STAGE_DIR (<repo>/.deploy-downloads; refused unless it holds only ecms-pro-* files, SHA256SUMS and manifest.json)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH

HOST=${DEPLOY_HOST:-root@162.243.84.124}
DEST=${DOWNLOADS_DIR:-/srv/ecms/downloads}
PUBLIC_URL=${PUBLIC_URL:-https://ecms.tadreb.live}
STAGE=${STAGE_DIR:-$ROOT/.deploy-downloads}
SRC=/mnt/D/tadrebliveECMS-Pro/dist-desktop
APPLY=0
DRY=0
MANIFEST_ARGS=()

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; }
while (($#)); do
  case "$1" in
    --yes) APPLY=1 ;;
    --dry-run | -n) DRY=1 ;;
    --published-at) MANIFEST_ARGS+=(--published-at "${2:?--published-at needs a value}"); shift ;;
    -h | --help) usage; exit 0 ;;
    -*) echo "unknown option $1" >&2; usage >&2; exit 2 ;;
    *) SRC=$1 ;;
  esac
  shift
done
((DRY)) && APPLY=0 # --dry-run always wins
[[ -d "$SRC" ]] || { echo "no such folder: $SRC" >&2; exit 1; }

# The staging folder is mirrored onto a public folder (and pruned with --delete): a STAGE_DIR pointed at the repo or
# $HOME must not publish (or overwrite) a thing. Only regular files with the published names may be in it.
check_stage() {
  [[ -e "$STAGE" ]] || return 0
  [[ -d "$STAGE" ]] || { echo "STAGE_DIR is not a folder: $STAGE" >&2; exit 1; }
  local entry name foreign=()
  shopt -s nullglob dotglob
  for entry in "$STAGE"/*; do
    name=${entry##*/}
    if [[ -L "$entry" || ! -f "$entry" ]] || [[ "$name" != ecms-pro-* && "$name" != SHA256SUMS && "$name" != manifest.json ]]; then
      foreign+=("$name")
    fi
  done
  shopt -u nullglob dotglob
  if ((${#foreign[@]})); then
    echo "refusing STAGE_DIR $STAGE: it may only hold ecms-pro-* files, SHA256SUMS and manifest.json, not:" >&2
    printf '  %s\n' "${foreign[@]}" >&2
    exit 1
  fi
}
check_stage
echo "→ stage $SRC → $STAGE"
node scripts/desktop-manifest.mjs "$SRC" "$STAGE" "${MANIFEST_ARGS[@]}"
check_stage

# -rtp + --chmod: world-readable files owned by the remote user (root), whatever the local modes are;
# --delay-updates: each batch appears at once (no half-written installer under its final name).
RSYNC=(rsync -rtp --chmod=D755,F644 --delay-updates --human-readable --itemize-changes --rsync-path="mkdir -p '$DEST' && rsync")
# only the published names go up (no folders), and --delete only prunes those names: anything else in $DEST stays put
ONLY=(--exclude='*/' --include='/ecms-pro-*' --include=/SHA256SUMS --include=/manifest.json --exclude='*')
STEP_FILES=("${RSYNC[@]}" --exclude=/manifest.json "${ONLY[@]}" "$STAGE/" "$HOST:$DEST/")
STEP_MANIFEST=("${RSYNC[@]}" "$STAGE/manifest.json" "$HOST:$DEST/manifest.json")
STEP_PRUNE=("${RSYNC[@]}" --delete "${ONLY[@]}" "$STAGE/" "$HOST:$DEST/")

if ((!APPLY)); then
  echo
  echo "DRY RUN — nothing was uploaded. Staged:"
  ls -l "$STAGE"
  echo
  echo "manifest.json:"
  cat "$STAGE/manifest.json"
  echo
  echo "With --yes this runs, in order:"
  printf '  %q' "${STEP_FILES[@]}"; echo
  printf '  %q' "${STEP_MANIFEST[@]}"; echo
  printf '  %q' "${STEP_PRUNE[@]}"; echo
  exit 0
fi

echo "→ 1/3 installers + SHA256SUMS → $HOST:$DEST"
"${STEP_FILES[@]}"
echo "→ 2/3 manifest.json (the download page switches to the new version)"
"${STEP_MANIFEST[@]}"
echo "→ 3/3 prune older versions"
"${STEP_PRUNE[@]}"

# The live manifest must announce exactly the release just staged (version + publishedAt): any manifest is not enough
# (an older one still cached, or the SPA's index.html when Caddy has no /downloads/* block).
echo "→ check $PUBLIC_URL/downloads/manifest.json"
want=$(node scripts/desktop-manifest.mjs --stamp <"$STAGE/manifest.json")
live=$(curl -fsS --max-time 15 -H 'Cache-Control: no-cache' "$PUBLIC_URL/downloads/manifest.json") || live=''
got=$(printf '%s' "$live" | node scripts/desktop-manifest.mjs --stamp 2>/dev/null) || got='(no manifest)'
if [[ "$got" == "$want" ]]; then
  echo "✓ published $want: $PUBLIC_URL/download"
else
  echo "! uploaded, but $PUBLIC_URL/downloads/manifest.json announces «$got», not «$want»" >&2
  echo "  (a cached copy, or the /downloads/* block missing from the live Caddyfile?)" >&2
  exit 1
fi
