#!/usr/bin/env bash
# ECMS Pro nightly logical backups. Runs as user ecms (ecms-backup.service).
# Password comes from /srv/ecms/.pgpass; TLS is verified against the pinned DB cert.
set -uo pipefail
export LC_ALL=C.UTF-8

DB_HOST=${DB_HOST:-159.89.183.70}
DB_PORT=${DB_PORT:-5432}
DB_USER=${DB_USER:-ecms_app}
PLATFORM_DB=${PLATFORM_DB:-ecms_platform}
BACKUP_ROOT=${BACKUP_ROOT:-/var/backups/ecms}
RETENTION_DAYS=${RETENTION_DAYS:-14}

export PGPASSFILE=${PGPASSFILE:-/srv/ecms/.pgpass}
export PGSSLMODE=${PGSSLMODE:-verify-ca}
export PGSSLROOTCERT=${PGSSLROOTCERT:-/etc/ecms/db-ca.pem}
export PGCONNECT_TIMEOUT=15
export PGAPPNAME=ecms-backup

log() { echo "[ecms-backup] $*"; }
conn() { echo "host=$DB_HOST port=$DB_PORT user=$DB_USER dbname=$1"; }

DAY=$(date -u +%F)
DEST="$BACKUP_ROOT/$DAY"
umask 077
mkdir -p "$DEST"

DBS=("$PLATFORM_DB")
# Tenant list; tolerate the tenants table not existing yet (fresh platform DB).
if HAS=$(psql -X -At "$(conn "$PLATFORM_DB")" -c "select to_regclass('tenants') is not null"); then
  if [ "$HAS" = "t" ]; then
    if TENANTS=$(psql -X -At "$(conn "$PLATFORM_DB")" -c "select db_name from tenants where status in ('active','suspended') order by 1"); then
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
  else
    rm -f "$out.tmp"; log "FAILED $db"; FAIL=1
  fi
done

# Retention: drop dated directories older than RETENTION_DAYS.
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} + | sed 's/^/[ecms-backup] pruned /'

exit $FAIL
