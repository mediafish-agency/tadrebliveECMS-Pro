#!/usr/bin/env bash
# One-time setup of the media bucket + CDN (Phase 5, docs/OPS.md §12.4). RUN IT YOURSELF from your own terminal:
#   bash scripts/ops/media-setup.sh
# First, in the DigitalOcean console (docs/OPS.md §12.4 «Before the script»): a Spaces bucket for the media only, in the
# droplet's region, with «Restrict File Listing» ON and the CDN ON (edge cache TTL 1 day); an access key of type
# «Limited access» with read / write / delete on THAT bucket only (never the backups' key).
# The script asks for the region, the bucket, the CDN hostname and that key and secret (typed or pasted: the secret is
# hidden), and sends them to the VPS over the SSH connection's standard input only (never as command-line arguments,
# never printed, never written on this machine). On the VPS it:
#   1. refuses the backups' own key or bucket (rclone.conf's [spaces] / [ecms-offsite]): a leaked media key must never
#      be able to touch the backups;
#   2. backs up /etc/ecms/api.env (api.env.bak-<ts>) and sets MEDIA_S3_ENDPOINT / _REGION / _BUCKET / _KEY / _SECRET and
#      MEDIA_CDN_BASE — MEDIA_STORAGE is NOT touched (local: the API goes on writing to disk until the flip);
#   3. adds (or replaces) the `[media]` s3 remote in /etc/ecms/rclone.conf (backed up), for the nightly copy
#      (deploy/ecms-backup.sh MEDIA_REMOTE=media:<bucket>);
#   4. writes ECMS_MEDIA_ORIGIN and ECMS_MEDIA_CDN (https://<CDN hostname>) to /etc/caddy/caddy.env (backed up; other
#      lines such as CF_API_TOKEN kept) and makes Caddy's unit load that file (a systemd drop-in): they take effect at
#      the next `scripts/deploy-caddy.sh` (its reload); Caddy itself is not restarted or reloaded here;
#   5. runs the probes, dist/cli/media-check.js of the live release as `ecms`: a public object readable through the
#      CDN, a private one refused (403), anonymous listing refused, the probes deleted;
#   6. prints the next steps (the flip runbook, docs/OPS.md §12.4).
# Run it again at any time (a new key, a fixed bucket setting): every step replaces what it wrote.
# Env: DEPLOY_HOST (root@162.243.84.124). Rehearsal only (scripts/test/media-setup.spec.ts): MEDIA_SETUP_NONINTERACTIVE=1
# (answers from a pipe), API_ENV, RCLONE_CONF, CADDY_ENV_FILE, CADDY_DROPIN_DIR, RELEASE_DIR, RUN_AS, CADDY_GROUP.
set -euo pipefail

DEPLOY_HOST=${DEPLOY_HOST:-root@162.243.84.124}
API_ENV=${API_ENV:-/etc/ecms/api.env}
RCLONE_CONF=${RCLONE_CONF:-/etc/ecms/rclone.conf}
CADDY_ENV_FILE=${CADDY_ENV_FILE:-/etc/caddy/caddy.env}
CADDY_DROPIN_DIR=${CADDY_DROPIN_DIR:-/etc/systemd/system/caddy.service.d}
RELEASE_DIR=${RELEASE_DIR:-/srv/ecms/current}
RUN_AS=${RUN_AS:-ecms}
CADDY_GROUP=${CADDY_GROUP:-caddy}

die() { echo "✗ $*" >&2; exit 1; }
[ -t 0 ] || [ "${MEDIA_SETUP_NONINTERACTIVE:-}" = 1 ] || die "run this from an interactive terminal (it asks for the key's secret)"

echo "Media bucket + CDN (Phase 5) → $DEPLOY_HOST"
read -r -p "Spaces region of the media bucket (the droplet's, e.g. fra1): " REGION
read -r -p "Media bucket name (its own, never the backups'): " BUCKET
DEFAULT_CDN=${BUCKET:+$BUCKET.$REGION.cdn.digitaloceanspaces.com}
read -r -p "CDN hostname [${DEFAULT_CDN}]: " CDN_HOST
CDN_HOST=${CDN_HOST:-$DEFAULT_CDN}
read -r -p "Access key (Limited access, this bucket only): " KEY
read -r -s -p "Secret (hidden): " SECRET; echo
# a paste may carry a carriage return or spaces around the value (a function: no process ever sees the secret)
trim() { local v=${1//$'\r'/}; v=${v#"${v%%[![:space:]]*}"}; printf '%s' "${v%"${v##*[![:space:]]}"}"; }
REGION=$(trim "$REGION"); BUCKET=$(trim "$BUCKET"); CDN_HOST=$(trim "$CDN_HOST"); KEY=$(trim "$KEY"); SECRET=$(trim "$SECRET")
CDN_HOST=${CDN_HOST#https://}; CDN_HOST=${CDN_HOST%/}

# every value ends up in env files and in the Caddyfile (pasted as Caddy reads it): only plain characters get through
[[ $REGION =~ ^[a-z]{3}[0-9]$ ]] || die "region looks wrong: expected something like fra1"
[[ $BUCKET =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "bucket name: 3–63 lowercase letters, digits and hyphens"
[[ $CDN_HOST =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ && ${#CDN_HOST} -le 253 ]] ||
  die "CDN hostname: a host name such as $BUCKET.$REGION.cdn.digitaloceanspaces.com (no https://, no path)"
[[ $KEY =~ ^[A-Za-z0-9]{16,128}$ ]] || die "the access key: letters and digits (paste it again)"
[[ $SECRET =~ ^[A-Za-z0-9+/=]{16,256}$ ]] || die "the secret: letters, digits, + / = (paste it again)"
[ "$KEY" != "$SECRET" ] || die "the key and the secret are the same: paste them again"

# The remote part holds no value: it reads the five answers from standard input; its arguments are paths only.
REMOTE=$(cat <<'REMOTE_EOF'
set -euo pipefail
umask 027
API_ENV=$1; RCLONE_CONF=$2; CADDY_ENV=$3; DROPIN_DIR=$4; RELEASE=$5; RUN_AS=$6; CADDY_GROUP=$7
IFS= read -r REGION; IFS= read -r BUCKET; IFS= read -r CDN_HOST; IFS= read -r KEY; IFS= read -r SECRET
TS=$(date +%Y%m%d%H%M%S)
ENDPOINT=https://$REGION.digitaloceanspaces.com
CDN=https://$CDN_HOST
fail() { echo "✗ $*"; exit 1; }

[ -f "$API_ENV" ] || fail "no $API_ENV: nothing changed"
[ -f "$RELEASE/api/dist/cli/media-check.js" ] || fail "the live release has no dist/cli/media-check.js: deploy the release with Spaces support (S1) first; nothing changed"

# 1. never the backups' key or bucket
if [ -f "$RCLONE_CONF" ]; then
  section() { awk -v s="[$1]" -v k="$2" '$0 == s { on = 1; next } /^\[/ { on = 0 } on && $1 == k { sub(/^[^=]*=[ \t]*/, ""); print; exit }' "$RCLONE_CONF"; }
  [ "$(section spaces access_key_id)" != "$KEY" ] || fail "this is the backups' key ([spaces] in $RCLONE_CONF): create a Limited access key for the media bucket only; nothing changed"
  case $(section ecms-offsite remote) in
    "spaces:$BUCKET" | "spaces:$BUCKET/"*) fail "$BUCKET is the backups' bucket ([ecms-offsite] in $RCLONE_CONF): use a bucket of its own for the media; nothing changed" ;;
  esac
fi

# 2. api.env: the MEDIA_S3_* keys and MEDIA_CDN_BASE (MEDIA_STORAGE untouched)
cp -a "$API_ENV" "$API_ENV.bak-$TS"
grep -Ev '^(MEDIA_S3_ENDPOINT|MEDIA_S3_REGION|MEDIA_S3_BUCKET|MEDIA_S3_KEY|MEDIA_S3_SECRET|MEDIA_CDN_BASE)=' "$API_ENV" > "$API_ENV.new" || true
{
  printf '%s\n' "# media bucket + CDN (scripts/ops/media-setup.sh, $TS; MEDIA_STORAGE stays as it is until the flip)"
  printf 'MEDIA_S3_ENDPOINT=%s\nMEDIA_S3_REGION=%s\nMEDIA_S3_BUCKET=%s\n' "$ENDPOINT" "$REGION" "$BUCKET"
  printf 'MEDIA_S3_KEY=%s\nMEDIA_S3_SECRET=%s\nMEDIA_CDN_BASE=%s\n' "$KEY" "$SECRET" "$CDN"
} >> "$API_ENV.new"
chown --reference="$API_ENV" "$API_ENV.new"; chmod --reference="$API_ENV" "$API_ENV.new"; mv "$API_ENV.new" "$API_ENV"
echo "✓ $API_ENV: MEDIA_S3_* and MEDIA_CDN_BASE=$CDN (backup $API_ENV.bak-$TS; MEDIA_STORAGE unchanged)"

# 3. rclone.conf: the [media] remote (the nightly copy of the bucket)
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

# 4. caddy.env: the CDN's origin for the SPA's CSP and the /files/* miss redirect; the unit loads the file
if [ -f "$CADDY_ENV" ]; then
  cp -a "$CADDY_ENV" "$CADDY_ENV.bak-$TS"
  grep -Ev '^(ECMS_MEDIA_ORIGIN|ECMS_MEDIA_CDN)=' "$CADDY_ENV" > "$CADDY_ENV.new" || true
  chown --reference="$CADDY_ENV" "$CADDY_ENV.new"; chmod --reference="$CADDY_ENV" "$CADDY_ENV.new"
else
  : > "$CADDY_ENV.new"; chown "root:$CADDY_GROUP" "$CADDY_ENV.new"; chmod 0640 "$CADDY_ENV.new"
fi
printf 'ECMS_MEDIA_ORIGIN=%s\nECMS_MEDIA_CDN=%s\n' "$CDN" "$CDN" >> "$CADDY_ENV.new"
mv "$CADDY_ENV.new" "$CADDY_ENV"
mkdir -p "$DROPIN_DIR"
printf '%s\n' '[Service]' "EnvironmentFile=-$CADDY_ENV" > "$DROPIN_DIR/ecms-media.conf"
systemctl daemon-reload
echo "✓ $CADDY_ENV: ECMS_MEDIA_ORIGIN / ECMS_MEDIA_CDN = $CDN (Caddy reads them at the next deploy-caddy.sh)"

# 5. the probes, with the live release
echo "→ media-check (the live release, as $RUN_AS)"
if (cd "$RELEASE/api" && sudo -u "$RUN_AS" node --env-file="$API_ENV" dist/cli/media-check.js); then
  echo "✓ the media bucket and its CDN answer as they must"
else
  echo "✗ the probes failed: fix what the lines above name in the DigitalOcean console, then run this script again"
  echo "  (nothing is live yet: MEDIA_STORAGE is still local, and Caddy reads the new values only at its next deploy)"
  exit 1
fi
if command -v rclone >/dev/null 2>&1; then
  if RCLONE_CONFIG=$RCLONE_CONF rclone lsf "media:$BUCKET" --max-depth 1 >/dev/null 2>&1; then echo "✓ rclone reaches media:$BUCKET"
  else echo "! rclone cannot list media:$BUCKET with the [media] remote: the nightly copy would fail"; fi
fi
REMOTE_EOF
)

echo "→ configuring $DEPLOY_HOST"
if ! printf '%s\n' "$REGION" "$BUCKET" "$CDN_HOST" "$KEY" "$SECRET" |
  ssh "$DEPLOY_HOST" "bash -c $(printf '%q' "$REMOTE") media-setup $(printf '%q ' "$API_ENV" "$RCLONE_CONF" "$CADDY_ENV_FILE" "$CADDY_DROPIN_DIR" "$RELEASE_DIR" "$RUN_AS" "$CADDY_GROUP")"; then
  unset KEY SECRET
  die "the setup did not finish (see above)"
fi
unset KEY SECRET

cat <<EOF

Next (docs/OPS.md §12.4, «The flip»), in this order:
  1. bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh
       the SPA's CSP allows https://$CDN_HOST; a /files/ file missing on disk goes to the CDN (302)
  2. on the VPS, as ecms, from /srv/ecms/current/api:
       node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js --copy
       node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js --verify
  3. the flip: MEDIA_STORAGE=spaces in /etc/ecms/api.env, systemctl restart ecms-api ecms-site, then (as above)
       media-migrate.js --copy, --verify (what was uploaded meanwhile), --bump-epoch
     and check: an og:image on https://$CDN_HOST, an upload lands in the bucket, a deleted image goes
  4. MEDIA_REMOTE=media:$BUCKET in /etc/ecms/backup.env (the nightly copy); check the first night's log
  5. after 14 quiet days: media-migrate.js --prune-local --min-age-days 14
The way back before the prune: media-migrate.js --pull, MEDIA_STORAGE=local, restart both, --bump-epoch.
EOF
