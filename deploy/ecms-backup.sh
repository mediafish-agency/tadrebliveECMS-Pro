#!/usr/bin/env bash
# ECMS Pro nightly logical backups. Runs as user ecms (ecms-backup.service).
# Password comes from /srv/ecms/.pgpass; TLS is verified against the pinned DB cert.
#
# Dumps the platform DB and every center that is not archived and whose database exists (a failed center whose
# database was dropped is skipped). A center whose dump fails is a WARN and the run goes on; the exit status is 1 when
# the platform DB or a center that still exists could not be dumped (a database dropped meanwhile is skipped).
#
# Off-site copy (optional, docs/OPS.md «Off-site backups»): only when OFFSITE_REMOTE names an rclone remote — a
# `crypt` remote over DigitalOcean Spaces, so nothing leaves the box unencrypted — and rclone is installed; otherwise
# it is skipped without a word of error. Layout on the remote:
#   db/daily/<YYYY-MM-DD>/   tonight's dumps                     (the newest OFFSITE_DAILY_KEEP kept, default 30)
#   db/monthly/<YYYY-MM>/    the month's first copied night      (the newest OFFSITE_MONTHLY_KEEP kept, default 12)
#   files/current/           FILES_DIR mirrored (uploads are written once; a file deleted or replaced on the box
#   files/changed/<date>/    moves here first)                   (the newest OFFSITE_DAILY_KEEP nights kept)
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

DBS=("$PLATFORM_DB")
# Tenant list; tolerate the tenants table not existing yet (fresh platform DB).
if HAS=$(platform_sql "select to_regclass('tenants') is not null"); then
  if [ "$HAS" = "t" ]; then
    # every center but the archived ones, when its database exists (a failed center's may have been dropped)
    if TENANTS=$(platform_sql "select db_name from tenants where status <> 'archived'
                                 and exists (select 1 from pg_database where datname = tenants.db_name) order by 1"); then
      while IFS= read -r d; do
        [ -z "$d" ] && continue
        if [[ "$d" =~ ^ecms_[a-z0-9_]+$ ]]; then DBS+=("$d"); else log "skipping suspicious db name: $d"; fi
      done <<< "$TENANTS"
    else
      log "WARN: could not list tenants; backing up platform DB only"
    fi
  else
    log "tenants table not present yet; backing up platform DB only"
  fi
else
  log "ERROR: cannot connect to $PLATFORM_DB"; exit 1
fi

FAIL=0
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

# Retention: drop dated directories older than RETENTION_DAYS.
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} + | sed 's/^/[ecms-backup] pruned /'

# ── Off-site copy (optional) ──
# rclone with the dumps' niceness, 2 transfers at a time (it shares the box with the API)
rcl() { nice -n 19 rclone --transfers 2 --checkers 4 --log-level NOTICE "$@"; }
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
elif ! command -v rclone >/dev/null 2>&1; then
  log "WARN: offsite: OFFSITE_REMOTE is set but rclone is not installed; skipped"; FAIL=1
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
  if [ ! -d "$FILES_DIR" ]; then
    log "offsite: $FILES_DIR does not exist; files skipped"
  elif rcl sync "$FILES_DIR" "${R}files/current" --backup-dir "${R}files/changed/$DAY"; then
    log "offsite ok files"
    prune_remote "${R}files/changed" "$OFFSITE_DAILY_KEEP"
  else
    log "WARN: offsite: syncing $FILES_DIR failed"; FAIL=1
  fi
fi

exit $FAIL
