#!/bin/bash
# ECMS Pro DB cutover, 2026-11-02: stop the API and the site, copy every ecms_* database from 159.89.183.70 to the
# new server (10.100.0.4) with dbmove.sh, verify, point api.env / db-ca.pem at the new server, start, health-check.
# Before the switch any failure starts the services again on the OLD server (nothing changed); after it, a failed
# health check puts the old api.env and db-ca.pem back and restarts. The old databases are never written.
set -uo pipefail
export LC_ALL=C.UTF-8
cd /root/dbmove
STAMP=$(date +%Y%m%d%H%M%S)
DIR=/var/backups/ecms/dbmove-final-$STAMP
ENV=/etc/ecms/api.env CA=/etc/ecms/db-ca.pem FLAGS=/run/ecms-transcode-flags
HEALTH=http://127.0.0.1:3000/api/public/health
log() { echo "$(date +%T) $*"; }
start_all() { systemctl start ecms-api; systemctl start ecms-site; [ -d "$FLAGS" ] && rm -f "$FLAGS/pause"; }
abort() { log "ABORT before the switch: $*"; log "services start again on the OLD server (config unchanged)"; start_all; log "CUTOVER-END failed"; exit 1; }
healthy() {
  local ok=0
  for _ in $(seq 1 45); do curl -fs "$HEALTH" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
  [ $ok = 1 ] || { log "ecms-api unhealthy"; journalctl -u ecms-api -n 30 --no-pager; return 1; }
  local boot; boot=$(curl -sS --max-time 10 -H "Host: demo.ecms.tadreb.live" http://127.0.0.1:3000/api/boot 2>/dev/null)
  case $boot in *'"kind":"tenant"'*'"slug":"demo"'*) log "api/boot on demo: ok";; *) log "api/boot on demo: $(printf %s "$boot" | head -c 300)"; return 1;; esac
  sudo -u ecms node --env-file="$ENV" /srv/ecms/current/ops/site-check.mjs --release /srv/ecms/current --wait 30 || { log "ecms-site unhealthy"; journalctl -u ecms-site -n 30 --no-pager; return 1; }
  return 0
}

log "preflight"
[ -f "$CA.old-$STAMP" ] && abort "backup name taken"
./dbmove.sh tlscheck >/dev/null || abort "new server TLS check"
grep -qx 'DB_HOST=159.89.183.70' "$ENV" || abort "api.env DB_HOST is not the old server"
[ "$(grep -c '@159\.89\.183\.70:5432/ecms_platform' "$ENV")" = 1 ] || abort "api.env SITE_DATABASE_URL is not the old server"

log "stop: transcode paused, ecms-site and ecms-api stopped"
[ -d "$FLAGS" ] && touch "$FLAGS/pause"
systemctl stop ecms-site ecms-api || abort "stop failed"
sleep 2
systemctl is-active -q ecms-api && abort "ecms-api still running"

log "dump"; ./dbmove.sh dump "$DIR" || abort "dump"
log "restore"; ./dbmove.sh restore "$DIR" || abort "restore (the new server keeps the partial copy; reset it before a retry)"
log "verify"; ./dbmove.sh verify "$DIR" || abort "verify"

log "switch: api.env and db-ca.pem (backups *.old-$STAMP)"
cp -a "$ENV" "$ENV.old-$STAMP"; cp -a "$CA" "$CA.old-$STAMP"
[ -f /etc/ecms/db-ca-old.pem ] || cp -a "$CA" /etc/ecms/db-ca-old.pem
sed -i -e 's/^DB_HOST=159\.89\.183\.70$/DB_HOST=10.100.0.4/' -e 's#@159\.89\.183\.70:5432/ecms_platform#@10.100.0.4:5432/ecms_platform#' "$ENV"
# the new server's cert first, the old one kept: pinning both makes a switch back a one-line change
cat /etc/ecms/db-ca-new.pem /etc/ecms/db-ca-old.pem > "$CA.tmp" && chown root:ecms "$CA.tmp" && chmod 640 "$CA.tmp" && mv "$CA.tmp" "$CA"
grep -qx 'DB_HOST=10.100.0.4' "$ENV" && grep -q '@10\.100\.0\.4:5432/ecms_platform' "$ENV" || { cp -a "$ENV.old-$STAMP" "$ENV"; cp -a "$CA.old-$STAMP" "$CA"; abort "api.env edit"; }

log "start on the new server"
start_all
if healthy; then
  log "connections on the new server: $(sudo -u ecms env PGPASSFILE=/srv/ecms/.pgpass psql -X -At "host=10.100.0.4 user=ecms_app dbname=ecms_platform sslmode=verify-ca sslrootcert=/etc/ecms/db-ca-new.pem" -c "select count(*) from pg_stat_activity where usename in ('ecms_app','ecms_site_ro')")"
  log "CUTOVER-END ok ($DIR)"
else
  log "ROLLBACK: old api.env and db-ca.pem back, restart on the OLD server"
  systemctl stop ecms-site ecms-api
  cp -a "$ENV.old-$STAMP" "$ENV"; cp -a "$CA.old-$STAMP" "$CA"
  start_all
  if healthy; then log "CUTOVER-END rolled-back (running on the OLD server)"; else log "CUTOVER-END rollback UNHEALTHY"; fi
  exit 1
fi
