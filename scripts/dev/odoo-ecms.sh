#!/usr/bin/env bash
# Runs the local Odoo 19 for ECMS work (docs/SAAS-DESIGN.md §3.8): odoo-bin -c odoo/odoo-server.conf with a working
# --addons-path, on --http-port=8017 unless another port is given. Extra arguments go to odoo-bin as they are.
# The conf's addons_path still names /mnt/D/odoo19/…, which does not exist: the list is read from the conf the way
# Odoo reads it (multi-line value, commented lines dropped), /mnt/D/odoo19 becomes /mnt/D/Dev27/odoo19, the core
# addons come first, and only directories that exist are kept. The conf is never edited (-s / --save, which would
# make Odoo rewrite it, are refused), and nothing else of it is read or printed (it holds the admin password). Port
# 8018 is the developer's interactive server: refused here.
# Usage: scripts/dev/odoo-ecms.sh [odoo-bin arguments]
#   scripts/dev/odoo-ecms.sh -d finance199 -i mf_ecms_billing_api,mf_ecms_billing_otp,payment_demo --stop-after-init
#   scripts/dev/odoo-ecms.sh -d finance199 -u mf_ecms_billing_api --test-enable --test-tags=/mf_ecms_billing_api --stop-after-init
#   scripts/dev/odoo-ecms.sh --print-addons-path        (one directory per line, then exits)
# Env: ODOO_HOME (/mnt/D/Dev27/odoo19), ODOO_CONF ($ODOO_HOME/odoo/odoo-server.conf), ODOO_STALE_ROOT (/mnt/D/odoo19),
#      ODOO_PYTHON (python3)
set -euo pipefail
O=${ODOO_HOME:-/mnt/D/Dev27/odoo19}
CONF=${ODOO_CONF:-$O/odoo/odoo-server.conf}
STALE=${ODOO_STALE_ROOT:-/mnt/D/odoo19}
PY=${ODOO_PYTHON:-python3}
[[ -f "$O/odoo/odoo-bin" ]] || { echo "no odoo-bin in $O/odoo (set ODOO_HOME)" >&2; exit 1; }
[[ -r "$CONF" ]] || { echo "cannot read $CONF (set ODOO_CONF)" >&2; exit 1; }

ADDONS=$("$PY" - "$CONF" "$STALE" "$O" <<'PY'
import configparser, os, sys
conf, stale, home = sys.argv[1:4]
try:
    p = configparser.RawConfigParser()  # as odoo/tools/config.py
    p.read(conf)
    raw = p.get('options', 'addons_path', fallback='')
except Exception as e:  # never echo the file: a parse error quotes its lines
    sys.exit(f'cannot parse addons_path from {conf} ({type(e).__name__})')
dirs = [os.path.join(home, 'odoo/addons'), os.path.join(home, 'odoo/odoo/addons')]
for d in (x.strip() for x in raw.split(',')):
    if d == stale or d.startswith(stale + '/'):
        d = home + d[len(stale):]
    if d:
        dirs.append(d)
out = []
for d in map(os.path.normpath, dirs):
    if os.path.isdir(d) and d not in out:
        out.append(d)
print(','.join(out))
PY
)

if [[ "${1:-}" == --print-addons-path ]]; then tr ',' '\n' <<< "$ADDONS"; exit 0; fi

# the caller's port, if any (never 8018); else 8017. Never -s / --save: Odoo would write the options into the conf.
PORT=(--http-port=8017)
prev=
for a in "$@"; do
  [[ "$a" != -s && "$a" != --save ]] || { echo "$a would rewrite $CONF: refused" >&2; exit 2; }
  case "$prev|$a" in
    *'|--http-port='*|*'|--xmlrpc-port='*) p=${a#*=} ;;
    '--http-port|'*|'--xmlrpc-port|'*|'-p|'*) p=$a ;;
    *) p= ;;
  esac
  if [[ -n "$p" ]]; then
    PORT=()
    [[ "$p" != 8018 ]] || { echo "port 8018 is the developer's interactive Odoo: use another (default 8017)" >&2; exit 2; }
  fi
  prev=$a
done

# The conf's dbfilter is finance199: without a filter of their own, the HttpCase requests of a test run on
# another database are served by finance199 (and write its audit rows). Pin the filter to -d unless given.
DB= FILTER=(--db-filter=)
prev=
for a in "$@"; do
  case "$prev|$a" in '-d|'*|'--database|'*) DB=$a ;; esac
  case "$a" in --database=*) DB=${a#*=} ;; -d?*) DB=${a#-d} ;; --db-filter*) FILTER=() ;; esac
  prev=$a
done
if [[ -n "$DB" && ${#FILTER[@]} -gt 0 ]]; then FILTER=(--db-filter="^${DB}\$"); else FILTER=(); fi

cd "$O/odoo"
exec "$PY" ./odoo-bin -c "$CONF" --addons-path="$ADDONS" "${PORT[@]}" "${FILTER[@]}" "$@"
