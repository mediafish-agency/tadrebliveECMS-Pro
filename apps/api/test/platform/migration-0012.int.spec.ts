/**
 * Platform migration 0012_billing_orders (cart payments, C0; integration, local docker Postgres on 5433, a throw-away
 * platform database `ecms_platform_ca_m0012_…`): a database before 0012 holding a Phase 2 world (a center, prices, an
 * open invoice, a paid one with its payment, ops and events); 0012 adds billing_orders + its sequence and the order
 * columns, widens the op-kind and cancel-reason checks, swaps the invoice live-period index. Run again — twice — it
 * changes nothing; a later `migrate` is a no-op; the Phase 2 rows keep their data (expand only) and their invariants;
 * the order invariants hold (one live order, one non-void per period, paid ⇒ mirror invoice, one mirror per order, no
 * card / phone key in `attempt`); the renderer role ecms_site_ro reads none of it. Skipped when the database is not
 * reachable.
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
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_ca_m0012_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0012_billing_orders.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding every migration before 0012 (production's platform state). */
function stageBefore0012(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0012-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0012');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;
const P1 = '2026-11-01';
const P2 = '2026-12-01';

describe.skipIf(!up)('platform migration 0012_billing_orders (integration)', () => {
  let db: pg.Client;
  const ids = { tenant: 0, plan: 0, price: 0, sub: 0, sub2: 0, open: 0, paid: 0 };
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const shape = async () => ({
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_name in ('billing_orders', 'billing_invoices', 'billing_payments', 'billing_ops', 'billing_events', 'billing_cursor') order by 1, 2`),
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text in ('billing_orders', 'billing_invoices', 'billing_payments', 'billing_ops', 'billing_events') order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where tablename like 'billing_%' order by 1, 2`),
  });
  /** an invoice row (`orderId` undefined: the Phase 2 column list, usable before 0012) */
  const invoice = (sub: number, state: string, start: string, n: string, orderId?: number) =>
    q<{ id: number }>(`insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross, state, environment,
      invoice_date, due_date${orderId === undefined ? '' : ', order_id'}) values ($1, $2, $3, 'initial', $4, $5, 'month', $6::date, ($6::date + 29), 1140, $7, 'test', $6::date, $6::date
      ${orderId === undefined ? '' : ', $8'}) returning id`,
    orderId === undefined ? [n, ids.tenant, sub, ids.plan, ids.price, start, state] : [n, ids.tenant, sub, ids.plan, ids.price, start, state, orderId]);
  let seq = 0;
  const order = (sub: number, state: string, start: string, extra: { invoiceId?: number | null; attempt?: unknown } = {}) =>
    q<{ id: number; ref: string; invoice_ref: string; number: string }>(`insert into billing_orders (number, tenant_id, subscription_id, environment, kind, plan_id, price_id, period,
      period_start, period_end, due_date, expected_gross, state, invoice_id, attempt) values ($1, $2, $3, 'test', 'renewal', $4, $5, 'month', $6::date, ($6::date + 29), $6::date, 1140, $7, $8, $9::jsonb)
      returning id, ref::text, invoice_ref::text, number`,
    [`ORD-2026-${String(++seq).padStart(6, '0')}`, ids.tenant, sub, ids.plan, ids.price, start, state, extra.invoiceId ?? null, extra.attempt === undefined ? null : JSON.stringify(extra.attempt)]);

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0012();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // what a Phase 2 (invoice mode) database holds
    ids.tenant = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ('m12', 'مركز', 'ecms_t_m12', 'active') returning id`))[0]!.id;
    ids.plan = (await q<{ id: number }>(`select id from plans where code = 'standard'`))[0]!.id;
    ids.price = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'month', 1140) returning id`, [ids.plan]))[0]!.id;
    const sub = (slug: string) => q<{ id: number }>(`insert into subscriptions (tenant_id, plan_id, billing_mode, price_id, period, state)
      values ((select id from tenants where slug = $1), $2, 'invoice', $3, 'month', 'active') returning id`, [slug, ids.plan, ids.price]);
    ids.sub = (await sub('m12'))[0]!.id;
    await q(`insert into tenants (slug, name_ar, db_name, status) values ('m12b', 'مركز ب', 'ecms_t_m12b', 'active')`);
    ids.sub2 = (await sub('m12b'))[0]!.id;
    ids.paid = (await invoice(ids.sub, 'paid', '2026-10-01', 'SUB-2026-000001'))[0]!.id;
    ids.open = (await invoice(ids.sub, 'open', P1, 'SUB-2026-000002'))[0]!.id;
    await q(`insert into billing_payments (invoice_id, odoo_payment_ref, amount, method, payment_date) values ($1, 'PBNK1/2026/00031', 1140, 'card', '2026-10-02')`, [ids.paid]);
    await q(`insert into billing_ops (kind, environment, subject_ref, op_key, invoice_id, state) values ('pull_invoice', 'test', 'x', 'ecms-test-pull_invoice-x-1', $1, 'pending')`, [ids.open]);
    await q(`insert into billing_events (source, event_id, type, invoice_ref) values ('callback', 'ev-1', 'invoice.paid', 'x')`);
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

  it('applies on production\'s state; two reruns and a later migrate change nothing', async () => {
    expect((await q(`select to_regclass('billing_orders') as t`))[0]!['t']).toBeNull();
    await migrateDb(DB, 'platform');
    const first = await shape();
    expect(first.idx.map((i) => i['indexname'])).toEqual(expect.arrayContaining([
      'billing_orders_one_live_uq', 'billing_orders_live_period_uq', 'billing_orders_odoo_uq', 'billing_invoices_live_period_inv_uq', 'billing_invoices_order_uq',
      'billing_ops_pull_order_pending_uq', 'billing_ops_order_idx', 'billing_events_order_idx',
    ]));
    expect(first.idx.map((i) => i['indexname'])).not.toContain('billing_invoices_live_period_uq');
    // the gate's cart-mode checklist (integration): a nullable boolean beside last_ping_ok
    expect(first.cols.filter((c) => c['table_name'] === 'billing_cursor' && String(c['column_name']).startsWith('last_ping'))).toEqual([
      { table_name: 'billing_cursor', column_name: 'last_ping_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { table_name: 'billing_cursor', column_name: 'last_ping_cart_ok', data_type: 'boolean', is_nullable: 'YES', column_default: null },
      { table_name: 'billing_cursor', column_name: 'last_ping_ok', data_type: 'boolean', is_nullable: 'YES', column_default: null },
    ]);
    expect((await q(`select last_value::int as v, is_called from billing_order_no_seq`))[0]).toEqual({ v: 1, is_called: false });
    await rerun();
    await rerun();
    expect(await shape()).toEqual(first);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('expand only: the Phase 2 rows keep their data, with no order', async () => {
    expect(await q(`select number, state, order_id from billing_invoices order by id`)).toEqual([
      { number: 'SUB-2026-000001', state: 'paid', order_id: null }, { number: 'SUB-2026-000002', state: 'open', order_id: null },
    ]);
    expect(await q(`select odoo_payment_ref, order_id from billing_payments`)).toEqual([{ odoo_payment_ref: 'PBNK1/2026/00031', order_id: null }]);
    expect(await q(`select kind, state, order_id from billing_ops`)).toEqual([{ kind: 'pull_invoice', state: 'pending', order_id: null }]);
    expect(await q(`select event_id, order_ref from billing_events`)).toEqual([{ event_id: 'ev-1', order_ref: null }]);
  });

  it('the invoice invariants of 0005 still hold for invoice-mode rows (the swapped index); mirrors are outside it', async () => {
    // a second live invoice-mode invoice for the same period: refused by the swapped index (by its code)
    await expect(invoice(ids.sub2, 'cancelled', P1, 'SUB-2026-000010')).resolves.toBeTruthy();
    await invoice(ids.sub2, 'paid', P1, 'SUB-2026-000011');
    await expect(invoice(ids.sub2, 'paid', P1, 'SUB-2026-000012')).rejects.toMatchObject({ code: '23505', constraint: 'billing_invoices_live_period_inv_uq' });
    // the one-open index still holds
    await expect(invoice(ids.sub, 'open', P2, 'SUB-2026-000013')).rejects.toMatchObject({ code: '23505', constraint: 'billing_invoices_one_open_uq' });
    // the widened checks
    await q(`update billing_invoices set state = 'cancelled', cancel_reason = 'mode_switch' where id = $1`, [ids.open]);
    await expect(q(`update billing_invoices set cancel_reason = 'expired' where id = $1`, [ids.open])).rejects.toMatchObject({ constraint: 'billing_invoices_cancel_reason_chk' });
    for (const kind of ['create_order', 'cancel_order', 'reset_payment', 'pull_order']) {
      await q(`insert into billing_ops (kind, environment, subject_ref, op_key) values ($1, 'test', 's', $2)`, [kind, `ecms-test-${kind}-s-1`]);
    }
    await expect(q(`insert into billing_ops (kind, environment, subject_ref, op_key) values ('init_payment', 'test', 's', 'k-init')`)).rejects.toMatchObject({ constraint: 'billing_ops_kind_chk' });
    // one pending pull_order per (environment, order ref)
    await q(`insert into billing_ops (kind, environment, subject_ref, op_key, state) values ('pull_order', 'test', 'o1', 'p1', 'pending')`);
    await expect(q(`insert into billing_ops (kind, environment, subject_ref, op_key, state) values ('pull_order', 'test', 'o1', 'p2', 'pending')`)).rejects.toMatchObject({ constraint: 'billing_ops_pull_order_pending_uq' });
  });

  it('the order invariants: one live order, one non-void order per period, paid ⇒ mirror, one mirror per order', async () => {
    const a = (await order(ids.sub, 'draft', P2))[0]!;
    expect(a.ref).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.invoice_ref).not.toBe(a.ref);
    await expect(order(ids.sub, 'awaiting_payment', '2027-01-01')).rejects.toMatchObject({ constraint: 'billing_orders_one_live_uq' });
    await q(`update billing_orders set state = 'cancelled', cancel_reason = 'plan_change' where id = $1`, [a.id]);
    const b = (await order(ids.sub, 'pending', P2))[0]!; // the period is free again once the first is void
    // paid needs its mirror invoice
    await expect(q(`update billing_orders set state = 'paid' where id = $1`, [b.id])).rejects.toMatchObject({ constraint: 'billing_orders_paid_invoice_chk' });
    const mirror = (await invoice(ids.sub, 'paid', P2, 'SUB-2026-000020', b.id))[0]!;
    await q(`update billing_orders set state = 'paid', invoice_id = $2, paid_at = now() where id = $1`, [b.id, mirror.id]);
    // one mirror per order; a non-void order per period
    await expect(invoice(ids.sub, 'paid', '2027-02-01', 'SUB-2026-000021', b.id)).rejects.toMatchObject({ constraint: 'billing_invoices_order_uq' });
    await expect(order(ids.sub, 'draft', P2)).rejects.toMatchObject({ constraint: 'billing_orders_live_period_uq' });
    await expect(q(`update billing_orders set cancel_reason = 'nope' where id = $1`, [a.id])).rejects.toMatchObject({ constraint: 'billing_orders_cancel_reason_chk' });
    await expect(q(`update billing_orders set method = 'bank' where id = $1`, [b.id])).rejects.toMatchObject({ constraint: 'billing_orders_method_chk' });
    // the mirrored payment and the order's ops and events
    await q(`insert into billing_payments (invoice_id, odoo_payment_ref, amount, method, payment_date, order_id) values ($1, 'PBNK1/2026/00040', 1140, 'card', '2026-11-01', $2)`, [mirror.id, b.id]);
    await q(`insert into billing_ops (kind, environment, subject_ref, op_key, order_id) values ('create_order', 'test', $1, $2, $3)`, [b.ref, `ecms-test-create_order-${b.ref}-1`, b.id]);
    await q(`insert into billing_events (source, type, order_ref) values ('callback', 'order.paid', $1)`, [b.ref]);
  });

  it('the attempt never holds card data, a phone or a display (CHECK billing_orders_attempt_chk)', async () => {
    const ok = { key: 'ecms-test-init_payment-x-1', n: 1, method: 'pay_at_fawry', state: 'pending', reference: '9876543210', expires_at: null, error: null, needs_cvv: false, token_id: null, started_at: '2026-10-20T10:00:00Z' };
    const c = (await order(ids.sub2, 'pending', '2027-03-01', { attempt: ok }))[0]!;
    for (const bad of ['card', 'number', 'cvv', 'expiry_month', 'phone', 'wallet', 'wallet_phone', 'qr', 'deep_link', 'redirect_url', 'holder']) {
      await expect(q(`update billing_orders set attempt = $2::jsonb where id = $1`, [c.id, JSON.stringify({ ...ok, [bad]: 'x' })]), bad).rejects.toMatchObject({ constraint: 'billing_orders_attempt_chk' });
    }
    await expect(q(`update billing_orders set attempt = '[1]'::jsonb where id = $1`, [c.id])).rejects.toMatchObject({ constraint: 'billing_orders_attempt_chk' });
  });

  it('the renderer role reads none of it', async () => {
    const su = await client(DB, superConn).catch(() => null);
    if (!su) return;
    try {
      const exists = (await su.query(`select 1 from pg_roles where rolname = $1`, [SITE_ROLE])).rowCount === 1;
      if (!exists) {
        try {
          await su.query(`CREATE ROLE ${SITE_ROLE} NOLOGIN`);
        } catch (e) {
          if (!['42710', '23505'].includes((e as { code?: string }).code ?? '')) throw e;
        }
      }
    } finally {
      await su.end();
    }
    await rerun();
    expect((await q<{ ok: boolean }>(`select has_table_privilege($1, 'billing_orders', 'SELECT') as ok`, [SITE_ROLE]))[0]!.ok).toBe(false);
    expect((await q<{ ok: boolean }>(`select has_sequence_privilege($1, 'billing_order_no_seq', 'USAGE') as ok`, [SITE_ROLE]))[0]!.ok).toBe(false);
    for (const [table, column] of [['billing_invoices', 'order_id'], ['billing_payments', 'order_id'], ['billing_ops', 'order_id'], ['billing_events', 'order_ref'], ['billing_cursor', 'last_ping_cart_ok']] as const) {
      expect((await q<{ ok: boolean }>(`select has_column_privilege($1, $2, $3, 'SELECT') as ok`, [SITE_ROLE, table, column]))[0]!.ok, `${table}.${column}`).toBe(false);
    }
  });
});
