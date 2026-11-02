# ECMS Pro operations

How the app VPS is run: shipping Caddy, rolling back, backups and the restore drill, the VPS resize, the systemd
memory settings, the API environment, the public-site renderer ecms-site (the marketing site and, from Phase 3, the
centers' websites) and the live Odoo addons. The plan behind it is docs/SAAS-DESIGN.md §8; the release order is §9
("Release 0", then Phase 1's milestones M1.0–M1.3, Phase 3's center sites §2.2). Commands run from the repository root
on a developer machine unless they say `on the VPS`.

Ground rules (unchanged): never build on the VPS; the ECMS databases live on their own DB server since 2026-11-02 (§1.1);
the old shared server (159.89.183.70) holds nothing of ECMS any more and is never restarted nor touched; secrets live only
in `/etc/ecms/*` on the VPS and are never committed, printed or pasted into a chat.

## 1. The app VPS (measured 2026-10-08, read-only)

| Item | Value |
|---|---|
| Host | `root@162.243.84.124` (DigitalOcean) |
| Size | 2 vCPU, 1962 MiB RAM, 2 GiB swap; disk `/dev/vda1` 33 GB, 5.9 GB used. AI_PROGRESS still says 1 vCPU / 1 GB: `nproc` and `free -m` say otherwise. |
| Caddy | v2.11.7, standard build (no DNS modules) at `/usr/bin/caddy`; unit `/usr/lib/systemd/system/caddy.service` runs as `caddy`, `ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force`. Details and what Phase 1 relies on: §4.3 (spike 3). |
| Caddy config | `/etc/caddy/Caddyfile` (Release 0's `deploy/Caddyfile`, 4847 bytes, shipped 2026-10-08 21:38); backups `Caddyfile.bak-<timestamp>` and the deploy logs sit next to it. From Phase 1 the rules live in `/etc/caddy/caddy/` (§4.1). |
| API | systemd `ecms-api`, `/srv/ecms/current` → `/srv/ecms/releases/<timestamp>` (5 kept), env `/etc/ecms/api.env` (root:ecms 0640) |
| Data | `/var/lib/ecms` (imports, files), backups `/var/backups/ecms/<YYYY-MM-DD>/` |
| Units | `deploy/systemd/ecms-backup.units.txt` (service + timer) is what is installed, plus the `EnvironmentFile=` line §6.2 adds. `deploy/systemd/ecms-api.service` is **ahead** of the installed unit until the resize: it already holds the 4 GB memory values (§8). `deploy/systemd/ecms-site.service` is installed once, by hand (§12.2). **`scripts/deploy.sh` ships code only: no unit, no Caddyfile, no backup script** (it restarts and checks ecms-site once its unit is installed). Each of those is installed by hand as described below. |

### 1.1 The DB server (since 2026-11-02)

| Item | Value |
|---|---|
| Host | `root@162.243.67.166` (`sql`, DigitalOcean), private address `10.100.0.4`, in the app VPS's VPC (`10.100.0.3`). PostgreSQL listens only on localhost and `10.100.0.4`; the app reaches it over the private network, never the internet. |
| Size | 1 vCPU, 961 MiB RAM, 2 GiB swap (`/swapfile`, swappiness 10, added at the move); disk 33 GB. |
| PostgreSQL | 18.6 (pgdg), cluster `18/main`. Its tuning is `ALTER SYSTEM` (`postgresql.auto.conf`, read after `conf.d`): shared_buffers 256MB, effective_cache_size 768MB, max_connections 150 and work_mem 4MB (both raised at the move: the API's pools are 30 × 3 + 5, plus ecms-site's 5). `conf.d/ecms.conf`: Cairo time zone, the TLS cert, TLS ≥ 1.2. |
| TLS | Self-signed `/etc/postgresql/18/main/ecms-server.crt` (CN `ecms-db.mediafish.agency`, valid to 2036-10-30). The app pins it with verify-ca, hostname not checked (`apps/api/src/db/pg.ts`): `/etc/ecms/db-ca.pem` (the same as `db-ca-new.pem`; the old server's cert was dropped from it on 2026-11-02, with effect from the next restart). |
| Access (`pg_hba.conf`) | `hostssl ecms_platform ecms_site_ro 10.100.0.3/32` and `hostssl /^ecms_ ecms_app 10.100.0.3/32` (scram-sha-256), then `reject` for both roles from anywhere else. The image's `host all all 10.100.0.0/20` line is commented out. Backups are `pg_hba.conf.bak-<UTC stamp>`. |
| Roles | `ecms_app` (LOGIN CREATEDB, limit 120; TimeZone Africa/Cairo, statement_timeout 30s, idle_in_transaction 60s) and `ecms_site_ro` (limit 5, read-only, statement_timeout 5s). Both were copied with their password hashes, so the passwords did not change. |
| Databases | `ecms_platform` and one `ecms_t_<slug>` per center, owned by `ecms_app`, builtin locale `C.UTF-8`, PUBLIC revoked (as `platform/provisioning.service.ts` creates them). |

It holds ECMS only, unlike the old shared server, but a restart still stops every center: only with the owner's OK and
off-peak. The owner has also installed Claude Code on it; with 1 GB of RAM a busy session there competes with
PostgreSQL (2 GB is the safer size).

### 1.2 The move from the shared server (2026-11-02), and switching back

Run from the app VPS with `scripts/ops/dbmove/dbmove.sh` and `cutover.sh` (installed in `/root/dbmove/`). Every database
call uses the API's own role over verify-ca TLS; nothing was written on the old server.
- **Rehearsal** with the app live: 71 databases dumped in 16 s and restored in 77 s, then compared. The new server was
  emptied again before the switch.
- **Switch,** 11:56:17–11:58:06 Cairo (1 min 49 s down). `ecms-site` and `ecms-api` stopped (transcode paused), then:
  - `pg_dump -Fc` of every `ecms_*` database;
  - create each database as the API does, then `pg_restore --single-transaction`;
  - compare old and new: every table's row count, the sequences, the object counts, the extensions and the database
    ACL. Result: 0 differences, 57,612 rows;
  - `DB_HOST` and `SITE_DATABASE_URL` in `api.env` point at `10.100.0.4`, and `db-ca.pem` is switched. The backups are
    `api.env.old-20261102115617` and `db-ca.pem.old-20261102115617`;
  - start, then the health check, `/api/boot` on demo and `ops/site-check.mjs`.
- **After the switch:** a backup run passed (71 dumps and the off-site copy), the ads funnel reads, and the old server
  has no ECMS session left. The dumps taken at the switch are `/var/backups/ecms/dbmove-final-20261102115617/`.
- **Removed from the old server the same day, at the owner's request:**
  - the 71 ECMS databases, dropped as `ecms_app`, so PostgreSQL would only drop that role's own databases, and without
    FORCE;
  - the `ecms_app` and `ecms_site_ro` roles, once nothing depended on them;
  - the 5 ECMS lines of `pg_hba.conf` (backup `pg_hba.conf.bak-ecms-removal-<UTC stamp>`), then a reload, no restart.

  The other 15 databases match the snapshot taken before (oid, name, owner) and their clients stayed connected. The
  record is in `/root/ecms-removal-20261102/` on that server.
- **On the app VPS:** `.pgpass` and `db-ca.pem` name only the new server. The last copy of the data as it was on the old
  server is the switch dumps (local only; the backup's retention prunes only dated folders).
- **There is no way back to the old server.** A future move uses the same scripts with new hosts.

## 2. Release 0, in order

Done on 2026-10-08 (production = `ec44c4e`, marker `admin-base-capable`; Caddy, the backup script and the encrypted
off-site copy installed). Kept as the record of what ran.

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

### 2.1 Phase 1, in order (M1.0 → M1.3)

Code always before the Caddy set that routes to it; each step is its own run, with its own way back (§5).
1. **Once, before the first Phase 1 deploy:** the backup (Release 0 step 1); `FILES_DIR=/var/lib/ecms/files` in
   `/etc/ecms/api.env` and the directory (§12.4: `scripts/deploy.sh` refuses a Phase 1 release without them); the
   `ecms_site_ro` DBA step (§12.1, or its fallback URL) and `SITE_DATABASE_URL` (§12.2 step 1).
2. **Code:** `bash scripts/deploy.sh` (platform migration 0002 runs; nothing changes at the platform's root: Caddy still
   sends it to the SPA). Never while the nightly backup runs (from 00:30 UTC; the script refuses while `ecms-backup` is
   active: its `pg_dump` holds the locks a migration waits for). Then the ecms-site unit (§12.2): from now on every
   deploy restarts and checks it.
3. **Caddy split, Release 0 state:** `deploy/Caddyfile` as committed (`import prod platform_spa`) through
   `deploy-caddy.sh --dry-run`, then for real (§4). Centers answer as before; `/files/*` and `/__preview/*` are new.
4. **M1.0:** once ecms-site renders the platform's home (S1's renderer and the seeded pages are live; with
   `SITE_SERVES=1` a deploy checks it), the switch to `platform_site` (§4.2), then `/` in the uptime monitor (§9).
5. **M1.2:** the full site and console are code deploys (step 2's command); signup stays `assisted` (a runtime
   setting, §5 step 4).
6. **M1.3:** wildcard TLS (§4.4), then `OTP_DELIVERY=odoo` with the live Odoo (docs/ODOO-ECMS-API.md), restart.

### 2.2 Phase 3 (center websites), in order

Code first, the Caddy switch after it, each its own run with its own way back (§5); the full runbook is §12.5.
1. **Code:** `bash scripts/deploy.sh` (platform 0007 and tenant 0013 run on every center; expand-only). The release
   carries `markers=admin-base-capable center-sites` (§3). Nothing changes for any center: Caddy still sends their `/`
   to the SPA (`center`, §4.7), and no center has a published site. 0007 grants `ecms_site_ro` its columns of
   `site_publications` itself (the role exists); `scripts/dev/site-ro-grants.sql` re-applies them if in doubt (§12.1).
2. **Caddy, the switch still OFF:** `deploy-caddy.sh --dry-run` (the diff: `caddy/center.caddy`'s `(center)` imports
   `(preview)`, and comments), then for real: a center's `/__preview/*` → the API, so the builder's live preview and
   its share links work before the switch (the probe `center /__preview/x (API, noindex)` runs). Nothing else changes.
   Before it the builder works, but its preview frame shows the SPA's refusal.
3. **The desktop app opens `/admin`** (docs/CONTRACTS.md, Phase 3 deviation 14): before any center publishes a site.
4. **Caddy, the center-site switch:** `(centers)` → `import prod center_site` in a commit, `deploy-caddy.sh --dry-run`,
   then for real (§4.7). Safe for every center at once: a center without a published site gets the SPA's index.html
   from ecms-site, byte for byte (the spec proves it), and Caddy fails open to the same file when ecms-site cannot answer.
   **Done: ON in production since 2026-10-11 22:30** (backup `Caddyfile.bak-20261011223054` = the switch-off set, §4.7).
5. **Pilot:** `demo` — the starter draft, «تفعيل الموقع» (staff move to `/admin`), publish; check §12.5's list. Then
   each center opts in from its builder.

### 2.3 Phase 4 (the student and guardian portal), in order

Code first, the Caddy change after it; the portal stays **closed** for every center until the console lists one
(docs/PORTAL.md is the DPIA: its §13 owner / legal items come before any center beyond the pilot).
1. **Code:** `bash scripts/deploy.sh` — tenant migration **0014** runs on every center (expand-only: the portal tables,
   the settings row OFF with `allow_students` false, admin +2 / secretary +1 permissions); platform stays at 0007. The
   env is unchanged (codes go through the existing `OTP_DELIVERY` / Odoo `send_otp`). Nothing changes for anyone: the
   platform setting `portal` lists no center, so every `/api/portal/**` answers 404 `portal_disabled`, the staff see no
   portal screen and the site header shows no portal link.
2. **Caddy:** `deploy-caddy.sh --dry-run` (the diff: `caddy/common.caddy`'s `(common)` gains the portal's rules —
   `/portal` and `/portal/*` `X-Robots-Tag: noindex, nofollow`; `/portal/login*` and any request whose Referer is that
   page never in the access log, docs/QA.md Q4-B2 — and a comment in `caddy/api.caddy`), then for real. The new probe
   `center /portal/login (SPA, noindex)` runs. Logging and one header only: no answer's body or status changes.
3. **Pilot (`demo`), when the owner decides:** the console's «البوابة» section lists `demo` (platform setting `portal`,
   `tenantIds: [<demo id>]`) → the demo owner reads and accepts «إشعار معالجة البيانات» and switches the portal on in
   the center settings (`allowStudents` stays off unless the owner decides otherwise) → staff send a login link from a
   student's «البوابة» tab (wa.me, absolute URL, 24 h, one use) → the guardian opens it, accepts the privacy notice and
   sees exactly their children; then a WhatsApp code sign-in from the guardian's own phone. Watch `ops_alerts`
   (`otp_budget`: `portal_login:t<id>` and its `:ip_share` warning) and the daily retention pass in the API log.
4. **Ways back:** un-list the center in the console (a pause: every portal page closes at once, devices resume when it
   is listed again), or the center switches the portal off (every session ends, `token_version` + 1). Code rollback
   (§5) leaves 0014's tables in place (expand-only; the previous release ignores them); the Caddy rollback restores the
   previous `(common)` with `deploy-caddy.sh` from its backup.

### 2.4 Phase 5 media (Spaces + CDN), in order

Independent of the WhatsApp release and first; each step its own run, with its way back. The full runbook is §12.4
(«Spaces + CDN»): 1. deploy the release with `MEDIA_STORAGE` unset (= `local`: no change) — for the shared bucket, a
release that knows `MEDIA_S3_PREFIX` (saas-media-prefix; media-setup.sh refuses a folder before it); 2. the owner
readies the bucket — **decided 2026-10-16: the backups' own bucket, the media in its folder `ecms/media`** («The shared
bucket», §12.4) — with «Restrict File Listing» and the **CDN enabled** on it, then runs `scripts/ops/media-setup.sh
--shared-backup-bucket` (or with `--from-stdin`) until the probes pass; 3. `deploy-caddy.sh` (the SPA's CSP allows the
CDN, a missing `/files/` file is a 302 to `<cdn>/ecms/media/files/…`) — before the flip; 4. `media-migrate.js --copy`
and `--verify`; 5. the flip (`MEDIA_STORAGE=spaces`, both processes restarted, `--copy` + `--verify` again for what
was uploaded meanwhile, `--bump-epoch`) and its checks; 6. `MEDIA_REMOTE` (the folder: `spaces:<bucket>/ecms/media`)
for the nightly copy; 7. `--prune-local` after 14 quiet days.

### 2.5 Phase 5 WhatsApp Business: connecting a center from the VPS (the demo pilot)

After the platform lists the center (`whatsapp` setting), the ops lead may connect it without a staff session —
`node --env-file=.env dist/cli/wa-credentials.js --tenant <slug>` with ONE mode: `--stdin < creds.txt` (phoneNumberId,
wabaId, appId, token, appSecret as `key: value` lines: tested with Meta, then sealed; never on the command line),
`--status` (the connection's public fields and every template's status), `--setup-webhook` («ضبط الاستقبال تلقائيًا»),
`--submit-templates`, `--sync-templates`. Same services, audited by no user; a refusal prints `refused: <code>` and
exits 1. It never prints the token, the App Secret, the hook key (the URL shows `[key]`) or the verify token — a manual
webhook setup copies those from the center's settings screen. The notice stays the center owner's (the settings screen),
then «تفعيل» there. The pilot's steps: `docs/CONTRACTS.md` «Phase 5 final follow-up», production note 5.

### 2.6 Phase 7: the console on its own host (`admin.ecms.tadreb.live`), in order

R1 ships the code inert; R2 moves the console in four steps, each with its own backup and its own way back. The owner
must be available for R2 (a sign-in with TOTP on the new host). The full runbook, commands and checks: §4.8.
1. **R1 — code:** backup, `bash scripts/deploy.sh`. `VERSION` gains `console-host` (§3). `CONSOLE_HOST` stays unset, so
   every host answers exactly as before (`apps/api/test/auth/route-surfaces.spec.ts` proves it route by route).
2. **R2.1 — api.env:** `CONSOLE_HOST=admin.ecms.tadreb.live` and `CONSOLE_ALSO_ON_PLATFORM=true`, restart.
3. **R2.2 — Caddy, add only:** the admin block, the platform still `platform_site` (the console on both hosts).
4. **R2.3 — Caddy, the marketing set** (`deploy/Caddyfile` as committed): 308s, the API allowlist, cookie clearing, COOP.
5. **R2.4 — the flag off**, restart, then `platform-admin.js revoke-sessions --before <R2.2's time>`.

### 2.7 Phase 7: R3 (media, renderer, tracking code — tags OFF) and R4 (the content), in order

R1 and R2 are done (§4.8). The rehearsal of both on a database shaped like production is docs/CONTRACTS.md «Phase 7 —
integration QA». Every step from the workstation, in the repository at the commit to ship; the VPS clock is Cairo time.

**R3 — code (`browserTags` stays off; consent texts stay version 1).**
1. `ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 30 --no-pager'` (local + off-site).
2. `bash scripts/deploy.sh` — builds, uploads, `migrate --all` (platform **0010_media then 0011_tracking**; no tenant
   migration), switches, restarts, checks: expect `platform migrated (version 1792242600000)`, `… center(s) migrated, 0
   failed`, `ecms-api boots admin.ecms.tadreb.live as the console`, `live: <commit> [admin-base-capable center-sites
   console-host]`. (The first R3 deploy carries no site bundle: the live release predates them.)
3. Checks: `curl -s https://ecms.tadreb.live/ | grep -o 'src="/site-[0-9a-f]*\.js"[^>]*integrity'` (the addressed
   site.js with its SRI); `curl -sI https://ecms.tadreb.live/site-<that hash>.js` → 200, `immutable`; the home page's
   `#ecms-site` block has no `"tags"` and its CSP no vendor origin; `curl -s https://ecms.tadreb.live/api/public/health`.
4. Caddy: `bash scripts/deploy-caddy.sh --dry-run` — the diff is exactly `files.caddy` (mp4), the SPA CSPs' `media-src`
   (+ the media CDN, `common.caddy`, `center.caddy`) and `(platform_marketing)` without the preview (`/__preview/*` →
   Caddy's 404) — then `bash scripts/deploy-caddy.sh` (note `backup: /etc/caddy/Caddyfile.bak-<ts>`); probes include
   `✓ console /__preview/x (API, noindex)` and `✓ platform /__preview/x → 404 (the preview is the console's)`.
5. Browser, under the real CSP, 390 and 1440, 0 console errors: `/`, `/pricing`, `/signup`, `https://admin.ecms.tadreb.live/`
   (sign in; «مكتبة الوسائط» shows the video filter), a center site (demo), `https://demo.ecms.tadreb.live/admin/login`.
*Back:* `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>`, then `bash scripts/deploy.sh --rollback` (0010 /
0011 are expand-only and stay). After R4 never roll the code below R3: the older renderer does not know the pages' video
and frame fields (put the pages back with «استعادة» first).

**R4 — the media and the content (§14, §14.1).**
1. Backup (R3 step 1).
2. From the machine holding the showcase output: `scripts/media-ship.sh --from ~/ecms-wt/s-p7d/.tmp/showcase/out --dry-run`
   (`1743 of the manifest's 1743 file(s) would be copied`), then the same without `--dry-run` (`shipped: 1743 file(s) …,
   verified`).
3. `ssh root@162.243.84.124 free -m` — at least 400 MB available: the apply holds every new item's files in memory (322 MB
   peak RSS in the rehearsal) and, with `MEDIA_STORAGE=spaces`, uploads them (≈ 126 MB, 1,743 objects) before its
   transaction.
4. `ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/cms-sync.js --dry-run' | tee .tmp/r4-dry.txt`
   — exit 0, `seed: 379 media (/var/lib/ecms/seed-media), 30 pages, 12 categories, 31 posts`, `totals: 392 create, 0
   revive, 39 update, 29 unchanged, 0 skipped, 0 missing, 0 removed-from-seed; 0 to archive`, no `warning:`, no publish
   issue. Compare with the rehearsal's output (the predicted `#ids` differ by the library's own uploads); any `skipped`
   names the admin who edited the item: stop and decide with the owner.
5. The same with `--apply` — `applied in one transaction: 392 created, 39 updated, 0 archived, 431 fingerprint(s)
   recorded`, `site purge: sent`, `audit: cms.sync`.
6. `--dry-run` again: `0 create, 0 revive, 0 update, 460 unchanged`.
7. Browser, 390 and 1440, AR and EN, 0 console errors: `/` (the tour's real screens, the loops play in Chrome),
   `/features/attendance`, `/help/attendance/take-attendance`, `/p/whatsapp-messages`, `/blog/attendance-with-qr-cards`;
   a clip's MP4 and a still answer 200 from the media CDN.
8. Later, once settled: `scripts/media-ship.sh --from … --prune` (keeps the previous manifest's files).
*Back:* a page with «استعادة» in `/admin/content`; the media are ordinary library items; the backup only as a last
resort (§14).

**R5 — tracking on (2026-10-22: the lawyer approved the texts, Meta's domain verification is done; the owner saved the
Meta pixel 1592197298774594 and its CAPI token and switched `metaEnabled` and `browserTags` on).** The browser tags load
only once the published `consent_texts.version` is 2 (`TAGS_MIN_CONSENT_VERSION`), and until then the server relay keeps
Phase 6's flows for every visitor (no TikTok, no hashed identifiers: docs/PRIVACY.md P8). Branch `r5-publish` carries
the version-2 texts in the seed: the consent texts (version 2), the cookie and privacy policies (`legal_version` 2.0), the
home trust card — and the gate that holds the app content (§14.2).
1. Backup (R3 step 1), then `bash scripts/deploy.sh` with the release that carries `r5-publish` (no migration, no env
   change; the seed travels in `dist/cms/seed`).
2. The plan, read-only (no media file is read: all 379 are in the library since R4):
   `ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/cms-sync.js --dry-run' | tee .tmp/r5-dry.txt`
   — exit 0, and exactly (the rehearsal on a CMS seeded by 622c524b, docs/CONTRACTS.md «Phase 7 — R5»):
   ```
   app content: held — app not offered (the platform setting apps.mobile lists no center; --include-app-content publishes it)
     update            home: sections ~homesafe(items)
     update            legal/privacy: legalVersion; sections ~legalprivacybody(body) — the section «11. The ECMS Pro apps» held (app not offered)
     update            legal/cookies: legalVersion; sections ~legalcookiesbody(body)
     held              help/kiosk-tablet: app not offered
     update            consent_texts: version; body «نستخدم ملفات تعريف الارتباط الضروري…» → «نستخدم ملفات تعريف الارتباط الضروري…»
   totals: 0 create, 0 revive, 4 update, 457 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 1 held; 0 to archive
   ```
   every other line `unchanged`; no `warning:`, no publish issue. A `skipped` line (an admin edited one of the four —
   e.g. «طلب الموافقة من جديد» in «الموافقة والتحليلات»): stop and decide with the owner (the console's editor is the
   way then). A `create help/kiosk-tablet` would mean the gate is open (`apps.mobile` lists a center): stop.
3. The same with `--apply` — `applied in one transaction: 0 created, 4 updated, 0 archived, … fingerprint(s) recorded`,
   `site purge: sent`, `audit: cms.sync`; then `--dry-run` again: `totals: 0 create, 0 revive, 0 update, 461 unchanged,
   0 skipped, 0 missing, 0 removed-from-seed, 1 held`.
4. Checks, logged out, in a fresh browser profile (no `ecms_consent`): `https://ecms.tadreb.live/` shows the banner with
   the version-2 text (it names Google Analytics, Google Ads, Meta and TikTok); `curl -sI https://ecms.tadreb.live/` →
   the CSP has `https://connect.facebook.net` and `report-uri /api/public/csp-report`, plus `Permissions-Policy`;
   `curl -sI https://ecms.tadreb.live/legal/privacy` and `/help` → neither; `curl -s
   https://ecms.tadreb.live/api/public/signup/config` → `"legalVersions":{…"privacy":"2.0"…"cookies":"2.0"…}` (what new
   signups record); `/legal/privacy` has no «تطبيقات ECMS Pro» and ends with «١١. التعديلات والتواصل»;
   `/help/attendance/kiosk-tablet` → 404.
5. **Meta Test Events** (Events Manager ← the dataset 1592197298774594 ← «Test events»): put the code in the console
   («الموافقة والتحليلات» ← «Meta (فيسبوك وإنستجرام)» ← «رمز الاختبار» `TEST…`), then on `https://ecms.tadreb.live/` press «قبول الكل»: a browser
   PageView, then the server PageView with the SAME event id («Deduplicated»); `/pricing` → ViewContent (both); a wa.me
   click → Contact; a demo request at `/demo` → Lead from both, the server's with hashed `em` / `ph` (advanced matching
   stays OFF in the dataset's settings — the browser sends none). «رفض الكل» in a new profile → nothing at all. Then
   clear the test code.
6. **GA4 DebugView / TikTok Test Events** only once their ids are saved and switched on (same steps; GA4: the
   `page_view` from gtag, `generate_lead` from the Measurement Protocol, never twice).
7. **CSP reports:** the console's «حالة المنصة» (`https://admin.ecms.tadreb.live/health`) ← «تتبّع الإعلانات» — «بلاغات
   سياسة أمان المحتوى» stays at «لا توجد بلاغات» (or only the vendors' expected origins) over the first day, and the Meta
   row counts «قُبل», none «رُفض أو تعذّر»; a blocked vendor origin is a `TAG_ORIGINS` fix (`site-kit/csp.ts`), never a
   wider policy. Browser check at 390 / 1440 with consent: 0 console errors.
*Back:* `browserTags` off in the console (immediate: the next render has no tags); the texts with «استعادة» in
`/admin/content` (the global: «الموافقة والتحليلات» ← «نافذة الموافقة على ملفات تعريف الارتباط») — a return to version 1 asks
every visitor again too.

### 2.8 Cart payments go-live (`billing.mode = cart`), in order

Plan `docs/CART-PAYMENTS-PLAN.md` §F and its addendum (v1.3, the card by Fawry's plugin); operations `docs/BILLING.md`
§10; card data `docs/PCI.md`. The code ships inert: `billing.mode` stays `invoice` until step 4. **Before step 1** the
owner asks **Fawry** to enable, on the merchant account (staging and production), the **Web Client Card Tokenization
plugin** and **token charges without a CVV, with 3DS**; no card data reaches ECMS or Odoo, so the v1.2 items «Fawry's
approval of server-side card charges» and the SAQ-D list are dropped (`docs/PCI.md` §5 has what remains). Nobody but
the owner touches api.tadreb.live; nothing here runs Odoo commands from this repository.

1. **The owner — Odoo, the TEST company first** (`mf_ecms_billing_cart/AI_MODULE.md` «Owner: install and setup checklist»):
   1. back up the Odoo database and its filestore;
   2. check the addons path (`mediafish_ecms_app`, `mediafish_mobile_apps` for `mf_mobile_app_payable`,
      `mediafish_accounting` for `mf_payment_fawry` at the repository's HEAD);
   3. `-u mf_ecms_billing_api` (→ 19.0.1.4.0) then `-u mf_ecms_billing_cart` (→ **19.0.1.1.0**, v1.3: the card by
      Fawry's plugin; `-i` where it is not installed yet) — **never `-u all`** — and restart every worker;
      `limit_time_real` ≥ 120 s (`limit_time_real_cron` generous too); Odoo's log level not `debug*`;
   4. in the sandbox company: a **dedicated** Fawry provider — Server Side, state Test with the **staging** credentials
      (merchant code and security key), not published, 3D Secure on, Payment Expiry 48 h, the four methods active, a
      bank journal whose provider line has an **Outstanding Receipts account**; the staging merchant's notification URL
      = the test server's webhook; the card plugin and token charges enabled by Fawry on the staging merchant;
   5. the API client: add the provider → «Setup Cart Methods» → «Setup» → «Check Readiness» (all green);
   6. smoke test from a **development** ECMS with its own API client on `ODOO_ENV=test` (never production's keys):
      `«جاهزية الفوترة»` `cart_api` / `cart_methods` green and `get_config.cart.card_entry` = `fawry_plugin`, then:
      **the plugin add-card** — «إضافة بطاقة جديدة» opens `https://atfawry.fawrystaging.com/atfawry/plugin/card-token…`
      as the page itself (no frame), a staging card typed there, back on the card page with «تمت إضافة البطاقة •••• …»
      and the card listed; a «Cancel» on Fawry's page comes back with its message; **the token payment** — «دفع» with the
      saved card → Fawry's 3DS page → paid (and, if Fawry's staging allows, a frictionless one and a declined one); then
      a reference paid at a staging outlet, wallet R2P and QR, myFawry — each `paid` once with its invoice in the
      sandbox journal, VAT 14 % included. Also a reset of a live reference and «إزالة» of a saved card. Note the Fawry
      status codes seen and what the plugin posts back (form-data keys; `AI_MODULE.md` open items).
2. **The owner — Odoo, the PRODUCTION company** (same addons, already upgraded in step 1.3): a dedicated ECMS Fawry
   provider — Server Side, **Enabled** with the production credentials, not published, 3DS on, its journal and
   outstanding account — webhook `https://api.tadreb.live/payment/fawry/webhook` given to Fawry for the production
   merchant, and the card plugin + token charges without a CVV enabled by Fawry on that merchant; the API client: add
   the provider → «Setup Cart Methods» → «Check Readiness». Confirm the production
   `fawry` account payment method exists (`AI_MODULE.md` open item 2). Leave any portal (`express_checkout`) provider
   as it is: it is never a cart method.
3. **ECMS deploy** (from the workstation, at the integration's commit):
   1. `ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 30 --no-pager'`;
   2. `bash scripts/deploy.sh` — expect `platform migrated (version 1792486426083)` (0012_billing_orders: expand-only;
      the live release reads none of it), `… center(s) migrated, 0 failed`, the health checks green;
   3. the core-dump drop-in (`docs/PCI.md` §2 row 9; the unit in the repository has it, the live unit is installed by
      hand): `ssh root@162.243.84.124 'mkdir -p /etc/systemd/system/ecms-api.service.d && printf "[Service]\nLimitCORE=0\n" > /etc/systemd/system/ecms-api.service.d/pci.conf && systemctl daemon-reload && systemctl restart ecms-api && systemctl show ecms-api -p LimitCORE'`
      → `LimitCORE=0`;
   4. browser, under the real CSP, 0 console errors: `https://admin.ecms.tadreb.live` (Settings › الفوترة › «طريقة دفع
      المراكز» shows «الدفع بالفاتورة»), `https://demo.ecms.tadreb.live/admin/subscription` (unchanged: invoice mode).
4. **Readiness, then the mode switch** (the console, the owner's account):
   1. Settings › Integrations › «اختبار الاتصال» then «جاهزية الفوترة»: every required item green, and `cart_api` /
      `cart_methods` green (`cart_methods` lists `card, pay_at_fawry, wallet, myfawry`);
   2. no open invoice with a live Pay-at-Fawry reference (the switch names the count and refuses);
   3. Settings › الفوترة › «طريقة دفع المراكز» → «التبديل إلى الدفع عبر سلة Odoo» → «تفعيل الدفع عبر السلة». Expect
      «تم تفعيل الدفع عبر سلة Odoo.», the audit row `billing.mode_switch` and the voided open invoices (`mode_switch`) in
      its summary. Every center's checkout now leads to the cart («الاستمرار إلى الدفع»); in production every billable
      center at once (`testTenantIds` limits only `ODOO_ENV=test`).
5. **QA payments — one per method, real money, small amounts** (plan §G.6: the amount, the internal center and the
   payer agreed with the owner beforehand; a founding center is never billed): for each of card (a card added on
   Fawry's plugin page, then paid by its token through 3DS), a second payment with the same saved card, Pay at Fawry
   (pay the reference at an outlet or in the bank's app), wallet R2P, wallet QR and myFawry — the result page says paid
   within a minute, the console's order shows `paid` with its mirror invoice
   and payment, the subscription is extended once, no `billing_reconcile` / `billing_amount_mismatch` /
   `billing_overpaid` alert. The API log carries no card data: `ssh root@162.243.84.124 'journalctl -u ecms-api --since "-2h" -o cat | sed -E "s/\"timestamp\":[0-9]{13}//" | grep -cE "[0-9]{13,19}"'`
   → 0 (every JSON log line carries a 13-digit epoch-ms `"timestamp"`, which the `sed` drops: on 2026-10-20 after
   the deploy, 858 hits without it, all timestamps, and 0 with it; review any hit by hand, since an order number is not a card).
6. **The accountant's check** (Odoo, production company): each QA invoice in «اشتراكات ECMS» with VAT 14 % included on
   tax 33, dated the payment day (Cairo), reconciled with its payment on the Fawry journal; the Fawry settlement report
   matches the payments (amount, reference); refunds of the QA payments by credit note + Fawry refund if agreed. The
   next morning: the nightly reconciliation clean (الفواتير › «المطابقة مع Odoo»: no order finding).
7. **Rollback** (any time after step 4): Settings › الفوترة › «طريقة دفع المراكز» → «العودة إلى الدفع بالفاتورة»
   (refused while an attempt is live — wait, or force «إلغاء العمليات والعودة إلى الفاتورة»: Odoo cancels at Fawry
   first, a payment that raced the cancel is still applied once).
   Wait until every live order's `cancel_order` op is `done` (the console's orders list: no `awaiting_payment` /
   `pending`), **then** — only if the code itself must go — `bash scripts/deploy.sh --rollback` (0012 is expand-only and
   stays). Never roll the code back while orders are live: the older release cannot see them (their money would wait
   for a human). The Odoo addon stays installed (uninstall only after the switch back, `AI_MODULE.md` step 8).
   `aboelella`'s trial ends 2026-11-02: if cart payments are not live before its grace ends, extend its trial from the
   console (the invoice flow is the fallback).

### 2.9 Phase 8 R1: the «ECMS Pro» server and web parts, all OFF (the mobile app paused by the owner, 2026-10-22)

Contracts: `docs/CONTRACTS.md` «Phase 8 — step 0» and «Phase 8 — integration»; plan `docs/PHASE8-APPS-PLAN.md` §9 R1.
The code ships inert and stays so: the mobile app (`p8-mobile`) is not part of this release, the desktop 0.2.0 code is
merged but not published (the download links off, no `latest.json`, no updater key; §20 since D1), and the platform
setting `apps` is left absent (= no center listed, push off, no directory).
1. **Code:** `bash scripts/deploy.sh` (the backup first, as always) — tenant migration **0018** on every center and
   platform **0016** (expand-only, idempotent; one NOWAIT preamble retried 60 s takes users / students and
   user_sessions / portal_identities / portal_auth_attempts briefly; rehearsed on a copy of production's state: every
   row count unchanged, a rerun a no-op, the previous release clean on the migrated DBs). **The env is unchanged:** every
   Phase 8 key is optional and stays unset in production — `MOBILE_DEV_ORIGINS` (refused in production anyway),
   `FCM_API_BASE`, `GOOGLE_TOKEN_URL`, `APP_REVIEW_TENANT` / `_PHONE` / `_CODE`; Caddy's `ECMS_APP_LINKS_DIR` too.
   Nothing changes for anyone: every `@MobileApi` route answers 404 `mobile_disabled`; the boot carries neither `app`
   nor `primaryHost`; CORS allows no new origin; the staff and console menus are the ones before Phase 8; «أجهزتي» and a
   user's «الأجهزة» list the browser sessions only; the console's «الإعدادات» gains the «التطبيقات» section — **leave
   it untouched** (saving it writes the `apps` row; a listed center would open the app's API).
2. **Caddy (inert; with R1 or later):** `deploy-caddy.sh --dry-run` shows `common.caddy`'s app-links route (never
   matches while `ECMS_APP_LINKS_DIR` is unset) and `files.caddy`'s `/downloads/latest.json` (204 while none is
   published), then for real.
3. **Probes:** on demo — `OPTIONS /api/boot` with `Origin: capacitor://localhost` → no `Access-Control-*` header at all
   (Deviation 6: CORS opens only for a listed center); `POST /api/auth/mobile/login` → 404 `mobile_disabled`;
   `POST /api/auth/refresh` with that Origin → 403 `bad_origin`; `GET /api/public/app/version` → 200 `"status":"ok"`;
   the marketing host's `POST /api/public/app/find-center/start` → 404 `mobile_disabled`; desktop 0.1.0 still opens a
   center (the boot parses); the production web smoke (demo: 0 console errors, a correct screenshot, «أجهزتي» on
   /settings/me).
4. **Content:** the seed carries the help article «جهاز لوحي للحضور الذاتي بتطبيق المحمول» (`help/kiosk-tablet`: «نزّل
   تطبيق ECMS Pro من Google Play أو App Store») and the privacy policy's «١١. تطبيقات ECMS Pro» — both describe an app
   that is not offered. Since R5 (`r5-publish`) they are gated (§14.2): a sync holds them (`held (app not offered)`, the
   policy without §11) until `apps.mobile` lists a center or `--include-app-content`. A release BEFORE R5 has no gate:
   never `cms-sync --apply` its posts or pages.
5. **Ways back:** the code rollback (§5) — the previous release ignores 0018 / 0016's objects; the `apps` row stays
   absent.

## 3. Release markers (`VERSION`)

`scripts/release.sh` writes `.deploy/VERSION`:

```text
<commit>
markers=admin-base-capable center-sites console-host
```

Line 1 is the commit; `markers=` lists capabilities later tooling may rely on. A marker is never dropped: every later
release keeps all of them. ecms-site needs no marker: `scripts/deploy.sh` looks for `api/dist/site/main.js` in the
release itself. Check what is live:

```bash
ssh root@162.243.84.124 "grep -Eq '^markers=(.* )?admin-base-capable( |$)' /srv/ecms/current/VERSION && echo yes || echo no"
ssh root@162.243.84.124 "grep -Eq '^markers=(.* )?center-sites( |$)' /srv/ecms/current/VERSION && echo yes || echo no"
ssh root@162.243.84.124 "grep -Eq '^markers=(.* )?console-host( |$)' /srv/ecms/current/VERSION && echo yes || echo no"
```

`admin-base-capable`: the web app runs under `/admin` as well as at the root (APP_BASE_HREF factory,
`apps/web/src/app/core/context/app-base.ts`). Caddy may 308 the legacy console paths to `/admin` only while the live
release has it, and from then on no rollback may go below it (§5).

`center-sites` (Phase 3): ecms-site renders the centers' websites (the center renderer: `scripts/release.sh` stamps it
when the build has `api/dist/site-kit/blocks/center/`). Caddy's center-site state (§4.7) may go live only while the
live release has it, and from then on no rollback may go below it (§5): an older release would turn every published
site back into the SPA's sign-in page and lose the inquiry form.

`console-host` (Phase 7): the API can serve the console on its own host (`CONSOLE_HOST`; `scripts/release.sh` stamps it
when the build has `api/dist/core/tenancy/console-host.js` reading it). A Caddy set with the console's block
(`platform_console`, §4.8) may go live only while the live release has it, and from then on no rollback may go below it
(§5): an older API answers `admin.ecms.tadreb.live` as an unknown center, and the marketing host's `/admin` 308s there.

**The SRI-pinned site bundles (Phase 7, P7-Q).** On the marketing pages `site.js` carries an `integrity` and
`site-tags.js` is injected with one, so the URL ecms-site links must always answer exactly those bytes. A `?v=<sha8>`
link cannot promise it (Caddy serves whatever `current/web/site.js` holds, and between `deploy.sh`'s switch and
ecms-site's restart the old process still links the old hash: the browser would block site.js, and keep the wrong bytes
a year under that immutable URL). So the web build also holds both under their content's address — `site-<sha8>.js`,
`site-tags-<sha8>.js` (`scripts/site-bundles.mjs`: apps/web's postbuild, and release.sh on `.deploy/web`) —, ecms-site
links those when they are there (`apps/api/src/site/assets.ts`), and `deploy.sh` copies the live release's pair into the
next release's `web/` BEFORE the switch (`carry_bundles`; a rollback carries the newer pair back the same way). Caddy
serves an address only when the file is there (immutable); a missing one is never cached.

## 4. Caddy: `scripts/deploy-caddy.sh`

```bash
bash scripts/deploy-caddy.sh --dry-run   # upload, caddy validate on the VPS, the pre-flight, diff against the live set; nothing else
bash scripts/deploy-caddy.sh             # validate → pre-flight → back up → swap → reload → probe → auto-restore on any failure
bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>   # put a backup on the VPS back, the same way (§5)
```

Env: `DEPLOY_HOST` (default `root@162.243.84.124`), `PLATFORM_HOST` (`ecms.tadreb.live`), `PROBE_CENTER`
(`demo.ecms.tadreb.live`: any live center), `SITE_UPSTREAM` (`127.0.0.1:3001`, ecms-site), `RELEASE_DIR`
(`/srv/ecms/current`), `CADDY_ENV_FILE` (`/etc/caddy/caddy.env`, §4.4).

What it does:
1. uploads `deploy/Caddyfile` and the snippet directory `deploy/caddy/` together into `/etc/caddy/ship-<ts>/` (with
   `--rollback`, copies that backup and its `caddy.bak-<ts>/` there instead) and runs `caddy validate` on that set as
   the `caddy` user (imports resolve next to the file, so the candidate is checked with its own snippets);
2. **pre-flight**, before anything changes (refused = the upload is deleted, exit 1): a set with the console's `/admin`
   308s needs the live release's `VERSION` to carry `admin-base-capable` (§3); a set that routes the platform to
   ecms-site needs ecms-site to answer `Host: ecms.tadreb.live` `/` with 200 HTML and `X-ECMS-Renderer: site` at
   `SITE_UPSTREAM`, and its route must dial that address; a set that routes the centers' sites to ecms-site
   (`center_site`, §4.7) needs the live release to carry `center-sites` (§3) and ecms-site to answer `Host:
   <PROBE_CENTER>` `/` with 200 HTML and `X-ECMS-Renderer: site` — when that center has no published site, the live
   release's `web/index.html` byte for byte (an ecms-site left on an older release would hand out an index.html whose
   chunks are gone) —, its route dialing `SITE_UPSTREAM` too; a set with wildcard TLS needs `CF_API_TOKEN` in Caddy's
   env file (§4.4). The script reads what a set routes from `caddy adapt` (its effective JSON), not from the files'
   text;
3. copies the live set to `/etc/caddy/Caddyfile.bak-<ts>` (+ `caddy.bak-<ts>/` when there is one; if a copy fails,
   nothing changes), moves the new set in, `systemctl reload caddy`;
4. probes the live Caddy directly (`curl --resolve <host>:443:127.0.0.1`, no DNS or Cloudflare in the way).
   Health probes, always: platform `/` (in the M1.0 state: `X-ECMS-Renderer: site` and HTML, plus `/site.css` a
   stylesheet) and `/admin/login` (the SPA), `/api/public/health` on both hosts, center `/`, `/admin/login` and `/login`
   (SPA; `/login` with `X-Frame-Options: DENY`), center `/r/x` and `/s/x` (`X-Robots-Tag: noindex`), the SPA's
   `main-<hash>.js` → `Cache-Control: … immutable`; in the M1.0 state `/m/tenant?q=1` → 308 `/admin/m/tenant?q=1` and
   `/downloads` → the SPA; in the center-site state a center's `/` is ecms-site's (`X-ECMS-Renderer: site`, HTML: its
   published home, or the live `index.html` byte for byte) instead of Caddy's SPA. Feature probes, only when the shipped
   set has the rule (so an older Caddyfile ships, or rolls back, too): `GET` and `POST /__site/purge` → 404 on both
   hosts (and `/__site/health/..` sent as is, `curl --path-as-is`), `/robots.txt` (`Disallow: /` on centers, and on the
   platform before M1.0; ecms-site's after, and on centers in the center-site state), `/files/` misses and non-images →
   404 (never the SPA), `/__preview/x` → the API with `noindex` (on a center too, whenever the set routes it there:
   the center-site state, or a `(center)` snippet importing the preview — Phase 3, both states),
   `www.ecms.tadreb.live` → 308 (a warning only: its certificate comes in the background);
5. any failure (swap, reload or a probe) → the backup goes back and Caddy reloads; exit 1.

Everything after the upload runs on the VPS as one script that bash reads whole before running it and that ignores
SIGHUP and SIGPIPE: if the SSH connection drops halfway (the local side then exits 255), it still runs to the end,
probes and restore included. From the backup on, its output also goes to `/etc/caddy/deploy-caddy-<ts>.log`: after a
dropped connection, read the newest one (`ls -t /etc/caddy/deploy-caddy-*.log | head -1`) to see how it ended.

Manual rollback, if the script itself cannot run (on the VPS): `ls -t /etc/caddy/Caddyfile.bak-* | head -3`, then
`cp -p /etc/caddy/Caddyfile.bak-<ts> /etc/caddy/Caddyfile`, `rm -rf /etc/caddy/caddy` and, if `caddy.bak-<ts>/` exists,
`cp -a /etc/caddy/caddy.bak-<ts> /etc/caddy/caddy`; then `systemctl reload caddy`.

### 4.1 Files and snippets

`deploy/Caddyfile` holds only what is production's: the global options, the host blocks, TLS, the upstream addresses
and directories, the access log, and the switches (the platform's state on its block, §4.2 and §4.8; the centers' in
`(centers)`, §4.7). The rules are snippet files in `deploy/caddy/`, shared with the local front door
(§4.6) so both run the same rules; on the VPS they live in `/etc/caddy/caddy/`.

| File | Snippets | Used by |
|---|---|---|
| `common.caddy` | `(site_internal)` — `/__site/*` → 404, and any path with a `__site` segment as sent (`/__site/..` and the like, which Caddy's matchers clean to `/` but the proxy forwards as sent), the first import of every host block; `(common)` — compression (not the SSE stream), `/r/*` `/s/*` (and under `/admin`) noindex + no access log, nor any request whose `Referer` is such a page (docs/QA.md Q1-B2), HSTS, nosniff, the `?` defaults (`X-Frame-Options DENY`, `Referrer-Policy`, the SPA's CSP — a pair since Phase 5: `@spaCspPlain` while `ECMS_MEDIA_ORIGIN` is unset, byte for byte the policy before, `@spaCspMedia` with the media CDN's origin in `img-src`, §12.4), each its own directive; `(learn_csp)` — Phase 9: the SPA's learning CSP, six `?` defaults that apply only while `ECMS_LEARNING=on` (§15.3) | `(common)` every host; `(learn_csp)` center hosts only, inside `(center_spa)` and the site route |
| `api.caddy` | `(api)` — `/api/*` (12 MB bodies; Phase 9: the local learning store's `/api/public/learn-files/*` PUTs up to 50 MB, §15.2; Phase 11: the console's `POST /api/platform/cms/media/video` up to 26 MB, for `MEDIA_LIMITS.video` 24 MiB / 240 s) and the unbuffered SSE stream; `(preview)` — `/__preview/*` → the API, noindex, no access log; `/media/*` fonts with `Access-Control-Allow-Origin: *` (the sandboxed preview frame) | `api` every host; `preview` the platform and the centers (both center states: the builder's preview and share links work before the switch) |
| `files.caddy` | `(files)` — `/files/*` from `FILES_DIR`: PNG / JPEG / WebP names only, immutable, `default-src 'none'; sandbox`, any miss a plain uncached 404 — except a stored media name (`p/…`, `t<id>/…`, Phase 9 `t<id>/lrn/…`, the API's patterns), which imports `(files_miss)`: defined by the importing file (deploy/Caddyfile: a 302 to `ECMS_MEDIA_CDN` cached a day, else the 404; the door: its fake CDN), §12.4. Phase 9b: the API's own learning SVGs (`t<id>/lrn/<aa>/<sha>.svg`) as `image/svg+xml` with the sandbox CSP + nosniff; one missing from disk with an https `ECMS_MEDIA_CDN` (the media on Spaces) is PROXIED from the CDN with those headers forced (`(lrn_svg_cdn)`: never a 302 — security review #11; the CDN's certificate verified, no cookie sent, a refusal the 404); `(downloads)` — `/downloads/*` as before | every host |
| `spa.caddy` | `(spa)` — the SPA answers every path left (Release 0); `(spa_paths)` — `SPA_ROOT_PATHS` → `index.html`; `(assets)` — a file of the build (`@asset { file … ; not path */ /index.html }`), immutable when hashed or `?v=`; `(site_bundles)` — `/center.css?v=…` and `/site.js?v=…` immutable (the center sites' own bundles); `(robots_disallow)` | see the host snippets |
| `platform.caddy` | `(platform_spa)` — Release 0's platform; `(platform_site)` — M1.0 (§4.2); Phase 7 (§4.8): `(platform_console)` — the console's own host, `(platform_marketing)` — the platform host once the console moved (7 arguments: the console's origin last) | the platform host; `admin.ecms.tadreb.live` |
| `center.caddy` | `(center)` — Release 0's center, plus `/files/*` and `/__preview/*` → the API; `(center_site)` — Phase 3: the same plus `SITE_PATHS` (Phase 9: `/learn`, `/learn/*` too) → ecms-site with the fail-open to the SPA's `index.html` (§4.7); `(center_spa)` — Phase 9: `(spa)` inside a catch-all handle of its own whose first rules are `(learn_csp)` (§15.3) | `(centers)` in deploy/Caddyfile: `https://` (centers, custom domains) and the wildcard block |
| `wildcard-tls.caddy` | the `*.ecms.tadreb.live` block with DNS-01 (§4.4) | not imported (off) |
| `static/site-fallback.html` | the page Caddy answers (503) when ecms-site does not | `platform_site` |

**Caddy's environment (Phase 5):** `ECMS_MEDIA_ORIGIN` and `ECMS_MEDIA_CDN` (both `https://<the media CDN host>`,
written by `scripts/ops/media-setup.sh` to `/etc/caddy/caddy.env`, which the systemd drop-in `ecms-media.conf` makes the
unit load) are pasted into the Caddyfile when Caddy reads it — at a start, and at a `reload` (`deploy-caddy.sh`'s
`systemctl reload caddy` runs the unit's `caddy reload`, which reads the file with them). Unset or empty, every answer
is the one before Phase 5. Only a bare https origin is ever written there (a quote would change the configuration);
`deploy/local-caddy/run.sh` refuses anything else. **Phase 9:** `ECMS_LEARNING` (`on`: the centers' learning CSP) and, with the
bucket, `ECMS_LEARN_S3_ORIGIN` and `ECMS_LEARN_CDN_ORIGIN` (its endpoint and CDN, §15.2) in the same file, the same way;
the two origins both or neither (§15.3).

Every host snippet takes the same six arguments, in this order: the API, ecms-site, the SPA build, `FILES_DIR`, the
desktop installers, the static pages. `deploy/Caddyfile` passes production's through `(prod)`
(`127.0.0.1:3000 127.0.0.1:3001 /srv/ecms/current/web /var/lib/ecms/files /srv/ecms/downloads /etc/caddy/caddy/static`);
no snippet holds a production value (a test checks it). The path lists in the snippets are `@ecms/shared`
`site/paths.ts` (`SPA_ROOT_PATHS`, `LEGACY_CONSOLE_PATHS`, `SITE_PATHS`); `scripts/test/caddy.spec.ts` and
`caddy-center-site.spec.ts` keep them equal and check that the SPA's routes and the files of its build never overlap
the site paths.

**Center hosts answer exactly as in Release 0, `/files/*` and the builder's `/__preview/*` (with the fonts' CORS header)
aside** (the switch off, `center`), and the platform before M1.0 only gains `/files/*`, `/__preview/*` and the fonts'
CORS header: the spec compares the adapted routes with the
file Release 0 shipped (`scripts/test/fixtures/Caddyfile.release0`), apart from the rules that change no answer
(`/__site/*` → 404 first, and the `log_skip` of requests whose `Referer` is a token page, Q1-B2). With the switch on
(`center_site`, §4.7 — what production runs since 2026-10-11; the specs build both states from the committed file,
whatever word it ships) a center gains exactly the site route (`SITE_PATHS`, robots.txt and sitemap.xml included) and
the versioned site bundles; `caddy-center-site.spec.ts` compares that too.

### 4.2 The M1.0 switch (the platform's root → ecms-site)

One word on the platform block of `deploy/Caddyfile` selects the state:

```text
ecms.tadreb.live {
	import site_internal
	import prod platform_spa      # Release 0: the SPA answers every page (code with ecms-site may already be live)
	import access_log
}
```

`platform_site` (M1.0 and later): `/api/*`, `/files/*`, `/__preview/*`, `/downloads/*` as before; the console's old
paths (`/login /m/* /centers/* /settings/* /notifications* /attendance* /reminders* /lms /lms/*`) → 308 `/admin{uri}` (the
query kept); `/admin*`, `/signup*`, `/subscription`, `/download` and the exact `/downloads` → the SPA's `index.html`;
a file of the build → `file_server`; **everything else, `/` included, → ecms-site** (`lb_try_duration 2s`; when Caddy
itself gets no answer — 502 / 503 / 504 it raised — the static page `site-fallback.html`, 503, `Retry-After: 30`; an
error ecms-site answers itself passes through). The platform's `robots.txt` is then ecms-site's; centers keep
`Disallow: /`.

The code always ships first, the switch after it, in its own `deploy-caddy.sh` run:
1. The live release is `admin-base-capable` (§3) and has `api/dist/site/main.js`; the ecms-site unit is installed and
   healthy (§12.2); `/admin/login` works on the platform (Release 0).
2. ecms-site serves the platform: `bash scripts/deploy.sh` with `SITE_SERVES=1` checks
   `curl -H 'Host: ecms.tadreb.live' 127.0.0.1:3001/` → 200 HTML even before Caddy routes to it (or by hand:
   `ssh root@162.243.84.124 "curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' -H 'Host: ecms.tadreb.live' http://127.0.0.1:3001/"`).
   The p1-0 skeleton answers 503: the switch waits for S1's renderer and the published home page.
3. In a commit: `import prod platform_spa` → `import prod platform_site`; `npx vitest run scripts/test/caddy.spec.ts`.
4. `bash scripts/deploy-caddy.sh --dry-run` (the pre-flight runs here too), read the diff, then
   `bash scripts/deploy-caddy.sh`. Note the backup name it prints (`Caddyfile.bak-<ts>`): it is the way back.
5. Check in a browser under the real CSP: `https://ecms.tadreb.live/` (the marketing home, 0 console errors),
   `/en`, `/admin/login`, an old bookmark such as `/m/tenant` (→ `/admin/m/tenant`), `/download`, a center's `/` and
   `/admin/login`. Add `https://ecms.tadreb.live/` to the uptime monitor (§9).

Back: `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (§5). From the switch on, `scripts/deploy.sh` checks
ecms-site's `/` on every deploy and refuses a rollback below `admin-base-capable` or to a release without ecms-site.

### 4.3 Spike 3: the VPS Caddy (2026-10-09, read-only)

`ssh root@162.243.84.124 'caddy version; caddy list-modules | head -80; systemctl cat caddy; ls -la /etc/caddy'`:
- `v2.11.7 h1:yj0Y4fYZGPkSvibBJ1sTWE33xC0fxztVyXEW5iIdUT4=`, the standard build (135 standard modules, no DNS provider)
  — the same version string as the pinned binary of §4.6, whose first 80 modules are identical. So every rule the
  snippets use runs in the specs on the very build production has: `log_skip` (the `vars` handler, ≥ 2.8),
  `handle_errors` with status codes, `not path */`, the `file` matcher with its own `root`, `vars` / `path_regexp` /
  `query` / `expression` (CEL) matchers, `lb_try_duration`, heredoc `respond`. Every Phase 1 snippet validates on it (`caddy.spec.ts`).
- Unit `/usr/lib/systemd/system/caddy.service`: `Type=notify`, `User=caddy`, `ExecStart=/usr/bin/caddy run --environ
  --config /etc/caddy/Caddyfile`, `ExecReload=… reload --config /etc/caddy/Caddyfile --force`, `ProtectSystem=full`,
  `PrivateTmp=true`, `AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE`; no drop-in, no environment file.
  **`--environ` prints Caddy's whole environment to the journal at start**: the wildcard drop-in (§4.4) replaces
  `ExecStart` without it before any token is added.
- `/etc/caddy`: `root:root 0755`, files `0644` (Caddyfile 4847 bytes, five `Caddyfile.bak-*`, `Caddyfile.dist`, one
  `deploy-caddy-*.log`); no `caddy/` directory yet. Caddy reads the set as `caddy` (`go=rX` after the upload).

### 4.4 Wildcard TLS for `*.ecms.tadreb.live` (off until the owner supplies the token)

Why: one certificate for every center's subdomain, so a new center's address works at once (instant signup, M1.3)
instead of waiting for its on-demand certificate. Custom domains keep on-demand TLS (the `https://` block, tls-ask).

Gates, all needed before the line `# import caddy/wildcard-tls.caddy` in `deploy/Caddyfile` is uncommented: the
Cloudflare build of Caddy installed, the token in Caddy's environment, Caddy restarted once with it.

1. **The binary** (on the developer machine; never compiled on the VPS). Caddy's download service builds v2.11.7 with
   the one plugin on request; it publishes no checksum, so the pin is the SHA-256 of the build verified here:

   ```bash
   mkdir -p .tmp/caddy-cf-dl && cd .tmp/caddy-cf-dl
   curl -fsSL -o caddy-cf 'https://caddyserver.com/api/download?os=linux&arch=amd64&p=github.com%2Fcaddy-dns%2Fcloudflare&version=v2.11.7'
   chmod +x caddy-cf && ./caddy-cf version            # v2.11.7 h1:yj0Y4fYZGPkSvibBJ1sTWE33xC0fxztVyXEW5iIdUT4=
   ./caddy-cf list-modules | grep -E '^dns\.providers\.|Non-standard'   # dns.providers.cloudflare / Non-standard modules: 1
   ./caddy-cf build-info | grep -E 'caddy-dns/cloudflare|libdns/cloudflare'   # v0.2.4 / v0.2.2
   sha256sum caddy-cf   # 22e29521abb1ce00c030192f3c6f9126ecd84c431a672872d04095c1b1c15aba (verified 2026-10-08, go1.26.4)
   ```

   A different hash means the service rebuilt it: repeat the checks (version, the one non-standard module, the
   plugin versions) and record the new hash here before using it. `npx vitest run scripts/test/caddy.spec.ts` with
   that binary in `.tmp/caddy-cf-bin/caddy` also runs the wildcard set through deploy-caddy.sh (refused without a
   token, the token never printed).
2. **The token** (the owner, in Cloudflare): an API token with `Zone → DNS → Edit` on the zone `tadreb.live` only. It is
   typed on the VPS, never pasted into a chat or a file in the repository:

   ```bash
   # on the VPS, as root (read -s: the token is not echoed)
   install -m 0640 -o root -g caddy /dev/null /etc/caddy/caddy.env
   read -rs -p 'CF_API_TOKEN: ' T && printf 'CF_API_TOKEN=%s\n' "$T" > /etc/caddy/caddy.env && unset T
   ```
3. **Install** (a quiet window; the old binary stays for the way back):

   ```bash
   scp .tmp/caddy-cf-dl/caddy-cf root@162.243.84.124:/usr/bin/caddy.cloudflare
   # a) prepare: nothing the running Caddy uses changes. caddy.standard is copied once only (a second run must not
   #    overwrite it with the Cloudflare build) and must have no DNS module
   ssh root@162.243.84.124 'set -e
     echo "22e29521abb1ce00c030192f3c6f9126ecd84c431a672872d04095c1b1c15aba  /usr/bin/caddy.cloudflare" | sha256sum -c -
     chmod 0755 /usr/bin/caddy.cloudflare
     [ -e /usr/bin/caddy.standard ] || cp -p /usr/bin/caddy /usr/bin/caddy.standard
     if /usr/bin/caddy.standard list-modules | grep -q "^dns\.providers\."; then echo "caddy.standard is not the standard build"; exit 1; fi
     sudo -u caddy /usr/bin/caddy.cloudflare validate --config /etc/caddy/Caddyfile --adapter caddyfile'
   # b) switch (every host restarts once); if Caddy does not come back, the standard binary and unit go back by themselves
   ssh root@162.243.84.124 'mkdir -p /etc/systemd/system/caddy.service.d &&
     printf "%s\n" "[Service]" "EnvironmentFile=-/etc/caddy/caddy.env" "ExecStart=" "ExecStart=/usr/bin/caddy run --config /etc/caddy/Caddyfile" \
       > /etc/systemd/system/caddy.service.d/cloudflare.conf &&
     cp -p /usr/bin/caddy.cloudflare /usr/bin/caddy.new && mv /usr/bin/caddy.new /usr/bin/caddy &&
     systemctl daemon-reload && systemctl restart caddy && sleep 2 && systemctl is-active caddy ||
     { echo "Caddy did not come back: the standard binary and unit go back"; cp -p /usr/bin/caddy.standard /usr/bin/caddy.new &&
       mv /usr/bin/caddy.new /usr/bin/caddy; rm -f /etc/systemd/system/caddy.service.d/cloudflare.conf; systemctl daemon-reload;
       systemctl restart caddy; systemctl is-active caddy; exit 1; }'
   ```

   The drop-in loads the token and drops `--environ` (§4.3). `-` = a missing env file is no error: a restart never
   fails on it (every host would go down); without the token only a set that imports the wildcard file fails, and
   `deploy-caddy.sh` refuses to ship that one. An environment change needs a restart (a reload keeps the old
   environment); a restart with the live configuration is safe. A package upgrade of `caddy` would put the
   standard binary back: hold it (`apt-mark hold caddy`) while the wildcard is on.
4. **Ship**: uncomment `import caddy/wildcard-tls.caddy` in a commit, `bash scripts/deploy-caddy.sh --dry-run`, then
   `bash scripts/deploy-caddy.sh`. The certificate is issued in the background (DNS-01 through Cloudflare); check
   `journalctl -u caddy --since -10min | grep -i 'certificate obtained'` and a center over HTTPS
   (`curl -sI https://demo.ecms.tadreb.live/ | head -1`), then the certificate's subject
   (`echo | openssl s_client -connect demo.ecms.tadreb.live:443 -servername demo.ecms.tadreb.live 2>/dev/null | openssl x509 -noout -subject`
   → `CN = *.ecms.tadreb.live`).

Back: `deploy-caddy.sh --rollback` to the file before (centers return to on-demand certificates, still valid); the
binary: `cp -p /usr/bin/caddy.standard /usr/bin/caddy.new && mv /usr/bin/caddy.new /usr/bin/caddy && rm
/etc/systemd/system/caddy.service.d/cloudflare.conf && systemctl daemon-reload && systemctl restart caddy` (only with a
set that does not import the wildcard file; a copy straight onto the running binary fails with "Text file busy").
Rotating the token: write the new one as in step 2, `systemctl restart caddy`.

### 4.5 Release 0's Caddy changes

What Release 0 changed (all kept by the split):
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

### 4.6 Local checks and the front door (:4400)

**The pinned Caddy binary**, the production version, never installed system-wide (the specs and the front door use it
from `.tmp/caddy-bin/caddy`, or `CADDY_BIN`):

```bash
mkdir -p .tmp/caddy-dl .tmp/caddy-bin && cd .tmp/caddy-dl
V=2.11.7
curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_checksums.txt
curl -fsSLO https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_linux_amd64.tar.gz
grep " caddy_${V}_linux_amd64.tar.gz$" caddy_${V}_checksums.txt | sha512sum -c -   # Caddy publishes SHA-512 sums
sha256sum caddy_${V}_linux_amd64.tar.gz   # 727b91701a392de6ebc5027509f548bf39979e5216340d0faed8fa5e69c84f8b
tar -xzf caddy_${V}_linux_amd64.tar.gz -C ../caddy-bin caddy
```

**Specs** (`npx vitest run scripts/test/{caddy,caddy-center-site,front-door,deploy}.spec.ts`):
- `caddy.spec.ts` — the static rules (hash pattern, `/__site` first in every block, the path lists equal `@ecms/shared`,
  no overlap with the SPA's routes or files, no production value in a snippet, the wildcard file off); the adapted
  routes against Release 0's file; the real configuration (rewritten for plain http on local ports) in front of an API
  and an ecms-site stand-in, probed host by host in both M1.0 states × both center states (each built from the
  committed file) and with both upstreams down; and deploy-caddy.sh rehearsed against that Caddy (its release carries
  `center-sites`, its ecms-site answers a center as production's does): dry run, good swap, failing probes restored,
  an invalid snippet, an older single-file Caddyfile, `--rollback`, the M1.0 and center-site pre-flight refusals and
  both switches, wildcard TLS without the module (and, with `.tmp/caddy-cf-bin/caddy`, without a token), a dropped
  connection, a script cut short.
- `caddy-center-site.spec.ts` — the centers' websites (§4.7): `SITE_PATHS` equal the `@centerSite` matcher, the switch
  is one word and ships `center_site` (both states are built from the committed file, whatever word it ships); on a
  real Caddy in front of the real ecms-site request handler (apps/api/src/site/server.ts): the routing
  table path by path for a slug host and a custom domain, a center without a site answering byte for byte as before
  with the switch on (also when its renderer throws), the fail-open (ecms-site down, hung, broken, reset, stopped under
  a running Caddy), the site's CSP and caching against the SPA's, the preview on center hosts, `/__site`, `/files/t<id>/`.
- `front-door.spec.ts` — `deploy/local-caddy/run.sh` against stand-ins (the contract checks of
  docs/SAAS-DESIGN.md §1.2), and with `FRONT_DOOR=http://127.0.0.1:4400` the same checks against a running front door.
- `deploy.spec.ts` — `scripts/deploy.sh` and `deploy/site-check.mjs` on a temp "VPS" (§5, §12.3).

**The front door**: production's rules on plain http in front of this worktree's API, ecms-site and a production
web build, so the production headers and CSP apply. The marketing e2e suites run there; the existing specs stay on the
dev server (:4300).

```bash
(cd apps/web && node ../../scripts/sync-taiga-icons.mjs && node ../../scripts/sync-learning-assets.mjs && npx ng build --configuration production)   # as release.sh: the Taiga icons, KaTeX's CSS and fonts (/media/katex), hashed chunks, site.css / site.js
bash scripts/dev-api-restart.sh                                    # the API on PORT of apps/api/.env
(cd apps/api && SITE_PORT=<site port> node --env-file=.env dist/site/main.js &)   # ecms-site
ECMS_SITE=127.0.0.1:<site port> deploy/local-caddy/run.sh --background
curl -sI -H 'Host: ecms.localhost' http://127.0.0.1:4400/ | grep -i x-ecms-renderer   # X-ECMS-Renderer: site
FRONT_DOOR=http://127.0.0.1:4400 npx vitest run scripts/test/front-door.spec.ts
deploy/local-caddy/run.sh --stop
```

The icon sync copies `@taiga-ui/icons` into `apps/web/public/assets/taiga-ui/icons` (`npm run build -w @ecms/web` runs
it as its `prebuild`); a bare `ng build` ships no icon, and every icon of the SPA is then a 404 at the door.
Hosts: `ecms.localhost:4400` (platform), `admin.ecms.localhost:4400` (the console's own host, Phase 7),
`www.ecms.localhost:4400`, `<slug>.ecms.localhost:4400` (any other host is a center, a custom domain too). The platform
runs the state `deploy/Caddyfile` ships (`ECMS_PLATFORM`: `platform_marketing` since Phase 7 — its console paths 308 to
`ECMS_CONSOLE_ORIGIN`, default `http://admin.ecms.localhost:<port>`; `platform_site` keeps the console under `/admin`);
`e2e/helpers/stack.sh` runs the API with `CONSOLE_HOST=admin.ecms.localhost` unless `E2E_CONSOLE_HOST=off`, and then
the door in `platform_site` — the suites read the same variable (`e2e/helpers/door.ts` `DOOR.consoleUrl`). `run.sh` reads `PORT`, `SITE_PORT` and `FILES_DIR` from `apps/api/.env` (nothing else),
refuses a dev build and an upstream that is not `host:port`, keeps Caddy's state and the access log in
`.tmp/front-door/`; `ECMS_PLATFORM=platform_spa` runs the platform's Release 0 state; the centers run the state
production ships (the word in `deploy/Caddyfile`'s `(centers)`, §4.7: `center_site` since 2026-10-11 — the door's own
default in its Caddyfile too), i.e. the centers' websites (Phase 3: `SITE_PATHS` → ecms-site, failing open to the SPA;
the Phase 3 suites run so, `e2e/helpers/stack.sh up` as it is), `ECMS_CENTER=center` the Release 0 state
(`ECMS_CENTER=center_site` picks the websites explicitly); `--validate`, `--print-env`, `--stop` (it waits until that
Caddy is gone).

### 4.7 The center-site switch (the centers' websites → ecms-site; Phase 3)

**ON in production since 2026-10-11 22:30**: `deploy-caddy.sh` after a clean dry run and pre-flight (step 4 below).
The backup that run printed,
**`/etc/caddy/Caddyfile.bak-20261011223054`, is the switch-off set**: the way back, Caddy first (§5), is
`bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-20261011223054`.

One word in the `(centers)` snippet of `deploy/Caddyfile` selects the centers' state; every center block imports it (the
`https://` block of `<slug>.ecms.tadreb.live` and the verified custom domains, and the wildcard block of §4.4 once it is
on), so one word switches them all, whichever certificate a center uses:

```text
(centers) {
	import prod center_site     # Phase 3: the centers' websites (committed; production since 2026-10-11 22:30)
}
```

`center` is Release 0's state (Caddy's SPA at every center's root, plus `/files/*` and `/__preview/*`): the switch off,
production's until 2026-10-11 and the way back.

`center_site` (Phase 3): **`SITE_PATHS`** (`@ecms/shared` site/paths.ts: `/`, `/en`, `/en/*`, `/about`, `/courses`,
`/courses/*`, `/teachers`, `/teachers/*`, `/schedule`, `/gallery`, `/results`, `/contact`, `/register`, `/news`,
`/news/*`, `/p/*`, `/robots.txt`, `/sitemap.xml` — exact paths, never a prefix) → ecms-site; `/__preview/*` → the API
(the builder's preview frame runs on the center's own host; noindex, never logged — `center` routes it too, so the
builder's preview and share links work while the switch is off) and the fonts' CORS header for it;
`/center.css?v=…` and `/site.js?v=…` immutable; **everything else exactly as `center`**: `/admin*`, `/login`, `/m/*`,
`/pos`, `/kiosk`, `/r/*`, `/s/*`, `/print/*`, `/portal*`, `/subscription`, `/download*`, `/api/*`, `/files/*`,
`/downloads/*`, the build's files. ecms-site answers a center without a published site (unpublished, or
`site_settings.enabled` off) with the SPA's `index.html` bytes and robots `Disallow: /` — what Caddy answered before —
so **turning the switch on changes nothing for such a center, and is safe for all of them at once**
(`caddy-center-site.spec.ts` proves the bytes, the status and the caching and security headers equal, also when the
renderer throws). Site pages carry ecms-site's own CSP (`script-src 'self'`, a `frame-src` only on a page with a map or
video facade), Referrer-Policy, revalidation and weak ETag; Caddy's `?` defaults fill in only what a response lacks, so
the fallback answers get the SPA's CSP.

**Fail-open** (Caddy, `handle_errors` of `center_site`): when ecms-site cannot answer — down or restarting (no answer
within the 2 s retry: 502 / 503), hung (no headers within 5 s: 504; ecms-site itself gives up on a slow page after
3 s and falls back), or broken (any 5xx of its own but its 503 page) — a center's site path answers what it answered
before Phase 3: the SPA's `index.html` (200, the same file, `no-cache`, the SPA's headers) and robots `Disallow: /`;
never the platform's static fallback page. So staff and students never lose the app: at worst a center's `/` waits
2 s for it while ecms-site is down. ecms-site's deliberate answers pass through: its 404 page (a published site's
unknown page) and its 503 page for a locked or suspended center (HTML, `Retry-After`). An API error stays a plain 502.

The code always ships first, the switch after it, in its own `deploy-caddy.sh` run (§2.2) — how it was switched on
2026-10-11, and how to switch again after a rollback:
1. The live release carries `center-sites` (§3) and ecms-site is healthy (§12.3). Check it answers a center (on the VPS:
   `curl -s -o /tmp/c.html -w '%{http_code} %{content_type}\n' -H 'Host: demo.ecms.tadreb.live' http://127.0.0.1:3001/ && cmp /tmp/c.html /srv/ecms/current/web/index.html && echo same`
   → `200 text/html; charset=utf-8` and `same` while demo has no published site).
2. The desktop app opens `/admin` (§12.5).
3. In a commit: `import prod center` → `import prod center_site` in `(centers)`;
   `npx vitest run scripts/test/{caddy,caddy-center-site}.spec.ts`. The SAME commit adapts the door's links regression
   (a center's `/` is then ecms-site's fail-open answer — the SPA's bytes with `X-ECMS-Renderer: site` —, the other
   staff paths stay Caddy's), `e2e/links-regression.spec.ts`, the center loop:
   ```diff
   -    expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], `center ${path} is the SPA (Phase 1–2)`).toBeUndefined();
   +    if (path !== '/') expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], `center ${path} is Caddy's SPA`).toBeUndefined();
   +    expect(await res.text(), `center ${path} is the SPA`).toContain('<base href="/">');
   ```
   and the door suites pass with the front door in production's new state (`e2e/helpers/stack.sh up` follows the
   `(centers)` word; docs/QA.md).
4. `bash scripts/deploy-caddy.sh --dry-run` (the pre-flight runs here too: the marker, ecms-site's answer for
   `PROBE_CENTER`, byte for byte), read the diff — the `(centers)` line only —, then `bash scripts/deploy-caddy.sh`.
   Note the backup name it prints (`Caddyfile.bak-<ts>`): it is the way back.
5. Check in a browser under the real CSP: `https://demo.ecms.tadreb.live/` (unchanged: the SPA, 0 console errors; its
   response now carries `X-ECMS-Renderer: site`), `/admin/login`, `/login`, `/pos`, a receipt link `/r/<token>`, and a
   custom domain if a center has one; `curl -s https://demo.ecms.tadreb.live/robots.txt` → `Disallow: /`. Add a center's
   `/` to the uptime monitor (§9).

Back: `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (§5; the switch-off set of 2026-10-11 is
`Caddyfile.bak-20261011223054`): every center's root is Caddy's SPA again and every published site goes offline (its
visitors get the SPA's sign-in page; inquiries stop). Then record it in git: `import prod center` in `(centers)` and the
specs' pin of the committed word (`caddy-center-site.spec.ts`, «the committed word is …»); the specs derive both states
from the file whatever it ships, and the links regression of step 3 passes in both. From the switch on,
`scripts/deploy.sh` checks ecms-site's answer for a center on every deploy and refuses a rollback below `center-sites`.

### 4.8 The console switch: the console on `admin.ecms.tadreb.live` (Phase 7)

**Why:** the marketing origin `ecms.tadreb.live` will run consent-gated ad pixels (docs/PHASE7-PLAN.md §B). No script
there may ever reach a platform-owner session, so the console leaves that origin: it runs at the root of its own host,
`admin.ecms.tadreb.live` (the same build: an `admin-base-capable` release runs at `/` as under `/admin`). The refresh
cookie `__Host-ecms_rt` is host-only, so on the new host it is scoped to `admin.`; the old one on `ecms.` is cleared by
Caddy's 308s and made useless by `revoke-sessions`.

**What the code does** (`apps/api/src/core/tenancy/host.ts`, docs/CONTRACTS.md «Phase 7 — P7-A»): `CONSOLE_HOST` (in
`/etc/ecms/api.env`) is the console's surface — the console API, sign-in and the CMS preview answer there; with the
transition flag `CONSOLE_ALSO_ON_PLATFORM=true` the platform host serves them too (surface `both`, as before the move);
without the flag the platform host is the marketing surface (`site`): only the marketing endpoints, boot, the form
token and health answer there (the draft preview's one release for old share links ended with R3: P7-Q) — every other
route is a 404, and any platform request there is a 401 before a token is read. Unset `CONSOLE_HOST` = exactly the behaviour before Phase 7 (the code-level rollback).

**What Caddy does** (`deploy/caddy/platform.caddy`): `(platform_console)` on `admin.ecms.tadreb.live` — the API, the
preview, the media, the SPA at the root, `X-Robots-Tag: noindex, nofollow` and `Cross-Origin-Opener-Policy:
same-origin` on every answer, `/admin` and `/admin/*` 308 to the path without the prefix; marked `vars ecms_surface
console` for the deploy floors. `(platform_marketing)` on `ecms.tadreb.live` — the marketing site as before, plus:
the console's paths (`/admin`, `/admin/*` and the legacy ones, `CONSOLE_MOVED_PATHS`) 308 to
`https://admin.ecms.tadreb.live<path without /admin>` with `Set-Cookie: __Host-ecms_rt=; Max-Age=0; …`; only
`/api/public/*` and the exact `/api/boot` reach the API (any other `/api/*`, or a dot segment as sent, is Caddy's 404);
COOP `same-origin` on `/signup*`; a `Service-Worker: script` request is a 403; `/subscription` is no SPA path any more;
`/__preview/*` is Caddy's own 404 (noindex, never logged: from R3 the preview lives on the console's host only).

**The console switch** is the platform block's import line in `deploy/Caddyfile`:

```text
ecms.tadreb.live {
	import site_internal
	import prod_marketing          # Phase 7 (committed): the console on admin.ecms.tadreb.live only
	import access_log              # (R2.2 ships the same file with `import prod platform_site` here)
}
admin.ecms.tadreb.live {
	import site_internal
	import prod platform_console
	import access_log
}
```

**Floors and probes.** `deploy-caddy.sh` refuses a set with the console's block unless the live release carries
`console-host` and the API answers `curl -H 'Host: admin.ecms.tadreb.live' 127.0.0.1:3000/api/boot` with
`"surface":"console"`; it refuses the marketing state without the console's block. After the reload it probes
`admin./login` (the SPA, noindex; it waits up to 60 s for the new host's certificate), `admin./admin/m/tenant` → 308
`/m/tenant`, `admin./api/boot` (`surface: console`); in the marketing state `ecms./admin/login` → 308
`https://admin.ecms.tadreb.live/login` with the cookie cleared, `ecms./signup` (COOP), `POST ecms./api/auth/refresh`
→ 404, `ecms./api/platform/health` → 404, `ecms./api/boot` (allowlisted), `ecms./m/tenant` → the console,
`ecms./` → `X-ECMS-Renderer: site`. `scripts/deploy.sh`, while the live Caddy config carries
`"ecms_surface":"console"`, refuses any release below `console-host` and, after every switch, checks that the API boots
`admin.ecms.tadreb.live` as the console (else its automatic rollback).

#### The R2 runbook

Run from the workstation, in the repository at the commit that is live. `<ts>` = a timestamp the step prints. Before
starting: the owner is available (TOTP), the live release has `console-host` (§3) and answers the platform host as
before (`curl -s https://ecms.tadreb.live/api/boot | grep -o '"surface":"[a-z]*"'` → `"surface":"both"`). **The VPS
clock is Cairo time, not UTC** (`ssh root@162.243.84.124 date +%Z` → `EEST`, UTC+3, until Egypt's summer time ends on
the last Thursday of October; `EET`, UTC+2, after it): every `.bak-<ts>` name the steps print is Cairo local time.

**R2.1 — the API serves the console on both hosts.**
```bash
ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 5 --no-pager'
ssh root@162.243.84.124 'TS=$(date +%Y%m%d%H%M%S); cp -p /etc/ecms/api.env /etc/ecms/api.env.bak-$TS && echo "api.env.bak-$TS" &&
  printf "CONSOLE_HOST=admin.ecms.tadreb.live\nCONSOLE_ALSO_ON_PLATFORM=true\n" >> /etc/ecms/api.env &&
  systemctl restart ecms-api ecms-site && sleep 5 && systemctl is-active ecms-api ecms-site'
ssh root@162.243.84.124 "curl -s -H 'Host: admin.ecms.tadreb.live' http://127.0.0.1:3000/api/boot | grep -o '\"surface\":\"[a-z]*\"';
  curl -s -H 'Host: ecms.tadreb.live' http://127.0.0.1:3000/api/boot | grep -o '\"surface\":\"[a-z]*\"'"   # "console", then "both"
curl -fsS https://ecms.tadreb.live/api/public/health
```
Check in a browser: `https://ecms.tadreb.live/admin/login` still signs in (nothing visible changed).
*Back:* `ssh root@162.243.84.124 'cp -p /etc/ecms/api.env.bak-<ts> /etc/ecms/api.env && systemctl restart ecms-api ecms-site'`.

**R2.2 — Caddy adds the console's block (the console on both hosts).** The committed file with the platform line still
`platform_site`:
```bash
rm -rf .tmp/r2-step2 && mkdir -p .tmp/r2-step2 && cp -R deploy/caddy .tmp/r2-step2/caddy
sed 's/^\timport prod_marketing$/\timport prod platform_site/' deploy/Caddyfile > .tmp/r2-step2/Caddyfile
grep -cP '^\timport prod platform_site$' .tmp/r2-step2/Caddyfile       # 1
CADDYFILE=.tmp/r2-step2/Caddyfile bash scripts/deploy-caddy.sh --dry-run   # pre-flight: "the API boots admin.ecms.tadreb.live as the console"
CADDYFILE=.tmp/r2-step2/Caddyfile bash scripts/deploy-caddy.sh             # note "backup: /etc/caddy/Caddyfile.bak-<ts2>"
```
The diff: the admin block, `(prod_marketing)` (defined, unused) and `caddy/platform.caddy`'s two new snippets; nothing
else. Probes: `✓ console /login (SPA, noindex)`, `✓ console /admin/m/tenant → 308 /m/tenant`, `✓ console /api/boot
(surface console)`, and every probe of before (`✓ platform /admin/login (SPA)`). Record R2.2's time as an ISO instant
WITH its zone: `Caddyfile.bak-<ts2>` is Cairo local time, so let the VPS add its offset —
`ssh root@162.243.84.124 "date -d '<YYYY-MM-DD HH:MM:SS of ts2>' +%Y-%m-%dT%H:%M:%S%:z"` → e.g.
`2026-10-17T22:02:36+03:00` (`revoke-sessions` takes the offset; NOT `date -u -d …`, which reads the time as UTC).
R2.4 needs it; never append `Z` to the local time (that is 3 hours late in summer, and would revoke sessions begun on
the new host).
Check (the owner, in a browser): `https://admin.ecms.tadreb.live/` → `/login`, sign in with the password and the TOTP
code; the dashboard; «صفحات الموقع» → a page → the editor's preview; «مكتبة الوسائط» → an upload; «التحقق بخطوتين»;
0 console errors. `https://ecms.tadreb.live/admin/login` still works.
*Back:* `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts2>`.

**R2.3 — the marketing set** (`deploy/Caddyfile` as committed):
```bash
bash scripts/deploy-caddy.sh --dry-run    # the diff: the platform block's line → import prod_marketing (only)
bash scripts/deploy-caddy.sh              # note "backup: /etc/caddy/Caddyfile.bak-<ts3>"
curl -sI https://ecms.tadreb.live/admin/login | grep -iE '^(HTTP|location|set-cookie)'   # 308, https://admin.ecms.tadreb.live/login, __Host-ecms_rt=; Max-Age=0
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://ecms.tadreb.live/api/auth/refresh   # 404
curl -s -o /dev/null -w '%{http_code}\n' https://ecms.tadreb.live/api/platform/health        # 404
curl -sI https://ecms.tadreb.live/signup | grep -i cross-origin-opener-policy                # same-origin
curl -s -o /dev/null -w '%{http_code}\n' -H 'Service-Worker: script' https://ecms.tadreb.live/site.js   # 403
```
Probes: `✓ platform /admin/login → 308 https://admin.ecms.tadreb.live/login (cookie cleared)`, `✓ platform /signup
(SPA, COOP same-origin)`, `✓ platform POST /api/auth/refresh → 404`, `✓ platform /api/platform/health → 404`, `✓
platform /api/boot (the API: allowlisted)`, `✓ platform / (ecms-site)`. Check in a browser under the real CSP: the
marketing home, `/pricing`, `/signup` (its first step), `/download`, an old bookmark `/m/tenant` (→ the console), the
console on its host; 0 console errors. Then commit nothing: the file shipped is the committed one.
*Back:* `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts3>` (= R2.2's set: the console on both hosts again).

**R2.4 — the flag off; old sessions revoked.**
```bash
ssh root@162.243.84.124 'TS=$(date +%Y%m%d%H%M%S); cp -p /etc/ecms/api.env /etc/ecms/api.env.bak-$TS && echo "api.env.bak-$TS" &&
  sed -i "/^CONSOLE_ALSO_ON_PLATFORM=/d" /etc/ecms/api.env && systemctl restart ecms-api ecms-site && sleep 5 && systemctl is-active ecms-api ecms-site'
ssh root@162.243.84.124 "curl -s -H 'Host: ecms.tadreb.live' http://127.0.0.1:3000/api/boot | grep -o '\"surface\":\"[a-z]*\"'"   # "site"
ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/platform-admin.js revoke-sessions --before <R2.2 ISO with zone, e.g. 2026-10-17T19:02:36Z> --dry-run'
ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/platform-admin.js revoke-sessions --before <the same ISO>'
```
`revoke-sessions` revokes every console session family begun before that moment (its later successors included) and
audits it (`staff.sessions_revoked`); sessions begun on `admin.` after R2.2 stay. A session someone kept on `ecms.`
between R2.2 and R2.3 is left too, but is useless: its cookie was cleared by the 308s and no auth route answers there.
Check: the owner's console on `admin.` still works (a reload restores the session), `https://ecms.tadreb.live/` and
`/signup` load with 0 console errors, `/api/public/health` answers.
*Back:* `ssh root@162.243.84.124 'cp -p /etc/ecms/api.env.bak-<ts4> /etc/ecms/api.env && systemctl restart ecms-api ecms-site'`
(the flag back: the API answers the console on `ecms.` again — Caddy still keeps it away until R2.3 is rolled back).
Revoked sessions stay revoked: their owners sign in again.

**The whole way back** (Caddy first, then the env; never the env alone while a console set is live — the console would
be unreachable, and `scripts/deploy.sh` would refuse the next deploy's boot check):
`bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts2>` (the set before R2: the console under `ecms./admin`
again), then remove `CONSOLE_HOST` and `CONSOLE_ALSO_ON_PLATFORM` from `/etc/ecms/api.env` (backup first) and
`systemctl restart ecms-api ecms-site`. In git: the platform line back to `import prod platform_site` and the admin
block removed (the specs build every state from the committed file).

**Not reversible by a rollback:** the revoked sessions (sign in again) and the certificate Caddy obtained for
`admin.ecms.tadreb.live` (harmless).

**Done in production (2026-10-17, times on the VPS clock, EEST = UTC+3; release e7a8335).** R1 deployed inert at
18:31 (backup first). R2.1 at 22:02 (`api.env.bak-20261017220205`): `CONSOLE_HOST=admin.ecms.tadreb.live` and the
transition flag. R2.2 at 22:02:36 = **2026-10-17T19:02:36Z** (`Caddyfile.bak-20261017220236`): the admin block; Let's
Encrypt issued its certificate (valid to 2027-01-15); the owner, who had forgotten the password, was reset with
`platform-admin create --email …` (the TOTP kept), signed in on the admin host and checked the dashboard, the CMS
preview and the media. R2.3 at 22:07:52 (`Caddyfile.bak-20261017220752` = the way back to «the console on both
hosts»): the marketing set — `/admin*` 308 to the admin host with the cookie cleared, only `/api/public/*` and
`/api/boot` on `ecms.`, COOP on `/signup`, service workers 403. R2.4 at 22:10:55 (`api.env.bak-20261017221055`): the
flag removed, the boots answer `site` / `console`, `revoke-sessions --before 2026-10-17T19:02:36Z` revoked 0 sessions.
Browser: the home page, `/signup` and demo with 0 console errors. The whole way back from here is the paragraph above
(`Caddyfile.bak-20261017220236` restores the set before R2).

### 4.9 Cloudflare's proxy on `ecms.tadreb.live` (2026-10-24, owner-approved)

The marketing host only: the site and the signup the ads land on. Cloudflare's free certificate covers `tadreb.live`
and ONE level below it, so `*.ecms.tadreb.live` (the centers, `admin`) stays **DNS only** unless Advanced Certificate
Manager is bought. Proxying a center or the console without it is a certificate error on every one of them.

1. **Caddy first** (`scripts/deploy-caddy.sh`): the global `servers` block trusts `CF-Connecting-IP` only from
   Cloudflare's published ranges, and every hop to the API or ecms-site sends `{client_ip}` as the one `X-Forwarded-For`
   entry, which is the last entry the API and ecms-site read. Without it, every visitor of a proxied host looks like a few
   Cloudflare addresses, and the per-address limits (OTP, sign-in, search) block real signups.
   `scripts/test/caddy-client-ip.spec.ts` pins the list and the behaviour.
2. **Cloudflare dashboard → DNS:** only the two `ecms.tadreb.live` records (A and AAAA) → Proxied. `*.ecms.tadreb.live`
   (A and AAAA) stays DNS only. Cloudflare's «origin IP partially exposed» notice is expected: centers need it.
3. **Cloudflare settings for the zone:**
   - SSL/TLS: **Full (strict)**. Caddy keeps its own certificate.
   - Leave «Always Use HTTPS» **off**. Caddy redirects itself, and its HTTP-01 renewals need port 80 to reach it.
   - **Off:** Rocket Loader, Email Address Obfuscation, Web Analytics automatic setup (RUM), Bot Fight Mode. The first
     three inject scripts the strict CSP blocks; the last challenges webhooks and the API.
   - No «Cache Everything» rule. Cloudflare's defaults cache only static files; HTML and `/api/*` are never cached.
4. **Check:**
   - `curl -sI https://ecms.tadreb.live/` shows `server: cloudflare` and a `cf-ray`.
   - The Caddy access log's `client_ip` is a visitor's address, not a 172.64/104.16/2606:4700… one.
   - A test signup gets its OTP.
   - The site, signup and console show 0 console errors.
5. **Ranges change rarely:** compare https://www.cloudflare.com/ips-v4 and /ips-v6 with the Caddyfile and the spec, update
   both, then deploy-caddy.
6. **Rollback:** the orange cloud → grey. That takes effect at once; the Caddy change is harmless without the proxy.
7. **The HTML edge cache (SEO-A, the owner's decision 2026-10-29)** — after the SEO-A release is live (its pages say
   `s-maxage=60`: `curl -sI https://ecms.tadreb.live/pricing | grep -i cache-control` →
   `public, max-age=0, s-maxage=60, stale-while-revalidate=600`). ecms-site decides what may be kept (docs/SITE.md §12:
   only indexable pages that depend on nothing but the URL; never a page with campaign keys and a lead form, a noindex
   page, an error, the API); the rule only lets Cloudflare follow it:
   - Cloudflare dashboard → the `tadreb.live` zone → **Caching → Cache Rules → Create rule**. Name: `ecms HTML (origin TTL)`.
   - **When incoming requests match → Edit expression:**
     `(http.host eq "ecms.tadreb.live" and not starts_with(http.request.uri.path, "/api/") and not starts_with(http.request.uri.path, "/signup") and not starts_with(http.request.uri.path, "/admin"))`
   - **Then:** Cache eligibility **Eligible for cache**; Edge TTL **Use cache-control header if present, bypass cache
     if not**; Browser TTL **Respect origin TTL**; leave the cache key as it is (the query string stays part of it) and
     «Serve stale content while revalidating» on. **Deploy.**
   - **Check** (a minute after deploying it): `for i in 1 2; do curl -sI https://ecms.tadreb.live/pricing | grep -iE 'cf-cache-status|^age'; done`
     → the second says `cf-cache-status: HIT` (the first `MISS` or `EXPIRED`). `curl -sI 'https://ecms.tadreb.live/signin?find=1' | grep -i cf-cache-status`
     → never `HIT` (`DYNAMIC`, `EXPIRED` or `REVALIDATED`: noindex, revalidated every time);
     `curl -sI https://ecms.tadreb.live/api/public/health | grep -i cf-cache-status` → `DYNAMIC`;
     `curl -sI 'https://ecms.tadreb.live/demo?utm_source=x' | grep -iE 'cf-cache-status|cache-control'` → `no-store`, never `HIT`.
     A publish in `/admin/content` shows on the site within about a minute (one visitor may still get the old page
     while Cloudflare fetches the new one).
   - **An urgent fix that cannot wait a minute:** Caching → Configuration → **Custom Purge** → the page's URL (or Purge
     Everything). **Rollback:** disable the rule (at once; the pages' headers are harmless without it).
   - While there: turn off **Web Analytics** for the zone (still pending from step 3: it injects a script the CSP blocks).
8. **Search Console, Bing and IndexNow (SEO-A / SEO-E)** — the owner's steps, once:
   - **IndexNow key** (on the server, before or with the SEO-A deploy):
     `ssh root@162.243.84.124 'grep -q ^INDEXNOW_KEY= /etc/ecms/api.env || echo "INDEXNOW_KEY=$(openssl rand -hex 16)" >> /etc/ecms/api.env'`
     then `systemctl restart ecms-api ecms-site` (a deploy restarts both anyway). The key is public by design (it is
     served at `/<key>.txt`), never in git. Check: `K=$(ssh root@162.243.84.124 "sed -n 's/^INDEXNOW_KEY=//p' /etc/ecms/api.env")`;
     `curl -s https://ecms.tadreb.live/$K.txt` and `curl -s https://demo.ecms.tadreb.live/$K.txt` both print the key.
     The next publish (or `cms-sync --apply`, which prints `indexnow: N URL(s) announced`) announces its URLs; the API
     log shows `indexnow ping sent` (a `refused` line with 403 = the key file does not answer: check the curl above).
   - **Google Search Console:** search.google.com/search-console → Add property → **Domain** → `tadreb.live` → copy
     the `google-site-verification=…` TXT value → Cloudflare → DNS → Add record: Type **TXT**, Name **@**, Content the
     value, TTL Auto → back in Search Console **Verify**. It covers ecms.tadreb.live and every `*.ecms.tadreb.live`
     center site. Then Sitemaps → submit `https://ecms.tadreb.live/sitemap.xml`. (A center on its own domain adds its
     own property: the help article SEO-B writes.)
   - **Bing Webmaster Tools:** bing.com/webmasters → Sign in → **Import from Google Search Console** → choose
     `tadreb.live` → Import. IndexNow then needs nothing more: Bing → IndexNow shows the URLs the site announced.
   - **Social profiles:** the Facebook page is seeded (`cms-sync --apply` updates the `social` global: the footer's link and
     the home page's `Organization.sameAs`); add other profiles in `/admin/content` → «حسابات التواصل الاجتماعي».
   - **After 1–2 weeks:** Search Console → Pages: the indexed pages are the sitemap's (`/p/*`, the legal drafts, the
     app's pages and the token pages stay «Excluded by noindex» / «Blocked by robots.txt» on purpose).

## 5. Rollback order

**Caddy first, then code.** Caddy routes to what the code serves (the `/admin` 308s need an `admin-base-capable`
release; the ecms-site routes need ecms-site; the centers' site routes need a `center-sites` release), so the routes go
back before the code they depend on.
1. **Caddy:** `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (the backup the deploy you undo printed;
   `ssh root@162.243.84.124 'ls -t /etc/caddy/Caddyfile.bak-* | head -3'`). It validates, backs up, swaps, reloads and
   probes like a deploy, the backup's snippet directory with it; the probes of a rule the older set lacks are skipped.
   Rolling back the M1.0 switch removes the `/admin` 308s and the ecms-site routes: the platform is the SPA again.
   Rolling back the center-site switch (§4.7) sends every center's root back to Caddy's SPA: published sites go offline.
   Only if the script cannot run: the manual copy + reload of §4.
2. **Code:** `bash scripts/deploy.sh --rollback` (the release before the live one) or `--rollback <timestamp>` (one of
   `ssh root@162.243.84.124 'ls /srv/ecms/releases'`). It switches the symlink, restarts ecms-api and (when its unit is
   installed) ecms-site, health-checks both like a deploy — and goes back to where it was if they fail. Migrations are
   expand-only, so an older release runs on the migrated schema. Every way back (`--rollback`, the automatic rollback
   of a failed deploy, a failed migration that leaves the live release in place) first runs the target release's own
   `dist/cli/migrate.js --all`: it applies nothing on a database that is ahead of it and re-stamps
   `tenants.schema_version` with that release's newest migration — a release's jobs (monthly billing, the attendance
   sweep, LMS sync) take only the centers stamped with exactly theirs, so without it an older release would skip every
   center until the next deploy. A re-stamp that fails is a `! WARN` (run that migrate by hand) and never stops the
   way back. A deploy whose checks fail rolls back by itself, both
   processes, and removes the failed release; so does one whose migration fails (nothing switched). An upload goes to
   `releases/.upload-<ts>` and is renamed `releases/<ts>` only once complete, so an upload cut short is never a release
   (the next deploy clears it); a rollback target must hold `VERSION`, `api/dist/main.js` and `web/index.html`.
3. **Floors** (`scripts/deploy.sh` reads the live Caddy configuration from its admin API, else the adapted file; when
   it can read neither it assumes both are on). While the live configuration redirects the console's old paths to
   `/admin`, it refuses any release without the `admin-base-capable` marker (§3): that console would be redirected to
   `/admin`, which it cannot serve. While it routes the platform or the centers' sites to ecms-site, it refuses a
   release without `api/dist/site/main.js`, and any deploy while the ecms-site unit is not installed. While it routes
   the centers' sites to ecms-site (`center_site`, the `"ecms_upstream":"center"` mark of its config), it refuses a
   release without the `center-sites` marker (§3), and after every switch it checks ecms-site's answer for a center
   (`PROBE_CENTER`): 200 HTML, and when it is the SPA's fallback, that release's `web/index.html` byte for byte. The
   message says `roll Caddy back first`: step 1, then step 2 again. The automatic rollback of a failed deploy obeys the
   same floors (when the previous release is below one, the new one stays live: fix forward, or roll Caddy back first).
   ecms-site restarts right after the symlink switch, not after the API's health wait: until it restarts it hands out
   the previous release's `index.html` as the centers' fallback, whose chunks the new release no longer has (while it
   restarts, Caddy's fail-open serves the new release's own). While it carries the console's block (Phase 7,
   `"ecms_surface":"console"`), it refuses a release without `console-host` (§3), and after every switch it checks that
   the API boots `admin.ecms.tadreb.live` as the console (`PROBE_CONSOLE`; `CONSOLE_HOST` in api.env), else it rolls back.
4. **Features:** runtime switches without a deploy (`signup.mode`, `billing.enabled`, `enforcement`, …).
5. **Caddy binary** (wildcard TLS, §4.4): `/usr/bin/caddy.standard` is the old binary; roll the configuration back
   first (a set that imports the wildcard file does not run on the standard build).

By hand, only if `deploy.sh` cannot run: check the floors yourself
(`curl -s localhost:2019/config/ | grep -c 'admin{http.request.uri}'` on the VPS: 0 = no redirects;
`curl -s localhost:2019/config/ | grep -c '"ecms_upstream":"center"'`: 0 = the centers' sites are off;
`curl -s localhost:2019/config/ | grep -c '"ecms_surface":"console"'`: 0 = no console block (Phase 7); the release's
`VERSION` markers), then `ln -sfn /srv/ecms/releases/<ts> /srv/ecms/current && systemctl restart ecms-api` (and
`systemctl restart ecms-site` when it is installed), then `curl -fsS https://ecms.tadreb.live/api/public/health`.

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
| `files/current/` | `/var/lib/ecms/files` (`FILES_DIR`) mirrored, the whole tree: the platform's `p/` and every center's `t<id>/` | — |
| `files/changed/<YYYY-MM-DD>/` | files deleted or replaced on the box that night | newest 30 |
| `media/current/` | the media (Phase 5, `MEDIA_REMOTE=<remote>:<bucket>[/<prefix>]`: the bucket, or only its folder `MEDIA_S3_PREFIX`): `files/` (the public images) and `private/` (the inbox's files), mirrored | — |
| `media/changed/<YYYY-MM-DD>/` | objects deleted or replaced in the media that night | newest 30 |
| `learning/current/` | the learning files on the disk (Phase 9 without the learning bucket): `/var/lib/ecms/private-media/learning` (`<private media root>/learning`), mirrored without the uploads in progress | — |
| `learning/changed/<YYYY-MM-DD>/` | learning files deleted or replaced on the box that night | newest 30 |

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

The files mirror (`rclone sync`, recursive) deletes on the remote what the box no longer has (into
`files/changed/<day>/`, kept 30 nights): a center's deleted media item comes back from there for 30 nights. The local
dumps hold no file: the media are backed up off-site only, so without `OFFSITE_REMOTE` they have no copy. It never runs
from a `FILES_DIR` that holds no file (at any depth: one center's image is enough), nor (with `FILES_VOLUME=1`) from one that is not a mount point (a
volume mounted `nofail` that failed leaves an empty directory: WARN, exit 1). One night moves at most
`OFFSITE_MAX_DELETE` files (default 1000) out of `files/current`; more stops the sync (WARN, exit 1): check the box,
then run it once with a higher value if the deletions are real.

**The learning files on the disk (Phase 9, §15.2 «Without the bucket»):** while the learning bucket is not set up, the
API keeps the lesson PDFs (and P2's video sources) under `<private media root>/learning/` — `PRIVATE_MEDIA_DIR`, else
`DATA_DIR/private-media`, both read from `api.env` (which the unit loads): on the VPS
`/var/lib/ecms/private-media/learning`, `ecms:ecms`, directories `0700`, files `0600`, keys
`doc/t<id>/<mediaId>/<uuid>.pdf` and `src/t<id>/<mediaId>/<uuid>`. The same run mirrors that folder exactly like
`FILES_DIR`: `learning/current/`, the night's deletions and replacements in `learning/changed/<day>/` (newest
`OFFSITE_DAILY_KEEP`, 30), at most `OFFSITE_MAX_DELETE` deletions a night (more: WARN, exit 1, as for the files).
Uploads in progress stay out: a multipart upload's parts (`.mpu/<upload id>/`; an abandoned one is purged after 2 days)
and a PUT's temp file (`<name>.<hex>.tmp`). The lesson and question images are not there: they are public files under
`FILES_DIR` (`t<id>/lrn/…`), in `files/current/` with the rest. Its lines in `journalctl -u ecms-backup`:

| Line | Means | Exit |
|---|---|---|
| `offsite: learning: none (<folder> holds no file); skipped` | no folder, or no file in it, and no copy on the remote: the normal state (nothing uploaded yet, or the files live in the learning bucket) | 0 |
| `offsite ok learning` | mirrored | 0 |
| `offsite: learning: <folder> holds no file; learning skipped, learning/current keeps its copy (nothing deleted)` | the folder had files and lists none — normal when a center's last PDF was deleted and purged (R44, 7 days); otherwise the folder is gone or the API's `DATA_DIR` / `PRIVATE_MEDIA_DIR` changed: never followed, so the copy can never be emptied by a lost folder | 0 |
| `WARN: offsite: syncing <folder> failed (more than OFFSITE_MAX_DELETE=… deletions stop it)` | a mass delete, or rclone failed: nothing more deleted from the copy | 1 |
| `WARN: offsite: learning: <folder> is not an absolute path (DATA_DIR, PRIVATE_MEDIA_DIR); learning skipped` | `api.env` names a relative root | 1 |

After «holds no file» while a copy exists (not a failure; check it when unexpected): check the disk (`ls -la /var/lib/ecms/private-media/learning`, `grep -E
'^(DATA_DIR|PRIVATE_MEDIA_DIR)=' /etc/ecms/api.env`) and restore (below). If the files really are gone (every PDF
deleted, or the pilot moved to the learning bucket), move the copy once into that night's changes, where it ages out
with them: `rclone --config /etc/ecms/rclone.conf move ecms-offsite:learning/current ecms-offsite:learning/changed/<YYYY-MM-DD>`
— the next night says `learning: none`.

**Restoring the learning files** (as root; `copy`, never `sync`: it adds what the folder lacks and deletes nothing — a
key is written once and never rewritten, so a file already there has the same bytes; the database's rows name the
keys, so a restored center's dump and this copy line up):

```bash
install -d -o ecms -g ecms -m 0700 /var/lib/ecms/private-media /var/lib/ecms/private-media/learning
rclone --config /etc/ecms/rclone.conf copy ecms-offsite:learning/current /var/lib/ecms/private-media/learning
# one center only: copy ecms-offsite:learning/current/doc/t<id> /var/lib/ecms/private-media/learning/doc/t<id>
# a PDF deleted on a night: copyto ecms-offsite:learning/changed/<day>/doc/t<id>/<mediaId>/<uuid>.pdf /var/lib/ecms/private-media/learning/doc/t<id>/<mediaId>/<uuid>.pdf
chown -R ecms:ecms /var/lib/ecms/private-media/learning && chmod -R u=rwX,go= /var/lib/ecms/private-media/learning
```

`chmod u=rwX,go=` gives back the API's modes (directories `0700`, files `0600`; rclone writes `0755` / `0644` as root).
`scripts/test/learning-backup.spec.ts` runs that `copy` against a real crypt remote and compares the tree byte for byte.

**The media (Phase 5, §12.4):** with `MEDIA_REMOTE` in `/etc/ecms/backup.env` — the value `scripts/ops/media-setup.sh`
prints: `media:<bucket>` (the `[media]` s3 remote it writes into `rclone.conf`, with a media bucket's own limited key),
or, in the shared bucket, `spaces:<bucket>/ecms/media` (the backups' own remote reads the media's folder) or
`media:<bucket>/ecms/media` (another key of that bucket) — the same run mirrors the media into `media/current/` of the
encrypted remote, the night's deletions and replacements into `media/changed/<day>/` (30 nights), at most
`OFFSITE_MAX_DELETE` deletions a night. With a bucket of its own, the media key reads the bucket and only the backups'
key can write the encrypted copy, so a leaked or misused media key cannot destroy a backup; in the shared bucket the
API's key is the backups' (the risk the owner accepted, §12.4 «The shared bucket»). Media that list nothing are left
alone (the copy is kept); `MEDIA_REMOTE` without `OFFSITE_REMOTE`, not `<remote>:<bucket>[/<prefix>]` (a prefix ending
in `files` or `private` included: the folder is `MEDIA_S3_PREFIX`, which holds both), naming a remote that is not s3, or
a listing / sync that fails ends the run with exit 1. Restoring a public image: `rclone --config /etc/ecms/rclone.conf
copyto ecms-offsite:media/current/files/<rel> /var/lib/ecms/files/<rel>` (as `ecms`), then `media-migrate.js --copy`
puts it back public-read and immutable (§12.4).

**Never the backups into themselves (the shared bucket).** The crypt remote `ecms-offsite:` = `spaces:<bucket>/ecms`
encrypts every file *and directory* name (`filename_encryption = standard`, `directory_name_encryption = true`): what
lies directly under `<bucket>/ecms/` is `db`, `files`, `media` and `learning` (once a learning file is copied)
encrypted — 26 base32 characters each (`[0-9a-v]`, one AES block at least) — and the media's plain folder `ecms/media/`
beside them. A plain name of fewer than 22
characters can never be one of crypt's (base32 26+, base64 22+), so `media` never collides; through the crypt it is
«Skipping undecryptable dir name» and never one of the remote's own. Verified with rclone v1.68.2 on 2026-10-16 (the
pinned version of offsite-setup.sh), pinned by `scripts/test/media-backup.spec.ts` with a real rclone: two nights of
backups leave `ecms/media/` byte for byte as it was, and the mirror copies exactly its objects (with the night's
changes). The rules that keep it so: **no backup command ever names the crypt remote's root** (`ecms-offsite:` alone) —
every rclone call of `ecms-backup.sh` (dumps, files, learning, media, the prunes) and of `offsite-setup.sh` is below
`db/`, `files/`, `media/` or `learning/` (through the crypt, a listing, sync, delete or even a purge of the root skips
the names it cannot decrypt — verified: the plain folder survived a purge of the root, which destroyed every backup); and the media mirror
reads the media's folder only: when `MEDIA_REMOTE`'s bucket is the one
the crypt remote writes to (read from `rclone config show ecms-offsite`, its `remote =` line only), the bucket's root,
the crypt root `ecms` or a folder around it, and a crypt-shaped name below it (22+ characters) are refused (WARN, exit
1, nothing read). `offsite-setup.sh` rewrites `rclone.conf` whole (its `[spaces]` and `[ecms-offsite]`): after a run of
it, run `media-setup.sh` again (it writes `[media]` back when one is used, and the media's key into `api.env`).

### 6.3 Restoring one center (incident)

Restore into a new database next to the live one, check it, then decide with the owner; never `pg_restore --clean`
over a live center:

```bash
# on the VPS, as root; the connection settings the backup uses
export PGPASSFILE=/srv/ecms/.pgpass PGSSLMODE=verify-ca PGSSLROOTCERT=/etc/ecms/db-ca.pem
rclone --config /etc/ecms/rclone.conf copy ecms-offsite:db/daily/<day>/ecms_t_<slug>.dump /var/backups/ecms/restore/   # or the local copy
createdb -h 10.100.0.4 -U ecms_app ecms_t_<slug>_restore     # the DB server, §1.1
pg_restore --no-owner -h 10.100.0.4 -U ecms_app -d ecms_t_<slug>_restore /var/backups/ecms/restore/ecms_t_<slug>.dump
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
6. **Optional, if approved:** a 50 GB Volume at `/var/lib/ecms/files` (§12.4). `ecms-api.service` already has
   `ReadWritePaths=/var/lib/ecms`. Then `FILES_VOLUME=1` in `/etc/ecms/backup.env`, so the off-site mirror never follows
   an unmounted (empty) directory (§6.2).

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
and `https://demo.ecms.tadreb.live/admin/login` (design §8.5; this release serves it), and from the M1.0 switch on the
marketing home `https://ecms.tadreb.live/` (expect 200: the fallback page Caddy answers when ecms-site is down is a
503), and from the center-site switch on a center's `https://demo.ecms.tadreb.live/` (200 whatever happens to
ecms-site: the fail-open; check its `X-ECMS-Renderer: site` by hand, §12.5); the backup unit's failed state, and ecms-site restarting in a loop, show in `systemctl --failed` /
`systemctl status ecms-site`.

**Daily SEO check (owner, 2026-10-30):** `ecms-seo-daily.timer` runs `/usr/local/sbin/ecms-seo-daily.mjs` (repo: `scripts/seo/daily-check.mjs`, units `deploy/systemd/ecms-seo-daily.units.txt`) at 04:30 UTC as `ecms` with group `caddy`. It reads public pages and the access log only: every sitemap URL (200, self-canonical, indexable, one h1), internal links, hreflang alternates, images, robots.txt, and the last 24 h of 5xx, 404 and search-bot errors. Reports stay 90 days in `/var/lib/ecms/seo-daily/<day>.md` and `.json`; problems raise `seo_daily` on the console's «تحتاج متابعة» card (5xx from 30 a day: a deploy's restarts make about 15). Run now: `systemctl start ecms-seo-daily`; last result: `journalctl -u ecms-seo-daily -n 2`. Remove: `systemctl disable --now ecms-seo-daily.timer`. With `/etc/ecms/seo-google.json` (service account `ecms-seo@tadreb-live.iam.gserviceaccount.com`, Restricted on the Search Console domain property) and `/etc/ecms/seo-google.env` (`PSI_API_KEY=`), both 640 root:ecms, it also reports Search Console clicks, impressions, positions, page-2 queries, sitemap status, 30 URL inspections a day in rotation, and PageSpeed for four key pages; alerts when impressions halve (from 100 a week), a sitemap has errors, Google fails a page, or a mobile score falls under 70. A full run takes about 5 minutes. Security issues and manual actions, and backlinks, have no API here: check them in Search Console.

**Daily SEO review (owner, 2026-10-30):** `ecms-seo-review.timer` at 05:05 UTC runs `/root/ecms-seo-review/run.sh` (repo `scripts/seo/review/`, units `ecms-seo-review.units.txt`): one short Claude run under root's Max login, limited to reading the reports and writing `/var/lib/ecms/seo-daily/plan-<day>.md`, with no shell, no connectors and no site access. The session working on the repo carries out its «For Claude to do» items. Run now: `systemctl start ecms-seo-review`. Remove: `systemctl disable --now ecms-seo-review.timer`.

## 10. API environment (`/etc/ecms/api.env`)

`deploy/api.env.example` lists every key `apps/api/src/config/env.ts` reads (a test keeps it complete), with
placeholders. The file is `root:ecms 0640`; after a change, `systemctl restart ecms-api`.

| Key | Notes |
|---|---|
| `NODE_ENV`, `PORT`, `BIND`, `PLATFORM_HOST`, `TENANT_BASE_DOMAIN`, `PUBLIC_IP` | host and listener |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, `DB_SSL_CA`, `PLATFORM_DB`, `TENANT_DB_PREFIX`, `TENANT_POOL_MAX`, `TENANT_POOLS_MAX` | the DB server, §1.1 (`10.100.0.4`; role limit 120) |
| `JWT_SECRET` | 64 hex |
| `DATA_DIR`, `IMPORT_DIR` | `/var/lib/ecms`, `/var/lib/ecms/imports` |
| `ECMS_SECRET_KEY` | base64 of 32 bytes (`openssl rand -base64 32`); seals the centers' LMS secrets. Keep an offline copy. |
| `ECMS_SECRET_KEYS_OLD` | only during a rotation: the previous keys, comma-separated |
| `LMS_API_URL` | default `https://api.tadreb.live/lms/api/developer`; https in production |
| `LMS_OFF_GRACE_SEC`, `LMS_SWEEP_MS` | tests and e2e only: never set in production |
| `DEV_WEB_PORT` | development only |
| `ECMS_VERSION` | optional override of the version `/api/boot` reports |
| `FILES_DIR` | **set it**: `/var/lib/ecms/files` (uploaded media; the default lies inside each release, §12.4) |
| `SITE_PORT` | ecms-site's loopback port, default 3001 (Caddy's `(prod)` dials 127.0.0.1:3001: change both together) |
| `SITE_DATABASE_URL` | ecms-site's database (the role `ecms_site_ro`, §12.1); set = the site process is on, which makes `ECMS_SECRET_KEY` required. Set before the unit is installed (§12.2). |
| `WEB_DIST_DIR`, `SITE_CACHE_MB` | ecms-site: the web build it serves `index.html`, `site.css` and `site.js` from (default: the release's), its HTML cache (64 MB) |
| `ODOO_API_URL`, `ODOO_ENV`, `ECMS_INSTANCE_ID`, `OTP_DELIVERY`, `BILLING_KILL_SWITCH` | the Odoo channel (docs/ODOO-ECMS-API.md): unset / `off` until the live Odoo is ready; `OTP_DELIVERY=log` is refused in production |
| `MEDIA_STORAGE` | `local` (default: uploads under `FILES_DIR`, served by Caddy) or `spaces` (the media bucket behind its CDN; needs every `MEDIA_S3_*` and `MEDIA_CDN_BASE`). Flipped only by the §12.4 runbook |
| `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_PREFIX`, `MEDIA_S3_KEY`, `MEDIA_S3_SECRET`, `MEDIA_CDN_BASE` | the media bucket (`https://<region>.digitaloceanspaces.com`), the folder of it the media live in (`MEDIA_S3_PREFIX`, e.g. `ecms/media` in the backups' bucket; unset = the bucket's root), its key and its CDN (`https://<bucket>.<region>.cdn.digitaloceanspaces.com`, followed by `/<MEDIA_S3_PREFIX>` when one is set: checked at boot); written by `scripts/ops/media-setup.sh` (never by hand into a chat or a file in the repository); https in production. Set with `MEDIA_STORAGE=local` they change nothing |
| `PRIVATE_MEDIA_DIR` | the inbox's private files with local storage (default `DATA_DIR/private-media`; never inside `FILES_DIR`) |
| `LEARN_S3_ENDPOINT`, `LEARN_S3_REGION`, `LEARN_S3_BUCKET`, `LEARN_S3_KEY`, `LEARN_S3_SECRET`, `LEARN_CDN_BASE` | Phase 9 «التعلّم» (§15.2): the DEDICATED learning bucket (never `MEDIA_S3_BUCKET`: checked at boot), all five `LEARN_S3_*` or none, and its CDN (https, no path); the values `scripts/ops/learning-bucket.mjs` prints. Unset: nothing changes (learning ships OFF). `LEARN_WORKER_*`, `LEARN_APP_MIN_VERSION` are P2 / P3's (inert) |
| `CONSOLE_HOST` | Phase 7 (§4.8): `admin.ecms.tadreb.live` — the console's own host; unset = the console under the platform's `/admin` (the code-level rollback). Never `PLATFORM_HOST`; under `TENANT_BASE_DOMAIN` its label must be a reserved slug |
| `CONSOLE_ALSO_ON_PLATFORM` | Phase 7: the move's transition flag (R2.1–R2.3): the platform host serves the console API too; removed at R2.4 |
| `DEV_ALLOW_RESERVED_SLUGS` | development only (refused in production): reserved slugs the console may provision (the showcase's `alnour`) |

**Rotating `ECMS_SECRET_KEY`** (docs/LMS.md): new key in `ECMS_SECRET_KEY`, old one in `ECMS_SECRET_KEYS_OLD`, restart;
`node dist/cli/lms-reseal.js --all` and `lms-reseal --platform` (the Odoo keys, the analytics tokens and the staff's
two-step verification states); both with `--check` must report 0 on an old key; remove the old key,
restart. From Phase 1 the preview key, OTP pepper, IP-hash salt and site purge key derive from it (HKDF): a rotation
then also invalidates live preview links, open OTP challenges and the site key, and resets the hash-based rate limits.
Every "restart" is then `systemctl restart ecms-api ecms-site`: both read the key at start, and an ecms-site still on
the old one refuses every purge (403) until it restarts (published content then waits for its 15 s epoch poll).

## 11. Local Odoo for ECMS development

`odoo-server.conf` points its `addons_path` at `/mnt/D/odoo19/…`, which does not exist. `scripts/dev/odoo-ecms.sh` runs
`odoo-bin -c odoo/odoo-server.conf` with the corrected list on `--http-port=8017`, passing every other argument through.
The conf is never edited: `-s` / `--save` (Odoo would write the options into it) are refused, and so is port 8018, the
developer's interactive server. With `-d <db>` it also passes `--db-filter=^<db>$` (unless you give a filter): the
conf's own filter is `finance199`, so without it the HTTP requests of a test run on another database are served by
finance199 and write its rows.

```bash
scripts/dev/odoo-ecms.sh --print-addons-path
scripts/dev/odoo-ecms.sh -d finance199 -i mf_ecms_billing_api,mf_ecms_billing_otp,payment_demo --stop-after-init
scripts/dev/odoo-ecms.sh -d finance199 -u mf_ecms_billing_api --test-enable --test-tags=/mf_ecms_billing_api --stop-after-init
```

After an install, ask the developer to restart their 8018 server.

## 12. ecms-site, the public-site renderer

A second Node process from the same release (`api/dist/site/main.js`, docs/SAAS-DESIGN.md §1.1): it renders the
marketing site from the platform DB's published CMS rows, on loopback port 3001, with a read-only role. The API purges
its cache after a publish (`POST 127.0.0.1:3001/__site/purge` with `X-ECMS-Site-Key`); `/__site/*` is answered only on
loopback, never through Caddy (404 on every host).

### 12.1 The read-only role `ecms_site_ro` (one-time DBA step, the shared DB server)

Done on 159.89.183.70 in Phase 1. Since 2026-11-02 the role, its grants and its pg_hba line are on the DB server
of §1.1, copied there by the move (§1.2), and gone from the old server; the steps below are kept as the record.

The DB server is shared with other clients: **no restart, nothing touched but this role and one pg_hba line.**
1. As the server's superuser in psql (`ssh -t root@159.89.183.70 'sudo -u postgres psql -d ecms_platform'`), once. The
   password (`openssl rand -hex 24`: hex, so it goes into the URL as it is — base64's `/` and `+` would need
   percent-encoding) goes through `\password`, which sends only its hash (never a statement the server could log); it
   is kept only in `SITE_DATABASE_URL` on the VPS and in the owner's password manager:

   ```sql
   CREATE ROLE ecms_site_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 5;
   \password ecms_site_ro
   ```
2. One `pg_hba.conf` line (`SHOW hba_file;` names the file; copy it to `<file>.bak-<date>` first). PostgreSQL takes
   the first line that matches, so it goes **directly above the `ecms_app` line(s)** for this VPS: they already work
   for this address and database, so no broader or `reject` line comes before it (TLS like the API):

   ```text
   hostssl  ecms_platform  ecms_site_ro  162.243.84.124/32  scram-sha-256
   ```

   Before reloading, check the file as PostgreSQL will read it (the view reads the file on disk, not the loaded rules):
   `SELECT line_number, error FROM pg_hba_file_rules WHERE error IS NOT NULL;` must return **0 rows** (otherwise put
   the backup back). Only then `SELECT pg_reload_conf();`, and check the line is there:
   `SELECT line_number, database, user_name, address FROM pg_hba_file_rules WHERE 'ecms_site_ro' = ANY(user_name);`.
   Never `systemctl restart postgresql`.
3. The grants, **always** (whether the role came before platform migration 0002 or after it): 0002 grants the tables
   when the role exists, but neither `CONNECT` on `ecms_platform` (revoked from `PUBLIC`) nor the role's read-only and
   5 s statement-timeout settings. **`scripts/dev/site-ro-grants.sql`** does all three (grants and the role's two
   settings only: no role, no password; safe to rerun; run before 0002, it grants `CONNECT` and the settings and says
   the tables come with the migration, which grants them itself once the role exists). Again whenever a later
   migration adds a table the site reads. On the DB server, as the superuser (the `ALTER ROLE` settings need it):

   ```bash
   ssh root@159.89.183.70 'sudo -u postgres psql -d ecms_platform -v ON_ERROR_STOP=1 -f -' < scripts/dev/site-ro-grants.sql
   ```

   **Never `scripts/dev/site-ro-role.sql`**: it creates the role with a development password (it refuses to run
   without `-v dev=1`). Check (same psql): `\drds` shows `default_transaction_read_only=on, statement_timeout=5s` for
   `ecms_site_ro`, and `SELECT DISTINCT table_name FROM information_schema.role_table_grants WHERE grantee =
   'ecms_site_ro'` lists only the cms tables, `plans`, `plan_prices`, `site_state` and `platform_settings` (`tenants`
   and `tenant_domains` are column grants). The connection itself is proven by ecms-site's health check (§12.2).

**Fallback until the DBA step is done:** the app role, forced read-only by the connection itself:
`SITE_DATABASE_URL=postgres://ecms_app:<password>@10.100.0.4:5432/ecms_platform?options=-c%20default_transaction_read_only%3Don%20-c%20statement_timeout%3D5000%20-c%20lock_timeout%3D2000%20-c%20idle_in_transaction_session_timeout%3D30000`
(the password percent-encoded if it has URL characters). All four settings: node-postgres lets a URL's `options`
replace the ones ecms-site sets on every connection (`apps/api/src/site/db.ts`), and the timeouts keep a stalled
database or a migration's lock from pinning its two connections. It guards against bugs, not a compromise (ecms-site
then holds the app role's password): switch to `ecms_site_ro` as soon as it exists.

### 12.2 Installing the unit

`deploy/systemd/ecms-site.service`: its own dynamic user (not `ecms`: it cannot read `.pgpass`, the backups, the
imports or `/etc/ecms/*`, nor see or signal ecms-api), `/etc/ecms/api.env` without the staff secrets (`DB_PASSWORD`
and `ECMS_SECRET_KEYS_OLD` removed, `JWT_SECRET` replaced by a placeholder that is no secret: the renderer faces the
internet and never signs or checks a token), `NODE_ENV=production` forced (outside production it takes its origin
and cache keys from the `Host` header and serves `/files` itself), the DB CA copied in as a credential,
`--max-old-space-size=256`, `MemoryHigh=400M`, `MemoryMax=512M`, read-only `/srv/ecms`, `ProtectSystem=strict`, a
system-call filter; loopback only (`BIND=127.0.0.1` forced by the unit, `SITE_PORT` from the env file, 3001 = Caddy's
upstream). It needs systemd ≥ 247 (`LoadCredential=`, `ProtectProc=`; the VPS runs Ubuntu 26.04) and the release
readable by any user (`scripts/deploy.sh` sets `a+rX`; `/srv/ecms` itself must let others through): step 2 checks
both before it starts anything. Once, after a release with `api/dist/site/main.js` is live:
1. `/etc/ecms/api.env`: `SITE_DATABASE_URL` (§12.1) and `FILES_DIR=/var/lib/ecms/files` (§12.4); `ECMS_SECRET_KEY` is
   already set. Check key names only: `ssh root@162.243.84.124 "grep -cE '^(SITE_DATABASE_URL|ECMS_SECRET_KEY|DB_SSL_CA)=.' /etc/ecms/api.env"`
   → 3 (the unit reads the CA from `/etc/ecms/db-ca.pem`, `DB_SSL_CA`'s file). Then `systemctl restart ecms-api` (it
   reads `FILES_DIR`).
2. Install and start:

   ```bash
   scp deploy/systemd/ecms-site.service root@162.243.84.124:/etc/systemd/system/ecms-site.service
   ssh root@162.243.84.124 'v=$(systemctl --version | awk "NR==1 {print \$2}"); [ "$v" -ge 247 ] || { echo "systemd $v: needs 247"; exit 1; }
     sudo -u nobody test -r /srv/ecms/current/api/dist/site/main.js && sudo -u nobody test -r /srv/ecms/current/web/index.html ||
       { echo "the release is not readable by another user (ecms-site runs as a dynamic one)"; exit 1; }
     systemd-analyze verify /etc/systemd/system/ecms-site.service &&
     systemctl daemon-reload && systemctl enable --now ecms-site && sleep 3 && systemctl is-active ecms-site &&
     cd /srv/ecms/current && sudo -u ecms node --env-file=/etc/ecms/api.env ops/site-check.mjs --release /srv/ecms/current --wait 20'
   ```

   `journalctl -u ecms-site -n 40 --no-pager` when it is not healthy (a database error: §12.1).
3. From now on `scripts/deploy.sh` restarts and checks it with every deploy (and refuses to deploy while the unit is
   installed without `SITE_DATABASE_URL`). It is not reachable from outside until the M1.0 switch (§4.2).

Memory (§8, design §8.2): ecms-site typically uses 120–250 MB (ceiling 512 MB). On today's ~2 GB box the API's ceiling
(650 MB) plus the site's leave little for Caddy, the backups and the page cache: install it before the resize (§7)
only while `free -m` shows the room, and watch `systemctl status ecms-site` (its `Memory:` line) and swap use.

Remove (before the switch, or after rolling it back): `systemctl disable --now ecms-site && rm
/etc/systemd/system/ecms-site.service && systemctl daemon-reload`.

### 12.3 The health check and the site key

`scripts/deploy.sh` runs the release's `ops/site-check.mjs` (copied from `deploy/site-check.mjs` by
`scripts/release.sh`) as `ecms` with the API's environment after it restarts ecms-site, straight at the process (no
proxy headers) with `X-ECMS-Site-Key`:
1. `GET 127.0.0.1:<SITE_PORT>/__site/health`, waiting up to 30 s for 200 (the published content is loaded). The key
   only adds detail to that answer: a 200 says nothing about it;
2. the API's own call, `POST /__site/purge {"scope":"platform","epoch":0}` (epoch 0 is never ahead of the loaded one:
   nothing is reloaded or evicted): 200 = the key is accepted; **403 = refused, the deploy fails** (every purge after a
   publish would be refused, and content would wait for the 15 s epoch poll); 404 / 405 = a renderer without the
   endpoint yet (the p1-0 skeleton), noted.

The key is the API's purge key: HKDF-SHA256 over the 32 bytes of `ECMS_SECRET_KEY`, an empty salt,
`info` = `ecms:site-key`, 32 bytes, base64url. The check derives it itself and, when the release ships them, compares
it with the API's helper (`api/dist/cms/site-key.js` `siteKeyFrom`) and ecms-site's (`api/dist/site-kit/site-key.js`
`deriveSiteKey`): a difference would make every purge a 403, so it fails the deploy. The key is never printed. Test
vectors (in `scripts/test/deploy.spec.ts`): the key of 32 bytes of `0x01` is `rYKclfezB0jq-qTAjq-gIi173wOF9RS4efPvhv7kpl0`;
of 32 bytes of `0x07`, `06nGWvLkUJi3hQYxiu_vCSe3H27eSvihxK499mQRzL0`, the one ecms-site's and the API's specs pin.

A manual check on the VPS, the key never shown (the same derivation in one line; `deploy.spec.ts` checks it equals the
script's):

```bash
# on the VPS, as root: ecms-site's health with the key, piped straight into curl's header file
cd /tmp && sudo -u ecms node --env-file=/etc/ecms/api.env -e 'const c=require("crypto");process.stdout.write(Buffer.from(c.hkdfSync("sha256",Buffer.from(process.env.ECMS_SECRET_KEY,"base64"),Buffer.alloc(0),"ecms:site-key",32)).toString("base64url"))' \
  | sed 's/^/X-ECMS-Site-Key: /' | curl -sS -H @- -w ' %{http_code}\n' http://127.0.0.1:3001/__site/health
```

Then, once Caddy routes the platform to ecms-site (or with `SITE_SERVES=1`): `curl -H 'Host: ecms.tadreb.live'
127.0.0.1:<SITE_PORT>/` must answer 200 HTML. Either check failing rolls both processes back (§5).

### 12.4 Uploaded media (`FILES_DIR`), the Volume and Spaces

The CMS's images live in `FILES_DIR=/var/lib/ecms/files` (content-addressed `p/<aa>/<sha256>-<w>.<ext>`): the API
writes them, Caddy serves them as `/files/*` (§4.1), the nightly backup mirrors them off-site (§6.2). Without
`FILES_DIR` in `api.env` they would go to `./.data/files` inside the release, which ecms-api cannot even write
(`ProtectSystem=strict`, only `/var/lib/ecms` is writable) and which goes with the next deploy. So `scripts/deploy.sh`
refuses, before the upload, a release that stores media (`api/dist/core/media`: every Phase 1 release) while
`api.env` has no absolute `FILES_DIR`, the directory does not exist or `ecms` cannot write it: set it and create the
directory (below) before the first Phase 1 deploy.

Before the first upload (on the VPS):

```bash
install -d -o ecms -g caddy -m 2750 /var/lib/ecms/files   # setgid: what the API creates inside stays group caddy
namei -l /var/lib/ecms/files                               # caddy needs x on /var/lib/ecms and r-x on files/
sudo -u caddy ls /var/lib/ecms/files >/dev/null && echo caddy-can-read
```

If `/var/lib/ecms` is not traversable by `caddy` (e.g. `0750 ecms:ecms`), grant only the traversal:
`setfacl -m u:caddy:--x /var/lib/ecms` (package `acl`), not a wider mode. After the first upload in the console, a
`curl -sI https://ecms.tadreb.live/files/<path>` answers 200 `image/…` with `Cache-Control: … immutable`.

**The centers' media (Phase 3):** each center's website images live in `FILES_DIR/t<tenantId>/<aa>/…` (the platform's
in `p/<aa>/…`), served as `/files/t<id>/…` on every host by the same rule (PNG / JPEG / WebP names only, immutable,
`default-src 'none'; sandbox`; anything else a plain uncached 404). The API creates `t<id>/` and its subdirectories
itself (`0755`, group `caddy` through the setgid bit of `FILES_DIR`): nothing to create by hand. `scripts/deploy.sh`
refuses a deploy, before the upload, while a directory two levels under `FILES_DIR` (`p/`, `t<id>/`, `t<id>/<aa>/`)
is not writable by `ecms` — a directory restored or created as root would refuse every upload of that center — or any
directory under it cannot be listed by `caddy` (every image there would be a 404). The fix it names:

```bash
chown -R ecms:caddy /var/lib/ecms/files/t<id> && find /var/lib/ecms/files/t<id> -type d -exec chmod 2755 {} +
```

A center's quota (300 MB, 300 items: `CENTER_SITE_LIMITS`) is counted by the API in its database; the disk as a whole:
`du -sh /var/lib/ecms/files/t* | sort -h | tail` and `df -h /var/lib/ecms`. The off-site copy (§6.2) mirrors every
`t<id>/` with the rest; restoring one center's media: `rclone --config /etc/ecms/rclone.conf copy
ecms-offsite:files/current/t<id> /var/lib/ecms/files/t<id>` (as `ecms`, or chown afterwards as above).

**The Volume** (optional, after the resize, §7): attach a 50 GB DigitalOcean Volume and format it ext4; mount it on
a temporary path and `rsync -a /var/lib/ecms/files/ <tmp>/` (what is there already), unmount it, then mount it at
`/var/lib/ecms/files` with `nofail` in `/etc/fstab` (`UUID=<uuid> /var/lib/ecms/files ext4 defaults,nofail,noatime 0 2`),
`chown ecms:caddy` and `chmod 2750` the mount point, and set `FILES_VOLUME=1` in `/etc/ecms/backup.env` (§6.2: the
mirror never follows an unmounted, empty directory). Check `mountpoint /var/lib/ecms/files` and the `curl` above.

**The off-site copy on Spaces** (§6.2): configured on 2026-10-08 with `scripts/ops/offsite-setup.sh` (the owner's
keys never pass through anyone else); the nightly run mirrors `FILES_DIR` to `files/current/` with the deleted or
replaced files kept 30 nights. Nothing changes for Phase 1 beyond `FILES_DIR` being set.

#### Spaces + CDN for the media (Phase 5)

With `MEDIA_STORAGE=spaces` the API writes every uploaded image (the platform's library, every center's, the logo's
copy for its site) to the bucket (`[<MEDIA_S3_PREFIX>/]files/<rel>`, public-read, `Cache-Control: public,
max-age=31536000, immutable`, Content-MD5) and the pages link them through the bucket's CDN; the inbox's files (Phase 5
WhatsApp) go to `[<MEDIA_S3_PREFIX>/]private/…` (private: the CDN refuses them, only the API reads them). The database keeps the relative `/files/…` paths, so the
switch is a setting, both ways (docs/SITE.md §5.1). Code: `core/storage/spaces-store.ts` (aws4fetch, ≤ 4 uploads at
once, a HEAD cache), the media CLIs `dist/cli/media-check.js` and `dist/cli/media-migrate.js`. A failed upload answers
503 `media_storage_unavailable` (no row is written; the editor tries again); a Spaces outage leaves the CDN serving
what it has. A deleted image may stay at the CDN's edge for up to a day (the edge TTL).

**Before the script (the owner, in the DigitalOcean console)** — one of two layouts:
- *A bucket of its own:* 1. Spaces → create a bucket **for the media only**, in the droplet's region (e.g. `fra1`), with
  **«Restrict File Listing»** on; enable its **CDN** with an edge cache TTL of **1 day** (the CDN hostname is
  `<bucket>.<region>.cdn.digitaloceanspaces.com`; a custom `cdn.ecms.tadreb.live` is a later decision: DNS is on
  Cloudflare, so the DO CDN would need an uploaded certificate renewed by hand). 2. API → Spaces Keys → a key of type
  **Limited access** with **read / write / delete on that bucket only**. Then `bash scripts/ops/media-setup.sh`.
- *The shared bucket — the owner's decision of 2026-10-16* (below): the backups' bucket itself, with **«Restrict File
  Listing»** on and its **CDN ENABLED** (Spaces → the bucket → Settings → CDN, edge cache TTL 1 day): media-check's
  CDN probe fails until it is. The backups' key (rclone.conf's `[spaces]`) serves. Then `bash scripts/ops/media-setup.sh
  --shared-backup-bucket`.

**The script (the owner, from his own terminal):** `bash scripts/ops/media-setup.sh [--shared-backup-bucket]` — asks the
region, the bucket, the folder for the media (`MEDIA_S3_PREFIX`; empty = the bucket's root, required with
`--shared-backup-bucket`), the CDN hostname (the default is DO's), the key and the secret (hidden); or, with
`--from-stdin`, reads the same six answers from standard input, **one per line, in this order: region, bucket, folder,
CDN hostname (an empty line = DO's), access key, secret** (no terminal needed; it refuses one, where the secret would
show). It sends them over the SSH connection's standard input only (never an argument, never printed); on the VPS it
refuses — without `--shared-backup-bucket` — the backups' key or bucket, backs up and writes `MEDIA_S3_*` (with
`MEDIA_S3_PREFIX`) + `MEDIA_CDN_BASE` (`https://<cdn host>[/<folder>]`) into `/etc/ecms/api.env` (`MEDIA_STORAGE`
untouched: nothing changes for anyone), the `[media]` remote into `/etc/ecms/rclone.conf` (not with the backups' own
key: their `[spaces]` reads the folder then), `ECMS_MEDIA_ORIGIN` (the bare origin, the CSP's) / `ECMS_MEDIA_CDN` (with
the folder, the `/files/` miss redirect's) into `/etc/caddy/caddy.env` (+ the unit's drop-in and a daemon-reload), runs
the probes (`media-check.js`, below the folder: a public object through the CDN at `<base>/files/…`, 200 and immutable;
a private one 403 at the CDN and anonymously; anonymous listing of the bucket and of the folder 403; the probes
deleted) and prints the `MEDIA_REMOTE` for the nightly copy. Fix what a ✗ line names in the console and run it again
(every step replaces what it wrote). The probes can be run at any time:
`cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/media-check.js`.

**The shared bucket (the owner's decision, 2026-10-16).** The media live in the backups' own bucket, in the plain
folder `ecms/media`, beside the off-site backups' crypt remote (`ecms-offsite:` = `spaces:<bucket>/ecms`, §6.2):

```text
<bucket>/
  ecms/                                  the crypt remote's root (offsite-setup.sh)
    5lidke5fnjn7vn9g3461urss1c/…         db/      (encrypted names: 26 base32 characters each)
    m17ln7atlqe7hbg1qm9nv2u9q0/…         files/
    bg4t1718omi7drm2labbm0h39g/…         media/   (the nightly copy of the media, encrypted)
    media/                               MEDIA_S3_PREFIX=ecms/media — plain, never a crypt name
      files/<rel>                        public-read, immutable: https://<bucket>.<region>.cdn.digitaloceanspaces.com/ecms/media/files/<rel>
      private/t<id>/wa/…                 private: the CDN and anonymous reads answer 403
```

- *The risk the owner accepted:* the API's key (`MEDIA_S3_KEY`) is the backups' key (or another key of that bucket:
  DO's keys are per bucket, never per folder), so whoever holds `api.env` could read, overwrite or delete the encrypted
  backups (not decrypt them: the crypt passwords are in `rclone.conf`, not `api.env` — though the `ecms` user, which
  runs the backups, reads both). What the code guarantees instead: the API's
  stores and the media CLIs never name a key outside `ecms/media/` (`core/storage/spaces-store.ts` refuses it before a
  request exists); the probes stay below it; the nightly mirror reads that folder only and no backup command names the
  crypt root (§6.2); the backups' objects are private (`acl = private`), so the CDN — enabled on the bucket for the
  media — refuses them (403), and «Restrict File Listing» keeps the bucket's listing (their encrypted names) private.
- *The runbook, in order:* 1. deploy the release with `MEDIA_S3_PREFIX` (media-setup.sh refuses a folder on an older
  release: its API would refuse `MEDIA_CDN_BASE` with a path at its next start); 2. the console: «Restrict File
  Listing» ON and the **CDN ENABLED** on the backups' bucket (TTL 1 day); 3. `bash scripts/ops/media-setup.sh
  --shared-backup-bucket` (answers: the bucket's region — `[spaces]`' endpoint —, the bucket, `ecms/media`, an empty
  line, the backups' key, their secret — or the same six lines on standard input with `--from-stdin`): it requires that
  bucket (rclone.conf's `[ecms-offsite]`) in that region, a folder that is not the crypt root `ecms` nor a folder
  around it nor crypt-shaped, and the backups' secret with their key; `api.env` gets `MEDIA_S3_BUCKET=<bucket>`, `MEDIA_S3_PREFIX=ecms/media`,
  `MEDIA_CDN_BASE=https://<bucket>.<region>.cdn.digitaloceanspaces.com/ecms/media`; `caddy.env` gets
  `ECMS_MEDIA_ORIGIN=https://<bucket>.<region>.cdn.digitaloceanspaces.com` and `ECMS_MEDIA_CDN=…/ecms/media`;
  `rclone.conf` is not changed; 4. the flip below, unchanged; before its step 4 (`MEDIA_REMOTE=spaces:<bucket>/ecms/media`)
  install this release's `deploy/ecms-backup.sh` as `/usr/local/bin/ecms-backup.sh` (§6.1: a hand-installed copy; the
  one of before refuses a `MEDIA_REMOTE` with a folder — WARN, exit 1, nothing copied).
- *Checks after the flip:* the bucket's `ecms/` holds `media/` plus the same encrypted names as before (DO console);
  `rclone --config /etc/ecms/rclone.conf lsf ecms-offsite:db/daily/` lists the nights as before; images link
  `https://<bucket>.<region>.cdn.digitaloceanspaces.com/ecms/media/files/…`.

**The flip, in this order** (on the VPS, as root; every `media-migrate` line runs as
`cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js <mode>`; it runs at
a lower priority, 4 transfers at a time, prints counts and the first errors only):
1. **Caddy first** (from the repository): `bash scripts/deploy-caddy.sh --dry-run`, then `bash scripts/deploy-caddy.sh`.
   Check: `curl -sI https://ecms.tadreb.live/admin/login | grep -i content-security-policy` names the CDN in `img-src`,
   and a stored name that is not on disk answers 302 to the CDN:
   `curl -sI https://ecms.tadreb.live/files/p/00/$(printf '0%.0s' {1..64})-640.webp` (`Location: https://<cdn>/files/…`;
   in the shared bucket `https://<cdn>/ecms/media/files/…`).
   If the CSP has no CDN, the reload did not see `/etc/caddy/caddy.env`: `systemctl daemon-reload && systemctl reload
   caddy` (a restart, in a quiet minute, if still not).
2. **Copy:** `--dry-run` (what would go), `--copy` (idempotent: run it again after any failure), `--verify` (every file
   in the bucket with its MD5; exit 0).
3. **Flip:** `MEDIA_STORAGE=spaces` in `/etc/ecms/api.env`, then `systemctl restart ecms-api ecms-site`, then
   `--copy` once more and `--verify` (an image uploaded between step 2 and the restart is on disk only: the pages now
   link it on the CDN, so it must go up now; from the restart on nothing new lands on disk), then `--bump-epoch`
   (ecms-site renders every page again within 15 s; its restart already dropped its cache). Check, in a
   real browser under the real CSP: a center's site and the platform's pages show their images from the CDN (DevTools →
   Network: `…cdn.digitaloceanspaces.com/files/…`, in the shared bucket `…/ecms/media/files/…`; 0 console errors), the og:image of a page
   (`curl -s https://demo.ecms.tadreb.live/ | grep og:image`) is the CDN's; an image uploaded in a builder shows at once
   through the CDN (its thumbnail's URL), and a deleted unused image is gone from the bucket (the CDN's edge may keep
   it a day; its old copy in `FILES_DIR` stays until you remove it: `--verify` then lists it as not in the bucket).
4. **Backups:** `MEDIA_REMOTE` in `/etc/ecms/backup.env`, the value media-setup.sh printed (`media:<bucket>`; in the
   shared bucket `spaces:<bucket>/ecms/media`: the folder only); the next night's `journalctl -u ecms-backup` shows
   `offsite ok media` (§6.2).
5. **After 14 quiet days:** `--prune-local --min-age-days 14` removes from `FILES_DIR` only the files whose very bytes
   the bucket has held for 14 days (it refuses while `MEDIA_STORAGE` is not `spaces`); a file the bucket lacks (deleted
   in a library since the flip, or never copied) is kept and counted — check it with `--verify` before removing it.
   `scripts/deploy.sh`'s FILES_DIR pre-flight only warns from the flip on. The nightly `files/current` copy stays as it
   was (it never follows an empty directory); `media/current` is the copy from now on.

**The way back:**
- *Before the prune:* `--pull` (brings back to `FILES_DIR` whatever the bucket has that the disk lacks — the uploads
  since the flip —, MD5-checked, written as the API writes), `MEDIA_STORAGE=local`, `systemctl restart ecms-api
  ecms-site`, `--bump-epoch`. Pages link `/files/…` again; Caddy serves them from disk, and a file the disk still lacks
  is a 302 to the CDN, which keeps it.
- *After the prune:* the same — `--pull` first, it brings everything back (check `df -h /var/lib/ecms`); then the flip
  back. The bucket is never emptied by these tools.
- *Caddy:* `deploy-caddy.sh --rollback Caddyfile.bak-<ts>` takes the CSP origin and the 302 out (only once the flip is
  undone: with `MEDIA_STORAGE=spaces` the SPA would show broken thumbnails).

### 12.5 Center websites (Phase 3)

A center's website is ecms-site's (docs/SAAS-DESIGN.md §6): the API publishes a snapshot into `site_publications`,
ecms-site renders it — never a tenant database, never an API call. Three switches, from the widest:
- **Caddy's center-site switch** (`(centers)`, §4.7), for every center at once — **on since 2026-10-11 22:30**:
  `center_site` sends the centers' `SITE_PATHS` to ecms-site. On by itself it changes nothing: a center without a
  published site gets the SPA's `index.html` from ecms-site, byte for byte.
- **«تفعيل الموقع»** (`site_settings.enabled`, the center's builder at `/admin/settings/website`): the center's staff
  entry moves from `/` to `/admin` (the app opens `/admin<path>` with one full load; `/pos`, `/kiosk`, `/print/*`, `/r/*`,
  `/s/*`, `/login` keep working at the root).
- **«نشر الموقع»** (`site_publications.published`): ecms-site renders the center's `/` and its pages.

**The desktop app.** Since 0.2.0 it opens a center's staff entry at `/admin` (`apps/desktop/src-tauri/src/center.rs`), so a center that
publishes its site does not change where the app lands. Only the never-released 0.1.0 opened `/`, and `scripts/publish-desktop.sh`
refuses to publish anything below 0.2.0 (§20).

**Fail-open — what a center sees when ecms-site has trouble** (§4.7): its site paths answer the SPA's `index.html` (the
staff's app, the SPA's own 404 for a site page) and robots `Disallow: /`; every other path never touched ecms-site.
Which one answered: `curl -sI https://<center>/ | grep -i '^x-ecms-renderer'` — `site`: ecms-site (its page, or its
own fallback for a center without a site); none on `/`: Caddy's fail-open, so ecms-site is down or failing:
`systemctl status ecms-site`, `journalctl -u ecms-site -n 50 --no-pager` (`site_center_failed`: the renderer's own
failures, answered with the fallback), §12.3's health check. While ecms-site is down a center's `/` waits 2 s (Caddy's
retry) before the fallback.

**Taking one center's site down:**
- the normal way, by the center or by support signed in as it: the builder's «تفعيل الموقع» off (`site_settings.enabled`)
  — the site stops being served (ecms-site answers its paths with the SPA fallback once the API's purge `t:<id>` reaches
  it) and the staff entry moves back to the root;
- an incident, when the builder cannot be used: on the platform DB, `UPDATE site_publications SET published = false
  WHERE tenant_id = <id>;` (the center's next publish sets it again), then the purge of that center
  (`{"scope":"t:<id>","epoch":0}` to `127.0.0.1:3001/__site/purge` with the site key, as §12.3's one-liner sends its
  health check) or `systemctl restart ecms-site` (its caches go; every center fails open for the second it takes);
- every center at once: roll the Caddy switch back (§4.7, below).

**Rollback order — Caddy first, then code** (§5): `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (the
set from before the switch, `Caddyfile.bak-20261011223054`: every center's root is Caddy's SPA again, published sites
go offline), then, only if the
code must go too, `bash scripts/deploy.sh --rollback` — it refuses a release without `center-sites` while the switch
is on (`roll Caddy back first`). Migrations 0007 / 0013 are expand-only: an older release runs on them.

**After a center publishes** (the pilot on `demo`, then each center): in a browser under the real CSP, its `/` and a
few pages (0 console errors; a map or video loads on click only), `/admin/login` and a sign-in, `/pos`, `/kiosk`, a
receipt link `/r/<token>`, a results link `/s/<token>`; `curl -s https://<center>/robots.txt` (its sitemap) and
`/sitemap.xml`; the builder's preview (`/__preview/*` on the center's host); an inquiry from the contact page reaching
«طلبات الالتحاق»; a verified custom domain shows the same site with the canonical the center chose.

## 13. The live Odoo addons (Phase 2; docs/SAAS-DESIGN.md §8.6)

The live Odoo is https://api.tadreb.live, also the production LMS (confirmed by the owner 2026-10-10; the modules come from the `mediafish_ecms_app` repo/folder): installing `mf_ecms_billing_api` and
`mf_ecms_billing_otp` there is a change to another production system, done with its owner, never from this repository's
scripts.
1. Back up the Odoo database and its filestore first.
2. Install on a **staging copy** of the live database; run the modules' tests and the LMS developer-API smoke test there.
3. Agree the install window with the owner (who installs, and when, is open question 12 of the design).
4. Install only the new modules: `-i mf_ecms_billing_api,mf_ecms_billing_otp`. **Never `-u all`.**
5. Create the sandbox company and run the setup button (it also enables portal payment).
6. Smoke-test the LMS developer API and one LMS payment afterwards.
7. Back: uninstall the two modules, or restore the backup if anything else changed.
8. The `fawry_language_mode` commit touches the payment provider the LMS shares: it defaults to `en-gb` and ships only
   after its own LMS payment regression run.

ECMS's side stays off until then: `ODOO_API_URL` unset, `OTP_DELIVERY=off`, billing disabled in `platform_settings`
(§10); M1.3 (§2.1 step 6) is the first step that turns any of it on.

## 14. Updating the site's content (cms-sync)

`migrate` writes the CMS seed (`apps/api/src/cms/seed/**`, mirrored in `docs/design/copy/**`) only into an EMPTY CMS:
production's pages, globals, posts and categories were seeded once (2026-10-10). A later seed reaches production
through `dist/cli/cms-sync.js` (Phase 6 WP-C; `docs/PHASE6-MARKETING-PLAN.md` «C — content shipping»):

```
node --env-file=.env dist/cli/cms-sync.js [--dry-run (default) | --apply] [--only pages,globals,posts,categories] [--archive-removed] [--include-app-content]
```

- **Matching:** a page by its slug (home, 404 and 500 by their kind), a global by its key, a post and a category by
  section + slug (`help/<slug>`, `blog/<slug>`).
- **The plan, per item:** `create` (missing: created and published) · `update` (differs and untouched: saved and
  published, a new version) · `unchanged` · `skipped` (differs, but an admin edited it — who and when —, an admin
  scheduled it, or its address is taken by a redirect, a page of another kind or an admin's pending slug; the line
  says what the seed would change) · `removed-from-seed` (kept; `--archive-removed` archives it only when it is
  untouched and nothing live links to it, a help category only when no live post is in it). Then the totals, the
  publish issues if any, and whether the `standard` plan's texts still match `cms/seed/plans.ts`.
- **Untouched** = no user ever saved or published it (`draft_updated_by` / `published_by` of the item and of every
  page version, `updated_by` of a post, no platform_audit entry of an admin about it), **or** its stored state still
  hashes to the fingerprint the sync recorded when it last wrote it (`cms_sync_state`, platform migration 0009). An
  item an admin edited is never overwritten: it stays `skipped` until the admin's text equals the seed again, or until
  someone decides to take the seed's (in `/admin/content`, by hand).
- **`--dry-run`** (the default): one read-only transaction, nothing is written, no purge. The publish checks run on the
  state the sync would leave; exit 1 when they find a problem (`--apply` would refuse it: fix the seed).
- **`--apply`:** ONE platform transaction, with the console's own code — pages through the editor's save and «نشر»
  (version note `cms-sync`, publisher none, the last 30 versions kept), posts and categories through their engine
  hooks and the post editor's save, globals through their save and publish (with their checks). Pages and posts go live
  together and are checked on the result; any problem rolls everything back («refused: …; nothing was written», exit
  1). The site epoch moves (once per item written, in the same commit) and ecms-site gets ONE purge after the commit
  («site purge: sent»; «failed» raises the `purge_failed` alert — the site still reloads within 15 s). Audited as
  `cms.sync` (counts and item keys, no content). A run with nothing to do writes nothing; a rerun after an apply prints
  every item `unchanged`. A failure leaves the CMS as it was: rerun it.
- **Plans are not synced:** the plan's tagline, features and prices are billing data (`/admin/plans`); the run only
  says whether they still match `cms/seed/plans.ts`.
- **Exit codes:** 0 done (or nothing to do), 1 publish problems or a failed item (nothing written), 2 a usage error.
  It never prints a secret.

**On production** (after `scripts/deploy.sh` shipped the release with the new seed and migration 0009):

1. Backup: `ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 30 --no-pager'`.
2. The plan, read-only:
   `ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/cms-sync.js --dry-run'`
   — expect only `create`, `update` and `unchanged`, no `skipped` (nobody has edited production's content yet; a
   `skipped` line names the admin: decide with the owner before going on), no publish issue, exit 0.
3. Apply: the same with `--apply` — expect «applied in one transaction: … created, … updated», «site purge: sent»,
   «audit: cms.sync».
4. Check: `--dry-run` again prints every item `unchanged`; then the browser checks of the release (390 / 1440, AR + EN,
   0 console errors).
5. Removals only when the seed dropped something on purpose: `--dry-run --archive-removed` first (it says what it would
   archive, and what it keeps because something still links to it), then `--apply --archive-removed`.

**The way back:** the sync never deletes. A page's previous version is one «استعادة» away in `/admin/content` (then
«نشر»); a whole run goes back with the platform database backup of step 1 — **a last resort**: restoring the platform
database also throws away every other platform write since the backup (signups, leads, subscriptions, invoices and
payments, audit), so put pages back with «استعادة» and posts / globals by hand first, and restore the backup only with
the owner, right after a failed run. A page an admin restored or edited is never
overwritten by a later sync. Deleting a `cms_sync_state` row only makes the sync more careful (an item a user saved
without changing it is then skipped).

### 14.1 The media step (Phase 7 P7-C) and `scripts/media-ship.sh`

The seed's screenshots and clips are NOT in git: the committed **manifest** (`apps/api/src/cms/seed/media/manifest.ts`,
written by the showcase pipeline, docs/SHOWCASE.md) names every item by key — its address (the sha256 the server's own
checks give its stripped original), its size, its alt text in both languages, and each of its files as
`<sha256>.<png|jpg|webp|mp4>` with its sha256 and size. The binaries travel separately:

```
scripts/media-ship.sh [--from <dir>] [--to root@<vps>] [--prune] [--dry-run]     # default --from .tmp/seed-media
```

- It checks every manifest file locally first (present, its size, its sha256 — nothing is sent otherwise), then
  `rsync --checksum` them to `/var/lib/ecms/seed-media/` (the directory owner `ecms`, 0750; files 0640), then verifies
  them on the server (`sha256sum -c`). `--prune` deletes there only the `<sha256>.<ext>` files that neither the current
  manifest nor the previous one (the manifest's previous commit) names, so a rollback still finds its files. `--dry-run`
  says what it would copy and delete. It never writes anything but those names; there is no secret in it.
- `--local <dir>` / `--manifest <file>` rehearse it without a server.

`cms-sync` then imports them (its first step; order media → category → page → post → global):

```
node --env-file=.env dist/cli/cms-sync.js [--dry-run | --apply] [--only media,pages,globals,posts,categories] [--media-dir <dir>] [--allow-missing-media]
```

- **The directory:** `--media-dir`, else `CMS_SEED_MEDIA_DIR` (api.env), else `/var/lib/ecms/seed-media`.
- **Per item:** `create` (not in the library) · `revive` (deleted: brought back, its files written again) · `update` (the
  alt text, or a video's poster, differs and the item is untouched — no admin uploaded or edited it, or it still hashes to
  its fingerprint, `cms_sync_state` kind `media`) · `unchanged` · `skipped` (an admin's alt text: who and when) ·
  `missing` (a file is not in the directory, its size or sha256 differs, the server's check refuses it — the console
  upload's for an image, `checkMediaVideo` for a video —, or its address is not the manifest's: a stale manifest).
- **The dry run** reads and checks only the files of what is not in the library yet (no write), predicts the ids it would
  create (`#57 predicted`) and runs the documents' publish checks with them. **Exit 1** on a `missing` item, a publish
  problem, or a key the seed names that the manifest does not have (a `warning:` line) — `--apply` would refuse them.
- **`--apply`** checks and writes the files BEFORE its one transaction (content-addressed: an orphan left by a rollback is
  harmless, and the next run reuses it), imports the rows inside it (`source = cms_sync`), resolves the documents with
  the real ids (`SeedPage.media` → `m.ref(key)`; Markdown `![alt](media:<key> "caption")` → the item's deterministic
  `/files/p/<aa>/<sha>-<w>.webp`, a line naming an unknown key dropped), writes and publishes them, then re-writes a
  revived item's files after the commit. `--allow-missing-media` writes without the missing items and the unknown keys
  (a block keeps its mock screen, a Markdown line is dropped) — only when the owner accepts a partial release.
- **A fresh database** (`migrate` on an empty CMS) imports the manifest's media only when `CMS_SEED_MEDIA_DIR` is set;
  otherwise its documents are built without them.

**On production (R4, after the release with the new manifest — docs/PHASE7-PLAN.md «Production rollout»):**

1. Backup (step 1 of §14).
2. `scripts/media-ship.sh --dry-run`, then `scripts/media-ship.sh` (from the machine that holds the showcase output).
3. `ssh root@162.243.84.124 'cd /srv/ecms/current/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/cms-sync.js --dry-run'`
   — expect the media `create`s (and the pages / posts that use them as `update`s) exactly as the local rehearsal
   printed them, no `missing`, no `warning:`, exit 0.
4. The same with `--apply`; then `--dry-run` again: every item `unchanged`.
5. `scripts/media-ship.sh --prune` once the release is settled (keeps the previous manifest's files).

The way back: the media rows are ordinary library items (`/admin/content/media`); a page goes back with «استعادة». The
files stay (content-addressed; `--prune` only drops what neither manifest names).

### 14.2 Content held until the app ships (R5, 2026-10-22)

The owner paused the ECMS Pro mobile app, but the seed still carries Phase 8's texts about it. They are **gated**
(`apps/api/src/cms/seed/gates.ts`) so that no sync can publish them by accident:

- **What is gated** (gate `apps`): the help article «جهاز لوحي للحضور الذاتي بتطبيق المحمول» (`help/kiosk-tablet`,
  `requires: 'apps'` in `cms/seed/content/help.ts` and in the front matter of `docs/design/copy/help/22-kiosk-tablet.md`:
  «نزّل تطبيق ECMS Pro من Google Play أو App Store») and the privacy policy's «١١. تطبيقات ECMS Pro» (`gated` in
  `cms/seed/content/legal.ts`; the mobile and desktop apps). Nothing else in the seed talks about the app (a spec checks
  it: `seed-content.spec.ts` «the app content is gated»).
- **While the gate is closed** (the default): `cms-sync` plans the article `held` — `  held              help/kiosk-tablet:
  app not offered` — and never creates, updates or archives it (one already in the CMS is left as it is, even with
  `--archive-removed`; the line then says `in the CMS already (#<id>, live)` — archive it by hand in `/admin/content` if
  it should not show); the privacy policy is synced **without** §11 and its §12 becomes §11, which is exactly the version
  2 the lawyer approved (its line says `the section «11. The ECMS Pro apps» held (app not offered)`). The run says
  `app content: held — app not offered (…)` under its `seed:` line, and the totals gain `1 held` (after
  `removed-from-seed`). The fresh seed (`migrate` on an empty CMS) writes neither the article nor §11.
- **The gate opens** when the platform setting `apps.mobile` lists a center (or every center: the app then works for
  someone, so the privacy policy must describe it — the console's «الإعدادات» ← «التطبيقات»), or for one run with
  `--include-app-content`. Then the article is created and the policy gains §11 «تطبيقات ECMS Pro» and §12; the run says
  `app content: published (…)`. Before that: the lawyer reviews §11 (it is not part of an approved version), and the
  store pages exist. Closing the setting again holds them again (the policy goes back to the approved text at the next
  sync; the article stays as it is — archive it by hand).
- The audit `cms.sync` counts the held items (`counts.held`, `held: [post:help/kiosk-tablet]`).
- **Gate `video` (p9b-int, 2026-10-23):** help article 23 «دروس الفيديو المحمي» (`help/protected-video`, `requires:
  'video'` in `help.ts` and in `23-protected-video.md`'s front matter) is held the same way — `  held
  help/protected-video: video not offered` — until the platform setting `learning.video` gives protected video to a
  center that has «التعلّم» (the console's «الإعدادات» ← «التعلّم» → protected video), or for one run with
  `--include-video-content`; the run says `video content: held — video not offered (…)` / `video content: published (…)`
  under the app's line. No other article links to it (21 links to 24 and 25 only), so holding it leaves no broken link.

## 15. «التعلّم», the built-in LMS (Phase 9)

The plan is docs/PHASE9-LMS-PLAN.md (§5.2 the bucket, §9.3 the public catalog, §11.1 the CSP, §15 the rollout); what
the owner and the staff are told is docs/LEARNING.md. **It ships OFF:** a center has «التعلّم» only once the console's
platform setting `learning` lists it (Settings → «التعلّم»); until then every learning route answers 404
`learn_disabled`, the boot and the portal's configuration are byte for byte as before, the center sites carry no
`learn`, and Caddy answers exactly as before unless `ECMS_LEARNING=on` is set (§15.3). P1 (courses, PDFs, YouTube
and text lessons, quizzes) needs the bucket for PDFs only; protected video (P2) adds the worker and the CDN's segments.

### 15.1 Order, before the first center is listed

1. The release with Phase 9 (P1) through `scripts/deploy.sh` (tenant migration 0017, platform 0015; expand-only, OFF).
2. The learning bucket (§15.2) — `scripts/ops/learning-bucket.mjs` until its probes pass.
3. `/etc/ecms/api.env` gets the `LEARN_S3_*` keys and `LEARN_CDN_BASE`, then `systemctl restart ecms-api ecms-site`.
4. `/etc/caddy/caddy.env` gets `ECMS_LEARNING=on` and the bucket's `ECMS_LEARN_S3_ORIGIN` and `ECMS_LEARN_CDN_ORIGIN`,
   then `bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh` (the centers' SPA CSP, §15.3 — without
   the switch a YouTube lesson, and without the origins an upload to the bucket, are refused by the browser). Check on a
   center: `curl -sI https://demo.ecms.tadreb.live/learning | grep -i content-security-policy` names both origins and
   `frame-src 'self' https:` (Phase 9b: lessons from any platform); the console's (`https://admin.ecms.tadreb.live/`) does not.
   **A pilot without the bucket** skips steps 2–3 and sets `ECMS_LEARNING=on` alone (§15.2 «Without the bucket»), and
   installs the current `deploy/ecms-backup.sh` (§6.1) before the first upload: it mirrors the learning folder off-site.
5. The console: Settings → «التعلّم» → the center (protected video stays off in P1).
6. In the center: its owner accepts «إشعار معالجة بيانات التعلّم» and turns «التعلّم» on (its settings; the database
   refuses `enabled` without the accepted notice); its learners accept «إشعار خصوصية التعلّم» at their first entry.

The way back, fastest first: the center out of the platform setting (at once: 404 `learn_disabled` everywhere, the
data kept); the caddy.env lines removed (or `ECMS_LEARNING` emptied) and `deploy-caddy.sh` (the CSP of before) or `deploy-caddy.sh --rollback
<backup>`; the release rolled back (§5; 0017 / 0015 stay — expand-only, the previous release ignores them).

### 15.2 The learning bucket

A bucket of its OWN (D8): never the media's, never the backups' — a leaked learning key then never reaches either, and
the API refuses `LEARN_S3_BUCKET = MEDIA_S3_BUCKET` at boot. In the droplet's region (the media's, docs/PRIVACY.md §5).

| Prefix | ACL | Holds | Served by |
|---|---|---|---|
| `src/t<id>/<mediaId>/<uuid>` | private | uploaded video sources (P2) | presigned GET (the worker, 3 h) |
| `doc/t<id>/<mediaId>/<uuid>.pdf` | private | lesson PDFs (P1) | presigned GET (learners and staff, 5 min), opened as a page of its own |
| `up/{src,doc}/t<id>/…` | private | a single upload's staging key (the browser's 15-minute PUT URL; the size and type signed): copied to its `src/` / `doc/` key at completion, then deleted — a late PUT can only leave a stray object here (O1) | nobody (lifecycle: expired after 1 day) |
| `lrn/v/<32 hex>/a<n>/<rendition>/…` | public-read, immutable | encrypted segments and posters (P2) | the learning CDN |
| (media bucket) `t<id>/lrn/<aa>/<sha>-<w>.webp` | public-read | lesson and question images | the media CDN (`publicMedia()`, §12.4), `/files/t<id>/lrn/…` locally |

**Before the script (the owner, in the DigitalOcean console):** Spaces → create the bucket (e.g. `ecms-learn`) in the
droplet's region with **«Restrict File Listing»** on; Settings → CDN **enabled**, edge cache TTL **1 week** (segments
never change); API → Spaces Keys → a **Limited access** key with read / write / delete on **that bucket only**.

**The script (the owner, from his own terminal, in a checkout with `npm ci`):** `node scripts/ops/learning-bucket.mjs`
asks the region, the bucket, the CDN hostname (empty = DO's `<bucket>.<region>.cdn.digitaloceanspaces.com`), the key and
the secret (hidden); `--from-stdin` reads the same five answers, one per line, from a pipe. Nothing goes over SSH and
nothing is written to a file: the answers become signed requests to the bucket only. Each step is idempotent (run it
again at any time):
1. refuses a bucket that is not there or that the key cannot reach, and **a bucket holding anything outside the learning
   layout** (`src/`, `doc/`, `lrn/`, `up/`, `ops-probe/`) — the media's or the backups', whatever its name; nothing changed;
2. the bucket's ACL private (no anonymous listing);
3. CORS, **one rule**, the same every run: `AllowedOrigin *` for GET, HEAD and PUT, `AllowedHeader *`, `ExposeHeader`
   ETag / Content-Length / Content-Range, `MaxAgeSeconds 3000` — hls.js fetches the segments from the learning CDN by
   XHR (without it no browser plays a protected video) and the browser's presigned PUTs upload. **One rule, never two:**
   Spaces (Ceph RGW) answers with the FIRST rule whose origin matches and only then checks the method — on 2026-10-23 a
   GET/HEAD-only `*` rule placed before the upload rule refused every PUT preflight (403) for ~10 minutes in production
   until this single rule replaced both. No credentials (S3 sends no `Allow-Credentials` with `*`).
   Safe because every write needs a presigned signature and every public object is an AES-128-encrypted, unguessable
   segment any non-browser client could read anyway; a constant `*` keeps the CDN's cached CORS answers the same for
   every origin;
4. lifecycle: incomplete multipart uploads aborted after 2 days; the staging prefix `up/` expired after 1 day (O1);
5. the probes (all must pass, else ✗ lines and exit 1): a public object through the CDN (fails while the CDN is off),
   **a GET and a HEAD with an `Origin` through the CDN and on the bucket answered `Access-Control-Allow-Origin: *`**
   (Phase 9b; asked first, before any read without an Origin), a private one refused by the CDN and anonymously,
   anonymous listing refused, a browser's CORS preflight for a PUT answered, the settings read back (the one CORS rule,
   the playback one first), and **a presigned PUT bound to its signed Content-Length** (a longer and a shorter
   body refused with 403, the exact one taken — every upload URL the API signs relies on it: docs/CONTRACTS.md «Phase 9
   — fixes», O1); the probe objects deleted. A bucket set up before p9-fix needs the script run once more (the `up/`
   rule and the size probe) before the API gets its keys;
6. prints the values for `api.env` (`LEARN_S3_ENDPOINT=https://<region>.digitaloceanspaces.com`, `_REGION`, `_BUCKET`,
   `LEARN_CDN_BASE=https://<cdn host>`; `LEARN_S3_KEY` / `_SECRET` are the ones just typed — enter them with `sudoedit
   /etc/ecms/api.env` on the VPS, never into a chat or a file of the repository) and for `caddy.env`.

`node scripts/ops/learning-bucket.mjs --check` reads the settings back and probes the listing without writing anything.

**CORS for the players (Phase 9b — a production blocker of the P2 deploy; do it before the first protected video).**
A bucket set up before Phase 9b (or never through this script) lacks the merged rule's exposed headers: hls.js may not read a
segment from the CDN («تعذّر تشغيل الفيديو»), whatever the API says. From this machine (`npm ci` done: the script
imports `aws4fetch`), or on the VPS with the script copied into `/srv/ecms/current/api` (the release's `node_modules`
have `aws4fetch`; delete the copy afterwards), the five answers on standard input exactly as for the first run (the key
and the secret piped — over SSH's stdin on the VPS —, never an argument, never a file):
`node scripts/ops/learning-bucket.mjs --from-stdin --cors-only` — steps 1 and 3 only (the bucket's ACL, lifecycle and
other probes untouched): both rules written (idempotent: run it again at any time), read back, and one public probe
object read with an `Origin` through the CDN and on the bucket (`*`, no credentials), then deleted. Then the probe on a
real rendition, **always with an Origin** (the CDN keeps the first answer it fetched for its TTL — a week —, so a first
read without an `Origin` would keep an answer without the header; if that ever happens, purge that path in the
DigitalOcean console → Spaces → the bucket → Settings → CDN → Purge Cache):

```
curl -sI -H 'Origin: https://demo.ecms.tadreb.live' https://tadreb-ecms-learn.nyc3.cdn.digitaloceanspaces.com/<a key under lrn/v/…>
# → HTTP 200 … access-control-allow-origin: *   (and no access-control-allow-credentials)
```

**The CDN and the Origin header (p9b-fa).** The full run and `--cors-only` also print the CDN's own behaviour, read on
a NEW cacheable probe object of that run (deleted after; `--check` writes nothing, so it does not): one read through the
CDN WITHOUT an `Origin`, then one WITH `Origin: https://demo.ecms.tadreb.live`:
- `• the CDN varies by Origin: yes (Vary: Origin) … Access-Control-Allow-Origin: *` — the edge keeps an answer per
  Origin: a read without an Origin cannot spoil the answer the players get. Nothing to do.
- `• the CDN varies by Origin: no … Access-Control-Allow-Origin: *` — no `Vary: Origin`, but this time the second read
  was answered on its own (not from the first). Treat it as the next case all the same: the edge is not documented to
  vary, so what it did once is no promise.
- `• the CDN varies by Origin: no … Access-Control-Allow-Origin: none` + `! the CDN kept the answer of the read without
  an Origin` — the edge served the second read from the first: **one fetch of an object without an `Origin` keeps an
  answer without `Access-Control-Allow-Origin` for the edge's TTL (a week), and every hls.js viewer of that file then
  fails** («تعذّر تشغيل الفيديو»). What keeps us safe is that every fetcher sends an `Origin`: hls.js fetches by XHR
  (always CORS), and the player's `<video>` carries `crossorigin="anonymous"` (packages/client `corsVideo`, also on the
  browser's own HLS of an older iPhone, which fetches the CDN itself). So: never `curl` a segment, an init or a poster
  without `-H 'Origin: …'`, never open one in a browser tab; and if one was read without an Origin (a support check, a
  crawler), purge that path (Spaces → the bucket → Settings → CDN → Purge Cache) — purging `lrn/v/<32 hex>/` purges a
  whole video.
- `! the CDN's Origin behaviour could not be read` — the probe through the CDN failed (the CDN off: the run's other
  probes name it).

A rendition's key: `select cdn_prefix from lrn_media where kind='video' and status='ready' limit 1` in a center's
database gives `lrn/v/<32 hex>/a<n>`; a segment is `<that>/720p/init.mp4` or `<that>/720p/00001.m4s` (the renditions
`1080p` / `720p` / `480p` / `360p`, `poster.jpg` beside them; the playlists themselves come from the API, not the CDN). Then a full
`--check` once the rest of §15.2 is done. Rehearsed by `scripts/test/learning-bucket.spec.ts` (never against production).

**Without the bucket** (development, or a pilot before it): the API keeps the learning files on its own disk, under the
private media root (`PRIVATE_MEDIA_DIR`, never `FILES_DIR`: Caddy never serves them), and its "presigned" URLs are its
own `GET|PUT /api/public/learn-files/<token>` (an HMAC token per file, method and expiry). Caddy's `(api)` lets those PUTs
carry up to **50 MB** (the largest PDF, `LRN_UPLOAD_LIMITS.pdfMaxBytes`; a multipart part is 16 MiB); every other
`/api/*` body stays capped at 12 MB. **The disk copies are backed up:** the nightly `deploy/ecms-backup.sh` mirrors
`<private media root>/learning/` (`/var/lib/ecms/private-media/learning`) into the encrypted off-site copy like
`FILES_DIR` — `learning/current/`, a night's deletions in `learning/changed/<day>/` for 30 nights, the uploads in
progress left out; no folder yet is `learning: none` and no failure (§6.2 «The learning files on the disk», with the
restore). Only that folder: the rest of the private media root (the inbox's files with local storage) is still in no
copy. The bucket stays the production answer.
The browser PUTs a file to a presigned URL **path-style on `LEARN_S3_ENDPOINT`** (as the API's stores sign), which is why
the CSP's `connect-src` names that endpoint.

### 15.3 The SPA's CSP on center hosts (`common.caddy` `(learn_csp)`)

While `ECMS_LEARNING=on` is in `/etc/caddy/caddy.env` (the systemd drop-in `ecms-media.conf` loads that file, §12.4;
if `media-setup.sh` never ran, create it the same way: `[Service]` + `EnvironmentFile=-/etc/caddy/caddy.env`, then
`systemctl daemon-reload`) — with the bucket also **both** `ECMS_LEARN_S3_ORIGIN` (= `LEARN_S3_ENDPOINT`) and
`ECMS_LEARN_CDN_ORIGIN` (= `LEARN_CDN_BASE`) —, the SPA's answers on center hosts (Caddy's `(spa)` and ecms-site's
fallback, and the centers' fail-open) carry a policy that is today's plus, and only plus:

| Surface | Added (to today's policy, with the media CDN's origin when `ECMS_MEDIA_ORIGIN` is set) |
|---|---|
| Staff SPA and portal, without the bucket (a pilot on the API's disk) | `worker-src 'self'`; `frame-src 'self' https:` (Phase 9b, before it `https://www.youtube-nocookie.com`: a lesson from any platform, framed only after the press from the canonical embed the API stored — `learning/embed.ts`; the files go through the API: `'self'`) |
| Staff SPA (every center path but the portal's), with the bucket | the same, and `connect-src` + the bucket's endpoint + the learning CDN (uploads, P2's playlists); `img-src`, `media-src` + the learning CDN |
| Portal (`/portal`, `/portal/*`), with the bucket | the same without the bucket's endpoint: a PDF opens as a page of its own (a presigned link), never fetched |
| Console, platform host | unchanged (`(learn_csp)` is imported on center hosts only) |
| Center site pages (`/learn*` included) | ecms-site's own CSP (KaTeX's CSS and fonts are self-hosted: nothing to add; Phase 9b: a `/learn/<slug>` page showing a free preview from a platform other than YouTube gets `frame-src https:`, every other page as before) |

`frame-src` keeps `'self'` (before, frame-src fell back to `default-src 'self'`: the website builder's preview frame). No
`unsafe-eval`, no `blob:` worker, no third-party script. `ECMS_LEARNING` unset (or anything but `on`): every answer
exactly as before, whatever the origins say; one origin alone is no bucket (`scripts/test/caddy-learning.spec.ts` pins
every policy, in every state of the variables, on a real Caddy).
Mechanics: `(learn_csp)` is imported INSIDE the handle blocks that answer the SPA (`(center_spa)` wraps `(spa)`; the site
route), so its `?` defaults run inside `(common)`'s pair and take its place by nesting — the host's top-level routes stay
as before (their order is what keeps `/__site` first, §4.1). Locally: `ECMS_LEARNING=on [ECMS_LEARN_S3_ORIGIN=…
ECMS_LEARN_CDN_ORIGIN=…] deploy/local-caddy/run.sh` (the origins both or neither, only with the switch; bare http(s)
origins, e.g. the fake S3's).

### 15.4 `/learn` on center hosts, and the learning images

`/learn` and `/learn/*` (the public catalog, «التعلّم الإلكتروني») are `SITE_PATHS` (the `@centerSite` matcher equals
the list): ecms-site answers them. For a center whose site snapshot has no `learn` (learning not open, or no public
course) it answers the SPA's `index.html` bytes — exactly what Caddy served there before — on a published, an
unpublished and a locked center alike; with the switch off (`center`) they stay the SPA's. The staff's `/learning` is
never a site path. A lesson or question image is stored like the site's (`t<id>/lrn/<aa>/<sha>-<w>.webp`): a name
missing from disk is a media miss (`files.caddy`: the 302 to the media CDN with `ECMS_MEDIA_CDN`, §12.4); a learning
SVG (a diagram's, a molecule's) missing from disk is proxied from that CDN with the sandbox CSP and nosniff instead
(security review #11); a PDF or a source is never a file Caddy serves.

**The pages (L-S1).** The snapshot carries `learn` only while learning is OPEN for the center (the platform lists it,
the portal is listed and on, «التعلّم» on, not `billing_only`) and a course is published as public; then `/learn` lists
the public courses and `/learn/<slug>` shows one (description, outline, free previews, «ابدأ التعلّم» → the portal's
sign-in, «استفسر عن الاشتراك» → `/register?learn=<slug>`), and the sitemap lists them. It is built when the site is
published («نشر الموقع») and with the data refresher's rebuild, which also follows a course change without a publish
(p9-int): the refresher's activity check fingerprints the learning tables too (courses, units, lessons, cover images,
the center's switch), so a course published, unpublished, edited, archived or made / no longer public — or a lesson or
unit of it — reaches the published site within about two minutes while staff are working in the center (the daily
sweep is the backstop); a change of the platform's «التعلّم» availability marks the centers it adds or removes, like
the portal's. `learn` takes at most 160 KB of the 512 KB payload and never the room the pages need (the oldest courses
go first). Formulas are drawn on the server (KaTeX); a page with one links `/media/katex/katex.min.css` and its fonts
from the web build (the SPA's own copy, W1's `scripts/sync-learning-assets.mjs`): after a deploy,
`curl -sI https://<center>/media/katex/katex.min.css` → 200 **`text/css`** (a missing file answers the SPA's
`index.html`, `text/html`: the formulas then show unstyled).

## 16. «ecms-transcode», the video worker (Phase 9b)

The worker of protected video (docs/PHASE9-LMS-PLAN.md §4.6, §5; the code `apps/transcode`, zero runtime dependencies):
it claims a queued video from the API (the console host, `/api/worker/v1/*`, its own token), downloads the source by a
presigned URL, makes the ladder (720p / 480p / 360p; 1080p only for a center that enables it) with ffmpeg, encrypts
every segment (AES-128, a key per 60-s group; the keys go to the API, never to the bucket), uploads them to the learning
bucket and completes the job. It holds no DB credential, opens no port, writes only `/var/lib/ecms-transcode` and
`/run/ecms-transcode`, and signals nothing but its own ffmpeg. **It runs on the current 2 GB box** (owner, 2026-10-22;
the 4 GB resize comes later and is no prerequisite), under hard limits, and **the live API always wins** (§16.6).

| Path | What |
|---|---|
| `/srv/ecms-transcode/current` → `releases/<ts>` | the release (`dist/`, an ESM `package.json`, `VERSION`); 3 kept |
| `/etc/ecms/transcode.env` (**root:root 0600**: systemd reads it as root) | `ECMS_API_URL`, `WORKER_ID`, `LEARN_S3_ENDPOINT` (+ optional `TRANSCODE_*`, §16.6) — **never the token** |
| `/etc/ecms/transcode.token` (**root:root 0600**) | the worker token, one line: the unit hands it over as standard input (`StandardInput=file:`), never in an environment (§16.3) |
| `/var/lib/ecms-transcode/work` (0700) | one job's source and clear segments while it runs — emptied before every start, after every stop and at every job's end |
| `/run/ecms-transcode/state.json` | the worker's (its own runtime directory): `{state: idle | working | paused, job, stage, rendition, progress, pauseReason, reasons, draining}` — root only reads it (as the worker's user where it prints it) |
| `/run/ecms-transcode-flags/pause`, `…/drain` | root's flags in **root's** directory (root:root 0755, created by the unit's first start; the worker only reads it): pause (deploy.sh, ecms-backup.sh), drain (deploy-transcode.sh) |

### 16.1 ffmpeg: the distro package (decided)

**The VPS runs Ubuntu 26.04.1 LTS (read on the VPS, 2026-10-22): its `ffmpeg` package is 7:8.0.1-3ubuntu2, installed
with apt — not a static build.** S4 benchmarked Ubuntu 24.04's 6.1.1-3ubuntu5 on the workstation (docs/CONTRACTS.md
«Phase 9b — step 0»); the worker was then verified against the real target in an `ubuntu:26.04` container with
`apt-get install --no-install-recommends ffmpeg nodejs` (ffmpeg 8.0.1-3ubuntu2, node 22.22.1, Ubuntu's): every spec of
apps/transcode that runs the real ffmpeg passes unchanged — the encode / probe / ladder / poster arguments, the
`-progress` `out_time_us` lines, ffprobe's JSON fields, the scale rounding, the AES-128 fMP4 HLS output decrypted and
read back, the duration-spoof refusals — and with `-loglevel warning` 8.0.1 prints no deprecation for any of our
arguments (no `-vsync`, no removed HLS flag); the outputs are the same streams (H.264 High at levels 3.1 / 3.0, AAC-LC
48 kHz stereo, the same playlists). On the 2-minute 1080p30 sample at one core / 700 MB (the bench, `-threads 1`):
the ladder in 216 s with 8.0.1 vs 235 s with 6.1.1 (≈ 8 % faster), ffmpeg's peak RSS 282 MB vs 263 MB (≈ +20 MB, inside
S4's 310 MB and the unit's 700M), the same segment sizes; no argument changed. apt verifies its signatures (the
checksum a static build would need by hand); and ffmpeg parses files the centers upload, so its **security updates must
keep arriving** through `unattended-upgrades` with the rest of the system — a pinned static binary would need a person to
follow every ffmpeg CVE. No `apt-mark hold`. The worker reports its ffmpeg version with every claim (stored with its
`learning_workers` row), and `node dist/main.js check` refuses an ffmpeg below 6 (6.1.1 keeps working: the specs pass
on both). The cost: about 120 MB of packages, nothing compiled. A static build (johnvansickle's, pinned by sha256 in this
section) is the fallback only for a droplet that is not Ubuntu.

### 16.2 Install (the owner present, off-peak 23:00–08:00 Cairo; each step checked before the next)

0. **Backup and facts:** `ssh root@162.243.84.124 'systemctl start ecms-backup && journalctl -u ecms-backup -n 30 --no-pager'`;
   then `lsb_release -ds; apt-cache policy ffmpeg | head -3; nproc; free -m; df -h /; /usr/bin/node -v; cat /proc/sys/kernel/yama/ptrace_scope`
   — **Ubuntu 26.04.1 LTS, ffmpeg `Installed: (none)` / `Candidate: 7:8.0.1-3ubuntu2`** (read 2026-10-22: the version §16.1
   verified; another candidate → `bash apps/transcode/test/e2e/distro-check.sh 26.04` here first: the specs against that
   release's own ffmpeg and node, `BENCH=<sample>` for the timing), 2 CPUs,
   ≥ 1.4 GB available, **≥ 20 GB free** (a 4 GiB source needs 4 × 2.2 + 8 GiB), node v22, ptrace_scope 1 (§16.3).
1. **ffmpeg:** `apt-get update && apt-get install -y --no-install-recommends ffmpeg && ffmpeg -hide_banner -version | head -1 && ffprobe -hide_banner -version | head -1`.
2. **The user and directories:**
   ```bash
   useradd --system --home /var/lib/ecms-transcode --shell /usr/sbin/nologin ecms-transcode
   install -d -o ecms-transcode -g ecms-transcode -m 0700 /var/lib/ecms-transcode /var/lib/ecms-transcode/work /var/lib/ecms-transcode/bench
   install -d -m 0755 /srv/ecms-transcode /srv/ecms-transcode/releases
   ```
3. **The token, made ON THE SERVER and never printed** (its sha256 goes to the API; one heredoc, nothing in argv or the
   history; the API's env backed up first). The token goes to its OWN root-only file — never into `transcode.env` or any
   environment: ffmpeg runs as the worker's user and can read whatever that user can (security review #8, §16.3):
   ```bash
   ssh root@162.243.84.124 'bash -s' <<'SH'
   set -euo pipefail; umask 077
   cp -p /etc/ecms/api.env /etc/ecms/api.env.bak-$(date +%Y%m%d%H%M%S)
   T=$(/usr/bin/node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')
   S3=$(sed -n 's/^LEARN_S3_ENDPOINT=//p' /etc/ecms/api.env | tail -1)
   printf '%s\n' "$T" > /etc/ecms/transcode.token
   printf 'ECMS_API_URL=https://admin.ecms.tadreb.live\nWORKER_ID=vps1\nLEARN_S3_ENDPOINT=%s\n' "$S3" > /etc/ecms/transcode.env
   chown root:root /etc/ecms/transcode.token /etc/ecms/transcode.env; chmod 0600 /etc/ecms/transcode.token /etc/ecms/transcode.env
   sed -i '/^LEARN_WORKER_TOKEN_SHA256=/d;/^LEARN_WORKER_ALLOWED_IPS=/d' /etc/ecms/api.env
   printf 'LEARN_WORKER_TOKEN_SHA256=%s\nLEARN_WORKER_ALLOWED_IPS=162.243.84.124,2604:a880:0:202a:0:1:67fe:b000\n' "$(printf '%s' "$T" | sha256sum | cut -d' ' -f1)" >> /etc/ecms/api.env
   unset T
   systemctl restart ecms-api; sleep 3; curl -fsS http://127.0.0.1:3000/api/public/health >/dev/null && echo "api healthy"
   SH
   ```
   **Both of the VPS's addresses** go in `LEARN_WORKER_ALLOWED_IPS`: the VPS resolves `admin.ecms.tadreb.live` to its own
   IPv6 address and calls itself over IPv6, so the API sees `2604:a880:0:202a:0:1:67fe:b000`, not the IPv4 (2026-10-23:
   with the IPv4 alone, `check` answered `GET config: 401`). Read them with `getent ahosts admin.ecms.tadreb.live` and
   `ip -br addr` if the droplet ever changes.
   (No `LEARN_S3_ENDPOINT` in api.env yet = no bucket: the worker's URL check then allows the API's host only, and the
   API hands out no job — protected video needs the bucket and its CDN, §15.2.)
4. **The code:** `bash scripts/deploy-transcode.sh --dry-run`, then `bash scripts/deploy-transcode.sh` (§16.5; without the
   unit it uploads and switches only; its pre-flight refuses an env file that is not root:root 0600 or that sets
   `WORKER_TOKEN`, a token file that is not root:root 0600 or not one 43-character line, and `kernel.yama.ptrace_scope` 0).
   Then, as the worker's user, the env and the token handed over exactly as the unit does (systemd reads the env file;
   root's shell opens the token file as the command's standard input — never in argv or an environment):
   `ssh root@162.243.84.124 'systemd-run --wait --pipe --collect --quiet -p User=ecms-transcode -p Group=ecms-transcode -p EnvironmentFile=/etc/ecms/transcode.env -p Environment=TRANSCODE_TOKEN_STDIN=1 -p WorkingDirectory=/srv/ecms-transcode/current /usr/bin/node dist/main.js check < /etc/ecms/transcode.token'`
   → every line ✓ (the env, ffmpeg, ffprobe, the work directory, the worker token «from standard input», `GET config:
   200`; the runtime and flag directories are ✗ until the unit has run once — expected here).
5. **The benchmark in place, BEFORE the unit is enabled** (§16.4): the 5-minute synthetic sample now; the owner's real
   60-minute lecture the same night if the 5-minute one is clean. Recalibrate §16.7's table from its numbers before
   any promise to a center.
6. **The unit:**
   ```bash
   scp deploy/systemd/ecms-transcode.service root@162.243.84.124:/etc/systemd/system/
   ssh root@162.243.84.124 'systemd-analyze verify /etc/systemd/system/ecms-transcode.service && systemctl daemon-reload && systemctl enable --now ecms-transcode && sleep 5 && systemctl is-active ecms-transcode && cat /run/ecms-transcode/state.json'
   ```
   → `active`, `"state":"idle"` (or `"paused"` with `off_peak_only` / `day_duty` by day). `journalctl -u ecms-transcode -n 20`:
   `worker started` (ffmpeg 8.0.1-3ubuntu2, threads 1), `config received`.
7. **The first real job** (R4, a demo lecture), with the owner: `journalctl -u ecms-transcode -f`, the console's
   «معالجة الفيديو», `free -m` and the API's p95 (`GET config`'s `api.p95Ms`, in the worker's `guards:` lines).

**Rollback:** `systemctl disable --now ecms-transcode` (queued videos wait; nothing else changes); then, if wanted, the
two `LEARN_WORKER_*` lines out of api.env + `systemctl restart ecms-api`, `apt-get remove ffmpeg`, `userdel ecms-transcode`.

### 16.3 The unit (`deploy/systemd/ecms-transcode.service`)

**The bucket's internal address (2026-10-23).** From the droplet, `nyc3.digitaloceanspaces.com` resolves to DigitalOcean's
internal Spaces address (`10.100.15.254` today), inside the 10/8 the unit denies — the first real job's source download
failed («source GET failed: fetch failed», retried) until `/etc/systemd/system/ecms-transcode.service.d/spaces.conf`
allowed exactly that address. `scripts/deploy-transcode.sh` rewrites the drop-in from DNS on every deploy (then
`daemon-reload`); after a manual change: `getent ahosts nyc3.digitaloceanspaces.com`, edit the drop-in,
`systemctl daemon-reload && systemctl restart ecms-transcode`. `check` and `bench` run outside the unit's network rules,
so they cannot catch this: the first real job (§16.2 step 7) is the test.

**Who can read what (security review #8, before the worker's first install).** ffmpeg / ffprobe decode files a center
uploaded, and they run as the worker's user, so the design assumes a decoder bug hands that user to an attacker:
- **The token is in no environment and no file that user can open.** `/etc/ecms/transcode.env` is root:root 0600 and
  holds no secret (systemd reads it as root, before the user switch); the token is `/etc/ecms/transcode.token` (root:root
  0600), which systemd opens as root and hands over as standard input (`StandardInput=file:`, with
  `Environment=TRANSCODE_TOKEN_STDIN=1`); the worker reads it once and closes the descriptor. `/proc/<worker>/environ`
  therefore holds no token (the worker refuses to start with both `WORKER_TOKEN` and the switch), and the worker's
  memory — where the token lives — is closed to its own children under `kernel.yama.ptrace_scope` ≥ 1 (Ubuntu's
  default; the pre-flight refuses 0): a child may not ptrace, `process_vm_readv` or open `/proc/<parent>/mem` of its
  parent. A credential (`LoadCredential=`) would NOT do: its file is readable by the service's user, ffmpeg included.
  apps/transcode/test/job.spec.ts proves it on a real run (a spy ffprobe reads its parent's environ — no token — and is
  refused its memory).
- **Nothing a child starts outlives it:** after each ffmpeg / ffprobe the worker SIGKILLs every other process in its own
  unit's cgroup (a daemon an exploit left behind to read the next center's source).
- **Root never writes into a directory the worker owns:** the pause / drain flags are in `/run/ecms-transcode-flags`,
  root:root 0755, created by the unit's first `ExecStartPre=+…` (root, unconfined); the worker only reads it (`check`
  says so). `/run/ecms-transcode` (the worker's) keeps only its `state.json`, which the scripts read (deploy-transcode.sh
  as the worker's user, `sudo -u`, wherever it prints it; deploy.sh's yes / no grep refuses a symlink). The worker's user
  can no longer make root create a file anywhere (`/etc/nologin` through a planted symlink).
- **The network:** `IPAddressDeny=localhost link-local multicast` + the private ranges (10/8, 172.16/12, 192.168/16,
  100.64/10, fc00::/7), with `IPAddressAllow=` only the resolver stub (127.0.0.53, 127.0.0.54): never this box's own
  services (the API and ecms-site on 127.0.0.1 — `/internal/*` —, **Caddy's admin endpoint on localhost:2019**, which
  reconfigures the front door), the droplet's metadata service (169.254.169.254) or the VPC. **No allowlist**
  (`IPAddressAllow=` of the real destinations): the worker reaches the API by its public name (this box's public
  address — fine to allow) and the learning bucket's endpoint and CDN, whose addresses DigitalOcean neither publishes
  per service nor keeps stable (`IPAddressAllow=` takes addresses, not names); allowing DigitalOcean's whole ranges
  would admit any droplet an attacker rents, so it would protect nothing. Egress by name needs a proxy — not worth it
  for a process that holds no secret it may send anywhere.
- **Not done (the next step if the worker ever leaves this box's single tenant of trust):** ffmpeg / ffprobe as a
  SECOND system user without any network — a socket-activated template unit (`ecms-transcode-ff.socket`, `Accept=yes`,
  `ecms-transcode-ff@.service` with `User=ecms-transcode-ff`, `PrivateNetwork=yes`, `IPAddressDeny=any`), a small runner
  that takes `{bin, args}` over the socket and relays the progress lines and stop / continue / kill, the work directory
  shared through a group (setgid, `UMask=0007`), both units in an `ecms-transcode.slice` carrying today's
  `CPUQuota=100%` / `MemoryHigh=550M` / `MemoryMax=700M` (S4's budget is ffmpeg's plus the worker's page cache), the
  OOM count and the own-load reading reported by the runner (the worker's cgroup would no longer hold ffmpeg). It
  removes ffmpeg's network and the worker's memory from a decoder exploit's reach altogether; it is not needed for the
  token (above) and adds a second unit, user and group to install and watch, so it waits.

§5.7 of the plan as written, with the owner's 2 GB values: `CPUQuota=100%` (one core at most), `MemoryHigh=550M`
(the page cache reclaimed first: S4's peak is mostly cache), `MemoryMax=700M`, `MemorySwapMax=0`, `Nice=19`,
`CPUSchedulingPolicy=batch`, `IOSchedulingClass=idle`, `CPUWeight=10`, `IOWeight=10`, `OOMScoreAdjust=900` (and each
ffmpeg raises its own score to 1000: it is the one killed), `TasksMax=64`; the sandbox (ProtectSystem=strict, its two
directories writable, no capabilities, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `SystemCallFilter=@system-service`).
Beside the plan: `KillMode=mixed` (SIGTERM to the worker alone — it stops its ffmpeg's group and empties the work
directory; whatever is left at 30 s is SIGKILLed with the whole cgroup), `LimitCORE=0` (the content keys are in its
memory), `UMask=0077`, the work directory created before it is emptied, `ConditionPathExists` on the release.
`systemd-analyze verify` is clean (apps/transcode/test/deploy.spec.ts runs it).

### 16.4 The benchmark (`node dist/main.js bench`)

It runs the job's own ffmpeg commands (the same ladder, `-threads 1`) rendition by rendition and measures wall, CPU,
frames per second, ffmpeg's peak RSS, the cgroup's memory peak and OOM kills, and the API's p95 every 15 s (`--api`);
then the hours of encoding per lecture-hour and the lecture-hours a day (9 h of night + 15 h × the day duty). **Under
the unit's limits**, as the worker's user, the worker itself not running:
```bash
ssh root@162.243.84.124 'systemd-run --unit=ecms-transcode-bench --wait --pipe --collect \
  -p User=ecms-transcode -p Group=ecms-transcode -p EnvironmentFile=/etc/ecms/transcode.env -p Environment=TRANSCODE_TOKEN_STDIN=1 -p WorkingDirectory=/srv/ecms-transcode/current \
  -p CPUQuota=100% -p MemoryHigh=550M -p MemoryMax=700M -p MemorySwapMax=0 -p Nice=19 -p CPUSchedulingPolicy=batch -p IOSchedulingClass=idle \
  -p OOMScoreAdjust=900 -p LimitCORE=0 -p NoNewPrivileges=yes -p ProtectSystem=strict -p ProtectHome=yes -p PrivateTmp=yes -p ReadWritePaths=/var/lib/ecms-transcode \
  /usr/bin/node --max-old-space-size=128 dist/main.js bench --minutes 5 --api < /etc/ecms/transcode.token'
```
- **5 minutes** (synthetic: S4's 1080p30 «lecture» — a board with changing text, a moving «teacher», camera noise, AAC —
  60 s generated, not counted, then repeated): about 25 minutes in all on the VPS.
- **The owner's real 60-minute lecture** (the same command with `--source /var/lib/ecms-transcode/bench/lecture.mp4`
  instead of `--minutes 5`; copy it there with `scp`, then `chown ecms-transcode:ecms-transcode` it): ≈ 2.5–3.5 h —
  start it by 04:00 Cairo so it ends in the window; `rm` the file afterwards (it is a center's content).
- The last line, `BENCH {…}`, is the record: paste it into docs/CONTRACTS.md with the date. **Read:** ffmpeg's peak RSS
  (S4: 310 MB at 720p) and `oomKills 0`; `apiP95MaxMs` (the API must stay < 150 ms, §15.2 of the plan); `etaHoursPerLectureHour`.

### 16.5 Deploys, backups and the worker's own release

- **`scripts/deploy.sh`** (the API): when `/run/ecms-transcode-flags` exists (root's: a real directory, never a symlink)
  it drops `/run/ecms-transcode-flags/pause` before the
  migrations — the worker SIGSTOPs ffmpeg's process group within 2 s and claims nothing; the deploy waits up to 5 s for
  `state.json` to say `paused` — and removes it after the checks **and on every exit path** (its trap): a failed check,
  a failed migration, `--rollback`. A flag a dropped connection leaves behind is ignored (and logged) after 60 min.
- **`deploy/ecms-backup.sh`**: the worker sees `ecms-backup.service` active (its cgroup, `TRANSCODE_PAUSE_UNITS`) and
  pauses for the whole backup by itself; run by hand as root the script also drops the flag (in
  `/run/ecms-transcode-flags`, never through a symlink) around the dumps.
- **`scripts/deploy-transcode.sh`** (the worker): builds here, pre-flight (read-only: node 22, ffmpeg ≥ 6, the user, the
  env file root:root 0600 with its keys and WITHOUT `WORKER_TOKEN` — never a value —, the token file root:root 0600 and
  its shape, `kernel.yama.ptrace_scope` ≥ 1, the flag directory root's 0755, the work directory, the unit), uploads to
  `releases/<ts>`, then the **drain** flag in `/run/ecms-transcode-flags` (the job in hand finishes, nothing new is
  claimed), waits until `state.json` (read as the worker's user) says `"job":null` (up to
  2 h; else exit 1: the old release keeps running, the new one is removed), switches `current`, restarts and checks
  that the unit's MainPID wrote `state.json`; a failed check switches back. `--dry-run` (the build and the pre-flight
  only), `--rollback [<ts>]`. The drain flag goes on every exit path; the worker ignores one older than 3 h.
- After an API deploy that changes the worker protocol's major (never planned): deploy the worker first; until then
  it answers 426 and the worker idles (`journalctl`: «the API speaks another worker protocol»).

### 16.6 The guard rails (every 5 s; the flags every second) and their knobs

| Guard | Pauses when | Resumes | Knob (transcode.env) |
|---|---|---|---|
| console | «معالجة الفيديو» → paused | at once | the console |
| deploy / backup | the pause flag (< 60 min old), or ecms-backup.service running | at once | `TRANSCODE_FLAG_MAX_AGE_MIN`, `TRANSCODE_PAUSE_UNITS` |
| API down | the job's calls fail (backoff 5 s → 5 min; the lease kept by the heartbeat) | the next answer | — |
| memory | MemAvailable < 350 MB or memory PSI some avg10 > 10 % | 120 s above 450 MB and < 5 %; **15 min of it stops the job** (failed `resources`, retried later) | `TRANSCODE_MEM_AVAIL_{PAUSE,RESUME}_MB`, `TRANSCODE_MEM_PSI_*`, `TRANSCODE_MEMORY_ABORT_MIN` |
| disk | free < 8 GiB during a job (and no claim below it) | free ≥ 9 GiB; **30 min of it → failed `disk`** (retried) | `TRANSCODE_MIN_FREE_DISK_GB`, `TRANSCODE_DISK_ABORT_MIN` |
| API health | p95 > 300 ms sustained (the lower of the last two GET config answers, a minute apart), RSS > 85 % of its MemoryMax, or its memory PSI > 10 % | 120 s below 200 ms / 80 % / 5 % | `TRANSCODE_API_P95_*_MS`, `TRANSCODE_API_RSS_*` |
| load | load1 − the worker's own runnable threads > 1.5 | 120 s below 1.0 | `TRANSCODE_LOAD_PAUSE`, `TRANSCODE_LOAD_RESUME` |
| CPU pressure | /proc/pressure/cpu some avg10 > 40 % | 120 s below 20 % | `TRANSCODE_CPU_PSI_*` |
| the time | outside 23:00–08:00 Cairo: the day duty (the console's `dayDuty`, 0.5 = 60 s on / 60 s off), capped by `TRANSCODE_DAY_DUTY` (0.5); 0 = night only | — | the console, `TRANSCODE_DAY_DUTY`, `TRANSCODE_OFF_PEAK_FROM/TO` (until the first config) |
| wall clock | a job active (pauses excluded) longer than its duration × 8 (≥ 30 min, ≤ 24 h) | — | failed `timeout` (retried) |
| a source's length (security review #2) | the probe: the container's duration, the video stream's (or Matroska's DURATION tag), its samples ÷ fps, and an audio track running past the picture disagree by more than max(12 s, 5 %) → failed `unsupported` (permanent; the longest agreeing measure is the duration the API checks against «أقصى مدة للفيديو»). Every encode and the poster write at most that duration + 2 s (`-t`, an output option); ffmpeg's `out_time` past it + 12 s → killed, failed `unsupported` (permanent) | — | — |
| a rendition's watchdog (security review #2) | one rendition's ffmpeg RUNNING (its SIGSTOPped time — the day duty, every pause — not counted) longer than max(20 min, duration × 3 × its weight: 1080p 1.8, 720p 1, 480p 0.8, 360p 0.57; ≈ twice S4's slowest rate on a VPS core) → its group killed, failed `resources` (permanent) | — | — |

Every change of the reasons is one `guards:` line in the journal (load1, the others' load, PSI, MemAvailable, free
disk, the API's p95). `TRANSCODE_THREADS` (1) stays 1 under `CPUQuota=100%` (S4); raise both only on a droplet.

### 16.7 Capacity on the 2 GB box (to be recalibrated by §16.4)

| | Value |
|---|---|
| a 60-minute lecture at full speed (720p + 480p + 360p, one core) | **≈ 2.5–3.4 h** (S4: 2.07 h on a faster laptop core; a Xeon vCPU 1.2–1.6× slower) |
| the night (23:00–08:00, 9 h) | ≈ 2.6–3.6 lecture-hours |
| the day (15 h at duty 0.5) | ≈ 2.2–3.0 lecture-hours |
| **a day** | **≈ 5 lecture-hours (4.8–6.6), less whenever the guard rails pause for the API** — night only (`TRANSCODE_DAY_DUTY=0`): ≈ 2.6–3.6 |
| memory while encoding | the worker's cgroup ≤ 700 MB (ffmpeg ≈ 250–310 MB RSS + node ≈ 60 MB + page cache); MemAvailable ≈ 1 GB left on the 1962 MiB box with the API (installed unit: 650M max), ecms-site and Caddy |
| disk per job | the source + one clear rendition (S4: 0.65 GB per lecture-hour for the whole ladder); the source goes after the last encode |
| **the storage estimate** (the second Phase 10 review, F2: `@ecms/shared` LRN_LADDER_MEASURED_KBPS × LRN_VIDEO_ESTIMATE_SAFETY) | S4's measured output per rendition — 720p 364 MB/h ≈ 810 kbit/s, 480p 171 ≈ 380, 360p 109 ≈ 240; 1080p not measured: 720p's share of its maxrate (0.43) × 1080p's ≈ 1,550 — × 1.5 = 2,145 kbit/s ≈ **0.97 GB per lecture-hour** (with 1080p 4,470 ≈ 2.0 GB); the bound (maxrate) is 3,527 ≈ 1.59 GB (7,264 ≈ 3.27 GB). An upload is refused only when the room left is below the estimate; it then holds min(bound, room) — so one video may hold all the room left until its conversion completes: other uploads are refused meanwhile, the 409 naming the bytes videos hold (Q1, `videoReserved`; the page: «مساحة محجوزة لفيديوهات قيد المعالجة…»). A retry fits by the same rule, its original free (as once processing starts) and no 1080p below a 1080p source (Q1). **Recalibrate both constants from §16.4's real lecture** (a seed-free code change: saas-plans.ts) |

A center uploading more than that a day waits; a queue older than 24 h is the console's «قائمة المعالجة طويلة» —
the signal for a CPU-optimized droplet running the same release (§5.8 «Moving it later» of the plan) or the resize.

### 16.8 Incidents

- **The worker token leaked:** a new token into `/etc/ecms/transcode.token` (root:root 0600; §16.2 step 3's heredoc
  without the env-file line; keep the old digest in `LEARN_WORKER_TOKEN_SHA256`, comma-separated, until the worker
  restarted with the new one), then remove the old digest and restart ecms-api.
- **Paused for good:** `cat /run/ecms-transcode/state.json` — `reasons` says why; a stale `pause` / `drain` flag:
  `rm /run/ecms-transcode-flags/{pause,drain}`.
- **A video fails again and again:** the console's job row (`failure`, `last_error`); `journalctl -u ecms-transcode`
  around it (`ffmpeg failed` lines carry ffmpeg's last error, never a path or URL). `storage_full` (F2) is not the worker's:
  the center's learning storage could not hold the renditions at the probe — its original is kept 7 days; the owner adds
  a pack or deletes files, then «إعادة المحاولة» (the API re-reserves; 409 learn_quota_exceeded while it does not fit —
  Q1: no stricter than the upload: the original free, the ladder of the height the probe kept with its refusal).
- **Ops alert `learning_storage_overshoot`** (subject `t:<id>`; {mediaId, bytes, reserved, used, limit}): a video's
  renditions came out larger than its reservation — it completed (nothing is deleted, playback works); the center may be
  over its limit (its uploads are refused until space frees). Several of them mean the estimate (§16.7) is too low for
  real footage: recalibrate. Acknowledge it in /admin › التنبيهات.
- **Ops alert `learning_video_stuck`** (subject `t:<id>`; {total, since, newest}): the center has videos still
  `uploaded` / `queued` 7 days after their upload (the daily center pass; only where protected video is on for the
  center, and only when the stuck videos grew since the last alert — more of them or a newer one —, so the same rows never
  reopen it after an acknowledgement): the worker down or paused for good, its month's conversion budget spent
  («معالجة الفيديو», the job's wait reason). Their originals count against the center's storage from the 7th day. The same daily pass purges again the
  older attempts' segments of a video ready in the last 14 days (a retry's leftovers).
- **Tenant migration 0020** (F2, expand-only): `lrn_media_failure_chk` gains `storage_full`. A code rollback keeps
  working; a row the newer release failed `storage_full` shows its failure without words in the previous release.
- **Local rehearsal:** `bash apps/transcode/test/e2e/local-stack.sh` (a throw-away platform DB `ecms_platform_9b2`,
  video-core's API on :3462 with the fake bucket on :3562 / CDN :3662, a 2-minute 1080p sample uploaded by the owner,
  the worker under the unit's limits with `systemd-run --user`, then test/e2e/verify.mjs: the manifest, the sealed keys,
  every object, every rendition decrypted from the CDN and read by ffprobe). Specs: `npx vitest run --config apps/transcode/vitest.config.ts`.

## 17. Sales: the new-trial alert and the centers' activation

Two owner decisions (2026-10-24; docs/CONTRACTS.md «Sales — the new-trial alert and activation tracking»). Both ship OFF
or read-only: the release changes nothing anyone sees until the owner switches the alert on.
- **The new-trial alert:** when a self-serve signup creates a center (its signup reaches `done`), ONE WhatsApp-or-SMS
  message to the sales phone through mediafish (template `sales_new_trial`): the center and its governorate, the owner's
  name and mobile, the plan, the campaign source — so sales can call within 24 h. Console «إعدادات المنصة» › «التسجيل
  الذاتي» › «تنبيه المبيعات»: the switch «تنبيه المبيعات بكل مركز جديد» (off) and «رقم محمول المبيعات» (prefilled
  01125353363). Owner only.
- **Activation:** every hour (job `tenant-activity` in /admin/health) the API reads each ACTIVE center's own database —
  counts and first dates only — into `tenant_activity` (platform migration 0019, expand-only). A center is «بدأ العمل
  خلال 3 أيام» when its first attendance came within 72 h of its creation. Shown in the centers list (columns «النشاط»
  and «بدء العمل», with filters), on the center's page (card «النشاط») and on the dashboard (under «مسار التسجيل»); the
  media buyer's funnel counts `activated` and `with_students` per ad.

### 17.1 The owner's runbook, in order

1. **Deploy** this release as usual (`scripts/deploy.sh`; `migrate` applies platform 0019: one new table, NOWAIT on
   `tenants`, no data change). The first activity read runs 30 s after the API starts, then hourly.
2. **Upgrade mediafish's OTP module** on https://api.tadreb.live (the live Odoo, with the owner; §13's care: back up
   the database and the filestore first): `-u mf_ecms_billing_otp` alone (19.0.1.6.0: no schema change; the api and
   cart modules are unchanged), then restart every worker. Check «ECMS Pro › Configuration › Notification Templates»:
   `sales_new_trial` «المبيعات — مركز جديد في الفترة التجريبية» is there (an install or upgrade never changes an
   existing template). A WhatsApp utility template may be attached to it later (mediafish `doc/API.md`); until then the
   alert goes by SMS.
3. **Switch the alert on** in the console (§17 above), check the phone, «حفظ».
4. **The first alert arrives with the next signup** that reaches `done` (instant, or an assisted one once approved). No
   test message is sent at switch-on.

Order matters: switched on BEFORE step 2, the first alert fails `template_not_found` and the next ones are not even
queued for a day (queueNotification's rule for a template mediafish said it lacks).

### 17.2 When an alert did not arrive

- The setting: on, with a phone (`GET /api/platform/settings/sales`).
- The op: `select state, last_error, attempts, updated_at from billing_ops where kind = 'send_notification' and
  subject_ref = '<tenantId>.sales_new_trial'` (read-only). No row: the switch was off at that moment, mediafish was not
  ready (no healthy ping with the OTP bridge), or the template had failed within the last day; the API logs
  `sales alert queued` (info) or `sales alert not queued` with the reason (debug) for the signup. `failed` with
  `template_not_found`: step 2. A finished op loses its phone and params after 30 days (billing retention).
- mediafish: «ECMS Pro › OTP Deliveries» (kind notification, the masked phone, the channel and the reason).
- One alert per center, ever (dedupe `<tenantId>.sales_new_trial`): a retried signup or a repeated provisioning callback
  never sends a second one.

### 17.3 Activation: reading it, and when a center is not read

- `tenant-activity` failed in /admin/health = some centers could not be read this hour (`activity not read for N of M
  centers`; the log line `center activity not read` names each one): a center's database down or a read held past the
  5 s statement timeout. The others are read; the failing one keeps its last row and is tried the next hour.
- A suspended, archived or failed center is never read: its last row stays (without one, its card says it was not read yet).
- First dates never move later: a student deleted or a sheet saved again keeps the earliest moment ever seen.
- Rollback: the previous release ignores `tenant_activity`; the table stays (expand-only).
- **The media buyer's funnel** (`scripts/campaign/media-buyer/funnel.mjs`) reads `tenant_activity`: install the new script
  on the server only after this release's migration ran (the lead does it after the deploy).

### 17.4 The getting-started messages to new trials

Owner decision 2026-10-30 (`apps/api/src/commerce/lifecycle/activation-nudges.ts`). At most two WhatsApp-or-SMS messages
to the owner of a self-serve trial who ticked the marketing consent, while the center has not taken attendance:
`activation_students` (no student a day after the center's creation), `activation_attendance` (students, no attendance
after two days, a day after the first student). Between 10:00 and 20:00 Cairo, 48 h apart, never in the trial's last day;
at most ten per lifecycle tick (15 minutes).

Order, as for the alert (§17.1): deploy → `-u mf_ecms_billing_otp` 19.0.1.7.0 on api.tadreb.live (test DB first; never
changes an existing template), restart the workers → console «التسجيل الذاتي» › «تنبيه المبيعات» › «رسائل البدء للمراكز
الجديدة» on. Switched on before the upgrade, the first message fails `template_not_found`, that center never gets it (its
op stays), and the others are not queued for a day.

- Who got what (read-only): `select tenant_id, params->>'template_code', state, created_at from billing_ops where kind =
  'send_notification' and params->>'template_code' like 'activation_%' order by id desc`. That row is the record: there is
  no `subscription_events` row.
- Stop it: the switch, at once. The result to read: the funnel's `with_students` and `activated`.

## 18. «إعادة تهيئة المركز وحذفه»: resetting and deleting a center

Owner decision 2026-10-27 (docs/CONTRACTS.md «إعادة تهيئة المركز وحذفه», @ecms/shared center-wipe.ts). One wipe engine
in the API (`platform/wipe/`), three entry points:
- the console's center page «منطقة الخطر» (`tenant:wipe`: the owner role only): **«إعادة تهيئة»** (a fresh start: the
  center, its address and domains, its subscription and invoices and the owner's sign-in stay; everything else goes) and
  **«حذف المركز»** (the center is archived: only the billing records, the subscription and its events, the audit trail
  and a minimal `tenants` row stay). The slug typed and a reason (audited); no TOTP step;
- the owner's own **«إعادة تهيئة بيانات المركز»** in the center's settings (the slug typed and a one-time code to the
  owner's mobile), behind the platform setting `centerReset.owner` — **off** until the owner turns it on (§18.7).
Before anything is deleted the job takes a **verified safety dump** of the center's database, kept **7 days**
(docs/PRIVACY.md R46). While a job runs the center is `resetting` (its hosts answer 503); /admin/health «إعادة تهيئة
المراكز وحذفها» lists the jobs and the kept dumps.

### 18.1 Setup (once, before the first wipe)

1. **The dump folder** (the API unit's `ReadWritePaths=/var/lib/ecms` already allows it):
   `install -d -m700 -o ecms -g ecms /var/lib/ecms/safety-dumps`. `WIPE_DUMP_DIR` in `/etc/ecms/api.env` only to put it
   elsewhere (never under `FILES_DIR` or the private media root: the API refuses to start).
2. **pg_dump's version**: `pg_dump --version` on the VPS must be the database server's major version or newer
   (`psql … -Atc 'show server_version'`). An older client refuses to dump (the job fails at `dump`, nothing deleted).
   Another installed version: `WIPE_PG_BIN_DIR=/usr/lib/postgresql/<major>/bin` in api.env (then restart the API).
3. **The disk**: the job refuses to dump unless the folder's disk has the database's size + 1 GiB free (`df -h
   /var/lib/ecms`; a center's size: `select pg_size_pretty(pg_database_size('ecms_t_<slug>'))`).
4. **The backup script**: install this release's `deploy/ecms-backup.sh` (§6.1): it skips a center being reset.

### 18.2 A reset or a delete from the console

Open the center (`/admin/centers/<id>`) → «منطقة الخطر» → «إعادة تهيئة» or «حذف المركز»: the dialog shows what the
center holds (students, groups, staff, payments, lessons, videos; a published website; a WhatsApp connection) and, for a
delete, the billing facts. Type the reason and the slug → the job panel follows the steps (every 2 s).
- **A delete with a live payment reference** (Pay at Fawry, not expired) is refused (409 «لدى المركز رقم مرجعي…»): cancel
  the reference first («إلغاء الرقم المرجعي» on the invoice / order) or wait for it to expire. The open invoice / order is
  voided and the subscription ended (`center_deleted`); mediafish's cancellations are queued and retried —
  `center_delete_billing_pending` stays open while one is unfinished (the hourly upkeep closes it).
- **Refunds are manual**: a paid but unused period is not refunded automatically.
- Steps: `collect` → `dump` → (delete) `billing` → `detach` (queued learning jobs, the WhatsApp route, the published
  site, the app directory, the activity row) → `drop` → `storage` (`t<id>/` of the media, the WhatsApp files, the learning
  files, the video prefixes, the import folder — each listed again and required empty) → (reset) `rebuild` (a new
  database: the owner kept, every id above the old ones) / (delete) `cleanup` (domains, the site state, learning jobs and
  usage, the center's open alerts; the row archived and scrubbed) → `finish`.
- Every old session ends with the database; old access tokens name nobody (the new ids start above the old ones).

### 18.3 Restoring a safety dump

The dumps are `/var/lib/ecms/safety-dumps/ecms_t_<slug>.w<job>.<UTC stamp>.dump` (0600, user `ecms`); the job panel and
`tenant_wipes.dump_file` name it, `dump_expires_at` says until when. Restore only into a **new** database — never over a
live center:

```bash
# as ecms on the VPS, the API's own connection (api.env), TLS as §6
set -a; . /etc/ecms/api.env; set +a
export PGHOST=$DB_HOST PGPORT=$DB_PORT PGUSER=$DB_USER PGPASSWORD=$DB_PASSWORD PGSSLMODE=verify-ca PGSSLROOTCERT=/etc/ecms/db-ca.pem
psql -d ecms_platform -c "CREATE DATABASE ecms_restore_<slug> TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'"
psql -d ecms_platform -c "REVOKE ALL ON DATABASE ecms_restore_<slug> FROM PUBLIC"
pg_restore --no-owner --exit-on-error -d ecms_restore_<slug> /var/lib/ecms/safety-dumps/<file>.dump
psql -d ecms_restore_<slug> -Atc "select count(*) from students"   # look, export what is needed
psql -d ecms_platform -c "DROP DATABASE ecms_restore_<slug> WITH (FORCE)"   # when done
```
(`CREATE DATABASE` goes through `ecms_platform`: the role may only connect to `ecms_*` databases.) The **restore drill**
is exactly this on the throw-away center of §18.8.

**Undoing a reset** (the owner's decision, the same day — the files are NOT in the dump):
1. Suspend the center in the console («إيقاف»: users get 423).
2. Restore the dump into `ecms_restore_<slug>` (above).
3. `psql -d ecms_platform -c "ALTER DATABASE ecms_t_<slug> RENAME TO ecms_discard_<slug>"` then `"ALTER DATABASE
   ecms_restore_<slug> RENAME TO ecms_t_<slug>"` — a rename needs no connection on it: if one is held, restart the API
   (`systemctl restart ecms-api`, never the database server) and run the two lines at once.
4. The files: the purge deleted the center's `t<id>/` media, WhatsApp files and learning files; they are in last night's
   off-site mirror (`files/changed/<date>`, `media/changed/<date>`, `learning/changed/<date>`: 30 nights, §6) — copy back
   the center's paths with rclone. Videos in the learning bucket are not mirrored: re-upload them.
5. The console «ترحيل» on the center (applies any newer migration), then «تفعيل». The WhatsApp connection and the
   published website were detached: the owner connects WhatsApp again and publishes the site again.
6. Later: `DROP DATABASE ecms_discard_<slug> WITH (FORCE)` (through `ecms_platform`).
A **delete is not undone** (its subscription ended, its domains are gone): the dump is for reading and exporting only.

### 18.4 A job that failed

- **Before `detach`** (`collect`, `dump`, `billing`): nothing was deleted; the center is back in its status, the job
  `failed` (its error on the panel). Fix the cause (disk, pg_dump's version, a payment that started) and start again.
- **From `detach` on**: the center stays `resetting` and answers 503 «تتعذّر إعادة تهيئة بيانات المركز الآن…»
  (`tenant_reset_failed`); a **critical** ops alert `tenant_wipe_failed` (subject `t:<id>`) names the step. Fix the cause
  (`journalctl -u ecms-api | grep 'wipe step failed'`), then the job panel's **«استكمال»**: the same job goes on from the
  failed step (every step is safe to re-run). The alert closes with the resume.
- An API restart in the middle of a job: the job goes on by itself 20 s after the API starts (the boot resume).
- /admin/health flags a job running for more than 30 minutes.

### 18.5 After a wipe

- **The off-site mirror's cap**: a purge of more than `OFFSITE_MAX_DELETE` files (1000) raises `offsite_delete_cap`; the
  next night's mirror stops at the cap (§6, exit 1). Run it once with a higher cap: `OFFSITE_MAX_DELETE=<n>` in
  `/etc/ecms/backup.env` (the unit's environment file), `systemctl start ecms-backup`, then remove the line.
- **The CDN**: public media are cached up to a year at the CDN (immutable, content-addressed); a deleted file may still be
  served from a CDN edge until it expires — purge `files/t<id>/*` in DigitalOcean's CDN settings if it matters.
- **Late uploads**: the hourly upkeep lists the center's prefixes again 3 hours after the purge (presigned upload URLs
  outlive the drop) and deletes what arrived.
- **The dumps** are deleted 7 days later by the hourly upkeep (`wipe-upkeep` in /admin/health).
- **The nightly backups** still hold the center for up to 12 months (R16): never restore them selectively to revive it.

### 18.6 Releasing a deleted center's slug

An archived center keeps its slug (and `db_name`) so its invoices keep their name and nobody takes its address. To free
the slug (the owner's decision only), rename the archived row out of the way — one statement, through `ecms_platform`:
`update tenants set slug = 'zz-deleted-' || id, db_name = 'ecms_t_zz_deleted_' || id, updated_at = now() where id =
<id> and status = 'archived'`. The invoices keep the center's name (`name_ar`).

### 18.7 Rollback, and the owner's switch

- **Never roll the release back while a job is live** (/admin/health «إعادة تهيئة المراكز وحذفها» empty, no center
  `resetting`): the previous release does not know `resetting` (its gate answers 404 for it) and has no runner to finish
  the job. Platform migration 0020 is expand-only: the previous release runs on it.
- **The owner's own reset** stays off until the console path is proven (§18.8). Then «إعدادات المنصة» › «دورة اشتراك
  المركز» › «إعادة تهيئة بيانات المركز لمالكي المراكز» → on, «حفظ». Every center's owner then sees «إعادة تهيئة
  البيانات» in the center's settings; staff never do.

### 18.8 The first run in production (with the owner's OK)

On a **new throw-away center** `wipetest-<date>` only (never alnour-center, the showcase or a real center):
1. Add data (a student, a group, a payment), a file (the logo) and publish its website.
2. Console «إعادة تهيئة» → the job to `done`; the owner signs in with the same password to an empty center; the logo's
   `t<id>/` is gone from the media store; the dump is in the folder.
3. Turn `centerReset.owner` on for the check, run the owner's reset with a real code to the test mobile, then off again
   (or leave it on: §18.7).
4. The restore drill (§18.3) into `ecms_restore_wipetest_<date>`, then drop it.
5. Console «حذف المركز» → archived: `select 1 from pg_database where datname = 'ecms_t_wipetest_<date>'` is empty, the
   center's `t<id>/` listing is empty, its billing rows are there, the centers list shows it under «المحذوفة».
6. Watch /admin/health (`wipe-upkeep`, the jobs, the dumps), the ops alerts, and the next night's backup log.

## 19. «الصورة الشخصية»: staff photos (tenant 0021)

Owner decision 2026-10-27 (docs/CONTRACTS.md «الصورة الشخصية», @ecms/shared people.ts). Every center user edits their own
name and photo in «إعداداتي»; an admin with `user:update` does it for anyone («الملف الشخصي» in the users list). A
teacher's photo shows in the portal only with the teacher's consent. The files are public media under the center's own
folder: `files/t<id>/u/<aa>/<hex64>-{256,64}.webp` (a random name per upload; the bucket while `MEDIA_STORAGE=spaces`,
else `FILES_DIR`), backed up by the media mirror (§6, R29) and purged with the center (§18). No new env key, no flag.

### 19.1 Rollout (one release; deploy only with the owner's OK)

1. **Code:** `bash scripts/deploy.sh` — tenant migration **0021_user_avatars** runs on every center (expand-only: three
   nullable `users` columns and two checks every row meets; the NOWAIT lock loop on `users`, retried up to 60 s, so
   signed-in requests are never queued behind it). Nothing is written.
2. **Caddy, after the deploy:** `bash scripts/deploy-caddy.sh --dry-run` — the diff is exactly `caddy/files.caddy`'s
   `@mediaMiss` (+ `t<id>/u/<aa>/<hex64>-(256|64).webp`) and its comment — then `bash scripts/deploy-caddy.sh` (note
   `backup: /etc/caddy/Caddyfile.bak-<ts>`). Before it, a photo not on the VPS disk is the uncached 404 at
   `/files/t<id>/u/…` (the app shows the initials); the SPA's `<img>` uses the CDN URL directly (`mediaBase`), so photos
   work in the app even before this step.
3. **Checks, on a test center** (never a real center's staff):
   - «إعداداتي» → «إضافة صورة» → crop → «حفظ الصورة»: the top bar shows the photo; both files answer 200 at the CDN
     (`curl -sI $MEDIA_CDN_BASE/files/t<id>/u/<aa>/<hex>-256.webp` and `-64.webp`: `image/webp`, immutable) and through
     the center's host (`/files/t<id>/u/…`: the 302 to the CDN after step 2);
   - the photo beside the name in chat (an assigned conversation) and in the change log «سجل التغييرات»;
   - a test teacher's account with a photo and the consent: the portal's «المواعيد» shows it (a test guardian's login
     link); switched off, the initials; `/s/<token>` never shows it;
   - «إزالة الصورة»: the bucket answers **404** for both files (`curl -sI` the origin, not the CDN: the edge may keep a
     copy up to a day), and the top bar shows the initials.
4. Watch the API log for `avatar file(s) not removed` warnings (a removal that failed leaves an orphan file: public
   under an unguessable name; the center's wipe purges it).

### 19.2 Rollback

- **Caddy:** `bash scripts/deploy-caddy.sh --rollback Caddyfile.bak-<ts>` (only the miss route goes; files on disk and
  the CDN URLs keep working).
- **Code:** `bash scripts/deploy.sh --rollback`. 0021 is expand-only and stays: the previous release never reads the new
  columns, so photos simply stop showing (initials everywhere) and come back with the next roll forward. The files stay
  in the bucket.

## 20. The desktop app: release, keys, signing, rollback

The app (`apps/desktop`, Tauri 2) is **Windows only by default** and online-only since D1 (the design and the spike's results:
`apps/desktop/README.md`; contracts: `docs/CONTRACTS.md` «Desktop D1»). It loads the center's live app, so most fixes reach it
with a normal web deploy; a desktop release is only for the shell itself. **Nothing here has been run for real yet: no release, no
tag, no key, no certificate.**

### 20.1 What the owner sets up, once
1. **The `release` environment** on GitHub (repository → Settings → Environments → New: `release`, with required reviewers and deployment limited to `desktop-v*` tags). It does not
   exist yet.
2. **The updater key:** on your own machine, `npm ci` at the repo root, then
   `node node_modules/@tauri-apps/cli/tauri.js signer generate -w ~/.ecms-secrets/desktop/updater.key` with a password.
   - The **public** key replaces `UPDATER_PUBLIC_KEY_NOT_SET` in `apps/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Commit it.
   - The **private** key's text and its password become the `release` secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
   - Two offline copies (a password manager and an encrypted USB key). **Losing it ends auto-update for every installed copy**: they
     could then only be replaced by hand.
3. **Windows signing** (optional: without it the build is unsigned and says so; §20.2): an SSL.com OV certificate with eSigner, then the
   `release` secrets:
   | Secret | What |
   |---|---|
   | `ES_USERNAME`, `ES_PASSWORD` | the SSL.com account |
   | `CREDENTIAL_ID` | the certificate's credential id (SSL.com dashboard, or `CodeSignTool.bat get_credential_ids`) |
   | `ES_TOTP_SECRET` | the eSigner TOTP secret, the base64 text from the certificate's eSigner PIN page |
   Required repository variable `CODESIGNTOOL_SHA256` once the four secrets are set: it pins the CodeSignTool download, and a tag build fails without it, because that tool runs with the signing secrets.
   Microsoft's Azure Trusted Signing is not an option for now: its public-trust country list did not include Egypt when checked (2026-10-30).

   **The free route, the Microsoft Store:** Microsoft signs what the Store distributes, and no certificate of ours is needed. It has real
   limits; read the README's «The Microsoft Store route» first. The identity reserved in Partner Center (not secret; the MSIX script
   `apps/desktop/ci/make-msix.ps1` already uses it):
   | Field | Value |
   |---|---|
   | `Package/Identity/Name` | `mediafish.ECMSPro` |
   | `Package/Identity/Publisher` | `CN=371B97F0-5B68-46C5-8BCA-649E08DFE49B` |
   | `Package/Properties/PublisherDisplayName` | `mediafish` |
   | Display name | `ECMS Pro` |

### 20.2 Signing: what happens, and what it costs
- Only a `desktop-v*` tag with **all four** eSigner secrets signs. A manual run never gets a `signCommand` and reads no secret.
- Each signed release uses **two signings**, the app exe and the NSIS installer (`apps/desktop/ci/esign.ps1` skips the plugin DLLs and the
  uninstaller the bundler also offers). The plan's 20 signings a month is 10 tagged builds; a rebuild of a tag counts again, and extra signings
  cost $1 each. So rehearse on manual, unsigned runs, and tag only what you mean to ship.
- `esign.ps1` fails the build unless Windows reports each signature valid and timestamped. CodeSignTool's `sign` timestamps by itself.
- A missing secret leaves the build unsigned, and the draft release says «غير موقّع». The download page then warns on its own:
  `scripts/desktop-manifest.mjs` writes `signed: true` only for an `.exe` that really carries a signature.
- Reputation: a new certificate can still meet SmartScreen until enough people have installed it. Warn the first centers.

### 20.3 A release
1. `node scripts/desktop-version.mjs <x.y.z>`, commit, merge.
2. Push the tag `desktop-v<x.y.z>` and approve the `release` environment. The jobs refuse a version that differs from the tag and a
   placeholder updater key. Result: a **draft** GitHub release with the NSIS setup and its `.sig`.
3. Download it into `dist-desktop/<x.y.z>/` (one version in one folder; never reuse the old `dist-desktop/`).
4. `bash scripts/publish-desktop.sh dist-desktop/<x.y.z> --rollout 10 --dry-run`, read it, then again with `--yes`.
   The script has no default folder and refuses versions below 0.2.0.
5. **First release only:** check the upgrade on a real PC: publish the next patch to a staging folder and confirm that the first updates itself.
   Also open the setup with 7-Zip, extract `ecms-pro.exe`, and run `Get-AuthenticodeSignature` on it: it must say `Valid` and carry a timestamp. The spike could not prove this (README, «The Windows spike's results»). Don't read `target\release\ecms-pro.exe`: the bundler restores it to unsigned.
6. **Turn on the links:** the console → Settings → «التطبيقات» → «برنامج الكمبيوتر» → «إظهار روابط تطبيق الكمبيوتر». The page `/download` always answers;
   the switch is only the links in the menu and on the login page. Don't turn it on before a signed build is out.

### 20.4 Widening a rollout, and the minimum version
- `--rollout N` writes `rollout: N` to `latest.json`: automatic checks take the version only on PCs whose install id falls in the first N
  of 100, the same PCs each time. The menu's «التحقق من التحديثات» ignores it, so support can move one PC on purpose. New downloads get the
  new version at once: rollout covers updates only.
- To widen: publish the same folder again with a higher N, then with no `--rollout`.
- **Minimum version:** the console → Settings → «التطبيقات» → «برنامج الكمبيوتر» → «الحد الأدنى». An older app **asks** its user to update, at launch and every 6 hours: «تحديث الآن» opens «يجب تحديث البرنامج», «لاحقًا» keeps working. It is a strong prompt, not a block: it never takes the window from someone in the middle of a payment, and a wrong value costs a repeated question, not a stopped center. Any failure of that check means «no minimum». Set it only after a good version is fully rolled out.

### 20.5 Rollback
- **A bad version on the feed:** Tauri's updater does not go backwards, because it takes only a higher version. Publish a fix with a higher
  number. While that is coming, stop the spread: republish the previous folder, which restores the old `latest.json`. PCs already updated
  stay where they are until the fix.
- **`publish-desktop.sh` keeps the previous version's files** when it prunes, so an app that read the old feed still finds them.
- **Web side:** `bash scripts/deploy.sh --rollback`. Tenant 0027 is expand-only and stays; the previous release never reads it.
- **Pause everything:** turn the links off, and remove `latest.json` from `/srv/ecms/downloads` (Caddy then answers 204, «no update»).

### 20.6 Rotating
- **The updater key:** the app holds the public key in its binary. To rotate: build a release with the **new** public key, signed with the **old**
  private key, and let it roll out everywhere; only then sign with the new key. A PC that skips that release stays on the old key and must be
  reinstalled by hand. Never rotate in a hurry: if the old private key leaked, tell the owner that a forged update is possible until every PC has moved.
- **The eSigner credentials:** change them in SSL.com, then update the four secrets. Installed copies are not affected: a signature made
  and timestamped earlier stays valid after the certificate expires.
- **A PC's device token:** revoke it in «أجهزة الكمبيوتر» and approve the PC again with a new code. It gets a new number; the old one is never reused.
- **Local test secrets:** none exist. The spike's self-signed certificate lives and dies on the CI runner, and none of it is ever uploaded.

### 20.7 Rollout of D1's server part (only with the owner's OK)
`bash scripts/deploy.sh`: tenant migration **0027** on every center (two new tables, one role's permission appended; expand-only,
safe to run again). `bash scripts/deploy-caddy.sh` for the center-named installer in `files.caddy`. The platform setting `desktop_release` stays absent
(no minimum, links off). Nothing changes for anyone until a version is published.
Take the backup first, and run this on the Linux PC: `scripts/release.sh` builds for linux-x64, and a build made on Windows would ship Windows' native modules to the VPS.

### 20.8 A Store release (the owner's choice, 2026-10-30)
1. **Build:** Actions → «Desktop build» → Run workflow on the branch, with `store: true`. The artifact `ecms-pro-store-msix` holds an unsigned `ECMSPro_<version>_x64.msix`: Microsoft signs what the Store distributes. The package's version comes from `tauri.conf.json` (`node scripts/desktop-version.mjs <x.y.z>`) with its first part plus one, because the Store refuses a version starting with 0: app 0.2.0 is package 1.2.0.0. It must be higher than the last upload.
2. **Upload by hand:** Partner Center → the app `ECMS Pro` → a new submission → Packages. Partner Center asks why the app needs `runFullTrust`: it is a desktop app that prints to the center's printers and keeps this PC's approval in Credential Manager. The listing needs its own text and screenshots, in Arabic and English, and a privacy policy address.
3. **After certification:** put the Store link on `/download` and turn on the links (§20.3 step 6). Until then a download from our own site stays unsigned and meets SmartScreen.
4. **What differs from §20.3–§20.5:** no `desktop-v*` tag, updater key or `latest.json` for the Store build, and no staged rollout from `--rollout`: the Store decides when a PC updates. Set a **minimum version** only once the Store has had time to reach those PCs, because «تحديث الآن» can only open the Store's updates page.
