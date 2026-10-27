/**
 * Platform migration 0002_sales_cms (integration, local docker Postgres on 5433, a throw-away platform database):
 *  - migrated from 0001 with centers already in it, then run AGAIN statement by statement: nothing changes;
 *  - the founding backfill: the centers created before the cutoff (not archived) get a free founding subscription and
 *    one backfill_founding event; an archived center gets none; a center created AFTER the cutoff is never stamped
 *    founding (a rerun leaves it alone) and the startup check reports it (ops_alert), without creating anything;
 *  - existing platform admins become owners; the default platform_settings rows equal DEFAULT_PLATFORM_SETTINGS;
 *  - append-only tables refuse UPDATEs;
 *  - the guarded grants: with the role ecms_site_ro present (created here through the docker superuser as NOLOGIN when
 *    it does not exist yet, and LEFT in place: roles are cluster-wide and other worktrees' runs may be granting it in
 *    their own throw-away databases at the same time) it can read the published content and only the whitelisted
 *    tenant columns, and nothing else.
 * Skipped when the database is not reachable.
 */
import '../core/test-env.js';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PLATFORM_SETTINGS_SCHEMAS, type PlatformSettingKey } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';
import { runStartupChecks } from '../../src/platform/startup-checks.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_m0002_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
/** the local docker superuser (docker-compose.yml): only to create the renderer role when it is missing */
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0002_sales_cms.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string, c = conn): Promise<pg.Client> {
  const cl = new pg.Client({ ...c, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)}`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding only 0000 and 0001 (the state of production before this program). */
function stageBefore0002(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0002-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  for (const f of ['0000_init.sql', '0001_domain_verification.sql']) cpSync(join(src, f), join(dir, f));
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0002');
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0002_sales_cms (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  /** everything 0002 seeds or backfills, in a stable order */
  const snapshot = async () => ({
    settings: await q(`select key, value, version from platform_settings order by key`),
    plans: await q(`select code, name, billable, is_public, trial_days from plans order by code`),
    subs: await q(`select t.slug, p.code, s.billing_mode, s.state from subscriptions s join tenants t on t.id = s.tenant_id join plans p on p.id = s.plan_id order by t.slug`),
    events: await q(`select tenant_id, kind, to_state, actor from subscription_events order by id`),
    state: await q(`select scope_key, epoch from site_state`),
  });

  beforeAll(async () => {
    const staged = stageBefore0002();
    db = await client(DB);
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // production before 0002: two live centers, an archived one, a platform admin
    await q(`insert into tenants (slug, name_ar, db_name, status, created_at) values
      ('alpha-center', 'ألفا', 'ecms_t_alpha_center', 'active', now() - interval '30 days'),
      ('beta-center', 'بيتا', 'ecms_t_beta_center', 'suspended', now() - interval '3 days'),
      ('old-center', 'قديم', 'ecms_t_old_center', 'archived', now() - interval '90 days')`);
    await q(`insert into platform_admins (name, email, password_hash) values ('Owner', 'owner@ecms.local', 'x')`);
    await migrateDb(DB, 'platform'); // applies 0002 (and the later migrations: 0003 has its own spec)
  });

  // DROP DATABASE … WITH (FORCE) waits for an immediate checkpoint: ~0.1 s alone, but in a full parallel run every worker
  // creates and drops databases and each drop queues behind the others' checkpoints — past vitest's 10 s default. The
  // throw-away worlds' usual 120 s (portal/**).
  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
    // the role is never dropped (harmless NOLOGIN; locally scripts/dev/site-ro-role.sql makes it a LOGIN role)
  }, 120_000);

  it('backfills the founding centers created before the cutoff, and nothing else', async () => {
    const s = await snapshot();
    expect(s.subs).toEqual([
      { slug: 'alpha-center', code: 'founding', billing_mode: 'free', state: 'active' },
      { slug: 'beta-center', code: 'founding', billing_mode: 'free', state: 'active' },
    ]);
    expect(s.events.map((e) => [e['kind'], e['to_state'], e['actor']])).toEqual([
      ['backfill_founding', 'active', 'system'],
      ['backfill_founding', 'active', 'system'],
    ]);
    // after every migration: 0018 (Phase 10) renamed 0002's untouched standard plan «الباقة الأساسية» and added the
    // Learning plan with its own prices (test/platform/migration-0018.int.spec.ts); 0002 itself seeds no price
    expect(s.plans).toEqual([
      { code: 'founding', name: { ar: 'باقة المراكز المؤسسة', en: 'Founding centers' }, billable: false, is_public: false, trial_days: 0 },
      { code: 'learning', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, billable: true, is_public: true, trial_days: 14 },
      { code: 'standard', name: { ar: 'الباقة الأساسية', en: 'Basic plan' }, billable: true, is_public: true, trial_days: 14 },
    ]);
    expect(await q(`select count(*)::int as n from plan_prices pp join plans p on p.id = pp.plan_id where p.code <> 'learning'`)).toEqual([{ n: 0 }]); // /pricing shows «تواصل معنا» for the standard plan
    expect(s.state).toEqual([{ scope_key: 'platform', epoch: 0 }]);
    // the cutoff is a timestamp the settings schema accepts
    const [cutoff] = await q<{ value: string }>(`select value from platform_settings where key = 'founding_cutoff'`);
    expect(PLATFORM_SETTINGS_SCHEMAS.founding_cutoff.safeParse(cutoff!.value).success).toBe(true);
  });

  it('writes the default settings (= DEFAULT_PLATFORM_SETTINGS), owners and center defaults', async () => {
    const rows = await q<{ key: PlatformSettingKey; value: unknown }>(`select key, value from platform_settings where key <> 'founding_cutoff' order by key`);
    // keys added later without a migration (a missing row reads as its default): `portal` (Phase 4, p4-0), `whatsapp` (Phase 5, wa-0),
    // `learning` (Phase 9, p9-0), `apps` and `app_release` (Phase 8, p8-0), `sales` (the new-trial alert, sales.ts), `centerReset`
    // (the owner's reset, center-wipe.ts)
    const {
      portal: _addedLater, whatsapp: _addedInPhase5, learning: _addedInPhase9, apps: _addedInPhase8, app_release: _alsoInPhase8, sales: _addedForSales,
      centerReset: _addedForWipes, ...seeded
    } = DEFAULT_PLATFORM_SETTINGS;
    // fields added later with a zod default (Phase 7 `analytics`: TikTok, Google Ads, testCodes, browserTags): the 0002
    // row lacks them and PARSES to the full default
    const stored = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, unknown>;
    expect(PLATFORM_SETTINGS_SCHEMAS.analytics.parse(stored['analytics'])).toEqual(seeded.analytics);
    const { ga4Id, pixelId, ga4Enabled, metaEnabled } = seeded.analytics;
    // cart payments (C0): `billing.mode` has a zod default too (`invoice`): the 0002 row lacks it and parses to it
    expect(PLATFORM_SETTINGS_SCHEMAS.billing.parse(stored['billing'])).toEqual(seeded.billing);
    const { mode: _billingModeAddedLater, ...billing0002 } = seeded.billing;
    expect(stored).toEqual({ ...seeded, analytics: { ga4Id, pixelId, ga4Enabled, metaEnabled }, billing: billing0002 });
    for (const r of rows) expect(PLATFORM_SETTINGS_SCHEMAS[r.key].safeParse(r.value).success, r.key).toBe(true);
    expect(await q(`select role, totp_enabled from platform_admins`)).toEqual([{ role: 'owner', totp_enabled: false }]);
    expect(await q(`select slug, access, source, plan from tenants order by slug`)).toEqual([
      { slug: 'alpha-center', access: 'full', source: 'console', plan: 'trial' },
      { slug: 'beta-center', access: 'full', source: 'console', plan: 'trial' },
      { slug: 'old-center', access: 'full', source: 'console', plan: 'trial' },
    ]);
    await expect(q(`update tenants set access = 'none' where slug = 'alpha-center'`)).rejects.toThrow(/tenants_access_chk/);
  });

  it('runs twice: a second run changes nothing', async () => {
    const before = await snapshot();
    await rerun();
    expect(await snapshot()).toEqual(before);
  });

  it('never stamps a center created after the cutoff founding; the startup check reports it', async () => {
    await q(`insert into tenants (slug, name_ar, db_name, status) values ('late-center', 'متأخر', 'ecms_t_late_center', 'active')`);
    await rerun();
    const subs = await q(`select t.slug from subscriptions s join tenants t on t.id = s.tenant_id order by t.slug`);
    expect(subs.map((r) => r['slug'])).toEqual(['alpha-center', 'beta-center']);

    const pdb = drizzle({ client: db });
    const warned: string[] = [];
    const findings = await runStartupChecks(pdb as never, { warn: (m: string) => warned.push(m) });
    expect(findings).toEqual({ reservedSlugs: [], withoutSubscription: ['late-center'], consoleHost: [] }); // Phase 7: no CONSOLE_HOST here
    expect(warned).toHaveLength(1);
    // a second boot bumps the same open alert instead of adding one
    await runStartupChecks(pdb as never, { warn: () => undefined });
    expect(await q(`select kind, subject, count, acked_at from ops_alerts`)).toEqual([
      { kind: 'tenant_without_subscription', subject: 'late-center', count: 2, acked_at: null },
    ]);
    expect(await q(`select count(*)::int as n from subscriptions s join tenants t on t.id = s.tenant_id where t.slug = 'late-center'`)).toEqual([{ n: 0 }]);
  });

  it('reports a live center whose slug became reserved', async () => {
    await q(`insert into tenants (slug, name_ar, db_name, status) values ('pricing', 'أسعار', 'ecms_t_pricing', 'active')`);
    try {
      const findings = await runStartupChecks(drizzle({ client: db }) as never, { warn: () => undefined });
      expect(findings.reservedSlugs).toEqual(['pricing']);
      expect(await q(`select severity from ops_alerts where kind = 'reserved_slug_collision' and subject = 'pricing'`)).toEqual([{ severity: 'critical' }]);
    } finally {
      await q(`delete from tenants where slug = 'pricing'`);
    }
  });

  it('keeps subscription events and published versions append-only', async () => {
    await expect(q(`update subscription_events set reason = 'x'`)).rejects.toThrow(/append-only/);
    const [page] = await q<{ id: number }>(`insert into cms_pages (slug, kind, title) values ('home', 'home', '{"ar":"الرئيسية","en":"Home"}') returning id`);
    await q(`insert into cms_page_versions (page_id, version_no, doc) values ($1, 1, '{}')`, [page!.id]);
    await expect(q(`update cms_page_versions set note = 'x'`)).rejects.toThrow(/append-only/);
  });

  it('numbers leads and fills their normalized search text', async () => {
    await q(`insert into leads (kind, name, phone_e164, center_name) values ('demo', 'أحمد', '+201000000001', 'مركز النور')`);
    const [lead] = await q<{ number: string; search_text: string }>(`select number, search_text from leads`);
    expect(lead!.number).toMatch(/^L-\d{6}$/);
    expect(lead!.search_text).toContain('احمد'); // ecms_norm: أ → ا
  });

  it('grants the renderer role only what it may read', async () => {
    const su = await client(DB, superConn).catch(() => null);
    if (!su) return; // no local superuser: the grant block stays untested here (it is guarded by IF EXISTS)
    try {
      const exists = (await su.query(`select 1 from pg_roles where rolname = $1`, [SITE_ROLE])).rowCount === 1;
      if (!exists) {
        try {
          await su.query(`CREATE ROLE ${SITE_ROLE} NOLOGIN`);
        } catch (e) {
          // created meanwhile by a parallel run: duplicate_object, or unique_violation on pg_authid
          if (!['42710', '23505'].includes((e as { code?: string }).code ?? '')) throw e;
        }
      }
    } finally {
      await su.end();
    }
    await rerun(); // the guarded block now finds the role
    const priv = async (table: string, p: string) =>
      (await q<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [SITE_ROLE, table, p]))[0]!.ok;
    const col = async (table: string, column: string) =>
      (await q<{ ok: boolean }>(`select has_column_privilege($1, $2, $3, 'SELECT') as ok`, [SITE_ROLE, table, column]))[0]!.ok;
    for (const t of ['cms_pages', 'cms_page_versions', 'cms_globals', 'cms_posts', 'cms_categories', 'cms_redirects', 'cms_media', 'plans', 'plan_prices', 'site_state', 'platform_settings']) {
      expect(await priv(t, 'SELECT'), t).toBe(true);
      expect(await priv(t, 'INSERT'), `${t} insert`).toBe(false);
      expect(await priv(t, 'UPDATE'), `${t} update`).toBe(false);
    }
    for (const t of ['platform_secrets', 'signups', 'leads', 'otp_challenges', 'auth_handoffs', 'subscriptions', 'platform_admins', 'platform_sessions']) {
      expect(await priv(t, 'SELECT'), t).toBe(false);
    }
    for (const c of ['id', 'slug', 'status', 'access', 'name_ar', 'name_en']) expect(await col('tenants', c), c).toBe(true);
    for (const c of ['settings', 'owner_phone', 'owner_name', 'db_name']) expect(await col('tenants', c), c).toBe(false);
    for (const c of ['domain', 'tenant_id', 'verified_at']) expect(await col('tenant_domains', c), c).toBe(true);
    expect(await col('tenant_domains', 'verify_token')).toBe(false);
    const [usage] = await q<{ ok: boolean }>(`select has_schema_privilege($1, 'public', 'USAGE') as ok`, [SITE_ROLE]);
    expect(usage!.ok).toBe(true);
  });
});
