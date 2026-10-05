# ECMS Pro: Education Centers Management SaaS (Angular 22 + NestJS 12, one DB per center)

## Context
The repo `/mnt/D/tadrebliveECMS-Pro` is empty apart from `Cereditional.txt`. The goal is a production SaaS at `ecms.tadreb.live` for Egyptian tutoring centers ("سنتر").

**Features**
- Students, groups, attendance, and a payment plan for each student.
- Arabic first (ar-EG, RTL), with English (LTR).
- An Odoo-like search, filter, group-by and favorites bar on every list.
- Excel import with column-to-field mapping, and export.
- A configuration panel for each user and for each center.
- **Each center has its own domain and its own PostgreSQL database.**

**Decisions you made:** NestJS + PostgreSQL backend; you add the DNS records; you approved the `ecms_app` role and one pg_hba rule on the shared DB server.

**Target:** a deployed vertical slice at about T+60 min and the full MVP list (§7) at about T+90 min, then hardening.

Four design specs, one per area, were produced by parallel architects. At scaffold time they are copied into `docs/design/{backend-infra,domain-import,frontend,delivery}.md` as the detailed reference for the coding agents. **Where a spec disagrees with this plan, this plan wins.**

## 0. What you need to do (prerequisites)
1. **Cloudflare DNS** for `tadreb.live`, DNS-only (grey cloud), **not proxied**:
   - `A ecms` → `162.243.84.124`
   - `A *.ecms` → `162.243.84.124`

   Cloudflare's free certificate does not cover second-level wildcards like `*.ecms`, so these records must not be proxied.
2. **Allow SSH actions on both servers when prompted.** The permission classifier blocked one read-only check on the production DB earlier. The infra steps (§6) need SSH to 162.243.84.124 and 159.89.183.70.

## 1. Infra facts (verified)
- **App VPS 162.243.84.124:** Ubuntu 26.04, 1 vCPU, **956 MB RAM**, nothing installed, ufw inactive. Apt offers nodejs 22.22.1 and nginx 1.28. **Never build on it**; build locally and ship the artifacts.
- **DB 159.89.183.70:** PostgreSQL 18.6, `listen '*'`, `max_connections` 800.
  - **Shared with about 13 other client databases.**
  - pg_hba only allows the 10.108.0.0/20 subnet; the app VPS is on 10.100.0.0/20, so it is not covered.
  - The app VPS can reach port 5432 over the public IP.
  - Latency between the two servers has not been measured (the check was blocked). The design assumes 10–80 ms per round trip.
- **DNS:** zone on Cloudflare. `ecms.tadreb.live` has no record yet.
- **GitHub:** SSH auth works (msdeek). `git@github.com:mediafish-agency/tadrebliveECMS-Pro.git` is empty.
- **Local machine:** Node 22.22.2, but `@angular/cli` 22.2.1 needs **^22.22.3**, which nvm already has. Docker 29 and psql 18 are installed. The repo is on **NTFS (fuseblk)**, so all work happens in ext4 worktrees under `~/ecms-wt/`.

## 2. Stack (exact pins)
- **Shared and build:** TypeScript **6.0.3** (Angular 22 needs `>=6.0 <6.1`; do not install TS 7), Node 22.22.3 (`.nvmrc`), npm workspaces.
- **API:** Nest 12.1.2 (**ESM only**: `"type":"module"`, `nodenext`, `.js` import suffixes, `experimentalDecorators` and `emitDecoratorMetadata`).
  - Supporting packages: @nestjs/jwt 12.0.2, @nestjs/throttler 6.7.1, drizzle-orm 0.45.3, drizzle-kit 0.31.11, pg 8.23, zod 4.6.x, lru-cache 11, exceljs 4.4.0, csv-parse 7, helmet 8, cookie-parser.
  - Passwords use `node:crypto` scrypt, so there are no native modules.
  - Build with **tsc**. Never use esbuild on Nest code: it loses decorator metadata.
- **Web:** @angular/* 22.2.1 (zoneless and OnPush by default, `@angular/build`), and **Angular Material + CDK 22.2.1 (M3)**.
  - We don't use PrimeNG, because its RTL support is uneven.
  - @angular/material-date-fns-adapter with date-fns 4, @jsverse/transloco 8.4.0, @fontsource-variable/cairo, and Material Symbols (self-hosted).
- **Tests:** vitest 5 for unit tests, @playwright/test 1.63 for e2e.

## 3. Architecture

### 3.1 Repo layout
- `packages/shared/`: `@ecms/shared`, ESM, pure TypeScript.
- `apps/api/`: NestJS.
- `apps/web/`: Angular.
- `deploy/`: Caddyfile, systemd unit, backup script.
- `scripts/`: `release.sh`, `deploy.sh`.
- `e2e/`: Playwright tests.
- `docs/design/`: the four design specs.
- `docker-compose.yml`: local postgres:18 on port 5433.
- `.gitignore` includes `Cereditional.txt`, `.env*`, `dist`, `.deploy`.

### 3.2 Multi-tenancy (one DB per center)
**Databases**
- The control-plane DB `ecms_platform` holds `tenants`, `tenant_domains`, `platform_admins`, `platform_sessions` and `platform_audit`.
- Each center gets its own DB, **`ecms_t_<slug>`**, created with `TEMPLATE template0 LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`, followed by `REVOKE ALL … FROM PUBLIC`.

**Resolving the Host header** (Nest middleware plus `AsyncLocalStorage`; no REQUEST-scoped providers):
- `ecms.tadreb.live` is the **platform** context (the super-admin console).
- Any other host is looked up in `tenant_domains`. That includes `<slug>.ecms.tadreb.live`, which is inserted as the primary domain, and any verified custom domains.
- Lookups go through an LRU cache: 5 min TTL, 30 s for misses.
- Tenant status maps to responses: `provisioning` and `upgrading` return 503, `suspended` returns 423, unknown returns 404.

**Connection pools**
- One `pg.Pool` per tenant with max 3 connections, an LRU of at most 30 pools, 120 s idle timeout and keepAlive. Evicted pools are closed after 30 s.
- The platform pool has max 3 connections.
- The DB role has `CONNECTION LIMIT 120`, a hard cap that protects the shared server.

**Routing**
- `@PlatformApi()` and `RouteKindGuard` ensure platform routes only work on the platform host, and tenant routes only on tenant hosts.
- The JWT `aud` is `platform` or `t:<tenantId>` and must match the resolved host.

**Provisioning** (`POST /api/platform/tenants` and `cli provision`), serialized with an advisory lock and safe to re-run:
1. Validate the slug (reserved words are rejected).
2. `CREATE DATABASE`.
3. Run the tenant migrations.
4. Seed: roles, owner user, center settings, the 14 Egyptian grades, and plan templates.
5. Insert the primary domain and set the tenant `active`.

On failure it drops the DB and marks the tenant `failed`, with a retry option.

**Migrations**
- Two drizzle-kit configs (platform and tenant), **one schema file per DB**, and **additive-only** changes.
- `cli migrate --all` runs each DB under `pg_advisory_lock`, two at a time, and records `schema_version` and `migration_error` per tenant.
- A tenant whose schema is behind gets 503 instead of failing at runtime.

**Custom domain**
- The center points a CNAME at `ecms.tadreb.live`, or an A record at the IP. A verify button checks DNS.
- Caddy on-demand TLS calls `ask http://127.0.0.1:3000/internal/tls-ask`. `/internal` is never proxied, so it can't be reached from outside.

### 3.3 Tenant data model (key tables; full columns in `docs/design/domain-import.md`)
**Conventions**
- Identity `int` primary keys. Selections are `text` plus a CHECK constraint, not PostgreSQL enums.
- Odoo-style `active` archive flag. Money is `numeric(12,2)` (parsed as a JS number). Dates are `YYYY-MM-DD` strings. Timestamps are `timestamptz`.
- Phones are stored as E.164 (`+201XXXXXXXXX`).
- Searchable tables have a generated `search_text` column built with the IMMUTABLE function `ecms_norm()`. It folds أإآ→ا, ى→ي and ة→ه, strips tashkeel, and converts Arabic-Indic digits. A `pg_trgm` GIN index sits on it.

**Access and settings**
- `users`, `roles` (permissions `text[]`, `*` means everything), `user_roles`, `user_sessions`.
- `user_settings`: language, digits (Latin or Arabic-Indic), theme, density, page size, list prefs, home page.
- `saved_filters`: favorites, per user or shared.
- `center_settings`: a single row. Branding, contact, currency EGP, Africa/Cairo, week starts Saturday, working days, academic-year end, receipt prefix and footer, late threshold, grace days.
- `sequences`: gapless student codes and receipt numbers.

**Master data:** `grades` (seeded with KG through 3rd secondary, including short names like "تالتة ثانوي"), `subjects`, `teachers`, `rooms`.

**Students**
- Code, Arabic and English names, gender, birth date, national ID, phone and WhatsApp.
- Guardian name, phone and relation stored on the same row (no separate guardians table in the MVP).
- School and school type, grade, track (including the new Baccalaureate tracks), governorate (27), address, status, join date, source, tags and notes.

**Groups and scheduling**
- `groups`: subject, teacher, grade, room, capacity, `schedule jsonb [{day:0..6, start:'16:00', end:'18:00'}]`, start and end dates, `default_plan_id`, state.
- `enrollments`: one active enrollment per student and group. Enrollment checks capacity under `FOR UPDATE`, with a waitlist option.
- `sessions`: generated from the schedule.
- `attendance`: unique per (session, student), with statuses present, absent, late and excused.

**Money**
- `payment_plans` are templates of four types: `monthly`, `per_session`, `full_course`, `installments`.
- `student_plans` holds a snapshot of the template plus a discount, with an optional `enrollment_id`. Every enrollment gets a plan automatically from the group's default.
- `installments` has a generated `residual` column. `payments` has a receipt number, method (cash, Vodafone Cash, InstaPay, bank transfer, card) and state posted or void. `payment_allocations` links the two.
- A `student_balances` view gives due-now, overdue, total open, next due date and credit.

**Import and audit:** `import_templates` (saved mappings), `import_jobs`, `audit_log`.

**Rules (pure, unit-tested functions in the API's `modules/billing`)**
- **Installment generation:**
  - **monthly:** one installment per month from the start date up to the earliest of the plan end, the group end and the academic-year end. This avoids needing a nightly job for the MVP.
  - **installments:** `floor(total/n)`, with the remainder on the last installment.
  - **full_course:** a single installment.
  - **per_session:** a charge is created when attendance is marked present or late.
  - **Due day** is clamped to 1–28, and a registration fee is supported.
- **Payment allocation:** the student row is locked, then the payment is applied to installments oldest due first. Any leftover becomes credit. Voiding a payment reopens its installments.
- **Session generation:** sessions are generated on activation, on demand and when attendance is opened. The horizon is 28 days, the weekday must match the schedule, and `ON CONFLICT DO NOTHING` makes it idempotent.
- **Bulk attendance:** one `INSERT … ON CONFLICT DO UPDATE` statement.

### 3.4 Generic model engine (Odoo-like; this is the core of "well-structured code")
**Registry**
- `packages/shared/src/registry/*.ts` declares each model once.
- Field types: char, text, int, money, bool, date, datetime, time, selection, many2one, tags, phone, nid.
- Each field has labels `{ar,en}` and flags `search`, `filter`, `groupBy` (with date intervals), `sort`, `list`, `agg`, `imp`, `exp`, `required`, `readonly`, plus `aliases` (import header synonyms), `options` (ar/en labels and colors) and `relation` (model, display field, import keys).
- Computed fields use trusted SQL (`sql`), for example `balance_due`.
- Each model also declares `filters` (named, grouped), `defaultFilters`, `upsertKeys` and record rules. For example, a teacher only sees their own groups.

Angular imports the registry at compile time; the API binds it to Drizzle columns. A drift test checks that every registry field has a matching column.

**Domain format** (one canonical shape in `shared/query/domain.ts`)
- `Domain = [field, op, value] | {and: Domain[]} | {or: Domain[]} | {not: Domain}`.
- Ops: `= != > >= < <= in, not in, ilike, not ilike, between, set, not set, range`.
- Tokens are resolved server-side in Africa/Cairo with weeks starting Saturday: `$today`, `$week_start`, `$month_start`, `$uid`, `$teacher_id`. The `range` op takes `today`, `this_week`, `this_month`, `last_month` or `this_year`.
- Limits: depth 6, 50 leaves, 500 values per `in` list.
- UI semantics: values within one facet are OR-ed; separate facets are AND-ed.

**API** (camelCase JSON; model names checked against a whitelist)
- `POST /api/m/:model/search` with `{domain, search, order, offset, limit≤200, fields}` returns `{records, total}`.
  - It is a single query: `count(*) over()` plus correlated subqueries for many2one display names.
- `POST /api/m/:model/read_group` with `{domain, search, groupBy[≤2], sums}` returns grouped results; groups expand lazily.
- `POST /api/m/:model/name_search`, `GET/PATCH/DELETE /api/m/:model/:id` (delete archives when the model has `active`), `POST /api/m/:model`, `POST /api/m/:model/bulk`.
- `POST /api/m/:model/export` streams an xlsx.
- `GET /api/m/:model/import/template` returns a blank template.

**Security**
- The domain compiler takes column references **only from the registry**, and every value is a bound parameter.
- Search splits the query into at most 6 normalized tokens. Each token is matched with `search_text LIKE` (served by the trigram index), and phone-like tokens are normalized first.

### 3.5 Import and export
**Import** (any model with `imp` fields):
1. **Upload:** `POST /api/m/:model/import` (xlsx or csv, ≤5 MB, ≤10k rows; csv falls back to windows-1256).
   - The file is parsed with the exceljs streaming reader into NDJSON at `/var/lib/ecms/imports/<tenant>/<job>`.
   - The response has the headers, 5 sample rows and a suggested mapping, applying a saved template automatically when the header signature matches.
2. **Map:** the user adjusts the mapping. A column can be skipped, and for a relation the user picks the lookup key (code or name).
3. **Validate (dry run):** `POST /api/import/:job/validate`.
   - Coercion handles Arabic digits, Egyptian phones, `dd/mm/yyyy` and Excel serial dates, ج.م amounts, نعم/لا booleans, and selection values matched by label or alias.
   - Each relation is resolved with one batched query per 500 rows.
   - Errors come back per row and column with `{ar,en}` messages.
4. **Commit:** `POST /api/import/:job/commit` runs as one transaction (abort mode) or per chunk (skip mode).
   - Inserts and updates are multi-row, matched on the chosen upsert key.
   - Codes are reserved from the sequence in one step.
   - Virtual fields: `enroll_group` creates the enrollment and its plan, and `opening_balance` creates an opening installment.
5. **Error file:** `GET /api/import/:job/errors.xlsx` returns the original columns plus «سبب الخطأ».
6. **Templates:** a mapping can be saved and reused.

**Export**
- Takes the current list's domain, search, order and visible columns, or the selected ids.
- Streams with the exceljs `WorkbookWriter` from a cursor in chunks of 2000, capped at 50k rows.
- The sheet is RTL for Arabic, headers use the user's language, dates are real Excel dates, money is formatted `#,##0 "ج.م"` and phones are text. CSV includes a BOM.
- An exported file can be re-imported to update records by code.

### 3.6 Auth and RBAC
**Tokens**
- Access token: a 15-minute HS256 JWT `{sub, aud, ver}`, held in memory on the client.
- Refresh token: random, stored as a sha256 hash, rotated on every use (a reused token revokes the whole family), 30 days.
- The refresh cookie is the **host-only** `__Host-ecms_rt`, which isolates each center automatically.
- `POST /api/auth/refresh` (every page load restores the session through it): 200 with a rotated cookie for a valid session; **204** (no body, no Set-Cookie) when the request has no refresh cookie at all, i.e. nobody is signed in on this browser; 401 (and the cookie is cleared) for a cookie that is present but empty, unknown, expired, revoked or reused.

**Login** takes an Egyptian mobile number or a username. Throttling: login 10/min, refresh 120/min (every page load restores the session), 300/min overall. Helmet is on. There is no CORS, because everything is same-origin.

**Permissions** are `<model>:<read|create|update|delete|import|export>`, plus `attendance:mark`, `payments:collect`, `payments:void`, `settings:center` and `users:manage`.
- Seeded roles: owner `*`, admin, secretary, accountant, teacher (record rule), assistant.
- A 60-second user and permission cache means authenticated requests don't add a DB round trip.

### 3.7 Frontend (Angular 22, standalone, signals, zoneless)
**Structure** (`apps/web/src/app/`)
- `core/`: context/boot, auth, http interceptors, i18n, prefs, layout shell, hotkeys, feedback.
- `shared/ui/`: phone-input, nid-input, m2o-autocomplete, money-input, status-badge, kpi-card, empty-state, file-drop.
- `engine/`: control-panel, list, form, import, export, domain/url-state, view-registry.
- `features/`: dashboard, students, groups, attendance, payments, settings, platform-admin.

**Routes:** `/m/:model`, `/m/:model/new`, `/m/:model/:id`, `/m/:model/import`, `/attendance[/:sessionId]`, `/settings/me`, `/settings/center/:section`, `/print/receipt/:id`. Platform routes: `/centers`.

**Control panel**
- Breadcrumbs, New, and an Import/Export menu.
- A search box with facet chips. Typing shows "دوّر في الاسم على: …" for each search field.
- A Filters / Group-by / Favorites panel: named filters, date periods, a custom filter builder, collapsible groups with counts and sums, and favorites saved per user or shared, with a default.
- A pager (`1-80 / 230`) and a column chooser.
- State is kept in URL query params.
- Shortcuts match `event.code`, so they work on an Arabic keyboard layout.

**List and form**
- The list is a native table with sort, multi-select and bulk actions (archive, delete, export). On mobile it becomes cards.
- The form is a generic Odoo-style sheet built from the registry with a typed `FormRecord`. Server 422 errors are mapped onto the fields, and leaving with unsaved changes is blocked.
- Custom overrides:
  - **Student form tabs:** البيانات الأساسية, ولي الأمر, المجموعات, الحضور, خطة الدفع والمدفوعات.
  - **Group form:** a schedule editor.
  - **Attendance sheet:** large tap targets, all present by default, scan or type a student code, a due-balance badge, and a single batched autosave.
  - **Receive-payment dialog:** FIFO allocation preview and an Idempotency-Key header.
  - **Printable Arabic receipt:** A5 or 80 mm, with the amount written in Arabic words.
- **Dashboard KPIs:** active students, today's sessions, 7-day attendance rate, collected this month, and overdue amounts.

**i18n and RTL**
- Transloco with `ar` as the default and `en` as the second language, with scoped files per feature (`public/i18n/<scope>/{ar,en}.json`).
- All Arabic is Modern Standard Arabic with Egyptian terms, labels and messages alike (for example «تم الحفظ», «لا توجد نتائج», «تعذّر الحفظ. حاول مرة أخرى.», «رقم المحمول»). No colloquial. Rules and glossary: `docs/ARABIC-STYLE.md` (owner's rule, 2026-10-05; it replaces the earlier "colloquial short messages" rule).
- `I18nService` switches language live by setting `<html lang dir>`, the CDK `Directionality` signal, Transloco and the DateAdapter locale.
- CSS uses logical properties only, and arrow icons get `.rtl-flip`.
- Fonts: Cairo Variable (self-hosted).
- Number and date pipes use `ar-EG-u-nu-latn` or `-arab` per user preference (Latin by default) and Africa/Cairo.

**Egyptian inputs** (validators live in `@ecms/shared/eg`)
- The phone input converts Arabic digits, accepts `+20`/`0020`, displays `010 1234 5678` and stores E.164.
- The national ID input validates the century digit, date and governorate code, and auto-fills birth date, gender and governorate.

**Settings**
- **User preferences:** language, digits, theme, density, page size, landing page, password.
- **Center settings:** identity and brand color, contact, finance (receipt prefix, footer, paper size, grace days, payment methods), academic settings (year, working days, session length, late threshold), domain (slug, custom domain and verify), and users and roles (a permission matrix).
- **Platform console:** a centers list using the same engine, a create-center wizard with a live provisioning checklist, suspend and activate, domains, and run migrations.

## 4. Execution plan (after approval)
The work is lead-driven. Ultracode workflows handle the parallel phases.

**T0–20, parallel streams**
- **Infra (background agent):** carries out §6 on both servers, then deploys a placeholder `/api/public/health` behind Caddy over TLS. This proves DNS, TLS and PG reachability early.
- **Lead:**
  - Preflight: `nvm use 22.22.3` and `.nvmrc`; `git config safe.directory`; `.gitignore`; integration worktree `~/ecms-wt/int` on ext4.
  - Write the **contracts**: root `package.json` with every dependency pinned, one `npm install`, `packages/shared` (registry types and all model entries, domain types, DTOs, routes, `eg.ts` validators, `perms.ts`, `testids.ts`), both Drizzle schemas plus migrations (`ecms_norm`, `pg_trgm`, indexes, `student_balances` view), and the `ctx()` and engine signatures.
  - `apps/web` comes from `ng new` (zoneless) with lazy route stubs; `apps/api` gets stub modules.
  - Copy the design specs into `docs/design/`.
- **Gate G0:** `npm run build` (shared, then api, then web) is green, the drift test passes, `drizzle-kit check` is clean. Tag `contracts`; push to GitHub.

**T20–45, implementation workflow** (8 agents)
- Each agent gets its own worktree at `~/ecms-wt/<id>` on branch `feat/<id>`, with `node_modules` symlinked from `int`.
- Rules: agents edit only their own paths, never touch `packages/shared`, the schema or dependencies (they ask the lead), and must pass their own gate before reporting.

| ID | Owns | Delivers |
|---|---|---|
| A1 api-engine | `apps/api/src/registry/**` | Domain compiler, search, order, read_group, CRUD, name_search, bulk, export, plus unit tests |
| A2 api-core | `apps/api/src/{core,auth,platform,cli,health}/**` | Tenancy, ALS, pools, migrator, provisioning, auth/RBAC, tls-ask, CLIs |
| A3 api-import-settings | `apps/api/src/{import-export,modules/settings,modules/users}/**` | The full import pipeline, templates and settings endpoints |
| A4 api-domain | `apps/api/src/modules/{groups,attendance,billing,payments,dashboard}/**` | Sessions, enrollment, attendance sheet, installment generator, FIFO allocation, receipts, dashboard, plus unit tests |
| F1 web-shell | `apps/web/src/app/{core,features/settings,features/platform-admin}/**`, `styles/**`, core i18n | Boot, login, shell, i18n/RTL switch, theme, settings pages, platform console |
| F2 web-engine | `apps/web/src/app/{engine/control-panel,engine/list,engine/form,engine/domain,shared/ui}/**` | Control panel, list view, form view and widgets |
| F3 web-domain | `apps/web/src/app/{engine/import,engine/export,features/{students,groups,attendance,payments,dashboard}}/**` | Import wizard, export dialog, student and group forms, attendance, payments and receipt, dashboard |
| Q1 qa | `e2e/**`, `packages/shared/test/**`, fixtures | Validator tests, a generated `students.xlsx` with shuffled Arabic headers, and the full e2e spec |

**T45–55: merge and gate G2**
- Merge into `int` in this order: A2 → A1 → A3 → A4 → F2 → F1 → F3 → Q1.
- Then run `npm ci && build && test`, `docker compose up` with local Postgres, `migrate`, and the e2e suite.
- A fix agent handles any failures.
- A branch that is not green is held back for deploy 2; its stub stays in place.

**T55–65: deploy and gate G3**
- `scripts/release.sh && scripts/deploy.sh`.
- Migrate the platform DB, create the platform admin, provision `demo`, then run the production smoke test.

**After go-live (fast-follow, also ultracode workflows):**
- An adversarial review workflow (security: tenant isolation, injection, auth; correctness: money and attendance; RTL/UX) followed by fixes.
- Then the remaining items in §7.

## 5. Local dev
- `docker-compose.yml` runs `postgres:18-alpine` on port 5433.
- `.env`:
  - `PLATFORM_HOST=ecms.localhost`
  - `TENANT_BASE_DOMAIN=ecms.localhost` (Chromium resolves `*.localhost`)
- `ng serve` with `allowedHosts: ['.ecms.localhost']` and a `/api` proxy with `changeOrigin:false`, so the Host header is preserved.
- Scripts: `dev`, `build`, `test`, `db:up`, `db:generate`, `migrate`, `provision`, `e2e`, `e2e:smoke`, `release`, `deploy`.

## 6. Infra runbook (full commands in `docs/design/backend-infra.md` §6)
**DB server, as `postgres`.** Nothing is restarted, and no other database is touched.
1. Read the current state: `SHOW ssl`, `hba_file`, and the connection count.
2. Create the role:
   ```sql
   CREATE ROLE ecms_app LOGIN PASSWORD '<random alnum 32>' CREATEDB NOSUPERUSER NOCREATEROLE CONNECTION LIMIT 120;
   ```
   Then `ALTER ROLE` to set `timezone='Africa/Cairo'`, `statement_timeout='30s'` and `idle_in_transaction_session_timeout='60s'`.
3. Create the platform DB: `CREATE DATABASE ecms_platform OWNER ecms_app … builtin C.UTF-8`, then `REVOKE ALL … FROM PUBLIC`.
4. In pg_hba, **above** the existing host lines, add these and keep a backup of the file:
   ```
   hostssl /^ecms_ ecms_app 162.243.84.124/32 scram-sha-256
   host all ecms_app 0.0.0.0/0 reject
   ```
5. `SELECT * FROM pg_hba_file_rules WHERE error IS NOT NULL` must return 0 rows. Only then run `SELECT pg_reload_conf()`.
6. **SSL:** if it is on, copy the server certificate to the app VPS and use it as the CA. If it is off, use `host` instead of `hostssl` for now, and enabling SSL becomes a fast-follow.

**App VPS, as root**
- Install packages: `apt upgrade`, nodejs 22, `postgresql-client` (pg_dump 18 from the PGDG repo if apt's is older), and Caddy (from the official apt repo).
- Add 2 GB swap with `swappiness=10`.
- Create the `ecms` system user and these directories: `/srv/ecms/{releases,current}`, `/var/lib/ecms/imports`, `/var/backups/ecms`, `/etc/ecms`.
- Write `/etc/ecms/api.env` (mode 640) with the DB credentials, a random 64-hex `JWT_SECRET`, `PLATFORM_HOST`, `TENANT_BASE_DOMAIN` and the pool sizes. **Secrets are never committed.**
- systemd unit `ecms-api`: `node --max-old-space-size=384 dist/main.js`, `MemoryMax=650M`, `Restart=always`, hardening flags.
- Caddyfile:
  - `ecms.tadreb.live` plus an `https://` catch-all with `tls { on_demand }`.
  - The `ask` endpoint is `/internal/tls-ask`.
  - `/api/*` is reverse-proxied to `127.0.0.1:3000`; everything else is the SPA with a `try_files` fallback.
  - Hashed assets are cached as immutable. HSTS and CSP headers (`'self'`) are set.
- ufw: allow OpenSSH **first**, then 80 and 443, then enable.

**Deploy (`scripts/deploy.sh`, run locally)**
1. Build shared, api and web.
2. Stage `.deploy/api`: tsc `dist`, `drizzle/` migrations, a generated production `package.json`, `npm install --omit=dev`, and `@ecms/shared` packed in. Stage `.deploy/web` from the Angular browser build.
3. rsync to `/srv/ecms/releases/<ts>`.
4. Run `cli migrate --all`.
5. Point the `current` symlink at the new release and restart the service.
6. Health-check for up to 30 s, and roll back automatically if it fails. Keep the last 5 releases.

**Backups:** a systemd timer on the app VPS runs `pg_dump -Fc` nightly for the platform DB and each tenant DB, with 14 days of retention.

## 7. Scope
**Deploy 1 (about T+60 to T+90)**
- Platform console with center provisioning.
- Subdomain per center, plus custom domains through the API and a basic verify step.
- Generic list and form for every model, with the full control panel (one group-by level, favorites, custom filter).
- Excel import with mapping, dry run, error file and templates; xlsx export.
- Students, groups with schedules, enrollment, session generation, attendance sheet.
- Payment plans and installments, payments with FIFO allocation, receipt.
- Dashboard, user and center settings, roles.
- Arabic and English, RTL and LTR.

**Fast-follow**
- Wildcard certificate via DNS-01 (needs a Cloudflare token), and per-tenant DB roles.
- Nested group-by, kanban and calendar views, guardian portal.
- WhatsApp/SMS reminders, QR student cards, teacher payroll.
- Off-site backups, GitHub Actions CI/CD, PDF receipts, dark-mode polish.

## 8. Verification
- **Unit (vitest)**
  - Domain compiler: every op, nesting, token resolution in Cairo time, and whitelist rejection.
  - `ecms_norm` and `normalizeArabic` give the same output.
  - Egyptian phone variants: `010…`, `+20`, `0020`, Arabic digits, missing leading 0, and rejecting `013…`.
  - National ID: century digit, date, governorate code, gender.
  - `generateInstallments`: 1000/3 gives 333/333/334, and due-day clamping.
  - `allocatePayment`: partial payment, overpayment leaving credit, and void.
  - The registry-to-schema drift test.
- **E2E (Playwright, local docker PG):**
  1. Platform admin creates the `demo` center.
  2. Log in at `demo.ecms.localhost`.
  3. Import `students.xlsx`: remap 2 columns, save the template, see 1 bad phone in the dry run, commit 29 of 30.
  4. Search "محمد" with a filter and group by grade.
  5. Create a teacher and a group (Sat/Tue 16:00), then enroll 5 students on a monthly plan.
  6. Generate sessions and mark attendance.
  7. Collect 350 EGP and open the receipt.
  8. Export the filtered students and assert the row count.
  9. Switch to English and assert `dir=ltr`.
- **Production (G3)**
  - `curl -sI https://ecms.tadreb.live` and `https://demo.ecms.tadreb.live` both return valid certificates.
  - `PROD_BASE_URL=… npm run e2e:smoke` passes (login, list, search, export).
  - `journalctl -u ecms-api` shows no errors, and RSS stays under 400 MB.
  - Measure DB latency with `psql \timing`. If it is over 40 ms, recommend moving the droplet into the DB's region or VPC.
- **Isolation check:** a token from center A sent to center B's host returns 401. An unknown host returns 404.

## 9. Top risks
1. **Contracts slip past T20** and push everything back. Mitigation: write the 6 core registry entries first and pattern-copy the rest.
2. **Nest 12 ESM habits** in agents (missing `.js` suffixes, `require`). Mitigation: per-branch gates.
3. **Toolchain:** Node 22.22.3 and TS 6.0.3 are pinned, and agents may not change them.
4. **A pg_hba mistake on the shared server.** Mitigation: back up the file, validate with `pg_hba_file_rules`, reload only.
5. **Caddy on-demand TLS hit before DNS resolves.** Mitigation: check `dig @1.1.1.1` and any DigitalOcean cloud firewall before the first HTTPS request.
6. **1 GB RAM:** never build on the server; streaming import and export; MemoryMax.
7. **Cross-region DB latency.** Mitigations: warm pools, one round trip per list request, batching.
8. **Let's Encrypt quota:** 50 certificates per week across all of `tadreb.live`. Acceptable for the MVP.
