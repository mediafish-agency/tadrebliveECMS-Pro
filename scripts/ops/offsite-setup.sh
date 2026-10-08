#!/usr/bin/env bash
# One-time setup of the encrypted off-site backup copy (docs/OPS.md §6.2). RUN IT YOURSELF from your own terminal:
#   bash scripts/ops/offsite-setup.sh
# It asks for the DigitalOcean Spaces region, bucket, access key and secret (typed or pasted: the secret is hidden),
# generates the two rclone `crypt` passwords, and sends everything to the VPS over the SSH connection's standard input
# (never as command-line arguments, never printed, never written to this machine's disk except the crypt passwords
# where you choose). On the VPS it:
#   1. installs rclone v1.68.2 from downloads.rclone.org after checking its SHA256 (skipped when rclone is present);
#   2. writes /etc/ecms/rclone.conf (root:ecms 0640; a previous file is kept as .bak-<ts>) with the `spaces` (s3) remote
#      and the `ecms-offsite` crypt remote over spaces:<bucket>/ecms;
#   3. writes /etc/ecms/backup.env with OFFSITE_REMOTE=ecms-offsite: (kept if it already sets OFFSITE_REMOTE);
#   4. creates the bucket if it does not exist and checks the key can list it;
#   5. runs the backup once, lists the off-site copy, and restores tonight's platform dump from it into /tmp to prove the
#      copy decrypts (pg_restore --list), then deletes the restored file.
# THE TWO CRYPT PASSWORDS ARE THE ONLY WAY TO DECRYPT THE OFF-SITE BACKUPS. The VPS keeps them (obscured, which is
# reversible) in rclone.conf, but if the VPS is lost they must come from somewhere else: the script saves them where
# you choose and offers to append them to your credentials file. Put them in your password manager too.
# Env: DEPLOY_HOST (root@162.243.84.124), RCLONE_VERSION (v1.68.2), CRED_FILE (/mnt/D/tadrebliveECMS-Pro/Cereditional.txt)
set -euo pipefail

DEPLOY_HOST=${DEPLOY_HOST:-root@162.243.84.124}
RCLONE_VERSION=${RCLONE_VERSION:-v1.68.2}
CRED_FILE=${CRED_FILE:-/mnt/D/tadrebliveECMS-Pro/Cereditional.txt}

die() { echo "✗ $*" >&2; exit 1; }
command -v openssl >/dev/null || die "openssl is needed to generate the crypt passwords"
[ -t 0 ] || die "run this from an interactive terminal (it asks for the Spaces secret)"

echo "Encrypted off-site backups → DigitalOcean Spaces (host $DEPLOY_HOST)"
read -r -p "Spaces region (e.g. fra1, ams3, nyc3): " REGION
read -r -p "Bucket name (created if missing): " BUCKET
read -r -p "Spaces access key: " KEY
read -r -s -p "Spaces secret (hidden): " SECRET; echo
[[ $REGION =~ ^[a-z]{3}[0-9]$ ]] || die "region looks wrong: expected something like fra1"
[[ $BUCKET =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || die "bucket name: 3–63 lowercase letters, digits, dots, hyphens"
[[ -n $KEY && -n $SECRET ]] || die "access key and secret are required"
[[ $KEY$SECRET != *[[:space:]]* ]] || die "the key or secret contains spaces: paste it again"

P1=$(openssl rand -base64 33 | tr -d '\n')
P2=$(openssl rand -base64 33 | tr -d '\n')

# The remote part has no secret in it; it reads the six values from standard input.
REMOTE=$(cat <<'REMOTE_EOF'
set -euo pipefail
umask 027
IFS= read -r REGION; IFS= read -r BUCKET; IFS= read -r KEY; IFS= read -r SECRET; IFS= read -r P1; IFS= read -r P2
TS=$(date +%Y%m%d%H%M%S)
RV=__RCLONE_VERSION__

if ! command -v rclone >/dev/null 2>&1; then
  echo "→ install rclone $RV"
  T=$(mktemp -d)
  Z=rclone-$RV-linux-amd64.zip
  curl -fsSL -o "$T/$Z" "https://downloads.rclone.org/$RV/$Z"
  curl -fsSL -o "$T/SHA256SUMS" "https://downloads.rclone.org/$RV/SHA256SUMS"
  (cd "$T" && grep " $Z\$" SHA256SUMS | sha256sum -c -) || { echo "✗ rclone checksum mismatch"; rm -rf "$T"; exit 1; }
  python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extract(sys.argv[2], sys.argv[3])" \
    "$T/$Z" "rclone-$RV-linux-amd64/rclone" "$T"
  install -m 0755 -o root -g root "$T/rclone-$RV-linux-amd64/rclone" /usr/local/bin/rclone
  rm -rf "$T"
fi
rclone version | head -1

O1=$(printf '%s' "$P1" | rclone obscure -)
O2=$(printf '%s' "$P2" | rclone obscure -)
CONF=/etc/ecms/rclone.conf
[ -f "$CONF" ] && cp -a "$CONF" "$CONF.bak-$TS"
cat > "$CONF.new" <<EOF
[spaces]
type = s3
provider = DigitalOcean
env_auth = false
access_key_id = $KEY
secret_access_key = $SECRET
endpoint = $REGION.digitaloceanspaces.com
acl = private

[ecms-offsite]
type = crypt
remote = spaces:$BUCKET/ecms
filename_encryption = standard
directory_name_encryption = true
password = $O1
password2 = $O2
EOF
chown root:ecms "$CONF.new"; chmod 0640 "$CONF.new"; mv "$CONF.new" "$CONF"
echo "✓ $CONF written (root:ecms 0640)"

ENVF=/etc/ecms/backup.env
if [ -f "$ENVF" ] && grep -q '^OFFSITE_REMOTE=' "$ENVF"; then
  echo "• $ENVF already sets OFFSITE_REMOTE; kept"
else
  [ -f "$ENVF" ] && cp -a "$ENVF" "$ENVF.bak-$TS"
  echo 'OFFSITE_REMOTE=ecms-offsite:' >> "$ENVF"
  chown root:ecms "$ENVF"; chmod 0640 "$ENVF"
  echo "✓ $ENVF: OFFSITE_REMOTE=ecms-offsite:"
fi

export RCLONE_CONFIG=$CONF
rclone mkdir "spaces:$BUCKET" || { echo "✗ cannot create or reach bucket $BUCKET (check region / key permissions)"; exit 1; }
rclone lsd "spaces:$BUCKET" >/dev/null || { echo "✗ the key cannot list bucket $BUCKET"; exit 1; }
echo "✓ bucket $BUCKET reachable"

echo "→ run the backup once (with the off-site copy)"
systemctl start ecms-backup || true
journalctl -u ecms-backup -n 12 --no-pager | sed 's/^/   /'
systemctl is-failed --quiet ecms-backup && { echo "✗ the backup run failed: see the journal above"; exit 1; }

DAY=$(date +%F)
echo "→ off-site copy of $DAY:"
rclone lsl "ecms-offsite:db/daily/$DAY/" | sed 's/^/   /'
R=$(mktemp -d); trap 'rm -rf "$R"' EXIT
rclone copy "ecms-offsite:db/daily/$DAY/ecms_platform.dump" "$R/"
if pg_restore --list "$R/ecms_platform.dump" >/dev/null 2>&1 &&
   cmp -s "$R/ecms_platform.dump" "/var/backups/ecms/$DAY/ecms_platform.dump"; then
  echo "✓ restore drill: the off-site platform dump decrypts and equals tonight's local dump"
else
  echo "✗ restore drill failed: the off-site dump does not decrypt or differs"; exit 1
fi
REMOTE_EOF
)
REMOTE=${REMOTE//__RCLONE_VERSION__/$RCLONE_VERSION}

echo "→ configuring $DEPLOY_HOST"
printf '%s\n' "$REGION" "$BUCKET" "$KEY" "$SECRET" "$P1" "$P2" |
  ssh "$DEPLOY_HOST" "bash -c $(printf '%q' "$REMOTE")"
unset KEY SECRET

echo
echo "The two crypt passwords decrypt every off-site backup. Keep them OFF the server."
read -r -p "Append them (with the bucket and region) to $CRED_FILE? [y/N] " A
if [[ $A =~ ^[Yy]$ ]]; then
  { echo; echo "# ECMS off-site backups (rclone crypt over Spaces) — added $(date '+%F %H:%M')";
    echo "offsite bucket: $BUCKET ($REGION.digitaloceanspaces.com), remote path ecms/";
    echo "offsite crypt password: $P1"; echo "offsite crypt password2 (salt): $P2"; } >> "$CRED_FILE"
  echo "✓ appended to $CRED_FILE"
else
  OUT="$HOME/ecms-offsite-crypt.txt"
  ( umask 077; { echo "bucket: $BUCKET ($REGION)"; echo "password: $P1"; echo "password2: $P2"; } > "$OUT" )
  echo "✓ saved to $OUT (mode 600): move it to your password manager"
fi
unset P1 P2
echo "✓ off-site backups are on: every night after the local dumps (docs/OPS.md §6.2)"
