# ECMS Pro: 60-minute delivery plan (design spec)

## 0. Blockers found on this machine and registry (lead fixes T0–T5)

1. **Node version.** Local Node is **v22.22.2**. `@angular/cli@22.2.1` requires `^22.22.3`. v22.22.3 is already installed under nvm. Run `nvm use 22.22.3` and commit `.nvmrc` = `22.22.3`.
2. **TypeScript version.** npm `latest` is **7.0.2**, but `@angular/compiler-cli@22.2.1` requires `>=6.0 <6.1`. Pin `"typescript": "6.0.3"` at the root. Agents may not install TypeScript.
3. **NestJS 12, @nestjs/jwt 12 and drizzle-orm are ESM-only** (`"type":"module"`). Therefore:
   - `apps/api` must be ESM, with `module/moduleResolution: nodenext`.
   - Every relative import needs a `.js` suffix.
   - Set `experimentalDecorators` and `emitDecoratorMetadata`.
   - esbuild cannot emit decorator metadata, so never esbuild the TS source. Always compile with tsc.
4. **Repo filesystem.** The repo is on **NTFS (fuseblk)** and git reports "dubious ownership". Run `git config --global --add safe.directory /mnt/D/tadrebliveECMS-Pro` and `core.fileMode false`.
   - Put agent worktrees and their `node_modules` on ext4 at `~/ecms-wt/<id>` (`git worktree add` works across filesystems).
   - The root filesystem has only **21 GB free**. Budget about 1 GB per worktree.
5. **`Cereditional.txt` sits untracked in the repo root.** Add it to `.gitignore` before the first `git add`.
6. **Playwright 1.63.** The local browser cache has chromium-1234. Run `npx playwright install chromium` during preflight.
7. **Cloudflare.** Records must be DNS-only. Universal SSL does not cover the second-level `*.ecms.tadreb.live`.
8. **Let's Encrypt.** On-demand certificates for subdomains count toward tadreb.live's 50 certs/week, shared with other clients' subdomains. That is fine for the MVP. The fast-follow is a wildcard certificate via DNS-01 (custom Caddy build with `caddy-dns/cloudflare`).

## 1. Critical path and timeline (T0 = design approved)

| Minutes | Lead (sequential, critical path) | In parallel |
|---|---|---|
| 0–5 | Preflight fixes from §0, branch `main` | **I1 infra** starts (SSH, servers) |
| 5–20 | Scaffold and contracts (§2). One `npm install` with **every** dependency. `npm run build` green on stubs. Tag `contracts`, push, create 9 worktrees | I1: swap, Caddy, systemd, PG role and pg_hba |
| 20–45 | Watches, answers dependency/schema requests (batched `contracts-2` commit, agents rebase) | **8 coding agents fan out (25 min box)**. I1 deploys a placeholder `/api/health` over TLS by **T25**, proving DNS, TLS and PG reachability early |
| 45–53 | Merge in fixed order: A2→A1→A3→A4→F1→F2→F3→Q1→I1. Gate G2 | — |
| 53–58 | `npm run release && npm run deploy`, migrate platform DB, provision `demo` | — |
| 58–65 | Gate G3 production smoke, go/no-go | — |

**Hard rule:** a branch that is not green at T45 is left out of deploy 1. Its stub stays in place and it ships in deploy 2 (about T90).

**Honest estimate:** a deployed vertical slice at T60–65 is realistic. The full MVP list in §5 is realistic around T90. This holds only if contracts land by T20. Contracts are the single biggest schedule risk.

## 2. Contracts the lead writes before fan-out

The lead writes all types and data, and the signatures of the engines. Agents implement behind those signatures.

### Root

- `package.json`: workspaces; every dependency pinned, so agents never touch the lockfile:
  - Angular 22.2.1 packages, Material/CDK 22.2.1, `material-date-fns-adapter`, date-fns 4.4, Transloco 8.4.0
  - Nest 12.1.2 (platform-express), @nestjs/jwt 12.0.2, @nestjs/throttler 6.7.1
  - drizzle-orm 0.45.3, drizzle-kit 0.31.11, pg 8.23, exceljs 4.4.0, cookie-parser
  - vitest 5.0.3, @playwright/test 1.63.0, concurrently, typescript 6.0.3
- Also: `tsconfig.base.json`, `.nvmrc`, `.gitignore`, `docker-compose.yml`, `.env.example`.

### `packages/shared/src/` (ESM; built with `tsc -b`; consumed by both apps as `@ecms/shared`)

- `model.ts`: `FieldType` ('char','text','int','money','bool','date','datetime','time','selection','many2one','phone','national_id','json'), plus `FieldDef` and `ModelDef`:

  ```ts
  FieldDef {type; label:{ar,en}; required?; readonly?; selection?; relation?; search?:'ilike'|'='; filterOps?; groupable?; sortable?; list?; import?: boolean|{aliases:string[]}; export?; default?}
  ModelDef {name; table; label; recName; order; fields; filters: NamedFilter[]; groupBys; importable; exportable}
  ```

  Import `aliases` hold Arabic and English header synonyms (for example "اسم الطالب", "الاسم", "Name") and drive auto-mapping.
- `domain.ts`: the filter domain is a JSON tree, not Odoo's prefix notation:
  - `Domain = Cond | {and:Domain[]} | {or:Domain[]} | {not:Domain}`
  - `Cond = {f, op, v}` with ops `= != > >= < <= in not_in ilike not_ilike between is_set is_null`
  - Tokens: `$today`, `$month_start`, `$week_start` (week starts Saturday), `$uid`, `$today-30d`, all resolved in Africa/Cairo
  - Types: `SearchRequest {domain, search:{field,value}[], groupBy, order, offset, limit, fields}`, `SearchResponse {rows,total}`, `ReadGroupResponse`
  - `ControlPanelState`, serialized to the URL as `?cp=<base64url>`. Favorites store the same object.
- `api.ts`: route constants and DTOs (Boot, Auth, Import*, ApiError `{code, messageKey, details}`).
- `egypt.ts`, written fully by the lead (about 100 lines):
  - `toLatinDigits`
  - `normalizePhone`: accepts 010/011/012/015 with or without `+20`/`0020`, and Arabic-Indic digits; returns E.164 `+2010…`
  - `formatPhone`: `010 1234 5678`
  - `parseNationalId`: 14 digits; century digit 2/3; date; governorate code; gender from the 13th digit
  - `arNormalize` (أإآ→ا, ة→ه, ى→ي, strip tashkeel)
  - `formatEGP`
- `validate.ts`: `validateRecord(model, values) → FieldError[]`. One function used by the form, the API and import.
- `perms.ts`: actions read/create/update/delete/import/export, and seeded roles owner/admin/secretary/accountant/teacher.
- `testids.ts`: shared `data-testid` constants for F-agents and Q1.
- `registry/*.ts`, one file per model, plus `index.ts` (the `MODELS` map). Models:
  - Users and settings: `user`, `user_setting`, `user_filter` (favorites)
  - Reference data: `grade_level`, `subject`, `teacher`, `room`
  - Core: `student` (guardian fields inline for the MVP), `group` (schedule stored as jsonb `[{day:'sat',start,end}]`, `feeType`, `fee`), `enrollment`, `session`, `attendance`
  - Billing: `payment_plan` (templates), `student_payment_plan`, `installment`, `payment`, `payment_allocation`
  - Other: `import_template`, `audit_log`
- Write the 6 core models first. The rest follow the same pattern.

### `apps/api` (lead-owned files)

- **Drizzle schemas:** `db/platform.schema.ts` (tenant, tenant_domain, platform_admin, platform_audit) and `db/tenant.schema.ts`.
  - Columns use camelCase in TypeScript. `casing:'snake_case'` is set in both `drizzle()` and the drizzle-kit configs.
  - Money is `numeric(12,2)` with mode `number`. IDs are integer identity. Dates use string mode.
- **Migrations:** generated `drizzle/{platform,tenant}/0000_*.sql`, plus a custom `0001`:
  - `CREATE EXTENSION pg_trgm` (it is a trusted extension, so the database owner can create it)
  - function `ecms_norm(text)`
  - GIN trigram indexes on student name and phone
- **Drift test:** `registry-schema.spec.ts` checks that every registry field has a column.
- **Stubs:** `main.ts`, `app.module.ts` importing every feature module as a stub, and `core/context.ts` with this signature (implemented by A2):

  ```ts
  export interface ReqCtx { tenant: TenantInfo|null; db: TenantDb|null; platformDb: PlatformDb; user?: AuthUser; lang:'ar'|'en' }
  export function ctx(): ReqCtx   // AsyncLocalStorage, throws outside a request
  ```

- **Engine signature** (implemented by A1):

  ```ts
  compileSearch(model, table, req, env:{uid,now,tz:'Africa/Cairo'}): SQL
  ```

### `apps/web` (lead-owned files)

- Generate with `ng new --skip-install --skip-git --style=scss`. Zoneless is the default.
- `app.config.ts` and `app.routes.ts`, with lazy `loadChildren` pointing at every feature's `*.routes.ts` stub.
- Signatures: `core/model-api.service.ts` (`search`, `readGroup`, `get`, `create`, `update`, `remove`, `nameSearch`, `exportXlsx`) and `core/meta.store.ts`.
- i18n:
  - Core files `public/i18n/{ar,en}.json`.
  - Each feature gets a scope folder, `public/i18n/<scope>/{ar,en}.json`, owned by its agent, so no translation file is shared.
  - Key style: `scope.area.key`, for example `attendance.sheet.markAllPresent`.
  - Model field labels live in the registry, not in the JSON files.
  - Copy is Egyptian Modern Standard Arabic for labels, messages and empty states alike («لا يوجد طلاب بعد», «تم الحفظ»); no colloquial. Rules and glossary: `docs/ARABIC-STYLE.md`.

### API conventions (all under `/api`, JSON, camelCase)

- **Boot and auth**
  - `GET /api/boot` returns `{kind:'platform'|'tenant', tenant, user?, meta?, settings?}` in **one round trip**.
  - `POST /api/auth/{login,refresh,logout}`.
  - **Generic models**
  - `POST /api/m/:model/search`, `POST /api/m/:model/read_group`, `POST /api/m/:model/name_search`
  - `GET|PATCH|DELETE /api/m/:model/:id`, `POST /api/m/:model`
  - `POST /api/m/:model/export` returns an xlsx stream
- **Import**
  - `POST /api/import/upload` (multipart) returns `{importId, sheets, headers, sample, suggestedMapping}`.
  - `POST /api/import/:id/validate` and `POST /api/import/:id/commit`, both taking `{model, mapping, options}`.
  - `GET /api/import/template/:model` returns a blank template.
- **Domain actions**
  - `POST /api/groups/:id/enroll`, `POST /api/groups/:id/sessions/generate`
  - `GET|PUT /api/sessions/:id/attendance`
  - `POST /api/students/:id/payment-plan`
  - `POST /api/payments` (auto-allocates to the oldest due installment first)
  - `GET /api/payments/:id/receipt`, `GET /api/dashboard`
  - Public (center host, no sign-in): `GET /api/public/receipts/:token` (the QR on a receipt, web route `/r/:token`),
    `GET /api/public/center-logo` (the uploaded logo). See docs/CONTRACTS.md «Receipts and the center logo».
  - `PUT|DELETE /api/settings/center/logo` (multipart `file`; settings:center).
- **Settings:** `GET|PUT /api/settings/{me,center}`.
- **Platform:** `/api/platform/*`, accepted only on `PLATFORM_HOST`.
- **Caddy TLS check:** `/internal/tls-ask?domain=`. Caddy proxies only `/api/*`, so `/internal` is unreachable from outside by construction.

### Auth model

- 15-minute access JWT that carries `tid`; the guard rejects it unless `tid` matches the tenant resolved from the Host header.
- 30-day refresh token in a **host-only** httpOnly cookie, with its hash stored in the tenant `user_session` table.
- Passwords hashed with `node:crypto` scrypt, so there are no native modules anywhere.
- Language switching sets `<html dir/lang>` and **reloads the page**. This deliberately avoids CDK Directionality and overlay RTL problems that come from switching direction live.

**Gate G0:** `npm run build` (shared, then api, then web) is green, `vitest` passes the drift test, and `drizzle-kit check` is clean.

## 3. Work breakdown

Every agent works in its own **git worktree** at `~/ecms-wt/<id>` on branch `feat/<id>`. Disjoint paths alone would allow sharing the tree, but concurrent tsc/ng builds and git index locks would collide.

Rules for all agents:
- Edit only the paths you own.
- Do not add dependencies or change the schema or registry. Send requests to the lead.
- Use ESM `.js` import suffixes.
- Finish by pasting the output of your gate commands.

| ID | Owns | Acceptance |
|---|---|---|
| **A1 api-engine** | `apps/api/src/engine/**`, `apps/api/test/engine/**` | Unit tests cover every op, and/or/not nesting, tokens in Cairo time, Arabic-normalized multi-field search, whitelisting of field and order names, and read_group by month. Search is a single query with `count(*) over()`. Local `curl` search, CRUD, name_search and export.xlsx all work |
| **A2 api-tenancy-auth** | `apps/api/src/core/**` (except the context signature), `modules/auth/**`, `modules/platform/**`, `src/cli.ts` | Host→tenant cache (60 s). Per-tenant LRU pg pools (max 4 connections, 25 pools, 5-minute idle, `statement_timeout=15s`, SSL with `rejectUnauthorized:false`). CLI commands `provision` / `migrate-all` / `create-platform-admin` are idempotent. A token with the wrong `tid` gets 401. `tls-ask` returns 200 for a known domain and 404 otherwise. Login is throttled |
| **A3 api-import-settings** | `modules/import/**`, `modules/settings/**`, `modules/audit/**` | Upload stored at `IMPORT_DIR/<tenant>/<id>.xlsx` (1-hour TTL; 5 MB / 5k-row cap). Auto-mapping by aliases. Dry run returns per-row errors. Commit is one transaction in batches of 500, with create-or-update by key field. Arabic digits and phones normalized. National ID auto-fills birth date and gender. Saved mappings work |
| **A4 api-domain** | `modules/{enrollment,sessions,attendance,billing,dashboard}/**` | Pure, unit-tested `generateInstallments()`: 1000/3 gives 333.33/333.33/333.34, due day 31 clamps in February, registration fee, discount. `allocatePayment()` tested for oldest-first, partial and overpay cases. Bulk attendance is a single `INSERT … ON CONFLICT`. Receipt numbers are sequential (`R-2026-000123`) |
| **F1 web-shell** | `apps/web/src/app/{shell,auth,core/*impl*,platform,settings}/**`, `styles/**`, core i18n | Login. Sidenav and topbar with language switch (ar default, en). Cairo / IBM Plex Sans Arabic fonts. Logical CSS only. Interceptor refreshes on 401. Platform console: tenant list, create-and-provision, add domain. User and center settings pages |
| **F2 web-list-engine** | `apps/web/src/app/engine/**` | Odoo-style control panel: search box with a field-pick dropdown, facet chips, filter menu (named filters plus a one-condition custom filter), group-by with collapsible counted groups, favorites (save, default, shared), pager, sort. List view state kept in the URL. Generic form view with widgets for many2one autocomplete, ar-EG date, EGP money, Egyptian phone and national ID. Routes `/m/:model` and `/m/:model/:id` |
| **F3 web-domain** | `apps/web/src/app/{import,export,attendance,billing,groups,dashboard}/**` | Import stepper: upload → sheet → mapping table → validate errors → commit. Export dialog with column picker. Attendance sheet (all present by default, one tap to toggle). Group actions: enroll, generate sessions. Student payments tab. Receive-payment dialog and printable receipt. Dashboard KPIs |
| **Q1 qa** | `e2e/**`, `playwright.config.ts`, `packages/shared/test/**` | Validator tests: Egyptian phone variants (`0101…`, `+20`, `0020`, Arabic-Indic digits, rejects `013…`) and national ID (century, date, governorate, gender). Fixture `students.xlsx` with Arabic headers in shuffled order, generated by a script. Full e2e spec (§4) built on the `testids` constants |
| **I1 infra** | `deploy/**` (Caddyfile, `ecms-api.service`), `scripts/{release,deploy}.sh` | **App VPS:** 2 GB swap, user `ecms`, `/opt/ecms/{releases,current,shared}`, `/etc/ecms/ecms.env` (mode 600), Caddy static binary, apt Node 22 used as runtime only. systemd unit with `--max-old-space-size=384`, `MemoryMax=650M`, Restart=always. **DB server:** role `ecms_app` with LOGIN, CREATEDB, CONNECTION LIMIT 120; a `hostssl … ecms_app 162.243.84.124/32 scram-sha-256` line placed **above** any reject line; `pg_reload_conf()` only, never a restart; create `ecms_platform`. **Caddy:** `https://` catch-all with `tls { on_demand }`; ask URL `127.0.0.1:3000/internal/tls-ask`; `/api/*` reverse-proxied to `127.0.0.1:3000`; everything else served from `try_files /index.html`; immutable caching for hashed assets |

## 4. Verification gates

- **G1 (per branch, before merge):** `tsc -b` for the owned package, the agent's own unit tests, and the agent's own curl or Playwright check against local Docker Postgres.
- **G2 (integration on main):**
  - Run `npm ci && npm run build && npm test && npm run db:up && npm run migrate && npm run e2e`.
  - The e2e flow: platform admin creates center `demo` → log in at `demo.ecms.localhost` → import students.xlsx with manual remapping of 2 columns and save the mapping → dry run shows 1 intentional bad phone → commit 29/30 → search "محمد" plus a filter plus group-by grade → create teacher and group (Sat/Tue 16:00) → enroll 5 students with a monthly plan → generate sessions → mark attendance → receive a 350 EGP payment and open the receipt → export filtered students and assert the xlsx row count → switch to English and assert `dir=ltr`.
- **G3 (production):**
  - `curl -sI` on `https://ecms.tadreb.live` and `https://demo.ecms.tadreb.live` (valid certificates).
  - `PROD_BASE_URL=… npm run e2e:smoke`: login, list, search, export.
  - `journalctl -u ecms-api` shows no errors.
  - RSS under 400 MB.
  - `deploy.sh` automatically rolls the `current` symlink back if `/api/health` fails within 20 s.

## 5. Scope cut and risks

**In deploy 1:**
- Platform console with provisioning and custom domains.
- Generic list and form for every registry model.
- Full control panel: one level of group-by, favorites.
- Excel import with mapping, saved templates and dry run, for any importable model.
- xlsx export.
- Enrollment, session generation from the schedule, attendance sheet.
- Payment plans → installments; payments with auto-allocation and an HTML receipt.
- User preferences (language, Latin or Arabic digits with Latin as default, page size) and center settings.
- Arabic and English, RTL and LTR.

**Fast-follow (do not promise for T60):**
- **Day-1 must-have:** nightly per-tenant `pg_dump`.
- Wildcard DNS-01 certificate; per-tenant database roles and a CA-pinned DB TLS connection.
- Role editor; audit log viewer; guardian model and portal.
- WhatsApp/SMS reminders; QR check-in; overdue jobs; teacher payroll; multi-branch.
- Kanban, calendar and pivot views; nested group-by.
- Streaming or async import above 5k rows; CSV import; PDF receipts.
- Dark mode; GitHub Actions CI/CD.

**Risks, ranked:**
1. **Contracts slip past T20.** Everything shifts by the same amount. Mitigation: write the core registry first and copy-paste the rest.
2. **Agents' CommonJS/Nest habits.** Missing `.js` suffixes or `require` calls will fail at integration. G1 catches this, but it costs time.
3. **Toolchain.** Accidentally installing TypeScript 7, or running Node 22.22.2.
4. **Material RTL problems.** Overlay and menu positions, datepicker arrows, icons that need mirroring (add a `.rtl-flip` class). Reload-on-switch limits the impact.
5. **Transloco translation-key flash** in zoneless mode. Mitigation: preload `ar` in `provideAppInitializer`.
6. **Caddy on-demand TLS.**
   - A request that arrives before DNS resolves, or with ports 80/443 closed by a DigitalOcean cloud firewall, makes Caddy back off. Check `dig @1.1.1.1` and the firewall before the first hit.
   - The ask endpoint must be live before Caddy receives traffic.
7. **pg_hba on the shared database.** Line ordering is the danger; a typo there affects 13 other clients. Validate with `SELECT * FROM pg_hba_file_rules WHERE error IS NOT NULL` before reloading.
8. **1 GB VPS.** Never run `npm ci` or `ng build` on the server.
   - `release.sh` builds locally: tsc output, plus a generated runtime `package.json`, plus `npm install --omit=dev --ignore-scripts` (all dependencies are pure JS), plus `packages/shared/dist` copied into `node_modules/@ecms/shared`. It then tars and scps the result.
   - Prefer this over esbuild bundling, which carries decorator-metadata and dynamic-import risk.
9. **Cross-region round-trip time.** Mitigations: keep pools warm (opening a connection costs about 4 round trips), `/api/boot` as a single call, window counts, bulk SQL, batched import.
10. **Let's Encrypt shared quota** and **NTFS slowness**, both covered in §0.

## 6. Local development

- `docker-compose.yml`: `postgres:18-alpine` on **5433:5432** (avoids the host's psql 18), user `ecms_app` with CREATEDB, named volume, healthcheck.
- `apps/api/.env` (copy from `.env.example`; prod lives in `/etc/ecms/ecms.env`):
  - `PORT=3000 HOST=127.0.0.1`
  - `PLATFORM_HOST=ecms.localhost TENANT_HOST_SUFFIX=.ecms.localhost`
  - `PG_HOST=localhost PG_PORT=5433 PG_USER=ecms_app PG_PASSWORD PG_SSL=false`
  - `PLATFORM_DB=ecms_platform TENANT_DB_PREFIX=ecms_t_`
  - `JWT_SECRET IMPORT_DIR=./.data/imports BOOTSTRAP_ADMIN_EMAIL/PASSWORD`
- `*.localhost` resolves natively in Chromium and Playwright.
- `ng serve` needs `allowedHosts: ['.ecms.localhost']`, and a proxy for `/api` → `:3000` with `changeOrigin:false` so the Host header is preserved.
- npm scripts:
  - `dev`: concurrently runs `tsc -b -w` (shared and api), `node --watch apps/api/dist/main.js`, and `ng serve`
  - `build`, `test` (vitest), `db:up`, `db:generate` (both drizzle configs)
  - `migrate` (`cli migrate-platform && migrate-all`)
  - `provision` (`cli provision --slug demo --name-ar "سنتر النور" --admin-phone 010…`)
  - `e2e`, `e2e:smoke`, `release`, `deploy`

Nothing was written to disk. All version and peer constraints above were checked against npm today and the local machine.