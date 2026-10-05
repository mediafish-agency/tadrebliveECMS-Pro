#!/usr/bin/env bash
# Create (or recreate with --reset) a local tenant DB ecms_t_<name> on the docker Postgres and apply
# tenant migrations + minimal seed (no users). Usage: scripts/dev-tenant-db.sh test [--reset]
set -euo pipefail
NAME=${1:?name}; DB=ecms_t_${NAME}; ROOT=$(cd "$(dirname "$0")/.." && pwd)
PSQL=(docker compose -f "$ROOT/docker-compose.yml" exec -T db psql -v ON_ERROR_STOP=1 -q -U ecms_app)
if [[ "${2:-}" == "--reset" ]]; then "${PSQL[@]}" -d ecms_platform -c "drop database if exists $DB with (force)"; fi
if "${PSQL[@]}" -d ecms_platform -Atc "select 1 from pg_database where datname='$DB'" | grep -q 1; then echo "$DB exists"; exit 0; fi
"${PSQL[@]}" -d ecms_platform -c "create database $DB template template0 encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8'"
for f in "$ROOT"/apps/api/drizzle/tenant/*.sql; do sed 's/--> statement-breakpoint//' "$f" | "${PSQL[@]}" -d "$DB"; done
"${PSQL[@]}" -d "$DB" <<'SQL'
insert into center_settings (id, name_ar, name_en) values (1, 'مركز تجريبي', 'Test Center') on conflict do nothing;
insert into sequences (code, prefix, padding, next_value, reset) values ('student','ST',5,1,'never'),('group','G',4,1,'never'),('receipt','RC',6,1,'yearly'),('teacher','T',3,1,'never') on conflict do nothing;
insert into grades (stage, level, name_ar, short_ar, name_en, sequence) values
 ('preparatory',3,'الصف الثالث الإعدادي','الثالث الإعدادي','Preparatory 3',23),('secondary',1,'الصف الأول الثانوي','الأول الثانوي','Secondary 1',31),
 ('secondary',2,'الصف الثاني الثانوي','الثاني الثانوي','Secondary 2',32),('secondary',3,'الصف الثالث الثانوي','الثالث الثانوي','Secondary 3',33);
insert into payment_plans (name_ar, name_en, type, amount) values ('اشتراك شهري','Monthly','monthly',300),('بالحصة','Per session','per_session',80),('الدورة كاملة','Full course','full_course',2500);
insert into payment_plans (name_ar, name_en, type, amount, installments_count) values ('تقسيط على 3 دفعات','3 installments','installments',2700,3);
SQL
echo "created $DB"
