#!/usr/bin/env bash
# ECMS Pro nightly logical backups. Runs as user ecms (ecms-backup.service).
# Password comes from /srv/ecms/.pgpass; TLS is verified against the pinned DB cert.
#
# Dumps the platform DB and every center that is not archived (nor being reset: its database is being dropped and
# rebuilt — the wipe took its own safety dump) and whose database exists (a failed center whose database was dropped is
# skipped). A center whose dump fails is a WARN and the run goes on; the exit status is 1 when
# the platform DB or a center that still exists could not be dumped (a database dropped meanwhile is skipped), and when
# the list of centers could not be read (only the platform DB is dumped then).
#
# Off-site copy (optional, docs/OPS.md «Off-site copy»): skipped (exit status unchanged) when OFFSITE_REMOTE is not set.
# When it is set, it must name an rclone `crypt` remote (over DigitalOcean Spaces), so nothing leaves the box
# unencrypted: rclone missing, or a remote of another type, copies nothing and the run exits 1. Layout on the remote:
#   db/daily/<YYYY-MM-DD>/   tonight's dumps                     (the newest OFFSITE_DAILY_KEEP kept, default 30)
#   db/monthly/<YYYY-MM>/    the month's first copied night      (the newest OFFSITE_MONTHLY_KEEP kept, default 12)
#   files/current/           FILES_DIR mirrored (uploads are written once; a file deleted or replaced on the box
#   files/changed/<date>/    moves here first)                   (the newest OFFSITE_DAILY_KEEP nights kept)
#   media/current/           the media (Phase 5, MEDIA_REMOTE=<remote>:<bucket>[/<prefix>], the s3 remote
#   media/changed/<date>/    scripts/ops/media-setup.sh names) mirrored the same way (the newest OFFSITE_DAILY_KEEP nights kept)
#   learning/current/        the learning files on the disk (Phase 9 «التعلّم» without its bucket: <private media root>/learning,
#   learning/changed/<date>/ the root PRIVATE_MEDIA_DIR, else DATA_DIR/private-media — learn-store.ts) mirrored the same
#                            way, uploads in progress left out (the newest OFFSITE_DAILY_KEEP nights kept)
# The mirror never follows a FILES_DIR without a file, nor one that should be a mounted volume (FILES_VOLUME=1) and
# is not, nor media that list nothing, nor a learning folder without a file (none at all is the normal state: `learning:
# none`; none while learning/current holds a copy: skipped, the copy kept, exit 0); one night moves at most
# OFFSITE_MAX_DELETE files (default 1000) out of files/current (and as many out of media/current, and out of
# learning/current), else that sync stops (exit 1). The media are read from their bucket,
# or from their folder only (`<prefix>`, MEDIA_S3_PREFIX) — never anything else of it: when the media live in a folder
# of the backups' own bucket (media-setup.sh --shared-backup-bucket: `ecms/media` beside the crypt remote's encrypted
# `ecms/<names>`), MEDIA_REMOTE must name that folder, never the bucket's root, the crypt root or a folder around it,
# nor a name the crypt could have written: the backups are never copied into themselves. MEDIA_REMOTE set without
# OFFSITE_REMOTE, not `<remote>:<bucket>[/<prefix>]`, not an s3 remote, or reading the backups: exit 1. No command here
# names the crypt remote's root: every rclone call is below db/, files/, media/ or learning/
# (scripts/test/media-backup.spec.ts).
#
# Phase 9b (docs/OPS.md §16.5): the transcoding worker pauses while the dumps run (they use the box's CPU and network).
# Run by its unit, the worker sees ecms-backup.service active (its cgroup) and pauses by itself for the whole run; when
# this script may write the worker's flag directory (TRANSCODE_FLAGS, /run/ecms-transcode-flags: ROOT's, as root by
# hand — never the worker's own /run/ecms-transcode, security review #8b) it also drops the pause flag around the dumps,
# removed after them and on every exit (a trap).
set -uo pipefail
export LC_ALL=C.UTF-8

DB_HOST=${DB_HOST:-159.89.183.70}
DB_PORT=${DB_PORT:-5432}
DB_USER=${DB_USER:-ecms_app}
PLATFORM_DB=${PLATFORM_DB:-ecms_platform}
BACKUP_ROOT=${BACKUP_ROOT:-/var/backups/ecms}
RETENTION_DAYS=${RETENTION_DAYS:-14}

OFFSITE_REMOTE=${OFFSITE_REMOTE:-}
OFFSITE_DAILY_KEEP=${OFFSITE_DAILY_KEEP:-30}
OFFSITE_MONTHLY_KEEP=${OFFSITE_MONTHLY_KEEP:-12}
FILES_DIR=${FILES_DIR:-/var/lib/ecms/files}
FILES_VOLUME=${FILES_VOLUME:-0}
OFFSITE_MAX_DELETE=${OFFSITE_MAX_DELETE:-1000}
MEDIA_REMOTE=${MEDIA_REMOTE:-}
# the learning files on the disk, where the API keeps them (learn-store.ts; DATA_DIR / PRIVATE_MEDIA_DIR come from api.env)
DATA_DIR=${DATA_DIR:-/var/lib/ecms}
LEARN_DIR=${PRIVATE_MEDIA_DIR:-$DATA_DIR/private-media}
LEARN_DIR=${LEARN_DIR%/}/learning
export RCLONE_CONFIG=${RCLONE_CONFIG:-/etc/ecms/rclone.conf}
# the unit's ProtectSystem=strict leaves only the backup directory writable
export RCLONE_CACHE_DIR=${RCLONE_CACHE_DIR:-$BACKUP_ROOT/.rclone-cache}

export PGPASSFILE=${PGPASSFILE:-/srv/ecms/.pgpass}
export PGSSLMODE=${PGSSLMODE:-verify-ca}
export PGSSLROOTCERT=${PGSSLROOTCERT:-/etc/ecms/db-ca.pem}
export PGCONNECT_TIMEOUT=15
export PGAPPNAME=ecms-backup

log() { echo "[ecms-backup] $*"; }
conn() { echo "host=$DB_HOST port=$DB_PORT user=$DB_USER dbname=$1"; }
platform_sql() { psql -X -At "$(conn "$PLATFORM_DB")" -c "$1"; }

DAY=$(date -u +%F)
DEST="$BACKUP_ROOT/$DAY"
umask 077
mkdir -p "$DEST"

FAIL=0
# the transcoding worker's pause flag around the dumps (see the header): only in a real directory, never a symlink
TRANSCODE_FLAGS=${TRANSCODE_FLAGS:-/run/ecms-transcode-flags}
TRANSCODE_FLAG=
if [ -d "$TRANSCODE_FLAGS" ] && [ ! -L "$TRANSCODE_FLAGS" ] && [ -w "$TRANSCODE_FLAGS" ] && touch "$TRANSCODE_FLAGS/pause" 2>/dev/null; then
  TRANSCODE_FLAG=$TRANSCODE_FLAGS/pause
  trap 'rm -f "$TRANSCODE_FLAG"' EXIT
  log "transcode: paused for the dumps"
fi
DBS=("$PLATFORM_DB")
# Tenant list; tolerate the tenants table not existing yet (fresh platform DB).
if HAS=$(platform_sql "select to_regclass('tenants') is not null"); then
  if [ "$HAS" = "t" ]; then
    # every center but the archived ones and those being reset, when its database exists (a failed center's may have
    # been dropped)
    if TENANTS=$(platform_sql "select db_name from tenants where status not in ('archived', 'resetting')
                                 and exists (select 1 from pg_database where datname = tenants.db_name) order by 1"); then
      while IFS= read -r d; do
        [ -z "$d" ] && continue
        if [[ "$d" =~ ^ecms_[a-z0-9_]+$ ]]; then DBS+=("$d"); else log "skipping suspicious db name: $d"; fi
      done <<< "$TENANTS"
    else
      log "WARN: could not list tenants; backing up platform DB only"; FAIL=1
    fi
  else
    log "tenants table not present yet; backing up platform DB only"
  fi
else
  log "ERROR: cannot connect to $PLATFORM_DB"; exit 1
fi

for db in "${DBS[@]}"; do
  out="$DEST/$db.dump"
  start=$(date +%s)
  if nice -n 19 pg_dump -Fc -Z6 --no-owner -d "$(conn "$db")" -f "$out.tmp"; then
    mv -f "$out.tmp" "$out"
    log "ok $db $(stat -c %s "$out") bytes in $(( $(date +%s) - start ))s"
  elif [ "$db" = "$PLATFORM_DB" ]; then
    rm -f "$out.tmp"; log "FAILED $db"; FAIL=1
  else
    # one center never stops the others; a database dropped since the list (a failed center cleaned up) is no failure
    rm -f "$out.tmp"
    if [ "$(platform_sql "select exists (select 1 from pg_database where datname = '$db')")" = "f" ]; then
      log "WARN: $db no longer exists; skipped"
    else
      log "WARN: pg_dump failed for $db; continuing"; FAIL=1
    fi
  fi
done

if [ -n "$TRANSCODE_FLAG" ]; then rm -f "$TRANSCODE_FLAG"; TRANSCODE_FLAG=; log "transcode: resumed"; fi

# Retention: drop dated directories older than RETENTION_DAYS.
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} + | sed 's/^/[ecms-backup] pruned /'

# ── Off-site copy (optional) ──
# rclone with the dumps' niceness, 2 transfers at a time (it shares the box with the API)
rcl() { nice -n 19 rclone --transfers 2 --checkers 4 --log-level NOTICE "$@"; }
# The media mirror never reads the backups (it would copy them into themselves): when MEDIA_REMOTE's bucket ($1) is the
# one the crypt remote writes to, its folder ($2) must hold no encrypted name — not the bucket's root, not the crypt root
# nor a folder around it, not a name below the crypt root that rclone crypt could have written (crypt's names are 22
# characters or more: base64 22+, base32 26+; `media` is 5). Prints why not and fails; the crypt's target is read from
# `rclone config show` (its `remote =` line only: the passwords never leave awk).
media_outside_backups() {
  local bucket=$1 prefix=$2 target cbucket croot rel first
  target=$(rclone config show "${OFFSITE_REMOTE%%:*}" 2>/dev/null | awk -F' *= *' '$1 == "remote" { print $2; exit }')
  [ -n "$target" ] || { echo "cannot read where '${OFFSITE_REMOTE%%:*}' writes (rclone config show)"; return 1; }
  target=${target#*:}; target=${target%/}
  cbucket=${target%%/*}; croot=${target#"$cbucket"}; croot=${croot#/}
  [ "$bucket" = "$cbucket" ] || return 0
  [ -n "$prefix" ] || { echo "MEDIA_REMOTE reads the root of $bucket, the backups' own bucket: name the media's folder (<remote>:$bucket/<prefix>)"; return 1; }
  if [ -z "$croot" ]; then rel=$prefix
  elif [ "$prefix" = "$croot" ] || [[ $croot == "$prefix"/* ]]; then
    echo "MEDIA_REMOTE's folder $bucket/$prefix holds the backups' encrypted remote ($bucket/$croot)"; return 1
  elif [[ $prefix == "$croot"/* ]]; then rel=${prefix#"$croot"/}
  else return 0; fi
  first=${rel%%/*}
  [ ${#first} -lt 22 ] || { echo "MEDIA_REMOTE's folder $bucket/$prefix could be one of the backups' encrypted names ('$first')"; return 1; }
}
# keep the newest $2 dated directories under remote path $1 (names sort by date)
prune_remote() {
  local dir=$1 keep=$2 old
  [[ "$keep" =~ ^[1-9][0-9]*$ ]] || { log "WARN: offsite: keep count '$keep' is not a positive number; nothing pruned"; return 0; }
  rcl lsf --dirs-only "$dir" 2>/dev/null | sed 's:/$::' | grep -E '^20[0-9]{2}-[0-9]{2}(-[0-9]{2})?$' | sort | head -n "-$keep" | while IFS= read -r old; do
    rcl purge "$dir/$old" < /dev/null && log "offsite pruned $dir/$old"
  done
}

if [ -z "$OFFSITE_REMOTE" ]; then
  log "offsite: OFFSITE_REMOTE not set; skipped"
  # the media bucket's only copy goes to the encrypted remote: without it, it would have none
  if [ -n "$MEDIA_REMOTE" ]; then log "WARN: offsite: MEDIA_REMOTE is set but OFFSITE_REMOTE is not: the media bucket is not copied"; FAIL=1; fi
elif ! command -v rclone >/dev/null 2>&1; then
  log "WARN: offsite: OFFSITE_REMOTE is set but rclone is not installed; skipped"; FAIL=1
elif ! RTYPE=$(rclone listremotes --long 2>/dev/null | awk -v n="${OFFSITE_REMOTE%%:*}:" '$1 == n { print $2 }') ||
     [ "$RTYPE" != crypt ]; then
  # an s3 remote straight to Spaces would upload the dumps (students, guardians, payments) in clear
  log "WARN: offsite: '${OFFSITE_REMOTE%%:*}' is not an rclone crypt remote (type '${RTYPE:-none}'); nothing copied"; FAIL=1
else
  R=${OFFSITE_REMOTE%/}
  [[ "$R" == *: ]] || R="$R/" # `remote:` or `remote:some/dir`: paths below are appended to $R
  MONTH=${DAY%-*}
  if rcl copy "$DEST" "${R}db/daily/$DAY"; then
    log "offsite ok db/daily/$DAY"
    # the month's first night that reached the remote is its monthly copy
    if [ -z "$(rcl lsf "${R}db/monthly/$MONTH" 2>/dev/null)" ]; then
      if rcl copy "$DEST" "${R}db/monthly/$MONTH"; then log "offsite ok db/monthly/$MONTH"; else log "WARN: offsite: monthly copy failed"; FAIL=1; fi
    fi
    prune_remote "${R}db/daily" "$OFFSITE_DAILY_KEEP"
    prune_remote "${R}db/monthly" "$OFFSITE_MONTHLY_KEEP"
  else
    log "WARN: offsite: copying the dumps failed"; FAIL=1
  fi
  # the mirror deletes what the box no longer has: never from a volume that failed to mount (fstab nofail leaves an
  # empty directory) or a directory without a file, and at most OFFSITE_MAX_DELETE files a night
  if [ ! -d "$FILES_DIR" ]; then
    log "offsite: $FILES_DIR does not exist; files skipped"
  elif [ "$FILES_VOLUME" = 1 ] && ! mountpoint -q "$FILES_DIR"; then
    log "WARN: offsite: $FILES_DIR should be a mounted volume (FILES_VOLUME=1) and is not; files skipped"; FAIL=1
  elif [ -z "$(find "$FILES_DIR" -type f -print -quit)" ]; then
    log "offsite: $FILES_DIR holds no file; files skipped (the copy is kept as it is)"
  elif rcl sync "$FILES_DIR" "${R}files/current" --backup-dir "${R}files/changed/$DAY" --max-delete "$OFFSITE_MAX_DELETE"; then
    log "offsite ok files"
    prune_remote "${R}files/changed" "$OFFSITE_DAILY_KEEP"
  else
    log "WARN: offsite: syncing $FILES_DIR failed (more than OFFSITE_MAX_DELETE=$OFFSITE_MAX_DELETE deletions stop it)"; FAIL=1
  fi
  # the learning files on the disk (Phase 9, the learning bucket not set up): mirrored like FILES_DIR. No folder, or no
  # file in it, is the normal state (nothing uploaded yet, or the files live in the learning bucket); it becomes a guard
  # once learning/current holds a copy: never followed (the copy kept; exit 0 — a center's last PDF deleted and purged
  # is normal). Uploads in progress stay out of
  # it (learn-store.ts): a multipart upload's parts in .mpu/<upload id>/, a PUT's <name>.<hex>.tmp (no key ends in .tmp)
  LEARN_SKIP=(--exclude '/.mpu/**' --exclude '*.tmp')
  if [[ $LEARN_DIR != /* ]]; then
    log "WARN: offsite: learning: $LEARN_DIR is not an absolute path (DATA_DIR, PRIVATE_MEDIA_DIR); learning skipped"; FAIL=1
  elif [ ! -d "$LEARN_DIR" ] || [ -z "$(find "$LEARN_DIR" -path "$LEARN_DIR/.mpu" -prune -o -type f ! -name '*.tmp' -print -quit)" ]; then
    if [ -n "$(rcl lsf -R --files-only "${R}learning/current" 2>/dev/null | head -n 1)" ]; then
      log "offsite: learning: $LEARN_DIR holds no file; learning skipped, learning/current keeps its copy (nothing deleted)"
    else
      log "offsite: learning: none ($LEARN_DIR holds no file); skipped"
    fi
  elif rcl sync "$LEARN_DIR" "${R}learning/current" "${LEARN_SKIP[@]}" --backup-dir "${R}learning/changed/$DAY" --max-delete "$OFFSITE_MAX_DELETE"; then
    log "offsite ok learning"
    prune_remote "${R}learning/changed" "$OFFSITE_DAILY_KEEP"
  else
    log "WARN: offsite: syncing $LEARN_DIR failed (more than OFFSITE_MAX_DELETE=$OFFSITE_MAX_DELETE deletions stop it)"; FAIL=1
  fi
  # the media (Phase 5): their bucket, or their folder of it, read with an s3 remote, mirrored into the encrypted remote
  if [ -n "$MEDIA_REMOTE" ]; then
    MSRC=${MEDIA_REMOTE%/}
    MREMOTE=${MSRC%%:*}
    MPATH=${MSRC#*:}
    MBUCKET=${MPATH%%/*}
    MPREFIX=${MPATH#"$MBUCKET"}; MPREFIX=${MPREFIX#/}
    # the folder is MEDIA_S3_PREFIX (it holds files/ and private/: both are copied), never one of the two alone
    if ! [[ "$MEDIA_REMOTE" =~ ^[A-Za-z0-9_-]+:[a-z0-9][a-z0-9-]{1,61}[a-z0-9](/[a-z0-9_-]+)*/?$ ]] || [ ${#MPREFIX} -gt 100 ] ||
       [[ /$MPREFIX == */files || /$MPREFIX == */private ]]; then
      log "WARN: offsite: MEDIA_REMOTE='$MEDIA_REMOTE' is not <remote>:<bucket>[/<prefix>] (the prefix: MEDIA_S3_PREFIX); media skipped"; FAIL=1
    elif ! MTYPE=$(rclone listremotes --long 2>/dev/null | awk -v n="$MREMOTE:" '$1 == n { print $2 }') || [ "$MTYPE" != s3 ]; then
      log "WARN: offsite: '$MREMOTE' is not the media bucket's s3 remote (type '${MTYPE:-none}'); media skipped"; FAIL=1
    elif ! WHY=$(media_outside_backups "$MBUCKET" "$MPREFIX"); then
      log "WARN: offsite: $WHY: the backups would be copied into themselves; media skipped"; FAIL=1
    elif ! MLIST=$(rcl lsf "$MSRC" --max-depth 1 2>/dev/null); then
      log "WARN: offsite: cannot list $MEDIA_REMOTE; media skipped"; FAIL=1
    elif [ -z "$MLIST" ]; then
      log "offsite: $MEDIA_REMOTE holds no object; media skipped (the copy is kept as it is)"
    elif rcl sync "$MSRC" "${R}media/current" --backup-dir "${R}media/changed/$DAY" --max-delete "$OFFSITE_MAX_DELETE"; then
      log "offsite ok media"
      prune_remote "${R}media/changed" "$OFFSITE_DAILY_KEEP"
    else
      log "WARN: offsite: syncing $MEDIA_REMOTE failed (more than OFFSITE_MAX_DELETE=$OFFSITE_MAX_DELETE deletions stop it)"; FAIL=1
    fi
  fi
fi

exit $FAIL
