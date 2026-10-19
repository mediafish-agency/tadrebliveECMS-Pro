#!/usr/bin/env bash
# media-ship.sh — ship the seed's media files to the server (Phase 7 P7-C, docs/PHASE7-PLAN.md §C.5, docs/OPS.md §14).
#
# The binaries stay out of git: the committed manifest (apps/api/src/cms/seed/media/manifest.ts, written by the showcase
# pipeline) lists every file as `<sha256>.<ext>` with its sha256 and size. This copies exactly those files from the local
# media directory to the server's /var/lib/ecms/seed-media (cli/cms-sync.js's default --media-dir), then checks them
# there; cms-sync's media step imports them (`--dry-run` first).
#
# Usage: scripts/media-ship.sh [--from <dir>] [--to <user@host> | --local <dir>] [--prune] [--dry-run] [--manifest <file>]
#   --from    the local media directory (default $SEED_MEDIA_SRC, else .tmp/seed-media: the showcase pipeline's output)
#   --to      the server (default $DEPLOY_HOST, else root@162.243.84.124 — as scripts/deploy.sh)
#   --local   a local directory instead of a server (a rehearsal; nothing is sent anywhere)
#   --prune   also delete the server's files that neither the current manifest nor the previous one (its previous commit)
#             names — the previous release's files stay, so a rollback still finds them
#   --dry-run say what would be copied / deleted, change nothing
#   --manifest another manifest file (a rehearsal; the previous manifest is then not looked up)
# On the server: the directory is owner ecms, mode 0750; files 0640 (ecms reads them; nothing serves them). Every file is
# verified against the manifest before anything is sent (sha256, size) and again on the server after the copy. Only names
# of the form <sha256>.<png|jpg|webp|mp4> are ever written or deleted. Never prints a secret (there is none).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
MANIFEST=apps/api/src/cms/seed/media/manifest.ts
DEST=/var/lib/ecms/seed-media
FROM=${SEED_MEDIA_SRC:-$ROOT/.tmp/seed-media}
TO=${DEPLOY_HOST:-root@162.243.84.124}
LOCAL=''
MANIFEST_FILE=''
PRUNE=0
DRY=0
while [[ $# -gt 0 ]]; do
  case $1 in
    --from) FROM=${2:?--from needs a directory}; shift 2 ;;
    --to) TO=${2:?--to needs user@host}; shift 2 ;;
    --local) LOCAL=${2:?--local needs a directory}; shift 2 ;;
    --prune) PRUNE=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --manifest) MANIFEST_FILE=${2:?--manifest needs a file}; shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1 (see --help)"; exit 2 ;;
  esac
done
NAME_RE='^[0-9a-f]{64}\.(png|jpg|webp|mp4)$'
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# "<file> <sha256> <bytes>" of every file a manifest source names (type-only imports: Node strips the types)
list_files() {
  node --experimental-strip-types --no-warnings --input-type=module -e '
    const m = await import(process.argv[1]);
    for (const item of m.SEED_MEDIA) for (const f of item.files) console.log(`${f.file} ${f.sha256} ${f.bytes}`);
  ' "$1"
}

list_files "${MANIFEST_FILE:-$ROOT/$MANIFEST}" | sort -u >"$TMP/current"
COUNT=$(wc -l <"$TMP/current")
echo "manifest: $COUNT file(s)"

# every file present locally, the right size and sha256 (nothing is sent otherwise)
bad=0
while read -r file sum bytes; do
  [[ $file =~ $NAME_RE ]] || { echo "refused: bad file name in the manifest: $file"; bad=1; continue; }
  if [[ ! -f $FROM/$file ]]; then echo "missing locally: $FROM/$file"; bad=1; continue; fi
  size=$(stat -c %s "$FROM/$file")
  [[ $size == "$bytes" ]] || { echo "size differs: $file ($size, the manifest says $bytes)"; bad=1; continue; }
  [[ $(sha256sum "$FROM/$file" | cut -d' ' -f1) == "$sum" ]] || { echo "sha256 differs: $file"; bad=1; }
done <"$TMP/current"
[[ $bad == 0 ]] || { echo "nothing was sent: fix the media directory ($FROM) or regenerate the manifest"; exit 1; }
cut -d' ' -f1 "$TMP/current" >"$TMP/names"
awk '{print $2 "  " $1}' "$TMP/current" >"$TMP/sums"

# the previous manifest (its previous commit): its files are kept by --prune
cut -d' ' -f1 "$TMP/current" >"$TMP/keep"
prev=''
[[ -n $MANIFEST_FILE ]] || prev=$(git -c safe.directory='*' -C "$ROOT" log --format=%H -n 2 -- "$MANIFEST" | sed -n 2p || true)
if [[ -n $prev ]]; then
  mkdir -p "$TMP/prev"
  # the previous manifest beside a copy of its types (both type-only for Node)
  git -c safe.directory='*' -C "$ROOT" show "$prev:$MANIFEST" >"$TMP/prev/manifest.ts"
  printf 'export {};\n' >"$TMP/prev/types.ts"
  list_files "$TMP/prev/manifest.ts" | cut -d' ' -f1 >>"$TMP/keep"
  echo "previous manifest: ${prev:0:12} (its files are kept)"
fi
sort -u -o "$TMP/keep" "$TMP/keep"

if [[ -n $LOCAL ]]; then
  run() { bash -c "$1"; }
  target=$LOCAL
  if [[ $DRY == 0 ]]; then install -d -m 0750 "$LOCAL"; fi
  OPTS=(-a --checksum --chmod=D0750,F0640)
  copy() { rsync "${OPTS[@]}" --files-from="$TMP/names" "$FROM/" "$LOCAL/"; }
else
  run() { ssh -o BatchMode=yes "$TO" "$1"; }
  target="$TO:$DEST"
  if [[ $DRY == 0 ]]; then run "install -d -o ecms -g ecms -m 0750 $DEST"; fi
  OPTS=(-a --checksum --chmod=D0750,F0640 --chown=ecms:ecms)
  copy() { rsync "${OPTS[@]}" --files-from="$TMP/names" "$FROM/" "$TO:$DEST/"; }
fi

if [[ $DRY == 1 ]]; then
  # the real copy's own options (P7-Q: without --chmod a rerun listed every shipped file as a permission change)
  rsync "${OPTS[@]}" --dry-run --itemize-changes --files-from="$TMP/names" "$FROM/" "$( [[ -n $LOCAL ]] && echo "$LOCAL/" || echo "$TO:$DEST/" )" 2>/dev/null >"$TMP/plan" || true
  echo "dry run: $(grep -c '^[<>c.]f' "$TMP/plan" || true) of the manifest's $COUNT file(s) would be copied or changed on $target (rsync --checksum: unchanged files are skipped)"
  sed 's/^/  /' "$TMP/plan"
else
  copy
  # the server checks what it holds against the manifest
  if [[ -n $LOCAL ]]; then (cd "$LOCAL" && sha256sum --quiet -c "$TMP/sums"); else run "cd $DEST && sha256sum --quiet -c -" <"$TMP/sums"; fi
  echo "shipped: $COUNT file(s) to $target, verified"
fi

if [[ $PRUNE == 1 ]]; then
  if [[ -n $LOCAL ]]; then find "$LOCAL" -maxdepth 1 -type f -printf '%f\n' 2>/dev/null | sort >"$TMP/there" || true
  else run "find $DEST -maxdepth 1 -type f -printf '%f\n'" | sort >"$TMP/there"; fi
  grep -E "$NAME_RE" "$TMP/there" | comm -23 - "$TMP/keep" >"$TMP/gone" || true
  n=$(wc -l <"$TMP/gone")
  if [[ $n == 0 ]]; then echo "prune: nothing to delete"
  elif [[ $DRY == 1 ]]; then echo "dry run: --prune would delete $n file(s):"; sed 's/^/  /' "$TMP/gone"
  else
    if [[ -n $LOCAL ]]; then (cd "$LOCAL" && xargs -r rm -f -- <"$TMP/gone"); else run "cd $DEST && xargs -r rm -f --" <"$TMP/gone"; fi
    echo "prune: deleted $n file(s) neither manifest names"
  fi
fi
