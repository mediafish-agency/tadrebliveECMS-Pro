# ECMS Pro: backend, multi-tenancy and infra spec

I checked versions with `npm view` and unpkg on 2026-10-03. Pin these exact versions: @nestjs/* 12.1.2 (jwt 12.0.2), drizzle-orm 0.45.3, drizzle-kit 0.31.11 (do not use the 1.0 RCs), pg 8.23.1, zod 4.6.5, lru-cache 11.5.3, exceljs 4.4.0, @node-rs/argon2 2.2.1, @nestjs/throttler 6.7.1 (supports Nest 12), helmet 8.3.0, libphonenumber-js is not needed, and TypeScript 6.

## 0. Corrections to the draft (these are binding)

1. **Nest 12 ships as ESM only** (`"type":"module"`). The official starter uses `module/moduleResolution: nodenext`, `experimentalDecorators`, `emitDecoratorMetadata` and `.js` suffixes on relative imports. `apps/api` and `packages/shared` must both be ESM.
2. **Do not bundle the API with esbuild.** esbuild does not emit decorator metadata, so Nest dependency injection breaks. Build with `tsc`, then ship a staged production `node_modules` (see the deploy section).
3. **Do not use `nestjs-zod`.** Version 5.5 only supports `@nestjs/common` 10 and 11. Write the 15-line `ZodPipe` shown below instead. Use zod 4 schemas from `packages/shared` in both Angular and the API, so the Egyptian validators and the import coercion live in one place.
4. **Each database gets one Drizzle schema file**: `src/db/platform.schema.ts` and `src/db/tenant.schema.ts`. drizzle-kit 0.31 loads TS through Node's CommonJS hooks, which may not map the `.js` import specifiers to `.ts` files. A single file has no relative imports, so the problem does not arise.
5. **Generic search is `POST` with a JSON body.** Express 5 uses the simple query parser, and domain trees do not belong in a query string.
6. **Field metadata lives in `packages/shared`.** Angular imports it at compile time, so there is no round trip to `/meta`. The API binds that metadata to Drizzle columns. `GET /api/meta` only returns permissions and center overrides.
7. **Do not use `unaccent`.** It does not strip Arabic diacritics. Use a custom IMMUTABLE `ar_norm()` function, a stored generated `search_norm` column, and a `pg_trgm` GIN index. pg_trgm is a trusted extension, so the database owner can create it without superuser.
8. **The shared DB server needs extra protection.** By default `PUBLIC` has CONNECT on every database, and the server probably already has broad `host all all` lines. Add three things: a regex database match in pg_hba, explicit reject lines for `ecms_app`, and role-level limits (CONNECTION LIMIT, statement_timeout).
9. **Cloudflare DNS.** `*.ecms.tadreb.live` must stay DNS-only, because Cloudflare Universal SSL does not cover second-level wildcards. Let's Encrypt allows 50 certificates per week for all of tadreb.live.
10. **Schema-version gate per tenant.** A tenant whose migrations are behind gets a 503, not runtime errors from a mismatched schema.
11. **Value types.** Money is `numeric(12,2)`, parsed to a number in JS. `date` values stay `'YYYY-MM-DD'` strings. Timestamps are `timestamptz`.
12. **Database locale.** Create each database with the built-in `C.UTF-8` provider (PG 17+). It is immune to glibc upgrades, and Arabic code-point order is close to alphabetical order.

## 1. `apps/api` layout

```
apps/api/
  package.json ("type":"module", exact pins)  tsconfig.json  tsconfig.build.json  nest-cli.json
  drizzle.platform.config.ts   drizzle.tenant.config.ts
  drizzle/platform/*.sql+meta  drizzle/tenant/*.sql+meta        <- shipped with release
  src/
    main.ts  app.module.ts
    config/env.ts                       zod-parsed process.env (fail fast)
    core/
      tenancy/ tenant-context.ts  tenancy.middleware.ts  tenant-resolver.service.ts
               tenant-pool.manager.ts  platform-db.provider.ts  route-kind.guard.ts
               decorators.ts (@PlatformApi @AnyHost @Public)  tenancy.module.ts
      http/    zod.pipe.ts  all-exceptions.filter.ts (pg 23505->409 field, 23503->409, zod->422)
               request-id.middleware.ts
    db/ platform.schema.ts  tenant.schema.ts  pg-types.ts  migrator.ts  tx.ts  journal.ts
    auth/ auth.module.ts  auth.controller.ts (/api/auth/*)  platform-auth.controller.ts
          auth.service.ts  token.service.ts  password.service.ts  session.repo.ts
          jwt.guard.ts  permissions.guard.ts  user-cache.ts  can.decorator.ts  current-user.decorator.ts
    registry/ model-def.ts  model-registry.ts  generic.controller.ts  generic.service.ts
          query/ domain-compiler.ts  search.ts  order.ts  group-by.ts  date-ranges.ts  display.ts
          models/ students.model.ts groups.model.ts enrollments.model.ts sessions.model.ts
                  attendance.model.ts payment-plans.model.ts student-plans.model.ts
                  installments.model.ts payments.model.ts teachers.model.ts subjects.model.ts
                  grades.model.ts rooms.model.ts users.model.ts roles.model.ts saved-filters.model.ts
    import-export/ import.controller.ts import.service.ts xlsx-reader.ts mapping-suggester.ts
          row-coercer.ts relation-resolver.ts import-store.ts export.service.ts template.service.ts
    modules/ students/ groups/ (session generation) attendance/ (roster + bulk mark)
             payments/ (plan->installments, collect+FIFO allocate, void, receipt)
             dashboard/ settings/ (center + user prefs) users/
    platform/ tenants.controller.ts tenants.service.ts provisioning.service.ts
              domains.service.ts tls-ask.controller.ts tenant-seed.ts
    health/health.controller.ts
    cli/ migrate.ts (--platform|--all|--tenant <slug>)  platform-admin.ts (create-admin)  provision.ts
```

**Generic API.** Model names are checked against the registry whitelist. Everything else returns 404.

- `POST /api/m/:model/search` with body `{domain, search, order, offset, limit≤200 (default 80), fields?}` returns `{records, total}`.
- `POST /api/m/:model/read_group` with body `{domain, search, groupBy[≤2], sums?}` returns `{groups:[{key, label, count, sums}]}`.
- `GET /:id`, `POST /`, `PATCH /:id`, `DELETE /:id` (archives when the model has `active`), and `POST /bulk` with `{ids, action, values}`.
- `POST /name_search` with `{q, domain, limit}` returns `[{id, display}]`, used by many2one autocomplete.
- `POST /export` streams an xlsx file.
- `GET /import/template` returns a blank xlsx template.
- `POST /import` (multipart) returns `{importId, sheets, headers, sample, suggestedMapping, templates}`.
- `POST /import/:id/validate` and `POST /import/:id/commit`.

## 2. Tenancy

**Host resolution.**
- Set `app.set('trust proxy','loopback')` so `req.hostname` comes from Caddy. Lowercase it, strip the port and any trailing dot, and reject anything that does not match `^[a-z0-9.-]{1,253}$`.
- `host === PLATFORM_HOST` (`ecms.tadreb.live`) means the **platform** context.
- Every tenant host lives in `tenant_domains`, including `<slug>.ecms.tadreb.live`, which provisioning inserts as the primary domain. One indexed lookup therefore covers both subdomains and custom domains. Only domains with `verified_at` set will match.
- `/api/public/health` and `/api/public/tls-ask` skip resolution.
- In dev, set `PLATFORM_HOST=ecms.localhost` and `TENANT_BASE_DOMAIN=ecms.localhost`. Chrome resolves `*.localhost`, and the Angular proxy runs with `changeOrigin:false`.

**Cache.** Use an `LRUCache` with `max: 2000` and `ttl: 5 min`, loaded through `fetchMethod`, which de-duplicates concurrent lookups. Unknown hosts get a negative entry with a 30 s TTL. The app is a single process, so platform mutations call `resolver.invalidateTenant(id)` directly. If there is ever a second process, add `LISTEN tenant_changed` on the platform DB.

**Status handling.**
- `provisioning` returns 503 `tenant_provisioning`.
- `suspended` returns 423 `tenant_suspended`. The SPA renders an Arabic page for it.
- `archived` returns 404.
- `schema_version < TENANT_SCHEMA_LATEST` returns 503 `tenant_upgrading`. `TENANT_SCHEMA_LATEST` is the last `when` value in `drizzle/tenant/meta/_journal.json`.

**Route separation.**
- `/api/platform/*` controllers carry `@PlatformApi()`.
- A global `RouteKindGuard` returns 404 in two cases: a platform handler called outside the platform context, and a tenant handler called in the platform context (unless it is marked `@AnyHost`, as `/api/public/context` is).
- JWT `aud` is `platform` or `t:<tenantId>`, and the guard checks it against the resolved context. A token issued for one center cannot be used on another center's host.

**Pool sizing.** The DB server allows 800 connections in total and is shared. The app has 1 vCPU, so extra parallelism does not help.
- The platform pool has max 3 connections.
- Each tenant pool has max 3 connections (enough for `Promise.all` of rows and count), `idleTimeoutMillis` of 120 s so it stays warm through user think time across regions, and `keepAlive`.
- The LRU holds at most 30 tenant pools.
- An idle pool holds 0 connections. The worst case is 90 + 3 + migrator + backup, which is under `ALTER ROLE ecms_app CONNECTION LIMIT 120`. That limit is a hard cap on the DB side.
- When a pool is evicted, call `end()` after a 30 s delay so in-flight requests can finish.
- Never run per-request `SET` statements. Put timezone and timeouts on the role.

```ts
// core/tenancy/tenant-context.ts
export type ReqCtx =
  | { kind: 'public' }
  | { kind: 'platform'; db: PlatformDb; user?: AuthUser }
  | { kind: 'tenant'; tenant: TenantRecord; db: TenantDb; tx?: TenantDb; user?: AuthUser };
export const als = new AsyncLocalStorage<ReqCtx>();
export const ctx = () => als.getStore() ?? (() => { throw new Error('no request ctx'); })();
export const tdb = (): TenantDb => { const c = ctx(); if (c.kind !== 'tenant') throw new NotFoundException(); return c.tx ?? c.db; };
// db/tx.ts: runInTx(fn) => tdb().transaction(tx => { const c = ctx() as any; const prev = c.tx; c.tx = tx; return fn(tx).finally(() => c.tx = prev); })

// core/tenancy/tenancy.middleware.ts  (consumer.apply(...).forRoutes({ path: '{*splat}', method: RequestMethod.ALL }))
@Injectable() export class TenancyMiddleware implements NestMiddleware {
  constructor(private resolver: TenantResolver, private pools: TenantPoolManager, private platform: PlatformDbProvider) {}
  async use(req: any, _res: any, next: () => void) {
    const run = (c: ReqCtx) => { req.ecms = c; als.run(c, next); };     // req.ecms = fallback handle
    if (req.path === '/api/public/health' || req.path === '/api/public/tls-ask') return run({ kind: 'public' });
    const host = normalizeHost(req.hostname);
    if (host === env.PLATFORM_HOST) return run({ kind: 'platform', db: this.platform.db });
    const t = await this.resolver.resolve(host);
    if (!t) throw new NotFoundException({ code: 'tenant_not_found' });
    if (t.status === 'suspended') throw new HttpException({ code: 'tenant_suspended' }, 423);
    if (t.status !== 'active') throw new ServiceUnavailableException({ code: `tenant_${t.status}` });
    if (t.schemaVersion < TENANT_SCHEMA_LATEST) throw new ServiceUnavailableException({ code: 'tenant_upgrading' });
    run({ kind: 'tenant', tenant: t, db: this.pools.get(t.dbName).db });
  }
}

// core/tenancy/tenant-pool.manager.ts
@Injectable() export class TenantPoolManager implements OnApplicationShutdown {
  private lru = new LRUCache<string, { pool: pg.Pool; db: TenantDb }>({
    max: env.TENANT_POOLS_MAX /*30*/, ttl: 30 * 60_000, updateAgeOnGet: true, ttlAutopurge: true,
    dispose: (e) => setTimeout(() => e.pool.end().catch(() => {}), 30_000).unref(),
  });
  get(dbName: string) {
    let e = this.lru.get(dbName);
    if (!e) {
      const pool = new pg.Pool({ ...baseConn(), database: dbName, max: env.TENANT_POOL_MAX /*3*/,
        idleTimeoutMillis: 120_000, connectionTimeoutMillis: 8_000, keepAlive: true,
        application_name: 'ecms-api', query_timeout: 20_000 });
      pool.on('error', (err) => logger.warn({ dbName, err: err.message }, 'pg pool error'));
      e = { pool, db: drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) };
      this.lru.set(dbName, e);
    }
    return e;
  }
  async onApplicationShutdown() { await Promise.all([...this.lru.values()].map(e => e.pool.end())); }
}
```

**AsyncLocalStorage notes.**
- Nest's body parser runs before the middleware.
- Everything after the middleware is promise-chained, including `FileInterceptor`, so the context survives.
- `req.ecms` is the escape hatch for any callback-style library: re-enter with `als.run(req.ecms, …)`.
- Do not use REQUEST-scoped providers.

`db/pg-types.ts`: `setTypeParser(1700, parseFloat)` for NUMERIC, `(20, Number)` for counts, and `(1082, v => v)` so DATE stays a string.

## 3. Drizzle, migrations and provisioning

The two configs differ only in `schema` and `out`: `defineConfig({ dialect:'postgresql', schema:'./src/db/tenant.schema.ts', out:'./drizzle/tenant', casing:'snake_case' })`.

**Generating migrations.** For each DB, run `drizzle-kit generate --config=… --custom --name=bootstrap` first. Hand-write `CREATE EXTENSION IF NOT EXISTS pg_trgm;`, `ar_norm` and the sequences into it. Then run `generate --name=init` for the tables. Keep migrations **additive only**, because migrations run before the restart and the old code briefly runs against the new schema.

**Schema conventions.**
- IDs are `integer generatedAlwaysAsIdentity`.
- Enums are `text().$type<Union>()`, not pgEnum, to avoid `ALTER TYPE` pain.
- Searchable tables carry `search_norm` with a GIN `gin_trgm_ops` index.
- Never use `concat_ws` in a generated column; it is only STABLE. Use `coalesce(a,'')||' '||coalesce(b,'')`.

```sql
CREATE OR REPLACE FUNCTION ar_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT lower(translate(regexp_replace(t, '[\u064B-\u065F\u0670\u0640]', '', 'g'),
    'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'اااايهوي01234567890123456789')) $$;
-- students.search_norm text GENERATED ALWAYS AS (ar_norm(coalesce(full_name,'')||' '||coalesce(code,'')||' '||coalesce(phone,'')||' '||coalesce(guardian_phone,'')||' '||coalesce(national_id,''))) STORED
```

`packages/shared` holds `arNorm()`, which mirrors this function exactly. It is used for search tokens, import header matching and relation resolution.

**Tenant DB tables** (one `tenant.schema.ts`):
- `users` (username, phone, password_hash, token_version, failed_logins, locked_until, teacher_id, active)
- `roles` (code, names, `permissions text[]`, is_system), `user_roles`
- `user_sessions` (token_hash, family_id, expires_at, revoked_at)
- `user_settings` (lang, theme, density, page_size, prefs jsonb)
- `saved_filters` (user_id null = shared, model, name, domain jsonb, group_by, order, is_default)
- `center_settings` (singleton: names, logo, phones, address, currency `EGP`, week_start `sat`, receipt_prefix, late_after_min, grace_days)
- `grades` (stage, order, `aliases text[]`), `subjects`, `teachers` (share_type, share_value), `rooms`
- `students` (code from a sequence, guardian fields inline, grade_id, status)
- `groups` (subject, teacher, grade, room, capacity, `schedule jsonb [{day,start,end}]`, fee_type `monthly|per_session|course`, default_fee)
- `enrollments` (unique active student+group), `class_sessions` (unique group, date, start), `attendance` (unique session, student)
- `payment_plans` (templates), `student_payment_plans`, `installments` (seq, due_date, amount, paid_amount, period_label, status)
- `payments` (receipt_no from a sequence, method `cash|vodafone_cash|instapay|bank|card`, voided_at), `payment_allocations`
- `import_templates`, `audit_log`

**Platform DB tables:**
- `tenants` (slug, name_ar, name_en, status `provisioning|active|suspended|failed|archived`, db_name, plan, limits jsonb, settings jsonb, schema_version bigint, migrated_at, migration_error)
- `tenant_domains` (domain unique, kind `subdomain|custom`, is_primary, verified_at)
- `platform_admins`, `platform_sessions`, `platform_audit`

```ts
// db/migrator.ts
const LOCK_KEY = 727001; // advisory locks are per-database, so one key is fine
export async function migrateDb(dbName: string, kind: 'platform' | 'tenant'): Promise<number> {
  const client = new pg.Client({ ...baseConn(), database: dbName, application_name: 'ecms-migrate' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query("SET statement_timeout = 0; SET lock_timeout = '10s'");
    await migrate(drizzle({ client }), { migrationsFolder: path.join(MIGRATIONS_ROOT, kind) }); // one tx, skips applied
    return lastJournalWhen(kind);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}
export async function migrateAll(concurrency = 2) {
  await migrateDb(env.PLATFORM_DB, 'platform');
  const pdb = platformDb();
  const list = await pdb.select().from(tenants).where(inArray(tenants.status, ['active', 'suspended']));
  const failed: string[] = [];
  await mapLimit(list, concurrency, async (t) => {
    try {
      const v = await migrateDb(t.dbName, 'tenant');
      await pdb.update(tenants).set({ schemaVersion: v, migratedAt: new Date(), migrationError: null }).where(eq(tenants.id, t.id));
    } catch (e) {
      failed.push(t.slug);
      await pdb.update(tenants).set({ migrationError: String(e) }).where(eq(tenants.id, t.id));
    }
  });
  if (failed.length) { console.error('migration failed:', failed); process.exitCode = 1; } // others continue
}
```

**Provisioning** (`provisioning.service.ts`). The whole flow is serialized with `pg_advisory_lock` on the platform DB and can be re-run safely.

1. Validate the slug against `^[a-z][a-z0-9-]{2,30}$`. Reject reserved slugs: www, api, admin, app, static, cdn, mail, ecms, platform, status, help.
2. Insert the tenant with `status='provisioning'` and `db_name='ecms_t_'+slug.replaceAll('-','_')`. Assert that the name matches `^ecms_t_[a-z0-9_]{3,40}$`.
3. Over the platform pool, outside any transaction, and with the name quoted through `client.escapeIdentifier`: `CREATE DATABASE "x" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`, then `REVOKE ALL ON DATABASE "x" FROM PUBLIC`. Skip both if `pg_database` already has the name.
4. Run `migrateDb(x, 'tenant')`.
5. Seed inside a transaction, using `onConflictDoNothing`:
   - Roles: owner `*`, admin, سكرتارية, محاسب, مدرس.
   - The owner user. Phone is the login. Hash a generated temporary password with argon2 and return it once.
   - `center_settings` defaults.
   - Egyptian grades with aliases, from أولى ابتدائي through تالتة ثانوي.
   - Plan templates: شهري, بالحصة, كورس كامل, تقسيط.
6. Insert the primary domain row with `verified_at=now()`, set `status='active'` and `schema_version`, then invalidate the cache.

On failure at steps 3–5, end the pool, run `DROP DATABASE IF EXISTS "x" WITH (FORCE)`, and set `status='failed'` with the error. A platform admin can retry. Deleting a center is CLI-only: run `pg_dump`, then archive, then drop.

**Custom domains.** The tenant adds a domain. Verification runs `dns.promises.resolveCname` (must end with `ecms.tadreb.live`) or `resolve4` (must include 162.243.84.124), then sets `verified_at`. The certificate is issued on the first HTTPS hit.

## 4. Generic query engine

```ts
// packages/shared/src/query/domain.ts
export type Op = '='|'!='|'>'|'>='|'<'|'<='|'between'|'in'|'not in'|'ilike'|'not ilike'|'set'|'not set'|'range';
export type Leaf = [field: string, op: Op, value?: unknown];
export type DomainNode = Leaf | { and: DomainNode[] } | { or: DomainNode[] } | { not: DomainNode };
export const OPS_BY_TYPE: Record<FieldType, Op[]> = {
  char: ['=','!=','ilike','not ilike','in','not in','set','not set'], phone: ['=','ilike','set','not set'],
  int: ['=','!=','>','>=','<','<=','between','in','set','not set'], money: [/* same as int */],
  date: ['=','>','>=','<','<=','between','range','set','not set'], datetime: [/* same as date */],
  bool: ['='], selection: ['=','!=','in','not in','set','not set'], many2one: ['=','!=','in','not in','set','not set','ilike'] };
// range values: today|yesterday|this_week|last_week|this_month|last_month|this_year, resolved in Africa/Cairo, week starts Saturday
// DomainSchema (z.lazy): depth<=6, leaves<=50, in-lists<=500.
// UI facets: values in one facet are OR-ed, facets are AND-ed (Odoo semantics).
```

`ModelDef` (API side) contains `meta` (the shared `ModelMeta`), `table`, a `columns` map, `schemas {create, update}`, optional `scope(user) => SQL` (for example, a teacher only sees their own groups), and `computed` fields with `{select?, filter?(op, v), group?}` (for example, `students.groupIds` becomes an `EXISTS` on enrollments, and `installments.overdue`).

```ts
// registry/query/domain-compiler.ts  (column refs come only from the registry; values are always bound params)
export function compileDomain(m: ModelDef, n: DomainNode, d = 0): SQL {
  if (d > 6) throw bad('domain_too_deep');
  if (Array.isArray(n)) return compileLeaf(m, n);
  if ('and' in n) return and(...n.and.map(x => compileDomain(m, x, d + 1))) ?? sql`true`;
  if ('or' in n) return or(...n.or.map(x => compileDomain(m, x, d + 1))) ?? sql`false`;
  if ('not' in n) return not(compileDomain(m, n.not, d + 1));
  throw bad('domain_invalid');
}
function compileLeaf(m: ModelDef, [name, op, raw]: Leaf): SQL {
  const f = m.meta.fieldsByName[name];
  if (!f?.filterable) throw bad('field_not_filterable', { field: name });
  if (!OPS_BY_TYPE[f.type].includes(op)) throw bad('op_not_allowed', { field: name, op });
  const comp = m.computed?.[name]; if (comp?.filter) return comp.filter(op, raw);
  const col = m.columns[name]; const v = coerceValue(f, op, raw);  // zod per type; phones -> normalizeEgMobile
  switch (op) {
    case '=': return v === null ? isNull(col) : eq(col, v);       case '!=': return ne(col, v);
    case '>': return gt(col, v); case '>=': return gte(col, v); case '<': return lt(col, v); case '<=': return lte(col, v);
    case 'between': return and(gte(col, v[0]), lte(col, v[1]))!;
    case 'in': return v.length ? inArray(col, v) : sql`false`;   case 'not in': return v.length ? notInArray(col, v) : sql`true`;
    case 'set': return isNotNull(col);                            case 'not set': return isNull(col);
    case 'ilike': case 'not ilike': {
      const e = f.type === 'many2one'
        ? sql`(select ar_norm(${sql.identifier(f.relation!.displayColumn)}) from ${sql.identifier(f.relation!.table)} r where r.id = ${col})`
        : sql`ar_norm(${col}::text)`;
      const p = `%${escapeLike(arNorm(String(v)))}%`;
      return op === 'ilike' ? sql`${e} LIKE ${p}` : sql`${e} NOT LIKE ${p}`;
    }
    case 'range': { const [from, to] = resolveRange(v); return and(gte(col, from), lt(col, to))!; }
  }
}
```

The relation `table` and `displayColumn` come from the registry constants, never from user input.

- **Search.** Run `arNorm(q)`, split it into at most 6 tokens, and treat any phone-like token with `normalizeEgMobile` (partial matches allowed). AND the tokens together as `search_norm LIKE '%tok%'`, which uses the trigram index.
- **Order.** Parse `"name asc, createdAt desc"`, accept only `sortable` fields, map them to `asc()`/`desc()`, and always append `desc(id)`.
- **Group by.** Allow at most 2 levels.
  - `date` fields use `date_trunc('<g>', col)::date`. `datetime` fields use `date_trunc('<g>', col AT TIME ZONE 'Africa/Cairo')::date`. Take `g` from the set {day, week, month, year} and pass it through `sql.raw` only after that check.
  - For many2one fields, the label is the correlated subquery `(select name_ar from grades where id = students.grade_id)`, which is legal because the column is grouped.
  - Return `count(*)::int` plus `sum()` for fields marked `aggregate: 'sum'`.
  - Groups expand lazily: the client calls `search` with the group key added to the domain.
- **List display names.** Add a correlated subquery per many2one field to the select, so a list is one query.
- **Pagination.** Run rows and `count(*)` with `Promise.all` on the pool's 2–3 connections. That costs one round trip.
- **Final WHERE** is `and(scope(user), compileDomain(domain), compileSearch(q), archivedFilter)`.

**Import.**
- Accept `.xlsx` and `.csv` only, up to 5 MB and 5000 rows, through multer `memoryStorage`. exceljs cannot read `.xls`; ask users to save as xlsx.
- Parse the rows to `/var/lib/ecms/imports/<tenantId>/<uuid>.json` with a 2 h TTL, cleaned up by an in-process interval.
- Suggest mappings from saved templates first, then by matching the normalized header against the field labels (ar and en) and `importAliases`.
- **Validate** coerces each row with the field's zod schema. It handles Arabic digits, Egyptian phones and dates (`dd/mm/yyyy`, Excel serials). Relations resolve with **one batched query per relation**: `ar_norm(name) = ANY($1)` OR aliases. It checks duplicates against the chosen upsert key (phone, national_id or code) and returns `{validCount, errors:[{row, field, code}], preview}`.
- **Commit** runs in one transaction with 500-row multi-row `INSERT … ON CONFLICT (key) DO UPDATE`, and can save the mapping as an `import_templates` row.

**Export.**
- Stream with `ExcelJS.stream.xlsx.WorkbookWriter({stream: res})`, fetching rows by keyset on id in chunks of 2000, capped at 50k rows.
- Set the sheet view to `rightToLeft` when the language is Arabic, use headers in the request language, write phones as text, and format money as `#,##0.00 "ج.م"`.
- Send the file name as `filename*=UTF-8''…`.

## 5. Auth, RBAC and hardening

**Passwords.** Use `@node-rs/argon2` (argon2id, m=19456 KiB, t=2, p=1). It ships prebuilt binaries for linux-x64-gnu and runs in the libuv threadpool, so it does not block the event loop. `bcryptjs` would block the single vCPU for about 100 ms per hash.

**Tokens.**
- Access token: HS256 JWT through `@nestjs/jwt`, 15 min, with claims `{sub, aud: 't:<id>'|'platform', ver: token_version}`. The client keeps it in memory and sends it as a Bearer token.
- Refresh token: 32 random bytes, stored as sha256 in `user_sessions` (or `platform_sessions`), 30 days, rotated on every use. If a token is reused, revoke the whole family.
- Refresh cookie: `__Host-ecms_rt` with `HttpOnly; Secure; SameSite=Strict; Path=/`. A host-only cookie gives per-center isolation automatically.
- `/auth/refresh` also requires the `X-ECMS: 1` header and checks Origin.
- Login accepts an Egyptian mobile number (normalized) or a username. Lock the account for 15 min after 10 failures.

**User cache.** An LRU keyed by `tenantId:userId` holds `{perms:Set, tokenVersion, teacherId, active}` for 60 s. It is invalidated in-process when a user or role changes. As a result, an authenticated request does **not** touch the DB before its own query.

**RBAC.** Permissions are strings `${model}:${read|create|update|delete|import|export}`, plus `attendance:mark`, `payments:collect`, `payments:void`, `settings:center`, `users:manage` and `reports:finance`. The owner role has `*`. The generic controller checks permissions dynamically per model. Custom controllers use `@Can('payments','void')`. Row scoping comes from `ModelDef.scope`.

**Hardening.**
- `@nestjs/throttler` with in-memory storage, keyed by `tenantSlug:ip`. Global limit 300/min. Login and refresh 10/min. Import commit 5/min.
- `helmet()` with CSP off on the API. Caddy sets the SPA's CSP.
- **No CORS**, since everything is same-origin.
- JSON body limit 1 MB.
- `app.enableShutdownHooks()`.
- JSON logs from `ConsoleLogger({ json: true })` go to journald and include the request id and tenant slug.

**Validation.** Use zod 4 throughout. Error values are i18n keys, using zod 4's `{ error: 'v.phone_eg' }` parameter. Angular maps the issues onto form controls.

```ts
export class ZodPipe implements PipeTransform {
  constructor(private s: z.ZodType) {}
  transform(v: unknown) {
    const r = this.s.safeParse(v);
    if (r.success) return r.data;
    throw new UnprocessableEntityException({ code: 'validation',
      issues: r.error.issues.map(i => ({ path: i.path.join('.'), code: i.message })) });
  }
}
```

**Shared Egyptian validators.**
- `normalizeDigits` converts Arabic and Persian digits to ASCII.
- `normalizeEgMobile` strips spaces and dashes, converts a `+20`, `0020` or `20` prefix to `0`, adds a leading `0` to a bare 10-digit number starting with 1, then validates `^01[0125]\d{8}$` and returns `01XXXXXXXXX`. `toE164` produces `+20…` for WhatsApp links.
- `parseNationalId` validates `^[23]\d{13}$` and checks the birth date, the governorate code and the sex digit (13th digit odd means male), so import can auto-fill those fields.

## 6. Infra runbook

### DB server (159.89.183.70, as postgres)

Read the current state first:

```sql
SELECT count(*) FROM pg_stat_activity; SHOW ssl; SHOW ssl_cert_file; SHOW hba_file;
```

Create the role and the platform database. Use an alphanumeric password with no `$`, quotes or `#`.

```sql
CREATE ROLE ecms_app LOGIN PASSWORD '<alnum-32>' CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION CONNECTION LIMIT 120;
ALTER ROLE ecms_app SET timezone = 'Africa/Cairo';
ALTER ROLE ecms_app SET statement_timeout = '30s';
ALTER ROLE ecms_app SET idle_in_transaction_session_timeout = '60s';
CREATE DATABASE ecms_platform OWNER ecms_app TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8';
REVOKE ALL ON DATABASE ecms_platform FROM PUBLIC;
```

Add these lines to `hba_file` **above** any existing `host all …` lines. PG 16+ supports the regex in the database field.

```
hostssl  /^ecms_  ecms_app  162.243.84.124/32  scram-sha-256
host     all      ecms_app  0.0.0.0/0          reject
host     all      ecms_app  ::/0               reject
```

Check the file before reloading:

```sql
SELECT * FROM pg_hba_file_rules WHERE error IS NOT NULL;  -- must return 0 rows
SELECT pg_reload_conf();
```

**SSL.** If `ssl=on` with the Ubuntu snakeoil certificate, copy `ssl_cert_file` to `/etc/ecms/db-ca.pem` on the app VPS. In Node, use `ssl: { ca, checkServerIdentity: () => undefined }`. This verifies the CA but not the hostname, because the CN is not the IP. If `ssl=off`, `ALTER SYSTEM SET ssl=on` plus a reload is safe for other clients.

### App VPS (162.243.84.124, root)

```bash
apt update && apt -y upgrade && apt -y install nodejs postgresql-client curl rsync gnupg debian-keyring debian-archive-keyring apt-transport-https
node -v; pg_dump --version            # need node 22.x; pg_dump >= 18 (else add PGDG repo)
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab; echo 'vm.swappiness=10' > /etc/sysctl.d/99-ecms.conf; sysctl --system
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt -y install caddy
useradd --system --home /srv/ecms --shell /usr/sbin/nologin ecms
mkdir -p /srv/ecms/releases /var/lib/ecms/imports /var/backups/ecms /etc/ecms
chown -R ecms:ecms /var/lib/ecms /var/backups/ecms; chown root:ecms /etc/ecms; chmod 750 /etc/ecms
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443 && ufw --force enable
```

`/etc/ecms/api.env` (owner root:ecms, mode 640, no quotes in values):

```
NODE_ENV=production
PORT=3000
BIND=127.0.0.1
PLATFORM_HOST=ecms.tadreb.live
TENANT_BASE_DOMAIN=ecms.tadreb.live
DB_HOST=159.89.183.70
DB_PORT=5432
DB_USER=ecms_app
DB_PASSWORD=…
DB_SSL_CA=/etc/ecms/db-ca.pem
PLATFORM_DB=ecms_platform
JWT_SECRET=<64hex>
TENANT_POOL_MAX=3
TENANT_POOLS_MAX=30
DATA_DIR=/var/lib/ecms
```

`/etc/systemd/system/ecms-api.service`:

```ini
[Unit]
Description=ECMS API
After=network-online.target
Wants=network-online.target
[Service]
User=ecms
Group=ecms
WorkingDirectory=/srv/ecms/current/api
EnvironmentFile=/etc/ecms/api.env
ExecStart=/usr/bin/node --max-old-space-size=320 --enable-source-maps dist/main.js
Restart=always
RestartSec=3
MemoryHigh=450M
MemoryMax=600M
LimitNOFILE=65536
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/ecms
[Install]
WantedBy=multi-user.target
```

`/etc/caddy/Caddyfile`:

```
{
	email admin@tadreb.live
	on_demand_tls {
		ask http://127.0.0.1:3000/api/public/tls-ask
	}
}
(ecms) {
	encode zstd gzip
	handle /api/* {
		request_body { max_size 10MB }
		reverse_proxy 127.0.0.1:3000
	}
	handle {
		root * /srv/ecms/current/web
		@hashed path_regexp -[0-9A-Z]{8}\.(js|css|woff2)$
		header @hashed Cache-Control "public, max-age=31536000, immutable"
		@other not path_regexp -[0-9A-Z]{8}\.(js|css|woff2)$
		header @other Cache-Control "no-cache"
		try_files {path} /index.html
		file_server
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		X-Frame-Options DENY
		Referrer-Policy strict-origin-when-cross-origin
		Content-Security-Policy "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
		-Server
	}
	log {
		output file /var/log/caddy/ecms.log {
			roll_size 20MiB
			roll_keep 5
		}
	}
}
ecms.tadreb.live {
	import ecms
}
https:// {
	tls {
		on_demand
	}
	import ecms
}
```

Self-host the fonts (`@fontsource`) so the CSP stays `'self'`.

The tls-ask endpoint answers only requests from 127.0.0.1. It returns 200 when the domain is the platform host or a tenant domain with status active, suspended or provisioning, and 404 otherwise. A suspended center still gets HTTPS so it can show its notice page.

### `scripts/deploy.sh` (run locally; the machine is linux-x64, the same target as the server)

```bash
#!/usr/bin/env bash
set -euo pipefail
H=root@162.243.84.124; TS=$(date +%Y%m%d%H%M%S); R=/srv/ecms/releases/$TS
npm ci && npm run build -w packages/shared && npm run build -w apps/api && npm run build -w apps/web -- --configuration production
rm -rf .deploy && mkdir -p .deploy/api/vendor .deploy/web
npm pack -w packages/shared --pack-destination .deploy/api/vendor && mv .deploy/api/vendor/*.tgz .deploy/api/vendor/ecms-shared.tgz
node -e 'const a=require("./apps/api/package.json");const d={...a.dependencies,"@ecms/shared":"file:./vendor/ecms-shared.tgz"};require("fs").writeFileSync(".deploy/api/package.json",JSON.stringify({name:"ecms-api",private:true,type:"module",dependencies:d},null,2))'
cp -r apps/api/dist apps/api/drizzle .deploy/api/ && (cd .deploy/api && npm install --omit=dev --no-audit --no-fund)
cp -r apps/web/dist/web/browser/. .deploy/web/
rsync -az --delete .deploy/ "$H:$R/"
ssh "$H" "cd $R/api && sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/migrate.js --all"
ssh "$H" bash -s <<EOF
set -e; PREV=\$(readlink -f /srv/ecms/current || true)
ln -sfn $R /srv/ecms/current && systemctl daemon-reload && systemctl restart ecms-api
for i in \$(seq 1 30); do curl -fsS http://127.0.0.1:3000/api/public/health >/dev/null && { ls -1dt /srv/ecms/releases/* | tail -n +6 | xargs -r rm -rf; systemctl reload caddy; exit 0; }; sleep 1; done
echo ROLLBACK; [ -n "\$PREV" ] && ln -sfn "\$PREV" /srv/ecms/current && systemctl restart ecms-api; exit 1
EOF
```

**First deploy** (after `systemctl enable --now ecms-api caddy`):

```bash
sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/platform-admin.js create-admin --email … --name …
```

This prints a generated password. Then create a demo center with `cli/provision.js --slug demo --name-ar "سنتر النور" --owner-phone 01…`.

**Backups.** Pull them onto the app VPS, so they are off the shared DB host and add no cron there.
- `/usr/local/bin/ecms-backup.sh`: loop over `ecms_platform` plus `select db_name from tenants where status in ('active','suspended')`. Run `nice -n 19 pg_dump -Fc -Z6 --no-owner -h $DB_HOST -U ecms_app -d $db -f /var/backups/ecms/$(date +%F)/$db.dump` for each, then prune with `find … -mtime +14`.
- Supply the password through `/srv/ecms/.pgpass`, mode 600.
- Run it from a systemd timer at `OnCalendar=*-*-* 00:30:00 UTC`.
- Phase 2 adds an off-site copy to DO Spaces with rclone.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| **1 GB RAM** | All builds happen locally. Node heap 320 MB, MemoryMax 600M, 2 GB swap. Caddy uses about 40 MB. Imports go to temp files, not the heap. Exports stream. 5 MB / 5000-row import cap. No Angular SSR. |
| **Cross-region DB RTT** (10–80 ms; measure with `ping` and `psql \timing select 1`) | Warm pools (120 s idle, keepAlive) avoid TLS + SCRAM reconnects (about 3–4 RTTs). Auth costs no DB round trip (JWT + 60 s user cache). Lists are one round trip (`Promise.all`, correlated display subqueries). Bulk attendance is one statement: `INSERT … SELECT $1, s, st FROM unnest($2::int[], $3::text[]) ON CONFLICT (session_id, student_id) DO UPDATE`. Batched relation lookups. No per-request `SET`. If RTT is over 40 ms, move the app droplet to the DB's region and use VPC IPs. |
| **Shared DB server** | Role CONNECTION LIMIT 120 and statement and idle-transaction timeouts. pg_hba restricted to `^ecms_` plus reject lines. Never superuser. Only trusted extensions. Our databases revoke PUBLIC. Migrations use lock_timeout 10s and concurrency 2. Provisioning is serialized. Dumps run with `nice`. |
| **Partial migration across N databases** | Advisory lock per database. Per-tenant `schema_version` and `migration_error`. A lagging tenant gets 503 until rerun. Additive-only migrations make the code rollback safe. |
| **Single process is a single point of failure** | systemd restart, health-gated symlink swap with rollback, `pool.on('error')` per tenant so one bad tenant database cannot crash the process, and logging of `unhandledRejection`. |
| **TLS** | Strict ask endpoint. Let's Encrypt's 50 certificates per week across tadreb.live are enough at launch. Phase 2 is a wildcard certificate over DNS-01 (Caddy built with `caddy-dns/cloudflare`, needs a CF token), with on-demand TLS kept for custom domains only. The wildcard record must stay **DNS-only**. |
| **One DB role for all tenants** | A compromised app exposes every center. This is accepted for now. Phase 2 adds per-tenant roles, which requires CREATEROLE. |
| **ESM / Nest 12 ecosystem** | Pin exact versions. Check the `peerDependencies` of any Nest add-on; many still cap at Nest 11. |
| **The 1-hour target** | Start the infra stream (§6 server prep, DB role and hba) **right now** in parallel. Freeze the `packages/shared` contracts first (FieldMeta, ModelMeta, DomainNode, Search/ReadGroup/Import DTOs, validators). Then split the work: API core (tenancy, db, auth, platform), registry with import/export, domain modules (attendance, payments), and the web app. Defer to later: custom-domain UI (CLI only), impersonation, SMS/WhatsApp, finance reports beyond dashboard KPIs, wildcard DNS-01 and off-site backups. |