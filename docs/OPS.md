# ECMS Pro operations

How the app VPS is run: shipping Caddy, rolling back, backups and the restore drill, the VPS resize, the systemd
memory settings and the API environment. The plan behind it is docs/SAAS-DESIGN.md §8; the release order is §9
"Release 0". Commands run from the repository root on a developer machine unless they say `on the VPS`.

Ground rules (unchanged): never build on the VPS; never restart the shared DB server (159.89.183.70); secrets live only
in `/etc/ecms/*` on the VPS and are never committed, printed or pasted into a chat.

## 1. The app VPS (measured 2026-10-08, read-only)

| Item | Value |
|---|---|
| Host | `root@162.243.84.124` (DigitalOcean) |
| Size | 2 vCPU, 1962 MiB RAM, 2 GiB swap; disk `/dev/vda1` 33 GB, 5.9 GB used. AI_PROGRESS still says 1 vCPU / 1 GB: `nproc` and `free -m` say otherwise. |
| Caddy | v2.11.7, standard build (no DNS modules) at `/usr/bin/caddy`; unit `/usr/lib/systemd/system/caddy.service` runs as `caddy`, `ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force` |
| Caddy config | `/etc/caddy/Caddyfile` (= `deploy/Caddyfile`, 3032 bytes before Release 0); earlier hand backups `Caddyfile.bak-<timestamp>` sit next to it |
| API | systemd `ecms-api`, `/srv/ecms/current` → `/srv/ecms/releases/<timestamp>` (5 kept), env `/etc/ecms/api.env` (root:ecms 0640) |
| Data | `/var/lib/ecms` (imports, files), backups `/var/backups/ecms/<YYYY-MM-DD>/` |
| Units | `deploy/systemd/ecms-backup.units.txt` (service + timer) is what is installed, plus the `EnvironmentFile=` line §6.2 adds. `deploy/systemd/ecms-api.service` is **ahead** of the installed unit until the resize: it already holds the 4 GB memory values (§8). **`scripts/deploy.sh` ships code only: no unit, no Caddyfile, no backup script.** Each of those is installed by hand as described below. |

## 2. Release 0, in order

1. **Backup:** `ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 30 --no-pager'`.
2. **Code:** `bash scripts/deploy.sh`. The new `VERSION` carries `markers=admin-base-capable` (§3). Then the production
   smoke run, and a real browser check under the production CSP: a center at `/login` and at `/admin/login`, the platform
   at `/admin/login`, a receipt print page, a public `/r/<token>` link. Nothing visible may change at the root.
3. **Caddy:** `bash scripts/deploy-caddy.sh --dry-run`, read the diff, then `bash scripts/deploy-caddy.sh` (§4).
4. **Backups:** install the new `deploy/ecms-backup.sh`, then set up the off-site copy (§6) and run it once.
5. **Resize** in its own window (§7), then the systemd memory settings (§8), never before.
6. **Restore drill** (§6.4) and the external uptime monitor (§9).

Acceptance (§9 of the design): every existing host and link behaves the same; `/admin/login` works on the platform
host; the restore drill passes; hashed chunks are `immutable`.

## 3. Release markers (`VERSION`)

`scripts/release.sh` writes `.deploy/VERSION`:

```text
<commit>
markers=admin-base-capable
```

Line 1 is the commit; `markers=` lists capabilities later tooling may rely on. A marker is never dropped: every later
release keeps all of them. Check what is live:

```bash
ssh root@162.243.84.124 "grep -Eq '^markers=(.* )?admin-base-capable( |$)' /srv/ecms/current/VERSION && echo yes || echo no"
```

`admin-base-capable`: the web app runs under `/admin` as well as at the root (APP_BASE_HREF factory,
`apps/web/src/app/core/context/app-base.ts`). Caddy may 308 the legacy console paths to `/admin` only while the live
release has it, and from then on no rollback may go below it (§5).

## 4. Caddy: `scripts/deploy-caddy.sh`

```bash
bash scripts/deploy-caddy.sh --dry-run   # upload, caddy validate on the VPS, diff against the live file; nothing else
bash scripts/deploy-caddy.sh             # validate → back up → swap → reload → probe → auto-restore on any failure
bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>   # put a backup on the VPS back, the same way (§5)
```

Env: `DEPLOY_HOST` (default `root@162.243.84.124`), `PLATFORM_HOST` (`ecms.tadreb.live`), `PROBE_CENTER`
(`demo.ecms.tadreb.live`: any live center).

What it does:
1. uploads `deploy/Caddyfile` as `/etc/caddy/Caddyfile.new-<ts>` (with `--rollback`, copies that backup there instead)
   and runs `caddy validate` as the `caddy` user;
2. copies the live file to `/etc/caddy/Caddyfile.bak-<ts>` (if that copy fails, nothing changes), moves the new one
   in, `systemctl reload caddy`;
3. probes the live Caddy directly (`curl --resolve <host>:443:127.0.0.1`, no DNS or Cloudflare in the way).
   Health probes, always: platform `/` and `/admin/login` (the SPA), `/api/public/health` on both hosts, center `/`,
   `/admin/login` and `/login` (SPA; `/login` with `X-Frame-Options: DENY`), center `/r/x` and `/s/x`
   (`X-Robots-Tag: noindex`), the SPA's `main-<hash>.js` → `Cache-Control: … immutable`. Feature probes, only when the
   shipped file has the rule (so an older Caddyfile ships, or rolls back, too): `GET` and `POST /__site/purge` → 404 on
   both hosts (`import site_internal`), `/robots.txt` → `Disallow: /` on both (`handle /robots.txt`),
   `www.ecms.tadreb.live` → 308, a warning only (its certificate is obtained in the background after the reload; the
   `*.ecms` DNS record already points `www.ecms` at the VPS);
4. any failure (swap, reload or a probe) → the backup goes back and Caddy reloads; exit 1.

Everything after the upload runs on the VPS as one script that bash reads whole before running it and that ignores
SIGHUP and SIGPIPE: if the SSH connection drops halfway (the local side then exits 255), it still runs to the end,
probes and restore included. From the backup on, its output also goes to `/etc/caddy/deploy-caddy-<ts>.log`: after a
dropped connection, read the newest one (`ls -t /etc/caddy/deploy-caddy-*.log | head -1`) to see how it ended.

Manual rollback, if the script itself cannot run: `ls -t /etc/caddy/Caddyfile.bak-* | head -3`, then
`cp -p /etc/caddy/Caddyfile.bak-<ts> /etc/caddy/Caddyfile && systemctl reload caddy` (on the VPS).

**Local checks before shipping.** `npx vitest run scripts/test/caddy.spec.ts` runs the real Caddyfile (rewritten for
plain http on local ports) in front of an API stand-in, probes every rule, and rehearses deploy-caddy.sh (dry run, good
swap, failing probes restored, invalid file untouched). It needs a Caddy binary; use the production version, pinned and
verified, never installed system-wide:

```bash
mkdir -p .tmp/caddy-dl .tmp/caddy-bin && cd .tmp/caddy-dl
V=2.11.7
curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_checksums.txt
curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_linux_amd64.tar.gz
grep " caddy_${V}_linux_amd64.tar.gz$" caddy_${V}_checksums.txt | sha512sum -c -   # Caddy publishes SHA-512 sums
sha256sum caddy_${V}_linux_amd64.tar.gz   # 727b91701a392de6ebc5027509f548bf39979e5216340d0faed8fa5e69c84f8b
tar -xzf caddy_${V}_linux_amd64.tar.gz -C ../caddy-bin caddy
```

Release 0 Caddy changes (`deploy/Caddyfile`):
- the hashed-asset pattern `-[0-9A-Za-z_-]{8}\.(js|css|woff2?)$` (the old `[0-9A-Z]{8}` matched 11 of the 137 hashed
  files of a production build), and only for a file that exists: a chunk gone with an older release falls through to
  `index.html`, which gets `no-cache` (never a year of `immutable` HTML under the chunk's name);
- `?X-Frame-Options "DENY"` (an upstream value wins), and each `?` default (`X-Frame-Options`, `Referrer-Policy`, the
  CSP) is its own `header` directive: grouped in one `header { }` block, Caddy applies them only when the upstream set
  none of them, so an upstream CSP alone would drop the other two. One visible-in-headers consequence: API answers
  without a CSP of their own (helmet's CSP is off: JSON, downloads, the SSE stream) now carry the page CSP, where the
  grouped block skipped it because helmet sets `Referrer-Policy`. Browsers enforce a CSP only on documents, the SPA
  never frames an API URL, and the one document the API serves (the center logo) sets its own;
- the `www.ecms.tadreb.live` block (308 to the platform host);
- `/robots.txt` = `User-agent: *` / `Disallow: /` on the platform and center hosts;
- `noindex` and no access log for `/admin/r/*` and `/admin/s/*` too (the SPA renders the token pages under `/admin`);
- `(site_internal)` — `/__site/*` → 404 — imported first by every site block. It is a `handle`, not a bare `respond`:
  Caddy orders `respond` after `handle`, so the SPA's catch-all would answer first.

**For the Caddy split of Phase 1 (M1.0, I1):** the platform host's `/robots.txt` then comes from the marketing site;
drop the `Disallow: /` rule for that host (keep it for the centers), or the site is never indexed. Keep the `?` defaults
as separate directives: ecms-site sends its own CSP.

## 5. Rollback order

**Caddy first, then code.**
1. Caddy: `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (the newest backup from before the release:
   `ssh root@162.243.84.124 'ls -t /etc/caddy/Caddyfile.bak-* | head -3'`). It validates, backs up, swaps, reloads and
   probes like a deploy; the probes of a rule the older file lacks are skipped. Only if the script cannot run: the
   manual `cp` + reload of §4. From Phase 1 on this removes the `/admin` 308s and the ecms-site routes, so the older code
   is reachable again the way it expects.
2. Code: `ssh root@162.243.84.124 'ln -sfn /srv/ecms/releases/<previous> /srv/ecms/current && systemctl restart ecms-api'`,
   then `curl -fsS https://ecms.tadreb.live/api/public/health`. Migrations are expand-only, so an older release runs on
   the migrated schema.
3. **Floor:** while the live Caddyfile has the `/admin` redirects, never switch to a release without the
   `admin-base-capable` marker (§3): its console would be redirected to `/admin`, which it cannot serve. Release 0 adds
   no redirect, so today a rollback below it is still safe.
4. Features: runtime switches without a deploy (later phases: `signup.mode`, `billing.enabled`, …).
5. Caddy binary (Phase 1, wildcard TLS): keep the old binary next to the new one and swap back.

## 6. Backups

### 6.1 What runs

`ecms-backup.timer` (00:30 UTC) starts `ecms-backup.service`, which runs `/usr/local/bin/ecms-backup.sh` as `ecms`
(units: `deploy/systemd/ecms-backup.units.txt`). The script is a hand-installed copy of `deploy/ecms-backup.sh`:

```bash
scp deploy/ecms-backup.sh root@162.243.84.124:/usr/local/bin/ecms-backup.sh
ssh root@162.243.84.124 'chmod 0755 /usr/local/bin/ecms-backup.sh && systemctl start ecms-backup && journalctl -u ecms-backup -n 40 --no-pager'
```

- Dumps (`pg_dump -Fc`) the platform DB and every center whose status is not `archived` and whose database exists, to
  `/var/backups/ecms/<YYYY-MM-DD>/<db>.dump`; 14 days kept (`RETENTION_DAYS`).
- A center whose dump fails is logged `WARN: pg_dump failed for <db>; continuing`; the others are still dumped and the
  run ends with exit 1 (the unit shows failed). A database dropped since the list is `WARN … no longer exists; skipped`
  and no failure. The platform DB failing is `FAILED`. The list of centers failing (`WARN: could not list tenants`)
  dumps the platform DB only and also ends with exit 1.

### 6.2 Off-site copy (optional, env-gated)

Without `OFFSITE_REMOTE` the script skips it. With it, rclone copies to a `crypt` remote over DigitalOcean Spaces, so
nothing leaves the box unencrypted. The script checks the remote's type (`rclone listremotes --long`): any other type
(e.g. the `spaces` s3 remote itself) gets nothing and the run exits 1.

| Remote path | Content | Kept |
|---|---|---|
| `db/daily/<YYYY-MM-DD>/` | tonight's dumps | newest 30 (`OFFSITE_DAILY_KEEP`) |
| `db/monthly/<YYYY-MM>/` | the month's first night that reached the remote | newest 12 (`OFFSITE_MONTHLY_KEEP`) |
| `files/current/` | `/var/lib/ecms/files` (`FILES_DIR`) mirrored | — |
| `files/changed/<YYYY-MM-DD>/` | files deleted or replaced on the box that night | newest 30 |

Setup (on the VPS, once the owner has created the Spaces bucket and an access key):
1. Install rclone from its release zip, checking `SHA256SUMS` (e.g. v1.68.2: `grep rclone-v1.68.2-linux-amd64.zip
   SHA256SUMS | sha256sum -c -`), into `/usr/local/bin/rclone`.
2. `/etc/ecms/rclone.conf` (`root:ecms`, `0640`). Key names only here; values come from the owner:

   ```ini
   [spaces]
   type = s3
   provider = DigitalOcean
   endpoint = <region>.digitaloceanspaces.com
   access_key_id = <key>
   secret_access_key = <secret>

   [ecms-offsite]
   type = crypt
   remote = spaces:<bucket>/ecms
   password = <rclone obscure output>
   password2 = <rclone obscure output>
   ```

   Keep the two crypt passwords in the owner's password manager too: without them the copies cannot be decrypted.
3. `/etc/ecms/backup.env` (`root:ecms`, `0640`): `OFFSITE_REMOTE=ecms-offsite:` (plus `RCLONE_CONFIG`, `FILES_DIR`,
   the keep counts or `OFFSITE_MAX_DELETE` if they differ from the defaults; `FILES_VOLUME=1` once the files live on a
   mounted volume, §7).
4. Install the updated service unit from `ecms-backup.units.txt` (it adds `EnvironmentFile=-/etc/ecms/backup.env`),
   `systemctl daemon-reload`, `systemctl start ecms-backup`, and check:
   `rclone --config /etc/ecms/rclone.conf lsf ecms-offsite:db/daily/`.

rclone runs with `nice -n 19` and 2 transfers (it shares the box with the API). `OFFSITE_REMOTE` set without rclone
installed, or naming a remote that is not `crypt`, fails the run on purpose.

The files mirror deletes on the remote what the box no longer has (into `files/changed/<day>/`, kept 30 nights), so it
never runs from a `FILES_DIR` that holds no file, nor (with `FILES_VOLUME=1`) from one that is not a mount point (a
volume mounted `nofail` that failed leaves an empty directory: WARN, exit 1). One night moves at most
`OFFSITE_MAX_DELETE` files (default 1000) out of `files/current`; more stops the sync (WARN, exit 1): check the box,
then run it once with a higher value if the deletions are real.

### 6.3 Restoring one center (incident)

Restore into a new database next to the live one, check it, then decide with the owner; never `pg_restore --clean`
over a live center:

```bash
# on the VPS, as root; the connection settings the backup uses
export PGPASSFILE=/srv/ecms/.pgpass PGSSLMODE=verify-ca PGSSLROOTCERT=/etc/ecms/db-ca.pem
rclone --config /etc/ecms/rclone.conf copy ecms-offsite:db/daily/<day>/ecms_t_<slug>.dump /var/backups/ecms/restore/   # or the local copy
createdb -h 159.89.183.70 -U ecms_app ecms_t_<slug>_restore
pg_restore --no-owner -h 159.89.183.70 -U ecms_app -d ecms_t_<slug>_restore /var/backups/ecms/restore/ecms_t_<slug>.dump
```

### 6.4 Restore drill (quarterly)

On a developer machine against the local docker PG (never the shared DB server): download one center's dump from the
off-site copy, `createdb`, `pg_restore --no-owner`, compare a few counts (students, payments of the day) with the app,
drop the database, and log the result below. `scripts/test/ops.spec.ts` also checks that a dump comes back from a crypt
remote byte for byte.

| Date | Source | Center | Result |
|---|---|---|---|
| 2026-10-08 | local crypt remote (rehearsal, throw-away DBs) | test DB | pg_restore OK, rows match |

## 7. VPS resize runbook (to 2 vCPU / 4 GB)

1. **Before:** run the backup (§2 step 1) and copy the night's dumps off the box (the off-site copy, or `scp` the day's
   directory); take a DigitalOcean snapshot; note the disk size (33 GB on 2026-10-08).
2. **Window:** announce one (e.g. Friday 07:00 Cairo) and tell both centers.
3. **Resize:** power off (`ssh root@162.243.84.124 poweroff`, or the DigitalOcean console), Resize → **CPU and RAM
   only** → 2 vCPU / 4 GB. The disk is kept, so the resize can be reversed.
4. **Power on and check:** `systemctl is-active caddy ecms-api ecms-backup.timer`; `nproc; free -m`;
   `curl -fsS https://ecms.tadreb.live/api/public/health`; the production smoke run; a browser check under the real CSP
   (platform and a center); `journalctl -p err -b --no-pager | tail`.
5. **Then** the systemd memory settings (§8).
6. **Optional, if approved:** a 50 GB Volume at `/var/lib/ecms/files` (fstab `nofail`; owner `ecms:caddy`, mode
   `0750`). `ecms-api.service` already has `ReadWritePaths=/var/lib/ecms`. Then `FILES_VOLUME=1` in
   `/etc/ecms/backup.env`, so the off-site mirror never follows an unmounted (empty) directory (§6.2).

## 8. systemd memory settings (after the resize only)

`deploy/systemd/ecms-api.service` holds the 4 GB values: `--max-old-space-size=1024`, `MemoryHigh=1.2G`,
`MemoryMax=1.5G` (before: 384 / 500M / 650M). On the current ~2 GB box they would let the API push Caddy and the backups
into swap: apply them only once `free -m` shows the 4 GB.

```bash
ssh root@162.243.84.124 'systemctl cat ecms-api' | tail -n +2 | diff - deploy/systemd/ecms-api.service   # only the 3 values (and their comment) may differ
scp deploy/systemd/ecms-api.service root@162.243.84.124:/etc/systemd/system/ecms-api.service
ssh root@162.243.84.124 'systemctl daemon-reload && systemctl restart ecms-api && sleep 3 && curl -fsS http://127.0.0.1:3000/api/public/health'
```

Rollback: put the previous unit back (384 / 500M / 650M), `daemon-reload`, restart.

## 9. Monitoring

An external uptime check (owner's account) on `https://ecms.tadreb.live/api/public/health`, the platform `/admin/login`
and `https://demo.ecms.tadreb.live/admin/login` (design §8.5; this release serves it); the backup unit's failed state
shows in `systemctl --failed`.

## 10. API environment (`/etc/ecms/api.env`)

`deploy/api.env.example` lists every key `apps/api/src/config/env.ts` reads (a test keeps it complete), with
placeholders. The file is `root:ecms 0640`; after a change, `systemctl restart ecms-api`.

| Key | Notes |
|---|---|
| `NODE_ENV`, `PORT`, `BIND`, `PLATFORM_HOST`, `TENANT_BASE_DOMAIN`, `PUBLIC_IP` | host and listener |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, `DB_SSL_CA`, `PLATFORM_DB`, `TENANT_DB_PREFIX`, `TENANT_POOL_MAX`, `TENANT_POOLS_MAX` | the shared DB server (role limit 120) |
| `JWT_SECRET` | 64 hex |
| `DATA_DIR`, `IMPORT_DIR` | `/var/lib/ecms`, `/var/lib/ecms/imports` |
| `ECMS_SECRET_KEY` | base64 of 32 bytes (`openssl rand -base64 32`); seals the centers' LMS secrets. Keep an offline copy. |
| `ECMS_SECRET_KEYS_OLD` | only during a rotation: the previous keys, comma-separated |
| `LMS_API_URL` | default `https://api.tadreb.live/lms/api/developer`; https in production |
| `LMS_OFF_GRACE_SEC`, `LMS_SWEEP_MS` | tests and e2e only: never set in production |
| `DEV_WEB_PORT` | development only |
| `ECMS_VERSION` | optional override of the version `/api/boot` reports |

**Rotating `ECMS_SECRET_KEY`** (docs/LMS.md): new key in `ECMS_SECRET_KEY`, old one in `ECMS_SECRET_KEYS_OLD`, restart;
`node dist/cli/lms-reseal.js --all`; `lms-reseal --check` must report 0 secrets on an old key; remove the old key,
restart. From Phase 1 the preview key, OTP pepper, IP-hash salt and site purge key derive from it (HKDF): a rotation
then also invalidates live preview links, open OTP challenges and the site key, and resets the hash-based rate limits.

## 11. Local Odoo for ECMS development

`odoo-server.conf` points its `addons_path` at `/mnt/D/odoo19/…`, which does not exist. `scripts/dev/odoo-ecms.sh` runs
`odoo-bin -c odoo/odoo-server.conf` with the corrected list on `--http-port=8017`, passing every other argument through.
The conf is never edited: `-s` / `--save` (Odoo would write the options into it) are refused, and so is port 8018, the
developer's interactive server.

```bash
scripts/dev/odoo-ecms.sh --print-addons-path
scripts/dev/odoo-ecms.sh -d finance199 -i mf_ecms_billing_api,mf_ecms_billing_otp,payment_demo --stop-after-init
scripts/dev/odoo-ecms.sh -d finance199 -u mf_ecms_billing_api --test-enable --test-tags=/mf_ecms_billing_api --stop-after-init
```

After an install, ask the developer to restart their 8018 server.
