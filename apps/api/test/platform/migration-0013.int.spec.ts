/**
 * Platform migration 0013_invoice_close_missing («إغلاق محليًا»; integration, local docker Postgres on 5433, a
 * throw-away platform database `ecms_platform_cl_m0013_…`): a database before 0013 holding production's billing state —
 * an open invoice Odoo deleted (the case of SUB-2026-000006), a cancelled one per existing reason, a paid one; 0013
 * widens billing_invoices_cancel_reason_chk with `missing_in_odoo`, nothing else. Run again — twice — it changes nothing;
 * a later `migrate` is a no-op; every row keeps its data (expand only) and the other checks and indexes are untouched.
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
import { SAAS_INVOICE_CANCEL_REASONS } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_cl_m0013_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0013_invoice_close_missing.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding every migration before 0013 (production's platform state). */
function stageBefore0013(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0013-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0013');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0013_invoice_close_missing (integration)', () => {
  let db: pg.Client;
  const ids = { tenant: 0, plan: 0, price: 0, sub: 0, open: 0 };
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const reasonCheck = async () =>
    (await q<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'billing_invoices_cancel_reason_chk'`))[0]?.def ?? '';
  // 0018_plans_addons (Phase 10, p10-0) runs too: billing_lines and the widened kind / cancel-reason checks of
  // billing_invoices / billing_orders, the redefined billing_orders_live_period_uq — left out
  const shape = async () => ({
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text like 'billing_%' and conrelid::regclass::text <> 'billing_lines'
        and conname not in ('billing_invoices_kind_chk', 'billing_orders_kind_chk', 'billing_orders_cancel_reason_chk') order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where tablename like 'billing_%' and tablename <> 'billing_lines'
      and indexname <> 'billing_orders_live_period_uq' order by 1, 2`),
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_name like 'billing_%' and table_name <> 'billing_lines' order by 1, 2`),
  });
  let n = 0;
  const invoice = (state: string, start: string, cancelReason: string | null = null) =>
    q<{ id: number }>(`insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross, state,
      cancel_reason, environment, invoice_date, due_date) values ($1, $2, $3, 'initial', $4, $5, 'month', $6::date, ($6::date + 29), 1140, $7, $8, 'production', $6::date, $6::date)
      returning id`, [`SUB-2026-${String(++n).padStart(6, '0')}`, ids.tenant, ids.sub, ids.plan, ids.price, start, state, cancelReason]);

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0013();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // production's billing state: a cancelled invoice per existing reason, a paid one, the open one Odoo deleted
    ids.tenant = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ('m13', 'مركز', 'ecms_t_m13', 'active') returning id`))[0]!.id;
    ids.plan = (await q<{ id: number }>(`select id from plans where code = 'standard'`))[0]!.id;
    ids.price = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'month', 1140) returning id`, [ids.plan]))[0]!.id;
    ids.sub = (await q<{ id: number }>(`insert into subscriptions (tenant_id, plan_id, billing_mode, price_id, period, state)
      values ($1, $2, 'invoice', $3, 'month', 'trialing') returning id`, [ids.tenant, ids.plan, ids.price]))[0]!.id;
    let month = 1;
    for (const reason of SAAS_INVOICE_CANCEL_REASONS.filter((r) => r !== 'missing_in_odoo')) {
      await invoice('cancelled', `2025-${String(month++).padStart(2, '0')}-01`, reason);
    }
    await invoice('paid', '2026-10-01');
    ids.open = (await invoice('open', '2026-11-01'))[0]!.id;
    await q(`insert into billing_ops (kind, environment, subject_ref, op_key, invoice_id, state, last_error) values ('cancel_invoice', 'production', 'x', 'k-cancel', $1, 'failed', 'invoice_not_found')`, [ids.open]);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
          break;
        } catch (e) {
          if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    } finally {
      await admin.end();
    }
  }, 60_000);

  it('before 0013 the new reason is refused', async () => {
    expect(await reasonCheck()).not.toContain('missing_in_odoo');
    await expect(q(`update billing_invoices set state = 'cancelled', cancel_reason = 'missing_in_odoo' where id = $1`, [ids.open]))
      .rejects.toMatchObject({ constraint: 'billing_invoices_cancel_reason_chk' });
  });

  it('widens the cancel-reason check only; two reruns and a later migrate change nothing', async () => {
    const before = await shape();
    await migrateDb(DB, 'platform');
    expect(await reasonCheck()).toContain('missing_in_odoo');
    const first = await shape();
    // only that one constraint's text changed
    const changed = first.cons.filter((c, i) => JSON.stringify(c) !== JSON.stringify(before.cons[i]));
    expect(changed.map((c) => c['conname'])).toEqual(['billing_invoices_cancel_reason_chk']);
    expect(first.cons.length).toBe(before.cons.length);
    expect(first.idx).toEqual(before.idx);
    expect(first.cols).toEqual(before.cols);
    await rerun();
    await rerun();
    expect(await shape()).toEqual(first);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('expand only: every row keeps its data; the new reason is accepted, an unknown one still refused', async () => {
    expect(await q(`select state, cancel_reason from billing_invoices order by id`)).toEqual([
      ...SAAS_INVOICE_CANCEL_REASONS.filter((r) => r !== 'missing_in_odoo').map((r) => ({ state: 'cancelled', cancel_reason: r })),
      { state: 'paid', cancel_reason: null }, { state: 'open', cancel_reason: null },
    ]);
    expect(await q(`select kind, state, last_error from billing_ops`)).toEqual([{ kind: 'cancel_invoice', state: 'failed', last_error: 'invoice_not_found' }]);
    await q(`update billing_invoices set state = 'cancelled', cancel_reason = 'missing_in_odoo' where id = $1`, [ids.open]);
    expect(await q(`select state, cancel_reason from billing_invoices where id = $1`, [ids.open])).toEqual([{ state: 'cancelled', cancel_reason: 'missing_in_odoo' }]);
    await expect(q(`update billing_invoices set cancel_reason = 'deleted' where id = $1`, [ids.open])).rejects.toMatchObject({ constraint: 'billing_invoices_cancel_reason_chk' });
    // the period of the closed invoice is free again (the live-period index ignores cancelled rows)
    await invoice('open', '2026-11-01');
  });
});
