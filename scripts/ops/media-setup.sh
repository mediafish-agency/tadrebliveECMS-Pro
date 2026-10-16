#!/usr/bin/env bash
# One-time setup of the media bucket + CDN (Phase 5, docs/OPS.md §12.4). RUN IT YOURSELF from your own terminal:
#   bash scripts/ops/media-setup.sh [--shared-backup-bucket] [--from-stdin]
# First, in the DigitalOcean console (docs/OPS.md §12.4 «Before the script»): the bucket with «Restrict File Listing»
# ON and its CDN ON (edge cache TTL 1 day), in the droplet's region, and a key that can read / write / delete in it:
#   - a bucket for the media only, with a «Limited access» key for THAT bucket only (never the backups' key); or
#   - --shared-backup-bucket: the backups' own bucket (rclone.conf's [ecms-offsite] crypt remote writes its encrypted
#     names under <bucket>/ecms) with the media in a folder of it, e.g. ecms/media — the owner's decision (2026-10-16),
#     accepting that the API's key can then also reach the backups' objects. The folder is required; it may never be
#     the crypt root (ecms), a folder around it, or a name the crypt could have written (22 characters or more): the
#     crypt's names are encrypted (26 base32 characters each), so a plain ecms/media never collides with them. The
#     backups' [spaces] key may be given (it is then reused for the nightly copy: rclone.conf is not changed), or
#     another key of that bucket (written as [media]).
# The script asks for the region, the bucket, the folder (MEDIA_S3_PREFIX; empty = the bucket's root), the CDN hostname,
# the key and the secret (typed or pasted: the secret is hidden) — or, with --from-stdin, reads them from standard input
# (no terminal needed), one per line in this order:
#   region, bucket, folder (prefix; may be empty without --shared-backup-bucket), CDN hostname (empty = DigitalOcean's
#   <bucket>.<region>.cdn.digitaloceanspaces.com), access key, secret
# and sends them to the VPS over the SSH connection's standard input only (never as command-line arguments, never
# printed, never written on this machine). On the VPS it:
#   1. without --shared-backup-bucket refuses the backups' key or bucket (rclone.conf's [spaces] / [ecms-offsite]): a
#      leaked media key must never be able to touch the backups; with it, requires that bucket and a folder beside or
#      inside the crypt root that cannot hold an encrypted name (above), and the backups' secret with their key; refuses
#      a folder while the live release does not know MEDIA_S3_PREFIX (its API would refuse MEDIA_CDN_BASE's path);
#   2. backs up /etc/ecms/api.env (api.env.bak-<ts>) and sets MEDIA_S3_ENDPOINT / _REGION / _BUCKET / _PREFIX / _KEY /
#      _SECRET and MEDIA_CDN_BASE (https://<CDN hostname>[/<folder>]) — MEDIA_STORAGE is NOT touched (local: the API goes
#      on writing to disk until the flip);
#   3. adds (or replaces) the `[media]` s3 remote in /etc/ecms/rclone.conf (backed up), for the nightly copy — unless
#      the backups' own [spaces] key was given (shared bucket): that remote reads the folder then, the file unchanged;
#      prints the MEDIA_REMOTE value for /etc/ecms/backup.env (<remote>:<bucket>[/<folder>]: the folder only);
#   4. writes ECMS_MEDIA_ORIGIN (https://<CDN hostname>, the CSP source) and ECMS_MEDIA_CDN (the same with /<folder>:
#      where a /files/* miss is redirected) to /etc/caddy/caddy.env (backed up; other lines such as CF_API_TOKEN kept)
#      and makes Caddy's unit load that file (a systemd drop-in + daemon-reload): they take effect at the next
#      `scripts/deploy-caddy.sh` (its reload); Caddy itself is not restarted or reloaded here;
#   5. runs the probes, dist/cli/media-check.js of the live release as `ecms`: below the folder, a public object
#      readable through the CDN, a private one refused (403), anonymous listing refused, the probes deleted (the CDN must
#      be ENABLED on the bucket in the DigitalOcean console: the check fails otherwise);
#   6. prints the next steps (the flip runbook, docs/OPS.md §12.4).
# Run it again at any time (a new key, a fixed bucket setting): every step replaces what it wrote.
# Env: DEPLOY_HOST (root@162.243.84.124). Rehearsal only (scripts/test/media-setup.spec.ts): API_ENV, RCLONE_CONF,
# CADDY_ENV_FILE, CADDY_DROPIN_DIR, RELEASE_DIR, RUN_AS, CADDY_GROUP.
set -euo pipefail

DEPLOY_HOST=${DEPLOY_HOST:-root@162.243.84.124}
API_ENV=${API_ENV:-/etc/ecms/api.env}
RCLONE_CONF=${RCLONE_CONF:-/etc/ecms/rclone.conf}
CADDY_ENV_FILE=${CADDY_ENV_FILE:-/etc/caddy/caddy.env}
CADDY_DROPIN_DIR=${CADDY_DROPIN_DIR:-/etc/systemd/system/caddy.service.d}
RELEASE_DIR=${RELEASE_DIR:-/srv/ecms/current}
RUN_AS=${RUN_AS:-ecms}
CADDY_GROUP=${CADDY_GROUP:-caddy}

usage() { echo "usage: $0 [--shared-backup-bucket] [--from-stdin]   (docs/OPS.md §12.4)"; exit "$1"; }
SHARED=0
FROM_STDIN=0
while [ $# -gt 0 ]; do
  case $1 in
    --shared-backup-bucket) SHARED=1 ;;
    --from-stdin) FROM_STDIN=1 ;;
    -h | --help) usage 0 ;;
    *) usage 2 ;;
  esac
  shift
done

die() { echo "✗ $*" >&2; exit 1; }
if [ "$FROM_STDIN" = 1 ]; then
  [ ! -t 0 ] || die "--from-stdin reads the six lines from a pipe or a file, not from a terminal (the secret would show): drop --from-stdin to be asked"
else
  [ -t 0 ] || die "run this from an interactive terminal (it asks for the key's secret), or give the six lines with --from-stdin"
fi

echo "Media bucket + CDN (Phase 5) → $DEPLOY_HOST$([ "$SHARED" = 1 ] && echo " (the backups' bucket, shared: the media in a folder of it)")"
# a paste may carry a carriage return or spaces around the value (a function: no process ever sees the secret)
trim() { local v=${1//$'\r'/}; v=${v#"${v%%[![:space:]]*}"}; printf '%s' "${v%"${v##*[![:space:]]}"}"; }
if [ "$FROM_STDIN" = 1 ]; then
  # one per line: region, bucket, folder (prefix), CDN hostname (empty = DigitalOcean's), access key, secret
  for v in REGION BUCKET PREFIX CDN_HOST KEY SECRET; do IFS= read -r "$v" || true; done
else
  read -r -p "Spaces region of the bucket (the droplet's, e.g. fra1): " REGION
  if [ "$SHARED" = 1 ]; then read -r -p "The backups' bucket (its media go in a folder of it): " BUCKET
  else read -r -p "Media bucket name (its own, never the backups'): " BUCKET; fi
  if [ "$SHARED" = 1 ]; then read -r -p "Folder for the media in that bucket (MEDIA_S3_PREFIX, e.g. ecms/media): " PREFIX
  else read -r -p "Folder for the media in the bucket (MEDIA_S3_PREFIX; empty = the bucket's root): " PREFIX; fi
  REGION=$(trim "$REGION"); BUCKET=$(trim "$BUCKET")
  DEFAULT_CDN=${BUCKET:+$BUCKET.$REGION.cdn.digitaloceanspaces.com}
  read -r -p "CDN hostname [${DEFAULT_CDN}]: " CDN_HOST
  read -r -p "Access key$([ "$SHARED" = 1 ] && echo " (the backups' own, or another key of that bucket)" || echo " (Limited access, this bucket only)"): " KEY
  read -r -s -p "Secret (hidden): " SECRET; echo
fi
REGION=$(trim "$REGION"); BUCKET=$(trim "$BUCKET"); PREFIX=$(trim "$PREFIX"); CDN_HOST=$(trim "$CDN_HOST"); KEY=$(trim "$KEY"); SECRET=$(trim "$SECRET")
CDN_HOST=${CDN_HOST#https://}; CDN_HOST=${CDN_HOST%/}
CDN_HOST=${CDN_HOST:-${BUCKET:+$BUCKET.$REGION.cdn.digitaloceanspaces.com}}
PREFIX=${PREFIX#/}; PREFIX=${PREFIX%/}

# every value ends up in env files and in the Caddyfile (pasted as Caddy reads it): only plain characters get through
[[ $REGION =~ ^[a-z]{3}[0-9]$ ]] || die "region looks wrong: expected something like fra1"
[[ $BUCKET =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "bucket name: 3–63 lowercase letters, digits and hyphens"
if [ -n "$PREFIX" ]; then
  [[ $PREFIX =~ ^[a-z0-9_-]+(/[a-z0-9_-]+)*$ && ${#PREFIX} -le 100 ]] ||
    die "the folder: lowercase letters, digits, _ and -, its parts joined by / (e.g. ecms/media; no . or .., no //, at most 100 characters)"
  # it holds files/ and private/ (the nightly copy takes the folder whole): never one of the two itself
  [[ /$PREFIX != */files && /$PREFIX != */private ]] || die "the folder may not end in files or private (it holds files/ and private/): e.g. ecms/media"
fi
[ "$SHARED" = 0 ] || [ -n "$PREFIX" ] || die "--shared-backup-bucket needs a folder for the media (e.g. ecms/media): the bucket holds the backups"
[[ $CDN_HOST =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ && ${#CDN_HOST} -le 253 ]] ||
  die "CDN hostname: a host name such as $BUCKET.$REGION.cdn.digitaloceanspaces.com (no https://, no path: the folder is added)"
[[ $KEY =~ ^[A-Za-z0-9]{16,128}$ ]] || die "the access key: letters and digits (paste it again)"
[[ $SECRET =~ ^[A-Za-z0-9+/=]{16,256}$ ]] || die "the secret: letters, digits, + / = (paste it again)"
[ "$KEY" != "$SECRET" ] || die "the key and the secret are the same: paste them again"

# The remote part holds no value: it reads the six answers from standard input; its arguments are paths and the mode.
REMOTE=$(cat <<'REMOTE_EOF'
set -euo pipefail
umask 027
API_ENV=$1; RCLONE_CONF=$2; CADDY_ENV=$3; DROPIN_DIR=$4; RELEASE=$5; RUN_AS=$6; CADDY_GROUP=$7; SHARED=$8
IFS= read -r REGION; IFS= read -r BUCKET; IFS= read -r PREFIX; IFS= read -r CDN_HOST; IFS= read -r KEY; IFS= read -r SECRET
TS=$(date +%Y%m%d%H%M%S)
ENDPOINT=https://$REGION.digitaloceanspaces.com
ORIGIN=https://$CDN_HOST
CDN=$ORIGIN${PREFIX:+/$PREFIX}
fail() { echo "✗ $*"; exit 1; }

[ -f "$API_ENV" ] || fail "no $API_ENV: nothing changed"
[ -f "$RELEASE/api/dist/cli/media-check.js" ] || fail "the live release has no dist/cli/media-check.js: deploy the release with Spaces support (S1) first; nothing changed"
# the folder decides what is the backups' and what is not: checked here too
[ -z "$PREFIX" ] || [[ $PREFIX =~ ^[a-z0-9_-]+(/[a-z0-9_-]+)*$ ]] || fail "the folder '$PREFIX' is not a prefix: nothing changed"
# a release before MEDIA_S3_PREFIX would ignore the folder and refuse MEDIA_CDN_BASE's path at its next start
[ -z "$PREFIX" ] || grep -qs MEDIA_S3_PREFIX "$RELEASE/api/dist/config/env.js" ||
  fail "the live release does not know MEDIA_S3_PREFIX (its API would refuse MEDIA_CDN_BASE with the folder): deploy the release with it first; nothing changed"

# what the backups use (rclone.conf): the crypt remote's target <remote>:<bucket>/<root>, and that remote's key
section() { [ -f "$RCLONE_CONF" ] || return 0; awk -v s="[$1]" -v k="$2" '$0 == s { on = 1; next } /^\[/ { on = 0 } on && $1 == k { sub(/^[^=]*=[ \t]*/, ""); print; exit }' "$RCLONE_CONF"; }
CRYPT=$(section ecms-offsite remote)
CRYPT_REMOTE=${CRYPT%%:*}; CRYPT_REMOTE=${CRYPT_REMOTE:-spaces}
CRYPT_PATH=${CRYPT#*:}; CRYPT_PATH=${CRYPT_PATH%/}
CRYPT_BUCKET=${CRYPT:+${CRYPT_PATH%%/*}}
CRYPT_ROOT=${CRYPT_PATH#"$CRYPT_BUCKET"}; CRYPT_ROOT=${CRYPT_ROOT#/}
BACKUP_KEY=$(section "$CRYPT_REMOTE" access_key_id)
MREMOTE=media

if [ "$SHARED" = 1 ]; then
  # 1. the backups' bucket, shared on purpose (the owner's decision): the media in their own plain folder only
  [ -n "$CRYPT" ] || fail "--shared-backup-bucket: $RCLONE_CONF has no [ecms-offsite] crypt remote (the backups' bucket); nothing changed"
  [ "$BUCKET" = "$CRYPT_BUCKET" ] || fail "--shared-backup-bucket: the backups' bucket is $CRYPT_BUCKET ([ecms-offsite] in $RCLONE_CONF), not $BUCKET; nothing changed"
  [ -n "$PREFIX" ] || fail "--shared-backup-bucket needs a folder for the media; nothing changed"
  CRYPT_ENDPOINT=$(section "$CRYPT_REMOTE" endpoint)
  [ -z "$CRYPT_ENDPOINT" ] || [ "${CRYPT_ENDPOINT#https://}" = "$REGION.digitaloceanspaces.com" ] ||
    fail "--shared-backup-bucket: the backups' bucket is reached at $CRYPT_ENDPOINT ([$CRYPT_REMOTE]), not in region $REGION; nothing changed"
  if [ -z "$CRYPT_ROOT" ]; then REL=$PREFIX
  elif [ "$PREFIX" = "$CRYPT_ROOT" ] || [[ $CRYPT_ROOT == "$PREFIX"/* ]]; then
    fail "the folder $PREFIX is (or holds) the backups' encrypted remote ($BUCKET/$CRYPT_ROOT): use a folder beside or inside it, e.g. $CRYPT_ROOT/media; nothing changed"
  elif [[ $PREFIX == "$CRYPT_ROOT"/* ]]; then REL=${PREFIX#"$CRYPT_ROOT"/}
  else REL=; fi
  # inside the crypt root, a plain name shorter than any the crypt writes (base32 26+, base64 22+) never collides
  FIRST=${REL%%/*}
  [ ${#FIRST} -lt 22 ] || fail "the folder's part '$FIRST' could be one of the backups' encrypted names (22 characters or more): use a shorter name; nothing changed"
  if [ -n "$BACKUP_KEY" ] && [ "$KEY" = "$BACKUP_KEY" ]; then
    [ "$SECRET" = "$(section "$CRYPT_REMOTE" secret_access_key)" ] || fail "this is the backups' key ([$CRYPT_REMOTE] in $RCLONE_CONF) with another secret: paste it again; nothing changed"
    MREMOTE=$CRYPT_REMOTE
  fi
  echo "• $BUCKET is the backups' bucket, shared: the media in $PREFIX/ only, beside the encrypted ${CRYPT_ROOT:+$CRYPT_ROOT/}… (the API's key can reach the backups' objects: accepted)"
else
  # 1. a bucket of its own: never the backups' key or bucket (a leaked media key must never touch the backups)
  [ -z "$BACKUP_KEY" ] || [ "$BACKUP_KEY" != "$KEY" ] ||
    fail "this is the backups' key ([$CRYPT_REMOTE] in $RCLONE_CONF): create a Limited access key for the media bucket only, or share the backups' bucket with --shared-backup-bucket and a folder (docs/OPS.md §12.4); nothing changed"
  [ -z "$CRYPT_BUCKET" ] || [ "$CRYPT_BUCKET" != "$BUCKET" ] ||
    fail "$BUCKET is the backups' bucket ([ecms-offsite] in $RCLONE_CONF): use a bucket of its own for the media, or --shared-backup-bucket with a folder (docs/OPS.md §12.4); nothing changed"
fi

# 2. api.env: the MEDIA_S3_* keys and MEDIA_CDN_BASE (MEDIA_STORAGE untouched)
cp -a "$API_ENV" "$API_ENV.bak-$TS"
grep -Ev '^(MEDIA_S3_ENDPOINT|MEDIA_S3_REGION|MEDIA_S3_BUCKET|MEDIA_S3_PREFIX|MEDIA_S3_KEY|MEDIA_S3_SECRET|MEDIA_CDN_BASE)=|^# media bucket \+ CDN \(scripts/ops/media-setup\.sh' "$API_ENV" > "$API_ENV.new" || true
{
  printf '%s\n' "# media bucket + CDN (scripts/ops/media-setup.sh, $TS; MEDIA_STORAGE stays as it is until the flip)"
  printf 'MEDIA_S3_ENDPOINT=%s\nMEDIA_S3_REGION=%s\nMEDIA_S3_BUCKET=%s\n' "$ENDPOINT" "$REGION" "$BUCKET"
  [ -z "$PREFIX" ] || printf 'MEDIA_S3_PREFIX=%s\n' "$PREFIX"
  printf 'MEDIA_S3_KEY=%s\nMEDIA_S3_SECRET=%s\nMEDIA_CDN_BASE=%s\n' "$KEY" "$SECRET" "$CDN"
} >> "$API_ENV.new"
chown --reference="$API_ENV" "$API_ENV.new"; chmod --reference="$API_ENV" "$API_ENV.new"; mv "$API_ENV.new" "$API_ENV"
echo "✓ $API_ENV: MEDIA_S3_*${PREFIX:+ (MEDIA_S3_PREFIX=$PREFIX)} and MEDIA_CDN_BASE=$CDN (backup $API_ENV.bak-$TS; MEDIA_STORAGE unchanged)"

# 3. rclone.conf: the [media] remote (the nightly copy of the media), unless the backups' own remote has that key
if [ "$MREMOTE" != media ]; then
  echo "✓ $RCLONE_CONF unchanged: the backups' [$MREMOTE] remote (this key) reads $BUCKET/$PREFIX for the nightly copy"
else
  if [ -f "$RCLONE_CONF" ]; then
    cp -a "$RCLONE_CONF" "$RCLONE_CONF.bak-$TS"
    awk '/^\[media\]$/ { skip = 1; next } /^\[/ { skip = 0 } !skip' "$RCLONE_CONF" > "$RCLONE_CONF.new"
    chown --reference="$RCLONE_CONF" "$RCLONE_CONF.new"; chmod --reference="$RCLONE_CONF" "$RCLONE_CONF.new"
  else
    : > "$RCLONE_CONF.new"; chown "root:$RUN_AS" "$RCLONE_CONF.new"; chmod 0640 "$RCLONE_CONF.new"
  fi
  printf '\n[media]\ntype = s3\nprovider = DigitalOcean\nenv_auth = false\naccess_key_id = %s\nsecret_access_key = %s\nendpoint = %s.digitaloceanspaces.com\n' \
    "$KEY" "$SECRET" "$REGION" >> "$RCLONE_CONF.new"
  mv "$RCLONE_CONF.new" "$RCLONE_CONF"
  echo "✓ $RCLONE_CONF: [media] remote (bucket $BUCKET)"
fi
MSRC=$MREMOTE:$BUCKET${PREFIX:+/$PREFIX}

# 4. caddy.env: the CDN's origin for the SPA's CSP, its folder for the /files/* miss redirect; the unit loads the file
if [ -f "$CADDY_ENV" ]; then
  cp -a "$CADDY_ENV" "$CADDY_ENV.bak-$TS"
  grep -Ev '^(ECMS_MEDIA_ORIGIN|ECMS_MEDIA_CDN)=' "$CADDY_ENV" > "$CADDY_ENV.new" || true
  chown --reference="$CADDY_ENV" "$CADDY_ENV.new"; chmod --reference="$CADDY_ENV" "$CADDY_ENV.new"
else
  : > "$CADDY_ENV.new"; chown "root:$CADDY_GROUP" "$CADDY_ENV.new"; chmod 0640 "$CADDY_ENV.new"
fi
printf 'ECMS_MEDIA_ORIGIN=%s\nECMS_MEDIA_CDN=%s\n' "$ORIGIN" "$CDN" >> "$CADDY_ENV.new"
mv "$CADDY_ENV.new" "$CADDY_ENV"
mkdir -p "$DROPIN_DIR"
printf '%s\n' '[Service]' "EnvironmentFile=-$CADDY_ENV" > "$DROPIN_DIR/ecms-media.conf"
systemctl daemon-reload
echo "✓ $CADDY_ENV: ECMS_MEDIA_ORIGIN=$ORIGIN, ECMS_MEDIA_CDN=$CDN (Caddy reads them at the next deploy-caddy.sh)"

# 5. the probes, with the live release
echo "→ media-check (the live release, as $RUN_AS)"
if (cd "$RELEASE/api" && sudo -u "$RUN_AS" node --env-file="$API_ENV" dist/cli/media-check.js); then
  echo "✓ the media bucket and its CDN answer as they must"
else
  echo "✗ the probes failed: fix what the lines above name in the DigitalOcean console (is the CDN ON for $BUCKET?), then run this script again"
  echo "  (nothing is live yet: MEDIA_STORAGE is still local, and Caddy reads the new values only at its next deploy)"
  exit 1
fi
# the nightly copy reads the media's folder only, never the bucket's root (in a shared bucket: never the backups)
if command -v rclone >/dev/null 2>&1; then
  if RCLONE_CONFIG=$RCLONE_CONF rclone lsf "$MSRC" --max-depth 1 >/dev/null 2>&1; then echo "✓ rclone reaches $MSRC"
  else echo "! rclone cannot list $MSRC with the [$MREMOTE] remote: the nightly copy would fail"; fi
fi
echo "→ the nightly copy, after the flip: MEDIA_REMOTE=$MSRC in /etc/ecms/backup.env (docs/OPS.md §6.2)"
REMOTE_EOF
)

echo "→ configuring $DEPLOY_HOST"
if ! printf '%s\n' "$REGION" "$BUCKET" "$PREFIX" "$CDN_HOST" "$KEY" "$SECRET" |
  ssh "$DEPLOY_HOST" "bash -c $(printf '%q' "$REMOTE") media-setup $(printf '%q ' "$API_ENV" "$RCLONE_CONF" "$CADDY_ENV_FILE" "$CADDY_DROPIN_DIR" "$RELEASE_DIR" "$RUN_AS" "$CADDY_GROUP" "$SHARED")"; then
  unset KEY SECRET
  die "the setup did not finish (see above)"
fi
unset KEY SECRET

CDN=https://$CDN_HOST${PREFIX:+/$PREFIX}
cat <<EOF

Next (docs/OPS.md §12.4, «The flip»), in this order:
  1. bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh
       the SPA's CSP allows https://$CDN_HOST; a /files/ file missing on disk goes to $CDN/files/… (302)
  2. on the VPS, as ecms, from /srv/ecms/current/api:
       node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js --copy
       node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js --verify
  3. the flip: MEDIA_STORAGE=spaces in /etc/ecms/api.env, systemctl restart ecms-api ecms-site, then (as above)
       media-migrate.js --copy, --verify (what was uploaded meanwhile), --bump-epoch
     and check: an og:image on $CDN/files/…, an upload lands in the bucket${PREFIX:+ (below $PREFIX/)}, a deleted image goes
  4. MEDIA_REMOTE (the value printed above) in /etc/ecms/backup.env (the nightly copy); check the first night's log
  5. after 14 quiet days: media-migrate.js --prune-local --min-age-days 14
The way back before the prune: media-migrate.js --pull, MEDIA_STORAGE=local, restart both, --bump-epoch.
EOF
