#!/bin/bash
# ECMS Pro: move the ecms_* databases from the shared server 159.89.183.70 to the new DB server (10.100.0.4,
# private network), 2026-11-02. Runs on the app VPS as root; every database call is the API's own role (ecms_app),
# password from /srv/ecms/.pgpass, TLS verify-ca with each server's pinned cert. Nothing on the old server is written.
#   dbmove.sh dump    <dir>   pg_dump -Fc every ecms_* database of the old server into <dir> (+ <dir>/dbs.txt)
#   dbmove.sh restore <dir>   create each database on the new server (as the API does) and pg_restore it (one transaction)
#   dbmove.sh verify  <dir>   row counts of every table, sequence values and object counts, old vs new; exit 1 on a difference
#   dbmove.sh tlscheck        the old cert must be refused by the new server
set -uo pipefail
export LC_ALL=C.UTF-8 LANG=C.UTF-8
OLD=159.89.183.70 NEW=10.100.0.4 PORT=5432 ROLE=ecms_app
OLD_CA=${OLD_CA:-/etc/ecms/db-ca-old.pem}; [ -f "$OLD_CA" ] || OLD_CA=/etc/ecms/db-ca.pem
NEW_CA=/etc/ecms/db-ca-new.pem
JOBS=${JOBS:-3}
SELF=$(readlink -f "$0")
pg() { sudo -u ecms env LC_ALL=C.UTF-8 PGPASSFILE=/srv/ecms/.pgpass PGCONNECT_TIMEOUT=15 PGAPPNAME=ecms-dbmove "$@"; }
old() { echo "host=$OLD port=$PORT user=$ROLE sslmode=verify-ca sslrootcert=$OLD_CA dbname=$1"; }
new() { echo "host=$NEW port=$PORT user=$ROLE sslmode=verify-ca sslrootcert=$NEW_CA dbname=$1"; }
ts() { date +%T; }
mode=${1:?mode}; dir=${2:-}

case "$mode" in
dump)
  mkdir -p "$dir" && chown ecms:ecms "$dir" && chmod 700 "$dir"
  pg psql -X -At "$(old ecms_platform)" -c "select datname from pg_database where datname ~ '^ecms_' and not datistemplate and datallowconn order by datname" > "$dir/dbs.txt" || exit 1
  echo "$(ts) dump: $(wc -l < "$dir/dbs.txt") databases"
  xargs -a "$dir/dbs.txt" -P "$JOBS" -I{} "$SELF" dump-one "$dir" {} || { echo "DUMP FAILED"; exit 1; }
  echo "$(ts) dump done: $(du -sh "$dir" | cut -f1)" ;;
dump-one)
  db=$3; pg pg_dump -Fc -f "$dir/$db.dump" "$(old "$db")" || { echo "FAIL dump $db"; exit 255; } ;;
restore)
  grep -qx ecms_platform "$dir/dbs.txt" || { echo "no ecms_platform in the list"; exit 1; }
  n=$(pg psql -X -At "$(new ecms_platform)" -c "select count(*) from pg_class where relnamespace = 'public'::regnamespace") || exit 1
  [ "$n" = 0 ] || { echo "ecms_platform on the new server is not empty ($n relations)"; exit 1; }
  existing=$(pg psql -X -At "$(new ecms_platform)" -c "select datname from pg_database where datname ~ '^ecms_' and datname <> 'ecms_platform'") || exit 1
  [ -z "$existing" ] || { echo "the new server already has: $(echo $existing | head -c 300)"; exit 1; }
  echo "$(ts) restore ecms_platform"
  "$SELF" restore-one "$dir" ecms_platform || { echo "RESTORE FAILED"; exit 1; }
  grep -vx ecms_platform "$dir/dbs.txt" | xargs -P "$JOBS" -I{} "$SELF" restore-one "$dir" {} || { echo "RESTORE FAILED"; exit 1; }
  echo "$(ts) restore done" ;;
restore-one)
  db=$3
  if [ "$db" != ecms_platform ]; then
    pg psql -X -q -v ON_ERROR_STOP=1 "$(new ecms_platform)" \
      -c "CREATE DATABASE \"$db\" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'" \
      -c "REVOKE ALL ON DATABASE \"$db\" FROM PUBLIC" || { echo "FAIL create $db"; exit 255; }
  fi
  pg pg_restore --exit-on-error --single-transaction -d "$(new "$db")" "$dir/$db.dump" || { echo "FAIL restore $db"; exit 255; } ;;
verify)
  cat > "$dir/counts.sql" <<'SQL'
select format('select %L, count(*) from %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_' order by 1 \gexec
select 'seq ' || schemaname || '.' || sequencename, coalesce(last_value, 0) from pg_sequences order by 1;
select 'relkind ' || relkind::text, count(*) from pg_class where relnamespace in (select oid from pg_namespace where nspname in ('public', 'drizzle')) group by 1 order by 1;
select 'constraints', count(*) from pg_constraint where connamespace in (select oid from pg_namespace where nspname in ('public', 'drizzle'));
select 'triggers', count(*) from pg_trigger where not tgisinternal;
select 'functions', count(*) from pg_proc where pronamespace in (select oid from pg_namespace where nspname in ('public', 'drizzle'));
select 'policies', count(*) from pg_policy;
select 'extensions', string_agg(extname || ' ' || extversion, ',' order by extname) from pg_extension;
select 'dbacl', datacl::text from pg_database where datname = current_database();
SQL
  chown ecms "$dir/counts.sql"
  rm -f "$dir/verify.log" "$dir/verify.diff"
  xargs -a "$dir/dbs.txt" -P 6 -I{} "$SELF" verify-one "$dir" {}
  bad=$(grep -c '^DIFF ' "$dir/verify.diff" 2>/dev/null); bad=${bad:-0}
  [ "$bad" = 0 ] || cat "$dir/verify.diff"
  n=$(wc -l < "$dir/verify.log" 2>/dev/null || echo 0)
  [ "$n" = "$(wc -l < "$dir/dbs.txt")" ] || { echo "verify ran on $n of $(wc -l < "$dir/dbs.txt") databases"; bad=$((bad+1)); }
  echo "$(ts) verify: $(wc -l < "$dir/dbs.txt") databases, $bad different, $(awk '{split($2,a,"="); s+=a[2]} END {print s}' "$dir/verify.log") rows"
  [ "$bad" = 0 ] ;;
verify-one)
  db=$3
  a=$(pg psql -X -At -v ON_ERROR_STOP=1 "$(old "$db")" -f "$dir/counts.sql" 2>&1) || a="ERROR old: $a"
  b=$(pg psql -X -At -v ON_ERROR_STOP=1 "$(new "$db")" -f "$dir/counts.sql" 2>&1) || b="ERROR new: $b"
  if [ "$a" != "$b" ]; then { echo "DIFF $db"; diff <(echo "$a") <(echo "$b") | head -8; } >> "$dir/verify.diff"; fi
  echo "$a" | awk -F'|' -v db="$db" '$1 !~ /^(seq|relkind|constraints|triggers|functions|policies|extensions|dbacl)/ {r+=$2} END {print db, "rows=" r}' >> "$dir/verify.log" ;;
tlscheck)
  if pg psql -X -At "host=$NEW port=$PORT user=$ROLE dbname=ecms_platform sslmode=verify-ca sslrootcert=$OLD_CA connect_timeout=10" -c "select 1" >/dev/null 2>&1; then
    echo "TLS: the old cert was ACCEPTED by the new server (unexpected)"; exit 1
  else echo "TLS: the old cert is refused by the new server, as it should be"; fi ;;
*) echo "unknown mode $mode"; exit 2 ;;
esac
