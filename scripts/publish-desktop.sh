#!/usr/bin/env bash
# Publish the desktop installers: stage ASCII-safe copies + SHA256SUMS + manifest.json (+ the auto-update's latest.json
# when the bundles carry updater signatures) with scripts/desktop-manifest.mjs, then rsync them to /srv/ecms/downloads
# on the app VPS. Caddy serves that folder at /downloads/* on every host (deploy/Caddyfile): the «تطبيق الكمبيوتر» page
# (/download) reads /downloads/manifest.json, the installed apps read /downloads/latest.json (a 204 while there is none).
#
# Usage: bash scripts/publish-desktop.sh <SRC_DIR> [--yes | --dry-run] [--published-at <ISO>] [--notes <text>] [--rollout <1-100>]
#   SRC_DIR       required, no default: one version's folder, dist-desktop/<version>/ (Tauri bundles + SHA256SUMS, their .sig
#                 files). The old dist-desktop/ holds forbidden 0.1.0 files; a version below MIN_VERSION is refused.
#   --dry-run     the default: stage and print what would be uploaded; nothing leaves this machine
#   --yes         upload for real, in this order: installers + updater artifacts + SHA256SUMS, latest.json, manifest.json,
#                 then the prune of older versions — which KEEPS the version live before this upload (an app that read
#                 the old latest.json just before the swap still finds its files)
#   --notes       latest.json's release notes (default «ECMS Pro <version>»)
#   --rollout     latest.json: only N% of the installed apps take this version (scripts/desktop-manifest.mjs); republish
#                 the same folder with a higher N, then without it, to widen (docs/OPS.md §20.4). The download page is not staged.
# Env: DEPLOY_HOST (root@162.243.84.124), DOWNLOADS_DIR (/srv/ecms/downloads), PUBLIC_URL (https://ecms.tadreb.live; also
#      latest.json's URL base), STAGE_DIR (<repo>/.deploy-downloads; refused unless it holds only ecms-pro-* files,
#      SHA256SUMS, manifest.json and latest.json)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH

HOST=${DEPLOY_HOST:-root@162.243.84.124}
DEST=${DOWNLOADS_DIR:-/srv/ecms/downloads}
PUBLIC_URL=${PUBLIC_URL:-https://ecms.tadreb.live}
STAGE=${STAGE_DIR:-$ROOT/.deploy-downloads}
SRC=''
# 0.1.0 opened a center's `/` (its public site once it publishes; docs/OPS.md §12.5): it must never go out again
MIN_VERSION=0.2.0
APPLY=0
DRY=0
MANIFEST_ARGS=()

NOTES=()
usage() { sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; }
while (($#)); do
  case "$1" in
    --yes) APPLY=1 ;;
    --dry-run | -n) DRY=1 ;;
    --published-at) MANIFEST_ARGS+=(--published-at "${2:?--published-at needs a value}"); shift ;;
    --notes) NOTES+=(--notes "${2:?--notes needs a value}"); shift ;;
    --rollout) NOTES+=(--rollout "${2:?--rollout needs a value}"); shift ;;
    -h | --help) usage; exit 0 ;;
    -*) echo "unknown option $1" >&2; usage >&2; exit 2 ;;
    *) SRC=$1 ;;
  esac
  shift
done
((DRY)) && APPLY=0 # --dry-run always wins
[[ -n "$SRC" ]] || { echo "give the folder of one version: dist-desktop/<version>/ (there is no default on purpose)" >&2; usage >&2; exit 2; }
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
    if [[ -L "$entry" || ! -f "$entry" ]] || [[ "$name" != ecms-pro-* && "$name" != SHA256SUMS && "$name" != manifest.json && "$name" != latest.json ]]; then
      foreign+=("$name")
    fi
  done
  shopt -u nullglob dotglob
  if ((${#foreign[@]})); then
    echo "refusing STAGE_DIR $STAGE: it may only hold ecms-pro-* files, SHA256SUMS, manifest.json and latest.json, not:" >&2
    printf '  %s\n' "${foreign[@]}" >&2
    exit 1
  fi
}
check_stage
# Bundles signed for the updater (0.2.0 on): also stage latest.json, its URLs on PUBLIC_URL.
UPDATER=()
if compgen -G "$SRC/*.sig" >/dev/null; then UPDATER=(--updater --base-url "$PUBLIC_URL" "${NOTES[@]}"); fi
echo "→ stage $SRC → $STAGE${UPDATER:+ (with latest.json)}"
node scripts/desktop-manifest.mjs "$SRC" "$STAGE" "${MANIFEST_ARGS[@]}" "${UPDATER[@]}"
check_stage

# -rtp + --chmod: world-readable files owned by the remote user (root), whatever the local modes are;
# --delay-updates: each batch appears at once (no half-written installer under its final name).
RSYNC=(rsync -rtp --chmod=D755,F644 --delay-updates --human-readable --itemize-changes --rsync-path="mkdir -p '$DEST' && rsync")
# only the published names go up (no folders), and --delete only prunes those names: anything else in $DEST stays put
ONLY=(--exclude='*/' --include='/ecms-pro-*' --include=/SHA256SUMS --include=/manifest.json --include=/latest.json --exclude='*')
STEP_FILES=("${RSYNC[@]}" --exclude=/manifest.json --exclude=/latest.json "${ONLY[@]}" "$STAGE/" "$HOST:$DEST/")
STEP_LATEST=("${RSYNC[@]}" "$STAGE/latest.json" "$HOST:$DEST/latest.json")
STEP_MANIFEST=("${RSYNC[@]}" "$STAGE/manifest.json" "$HOST:$DEST/manifest.json")
# the prune keeps the version that was live before this upload: «P» protects its files from --delete
prune_step() {
  STEP_PRUNE=("${RSYNC[@]}" --delete)
  [[ -n ${1:-} ]] && STEP_PRUNE+=(--filter="P /ecms-pro-$1-*")
  STEP_PRUNE+=("${ONLY[@]}" "$STAGE/" "$HOST:$DEST/")
}
version=$(node scripts/desktop-manifest.mjs --stamp <"$STAGE/manifest.json" | cut -d' ' -f1)
# sort -V: is MIN_VERSION the lower one (or the same)?
if [[ $(printf '%s\n%s\n' "$MIN_VERSION" "${version%%-*}" | sort -V | head -n1) != "$MIN_VERSION" ]]; then
  echo "refusing to publish $version: versions below $MIN_VERSION must never go out" >&2
  exit 1
fi

if ((!APPLY)); then
  prune_step '<the version live at upload time>'
  echo
  echo "DRY RUN — nothing was uploaded. Staged:"
  ls -l "$STAGE"
  echo
  echo "manifest.json:"
  cat "$STAGE/manifest.json"
  if [[ -f $STAGE/latest.json ]]; then
    echo
    echo "latest.json:"
    cat "$STAGE/latest.json"
  fi
  echo
  echo "With --yes this runs, in order:"
  printf '  %q' "${STEP_FILES[@]}"; echo
  [[ -f $STAGE/latest.json ]] && { printf '  %q' "${STEP_LATEST[@]}"; echo; }
  printf '  %q' "${STEP_MANIFEST[@]}"; echo
  printf '  %q' "${STEP_PRUNE[@]}"; echo
  exit 0
fi

# The version live now (its files survive the prune). Unknown (no answer, nothing published, not a manifest): no prune.
before=$(curl -fsS --max-time 15 -H 'Cache-Control: no-cache' "$PUBLIC_URL/downloads/manifest.json" 2>/dev/null | node scripts/desktop-manifest.mjs --stamp 2>/dev/null | cut -d' ' -f1) || before=''
[[ $before =~ ^[0-9A-Za-z.-]+$ ]] || before=''

echo "→ 1/4 installers + updater artifacts + SHA256SUMS → $HOST:$DEST"
"${STEP_FILES[@]}"
if [[ -f $STAGE/latest.json ]]; then
  echo "→ 2/4 latest.json (installed apps update to $version)"
  "${STEP_LATEST[@]}"
else
  echo "→ 2/4 no latest.json staged (unsigned bundles): the prune removes a live one, the apps then hear «no update»"
fi
echo "→ 3/4 manifest.json (the download page switches to the new version)"
"${STEP_MANIFEST[@]}"
if [[ -z $before ]]; then
  echo "→ 4/4 prune skipped: the live version before this upload is unknown (nothing removed)"
else
  [[ $before == "$version" ]] && before=''
  prune_step "$before"
  echo "→ 4/4 prune older versions${before:+ (keeping $before)}"
  "${STEP_PRUNE[@]}"
fi

# The live files must announce exactly the release just staged (version + publishedAt): any manifest is not enough
# (an older one still cached, or the SPA's index.html when Caddy has no /downloads/* block).
check_live() { # <file> <stamp option> <what>
  local want live got
  want=$(node scripts/desktop-manifest.mjs "$2" <"$STAGE/$1")
  live=$(curl -fsS --max-time 15 -H 'Cache-Control: no-cache' "$PUBLIC_URL/downloads/$1") || live=''
  got=$(printf '%s' "$live" | node scripts/desktop-manifest.mjs "$2" 2>/dev/null) || got="(no $3)"
  echo "→ check $PUBLIC_URL/downloads/$1"
  if [[ "$got" != "$want" ]]; then
    echo "! uploaded, but $PUBLIC_URL/downloads/$1 announces «$got», not «$want»" >&2
    echo "  (a cached copy, or the /downloads/* block missing from the live Caddyfile?)" >&2
    return 1
  fi
  echo "✓ $1: $want"
}
check_live manifest.json --stamp manifest
if [[ -f $STAGE/latest.json ]]; then check_live latest.json --stamp-latest latest.json; fi
echo "✓ published $(node scripts/desktop-manifest.mjs --stamp <"$STAGE/manifest.json"): $PUBLIC_URL/download"
