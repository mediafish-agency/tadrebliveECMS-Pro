/**
 * Platform migration 0018_plans_addons (Phase 10 step 0; integration, local docker Postgres on 5433, throw-away platform
 * databases `ecms_platform_p10_m0018_…`). Two worlds at 0017 (production's state after Phase 9b):
 *  A — production-like: the `standard` plan as 0002 + the Phase 6 seed left it (with Basic prices without product codes),
 *      founding centers, trials, a trial paying a draft order, paying centers (running, ended, cancelling, renewed ahead),
 *      the platform setting `learning` = allCenters (as production);
 *  B — an admin's edits: the standard plan renamed and re-tagged by hand, a `learning` plan an admin created with its own
 *      price, the setting listing one center only; and a live writer on billing_orders while 0018 starts (NOWAIT).
 * 0018 adds the tables, columns, checks and the narrowed index; renames / tags only untouched texts; inserts the
 * Learning plan (= cms/seed/plans.ts) and the storage pack with their prices and product codes once; moves the trials to
 * the Learning plan; gives the grace to the paying Basic centers the setting lists. Reruns (twice) and a later migrate
 * change nothing; every existing row of the billing tables is identical; the new invariants hold; the renderer role reads
 * the add-on catalog and nothing of the lines. Skipped when the database is not reachable.
 */
import '../core/test-env.js';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_PLAN_ENTITLEMENTS_0018, SAAS_PRODUCT_CODES, SAAS_STORAGE_PACK_BYTES } from '@ecms/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASIC_PLAN_NAME, LEARNING_PLAN_FEATURES, LEARNING_PLAN_NAME, LEARNING_PLAN_TAGLINE, PLAN_NAME_0002, PLAN_TAGLINE_P6, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE,
  STORAGE_PACK_CODE, STORAGE_PACK_DESCRIPTION, STORAGE_PACK_NAME,
} from '../../src/cms/seed/plans.js';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const SITE_ROLE = 'ecms_site_ro';
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0018_plans_addons.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const dbName = (w: string) => `ecms_platform_p10_m0018_${w}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding every migration before 0018 (production's platform state + Phase 9b's 0017). */
function stageBefore0018(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0018-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0018');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

/** A throw-away platform database at 0017 (created, migrated; dropped by drop()). */
async function world(w: string): Promise<{ name: string; db: pg.Client; q: <T extends Row = Row>(t: string, p?: unknown[]) => Promise<T[]>; drop: () => Promise<void> }> {
  const name = dbName(w);
  const admin = await client(ADMIN_DB);
  await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)}`);
  await admin.end();
  const db = await client(name);
  const staged = stageBefore0018();
  try {
    await migrate(drizzle({ client: db }), { migrationsFolder: staged });
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const drop = async () => {
    await db.end().catch(() => undefined);
    const a = await client(ADMIN_DB);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await a.query(`DROP DATABASE IF EXISTS ${a.escapeIdentifier(name)} WITH (FORCE)`);
          break;
        } catch (e) {
          if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    } finally {
      await a.end();
    }
  };
  return { name, db, q, drop };
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The shape a rerun must leave identical (structure and data of everything 0018 touches). */
async function snapshot(q: <T extends Row = Row>(t: string, p?: unknown[]) => Promise<T[]>) {
  return {
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name in ('plans', 'plan_prices', 'subscriptions', 'addons', 'addon_prices', 'subscription_addons', 'billing_lines', 'billing_orders', 'billing_invoices') order by 1, 2`),
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text in ('plans', 'plan_prices', 'subscriptions', 'addons', 'addon_prices', 'subscription_addons', 'billing_lines', 'billing_orders', 'billing_invoices') order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename in ('addons', 'addon_prices', 'subscription_addons', 'billing_lines', 'billing_orders') order by 1, 2`),
    plans: await q(`select * from plans order by id`),
    prices: await q(`select * from plan_prices order by id`),
    addons: await q(`select * from addons order by id`),
    addonPrices: await q(`select * from addon_prices order by id`),
    subs: await q(`select * from subscriptions order by id`),
    events: await q(`select subscription_id, kind, reason, details from subscription_events order by id`),
  };
}

describe.skipIf(!up)('platform migration 0018_plans_addons (integration)', () => {
  describe('A: production-like (the setting lists every center)', () => {
    let w: Awaited<ReturnType<typeof world>>;
    const t = today();
    const ids: Record<string, number> = {};
    let before: { orders: Row[]; invoices: Row[]; tenants: Row[]; payments: Row[] };

    beforeAll(async () => {
      w = await world('a');
      const { q } = w;
      // the Phase 6 seed's texts on 0002's standard row (production since 2026-10-10)
      await q(`update plans set tagline = $1::jsonb, features = $2::jsonb where code = 'standard'`, [JSON.stringify(PLAN_TAGLINE_P6), JSON.stringify(SEED_PLAN_FEATURES)]);
      ids['std'] = (await q<{ id: number }>(`select id from plans where code = 'standard'`))[0]!.id;
      ids['pFounding'] = (await q<{ id: number }>(`select id from plans where code = 'founding'`))[0]!.id;
      ids['m'] = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'month', 1140) returning id`, [ids['std']]))[0]!.id;
      ids['y'] = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'year', 11400) returning id`, [ids['std']]))[0]!.id;
      const tenant = async (slug: string) => (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [slug, `ecms_t_${slug}`]))[0]!.id;
      const sub = async (key: string, values: Record<string, unknown>) => {
        const tid = await tenant(key);
        ids[`t_${key}`] = tid;
        const cols = ['tenant_id', ...Object.keys(values)];
        const r = await q<{ id: number }>(`insert into subscriptions (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, [tid, ...Object.values(values)]);
        ids[key] = r[0]!.id;
      };
      await sub('founding', { plan_id: ids['pFounding'], billing_mode: 'free', state: 'active' });
      await sub('trial', { plan_id: ids['std'], billing_mode: 'invoice', state: 'trialing', trial_ends_at: plusDays(t, 7), period: 'month' });
      await sub('lapsed', { plan_id: ids['std'], billing_mode: 'invoice', state: 'past_due', trial_ends_at: plusDays(t, -5), grace_ends_at: plusDays(t, -2) });
      await sub('ordering', { plan_id: ids['std'], billing_mode: 'invoice', state: 'trialing', trial_ends_at: plusDays(t, 3) });
      await sub('paying', { plan_id: ids['std'], billing_mode: 'invoice', state: 'active', price_id: ids['m'], period: 'month', current_period_start: plusDays(t, -10), current_period_end: plusDays(t, 19) });
      await sub('ended', { plan_id: ids['std'], billing_mode: 'invoice', state: 'past_due', price_id: ids['m'], period: 'month', current_period_start: plusDays(t, -31), current_period_end: plusDays(t, -1), grace_ends_at: plusDays(t, 6) });
      await sub('cancelling', { plan_id: ids['std'], billing_mode: 'invoice', state: 'active', price_id: ids['y'], period: 'year', current_period_start: plusDays(t, -100), current_period_end: plusDays(t, 264), cancel_at_period_end: true });
      await sub('ahead', { plan_id: ids['std'], billing_mode: 'invoice', state: 'active', price_id: ids['m'], period: 'month', current_period_start: plusDays(t, 3), current_period_end: plusDays(t, 32) });
      // a paid invoice + payment of the paying center; a draft initial order of the ordering trial
      const inv = await q<{ id: number }>(`insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross,
        state, environment, invoice_date, due_date) values ('SUB-2026-000001', $1, $2, 'initial', $3, $4, 'month', $5::date, $6::date, 1140, 'paid', 'production', $5::date, $5::date) returning id`,
      [ids['t_paying'], ids['paying'], ids['std'], ids['m'], plusDays(t, -10), plusDays(t, 19)]);
      await q(`insert into billing_payments (invoice_id, odoo_payment_ref, amount, method, payment_date) values ($1, 'PBNK1/2026/00001', 1140, 'card', $2::date)`, [inv[0]!.id, plusDays(t, -10)]);
      await q(`insert into billing_orders (number, tenant_id, subscription_id, environment, kind, plan_id, price_id, period, period_start, period_end, due_date, expected_gross, state)
        values ('ORD-2026-000001', $1, $2, 'production', 'initial', $3, $4, 'month', $5::date, $6::date, $7::date, 1140, 'draft')`,
      [ids['t_ordering'], ids['ordering'], ids['std'], ids['m'], plusDays(t, 3), plusDays(t, 32), t]);
      await q(`insert into platform_settings (key, value) values ('learning', $1::jsonb) on conflict (key) do update set value = excluded.value`,
        [JSON.stringify({ allCenters: true, tenantIds: [], video: { allCenters: false, tenantIds: [] } })]);
      before = {
        orders: await q(`select * from billing_orders order by id`), invoices: await q(`select * from billing_invoices order by id`),
        tenants: await q(`select * from tenants order by id`), payments: await q(`select * from billing_payments order by id`),
      };
      await migrateDb(w.name, 'platform');
    }, 120_000);

    afterAll(async () => {
      await w?.drop();
    }, 60_000);

    it('renames and re-tags the untouched Basic plan, keeps its features and prices, and sets the entitlements', async () => {
      const [std] = await w.q(`select * from plans where code = 'standard'`);
      expect(std!['name']).toEqual(BASIC_PLAN_NAME);
      expect(std!['tagline']).toEqual(SEED_PLAN_TAGLINE);
      expect(std!['features']).toEqual(SEED_PLAN_FEATURES);
      expect(std!['highlight']).toBe(false);
      expect(std!['entitlements']).toEqual(SAAS_PLAN_ENTITLEMENTS_0018.standard);
      expect((await w.q(`select * from plan_prices where plan_id = $1 order by id`, [ids['std']])).map((p) => [p['period'], p['amount_gross'], p['odoo_product_code']]))
        .toEqual([['month', 1140, null], ['year', 11400, null]]);
      expect((await w.q(`select entitlements from plans where code = 'founding'`))[0]!['entitlements']).toEqual(SAAS_PLAN_ENTITLEMENTS_0018.founding);
      expect(BASIC_PLAN_NAME).not.toEqual(PLAN_NAME_0002);
    });

    it('inserts the Learning plan exactly as cms/seed/plans.ts, with its prices and its own product codes', async () => {
      const [lrn] = await w.q(`select * from plans where code = 'learning'`);
      expect(lrn).toMatchObject({
        name: LEARNING_PLAN_NAME, tagline: LEARNING_PLAN_TAGLINE, features: LEARNING_PLAN_FEATURES, billable: true, is_public: true, trial_days: 14,
        highlight: true, limits: { learningStorageBytes: SAAS_LEARNING_PLAN_STORAGE_BYTES }, sort: 20, active: true, entitlements: SAAS_PLAN_ENTITLEMENTS_0018.learning,
      });
      const prices = await w.q(`select period, amount_gross, odoo_product_code, active from plan_prices where plan_id = $1 order by period`, [lrn!['id']]);
      expect(prices).toEqual([
        { period: 'month', amount_gross: 1640, odoo_product_code: SAAS_PRODUCT_CODES.plans.learning.month, active: true },
        { period: 'year', amount_gross: 16400, odoo_product_code: SAAS_PRODUCT_CODES.plans.learning.year, active: true },
      ]);
    });

    it('inserts the storage pack and its prices', async () => {
      const [pack] = await w.q(`select * from addons`);
      expect(pack).toMatchObject({
        code: STORAGE_PACK_CODE, name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limit_key: 'learningStorageBytes', unit_value: SAAS_STORAGE_PACK_BYTES,
        requires_entitlement: 'learning', max_quantity: 20, is_public: true, active: true,
      });
      expect(await w.q(`select period, amount_gross, odoo_product_code from addon_prices order by period`)).toEqual([
        { period: 'month', amount_gross: 150, odoo_product_code: SAAS_PRODUCT_CODES.addons.learning_storage_5gb.month },
        { period: 'year', amount_gross: 1500, odoo_product_code: SAAS_PRODUCT_CODES.addons.learning_storage_5gb.year },
      ]);
    });

    it('moves the trials without a live or paid document to the Learning plan, with an event; the others keep theirs', async () => {
      const lrn = (await w.q<{ id: number }>(`select id from plans where code = 'learning'`))[0]!.id;
      const planOf = async (k: string) => (await w.q<{ plan_id: number }>(`select plan_id from subscriptions where id = $1`, [ids[k]]))[0]!.plan_id;
      expect(await planOf('trial')).toBe(lrn);
      expect(await planOf('lapsed')).toBe(lrn);
      for (const k of ['ordering', 'paying', 'ended', 'cancelling', 'ahead']) expect(await planOf(k), k).toBe(ids['std']);
      expect(await planOf('founding')).toBe(ids['pFounding']);
      const ev = await w.q(`select subscription_id, reason, details from subscription_events where reason = 'plan_migrated' order by subscription_id`);
      expect(ev).toEqual([ids['trial'], ids['lapsed']].sort((a, b) => a! - b!).map((s) => ({ subscription_id: s, reason: 'plan_migrated', details: { from: 'standard', to: 'learning', migration: '0018' } })));
    });

    it('gives the grace to the paying Basic centers whose paid period has not ended', async () => {
      const grace = async (k: string) => (await w.q<{ g: string | null }>(`select learning_grace_until::text as g from subscriptions where id = $1`, [ids[k]]))[0]!.g;
      expect(await grace('paying')).toBe(plusDays(t, 19));
      expect(await grace('cancelling')).toBe(plusDays(t, 264));
      expect(await grace('ahead')).toBe(plusDays(t, 32));
      for (const k of ['ended', 'trial', 'lapsed', 'ordering', 'founding']) expect(await grace(k), k).toBeNull();
      expect((await w.q(`select count(*)::int as n from subscription_events where reason = 'learning_grace'`))[0]!['n']).toBe(3);
    });

    it('keeps every existing billing / tenant row identical (expand only)', async () => {
      expect(await w.q(`select * from billing_orders order by id`)).toEqual(before.orders);
      expect(await w.q(`select * from billing_invoices order by id`)).toEqual(before.invoices);
      expect(await w.q(`select * from tenants order by id`)).toEqual(before.tenants);
      expect(await w.q(`select * from billing_payments order by id`)).toEqual(before.payments);
    });

    it('two reruns and a later migrate change nothing (structure and data)', async () => {
      const first = await snapshot(w.q);
      for (let i = 0; i < 2; i++) for (const s of MIGRATION) await w.db.query(s);
      expect(await snapshot(w.q)).toEqual(first);
      await migrateDb(w.name, 'platform');
      expect(await snapshot(w.q)).toEqual(first);
      expect(first.idx.find((x) => x['indexname'] === 'billing_orders_live_period_uq')?.['indexdef']).toContain(`kind <> 'change'::text`);
    });

    it('the new invariants: change orders share a start, renewals do not; repriced; lines; packs; pending', async () => {
      const q = w.q;
      const sub = ids['paying']!;
      const tid = ids['t_paying']!;
      const order = (n: string, kind: string, state: string, start: string, extra = '') =>
        q<{ id: number }>(`insert into billing_orders (number, tenant_id, subscription_id, environment, kind, plan_id, price_id, period, period_start, period_end, due_date,
          expected_gross, state${extra ? ', cancel_reason' : ''}) values ($1, $2, $3, 'production', $4, $5, $6, 'month', $7::date, ($7::date + 29), $7::date, 200, $8${extra ? ', $9' : ''}) returning id`,
        [n, tid, sub, kind, ids['std'], ids['m'], start, state, ...(extra ? [extra] : [])]);
      const err = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; constraint?: string }) => e.code);
      const c1 = await order('ORD-2026-000101', 'change', 'cancelled', t);
      await order('ORD-2026-000102', 'change', 'draft', t);
      expect(await err(order('ORD-2026-000103', 'change', 'cancelled', t, 'repriced'))).toBeNull();
      await order('ORD-2026-000104', 'renewal', 'cancelled', plusDays(t, 20), 'plan_change');
      await q(`update billing_orders set state = 'cancelled' where number = 'ORD-2026-000102'`);
      await order('ORD-2026-000105', 'renewal', 'draft', plusDays(t, 20));
      expect(await err(order('ORD-2026-000106', 'renewal', 'expired', plusDays(t, 20)))).toBeNull();
      await q(`update billing_orders set state = 'cancelled' where number = 'ORD-2026-000105'`);
      await order('ORD-2026-000107', 'renewal', 'awaiting_payment', plusDays(t, 20));
      expect(await err(order('ORD-2026-000108', 'reactivation', 'paid', plusDays(t, 20)))).toBe('23514'); // paid needs its mirror (0012)
      expect(await err(q(`insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross, state, environment,
        invoice_date, due_date, order_id) values ('SUB-2026-000101', $1, $2, 'change', $3, $4, 'month', $5::date, $5::date, 200, 'paid', 'production', $5::date, $5::date, $6)`,
      [tid, sub, ids['std'], ids['m'], t, c1[0]!.id]))).toBeNull();
      expect(await err(order('ORD-2026-000109', 'upgrade', 'cancelled', t))).toBe('23514');
      expect(await err(order('ORD-2026-000110', 'change', 'cancelled', t, 'stale'))).toBe('23514');

      const lrnPrice = (await q<{ id: number }>(`select pp.id from plan_prices pp join plans p on p.id = pp.plan_id where p.code = 'learning' and pp.period = 'month'`))[0]!.id;
      const pack = (await q<{ id: number }>(`select id from addons`))[0]!.id;
      const packPrice = (await q<{ id: number }>(`select id from addon_prices where period = 'month'`))[0]!.id;
      const lrnPlan = (await q<{ id: number }>(`select id from plans where code = 'learning'`))[0]!.id;
      const line = (o: Record<string, unknown>) => {
        const v = { order_id: c1[0]!.id, line_no: 1, kind: 'plan', plan_id: lrnPlan, price_id: lrnPrice, product_code: 'ECMS-LRN-M', period: 'month', quantity: 1, unit_gross: 200,
          amount_gross: 200, list_gross: 500, prorated: true, period_start: t, period_end: plusDays(t, 11), days: 12, period_days: 30,
          description: JSON.stringify({ ar: 'ترقية إلى باقة التعلّم', en: 'Upgrade' }), ...o };
        const cols = Object.keys(v);
        return q(`insert into billing_lines (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(v));
      };
      expect(await err(line({}))).toBeNull();
      expect(await err(line({ line_no: 2, kind: 'addon', plan_id: null, price_id: null, addon_id: pack, addon_price_id: packPrice, product_code: 'ECMS-STG5-M', quantity: 2, unit_gross: 60, amount_gross: 120, list_gross: 150 }))).toBeNull();
      expect(await err(line({ line_no: 1 }))).toBe('23505');
      expect(await err(line({ line_no: 3, amount_gross: 201 }))).toBe('23514');
      expect(await err(line({ line_no: 3, kind: 'addon' }))).toBe('23514');
      expect(await err(line({ line_no: 3, invoice_id: before.invoices[0]!['id'] }))).toBe('23514');
      expect(await err(line({ line_no: 3, order_id: null }))).toBe('23514');
      expect(await err(line({ line_no: 11 }))).toBe('23514');
      expect(await err(line({ line_no: 3, product_code: 'ecms-lrn' }))).toBe('23514');
      expect(await err(line({ line_no: 3, days: 31 }))).toBe('23514');

      expect(await err(q(`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values ($1, $2, $3, 2)`, [sub, tid, pack]))).toBeNull();
      expect(await err(q(`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values ($1, $2, $3, 1)`, [sub, tid, pack]))).toBe('23505');
      expect(await err(q(`update subscription_addons set next_quantity = 101 where subscription_id = $1`, [sub]))).toBe('23514');
      expect(await err(q(`update subscriptions set pending_plan_id = $1 where id = $2`, [lrnPlan, sub]))).toBe('23514');
      expect(await err(q(`update subscriptions set pending_plan_id = $1, pending_from = $2::date where id = $3`, [lrnPlan, plusDays(t, 20), sub]))).toBeNull();
      expect(await err(q(`update plans set entitlements = '[]'::jsonb where code = 'standard'`))).toBe('23514');
      expect(await err(q(`insert into addon_prices (addon_id, period, amount_gross, odoo_product_code) values ($1, 'month', 160, 'ECMS-STG5-M2')`, [pack]))).toBe('23505');
      expect(await err(q(`insert into addons (code, name, limit_key, unit_value) values ('bad_key', '{"ar":"x","en":"x"}', 'studentsCount', 1)`))).toBe('23514');
    });

    it('the renderer role reads the add-on catalog and nothing of the packs or the lines', async () => {
      const role = await w.q(`select 1 from pg_roles where rolname = $1`, [SITE_ROLE]);
      if (!role.length) return;
      const can = async (table: string) => (await w.q<{ ok: boolean }>(`select has_table_privilege($1, $2, 'SELECT') as ok`, [SITE_ROLE, table]))[0]!.ok;
      expect(await can('addons')).toBe(true);
      expect(await can('addon_prices')).toBe(true);
      expect(await can('subscription_addons')).toBe(false);
      expect(await can('billing_lines')).toBe(false);
    });
  });

  describe('B: an admin\'s edits are kept; the setting\'s list; a live writer at the start (NOWAIT)', () => {
    let w: Awaited<ReturnType<typeof world>>;
    const t = today();
    const ids: Record<string, number> = {};
    const OWN = { name: { ar: 'باقتنا', en: 'Our plan' }, tagline: { ar: 'وصفنا', en: 'Ours' } };

    beforeAll(async () => {
      w = await world('b');
      const { q } = w;
      await q(`update plans set name = $1::jsonb, tagline = $2::jsonb where code = 'standard'`, [JSON.stringify(OWN.name), JSON.stringify(OWN.tagline)]);
      ids['std'] = (await q<{ id: number }>(`select id from plans where code = 'standard'`))[0]!.id;
      ids['m'] = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'month', 1140) returning id`, [ids['std']]))[0]!.id;
      ids['lrn'] = (await q<{ id: number }>(`insert into plans (code, name, billable, is_public) values ('learning', '{"ar":"تعلّم","en":"Learn"}', true, false) returning id`))[0]!.id;
      await q(`insert into plan_prices (plan_id, period, amount_gross, odoo_product_code) values ($1, 'month', 999, 'MY-LRN')`, [ids['lrn']]);
      for (const k of ['listed', 'unlisted']) {
        ids[`t_${k}`] = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [`b${k}`, `ecms_t_b${k}`]))[0]!.id;
        ids[k] = (await q<{ id: number }>(`insert into subscriptions (tenant_id, plan_id, billing_mode, state, price_id, period, current_period_start, current_period_end)
          values ($1, $2, 'invoice', 'active', $3, 'month', $4::date, $5::date) returning id`, [ids[`t_${k}`], ids['std'], ids['m'], plusDays(t, -3), plusDays(t, 26)]))[0]!.id;
      }
      await q(`insert into platform_settings (key, value) values ('learning', $1::jsonb) on conflict (key) do update set value = excluded.value`,
        [JSON.stringify({ allCenters: false, tenantIds: [ids['t_listed']], video: { allCenters: false, tenantIds: [] } })]);
    }, 120_000);

    afterAll(async () => {
      await w?.drop();
    }, 60_000);

    it('waits for a live writer without blocking readers (NOWAIT retries), then applies', async () => {
      const writer = await client(w.name);
      const reader = await client(w.name);
      try {
        await writer.query('begin');
        await writer.query(`lock table billing_orders in row exclusive mode`);
        let done = false;
        const run = migrateDb(w.name, 'platform').then(() => {
          done = true;
        });
        await new Promise((r) => setTimeout(r, 400));
        expect(done).toBe(false);
        // the tries release what they took: plans and subscriptions stay readable meanwhile
        const t0 = Date.now();
        await reader.query(`select count(*) from plans`);
        await reader.query(`select count(*) from subscriptions`);
        expect(Date.now() - t0).toBeLessThan(1000);
        await writer.query('commit');
        await run;
        expect(done).toBe(true);
      } finally {
        await writer.end().catch(() => undefined);
        await reader.end().catch(() => undefined);
      }
    }, 60_000);

    it('keeps the admin\'s name, tagline and highlight; an existing `learning` plan keeps its texts and prices but gets its entitlements', async () => {
      const [std] = await w.q(`select * from plans where code = 'standard'`);
      expect(std).toMatchObject({ name: OWN.name, tagline: OWN.tagline, highlight: true, entitlements: SAAS_PLAN_ENTITLEMENTS_0018.standard });
      const [lrn] = await w.q(`select * from plans where code = 'learning'`);
      expect(lrn).toMatchObject({ id: ids['lrn'], name: { ar: 'تعلّم', en: 'Learn' }, is_public: false, entitlements: SAAS_PLAN_ENTITLEMENTS_0018.learning });
      expect(await w.q(`select amount_gross, odoo_product_code from plan_prices where plan_id = $1`, [ids['lrn']])).toEqual([{ amount_gross: 999, odoo_product_code: 'MY-LRN' }]);
    });

    it('the grace follows the setting\'s list when it does not list every center', async () => {
      const g = async (k: string) => (await w.q<{ g: string | null }>(`select learning_grace_until::text as g from subscriptions where id = $1`, [ids[k]]))[0]!.g;
      expect(await g('listed')).toBe(plusDays(t, 26));
      expect(await g('unlisted')).toBeNull();
    });
  });
});
