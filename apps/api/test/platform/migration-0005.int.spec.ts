/**
 * Platform migration 0005_odoo_billing (integration, local docker Postgres on 5433, a throw-away platform database): a
 * database at 0004 with a center, its subscription and a price; 0005 creates the seven billing tables, the invoice
 * number sequence and the cursor row; run again — twice — it changes nothing (a cursor already written stays); a later
 * `migrate` is a no-op. Then the money invariants the R1 review anchors on (the partial unique indexes per environment,
 * the CHECKs, the foreign keys), the uniques of the outbox / events / payments / customers, the guarded REVOKE (the
 * renderer role ecms_site_ro can read nothing, even after a stray GRANT), and the NOWAIT preamble (it waits for a writer
 * holding tenants instead of queueing behind it). Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0005_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
/** the local docker superuser (docker-compose.yml): only to create the renderer role when it is missing */
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';
const TABLES = ['billing_customers', 'billing_invoices', 'billing_payments', 'billing_ops', 'billing_events', 'billing_calls', 'billing_cursor'];

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0005_odoo_billing.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0004 only (production before this migration). */
function stageBefore0005(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0005-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  for (const f of ['0000_init.sql', '0001_domain_verification.sql', '0002_sales_cms.sql', '0003_otp_sms_template.sql', '0004_signup_lang.sql']) cpSync(join(src, f), join(dir, f));
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0005');
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0005_odoo_billing (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async (c: pg.Client = db) => {
    for (const s of MIGRATION) await c.query(s);
  };
  /** the schema objects 0005 owns, in a stable order (a rerun must not change them) */
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name like 'billing_%' order by 1`),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated from pg_constraint where conrelid::regclass::text like 'billing_%' order by 1, 2`),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename like 'billing_%' order by 1, 2`),
    cursor: await q(`select * from billing_cursor`),
  });
  const ids = { tenant: 0, tenant2: 0, sub: 0, sub2: 0, plan: 0, price: 0 };
  let seq = 0;
  /** a billing_invoices row (the columns B1 writes at issue) */
  const invoice = async (o: { env?: string; sub?: number; tenant?: number; start?: string; end?: string; state?: string; due?: string; date?: string } = {}) =>
    (await db.query<{ id: number; ref: string }>(
      `insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross, state, environment, invoice_date, due_date)
       values ($1, $2, $3, 'renewal', $4, $5, 'month', $6, $7, 1140, $8, $9, $10, $11) returning id, ref`,
      [`SUB-2026-${String(++seq).padStart(6, '0')}`, o.tenant ?? ids.tenant, o.sub ?? ids.sub, ids.plan, ids.price, o.start ?? '2026-11-01', o.end ?? '2026-11-30',
        o.state ?? 'open', o.env ?? 'test', o.date ?? '2026-10-25', o.due ?? '2026-11-01'],
    )).rows[0]!;

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0005();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // what production holds when 0005 runs: centers on a plan with a price, each with its subscription
    const center = async (slug: string) =>
      (await db.query<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [slug, `ecms_t_${slug}`])).rows[0]!.id;
    ids.tenant = await center('nour');
    ids.tenant2 = await center('amal');
    ids.plan = (await q<{ id: number }>(`select id from plans where code = 'standard'`))[0]!.id;
    ids.price = (await q<{ id: number }>(`insert into plan_prices (plan_id, period, amount_gross) values ($1, 'month', 1140) returning id`, [ids.plan]))[0]!.id;
    const sub = async (tenantId: number) =>
      (await q<{ id: number }>(`insert into subscriptions (tenant_id, plan_id, billing_mode, price_id, period, state, trial_ends_at) values ($1, $2, 'invoice', $3, 'month', 'trialing', '2026-10-31') returning id`, [tenantId, ids.plan, ids.price]))[0]!.id;
    ids.sub = await sub(ids.tenant);
    ids.sub2 = await sub(ids.tenant2);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  it('creates the seven tables, the sequence and the cursor row; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name like 'billing_%'`)).toHaveLength(0);
    await migrateDb(DB, 'platform');
    const first = await schema();
    // the later migrations run too: 0012 (cart payments) adds billing_orders, 0018 (Phase 10) billing_lines
    expect(first.tables.map((r) => r['table_name']).filter((t) => t !== 'billing_orders' && t !== 'billing_lines')).toEqual([...TABLES].sort());
    expect(first.cursor).toHaveLength(1);
    expect(first.cursor[0]).toMatchObject({ id: 1, environment: null, list_events_cursor: null });
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    const [{ n }] = await q<{ n: string }>(`select nextval('billing_invoice_no_seq')::text as n`) as [{ n: string }];
    expect(n).toBe('1');
    // a cursor the API already wrote is kept by a rerun
    await q(`update billing_cursor set environment = 'test', list_events_cursor = 'eyJpZCI6MX0'`);
    await rerun();
    await rerun();
    const again = await schema();
    expect(again.tables).toEqual(first.tables);
    expect(again.constraints).toEqual(first.constraints);
    // a rerun of 0005's own statements recreates the invoice live-period index 0012 swapped (never a real path: a recorded
    // migration never runs again)
    expect(again.indexes.filter((i) => i['indexname'] !== 'billing_invoices_live_period_uq')).toEqual(first.indexes);
    expect(again.cursor[0]).toMatchObject({ id: 1, environment: 'test', list_events_cursor: 'eyJpZCI6MX0' });
    await migrateDb(DB, 'platform'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('one pending / open invoice per (environment, subscription); one live invoice per (environment, subscription, period start)', async () => {
    const a = await invoice({ state: 'open' });
    // a second open invoice of the same subscription and environment: refused, whatever its period
    await expect(invoice({ state: 'pending', start: '2026-12-01', end: '2026-12-31' })).rejects.toMatchObject({ code: '23505', constraint: 'billing_invoices_one_open_uq' });
    // the other environment is independent (test invoices of a test center never block production)
    const prod = await invoice({ env: 'production' });
    // a paid invoice of the same period start: refused (a live one exists)
    await q(`update billing_invoices set state = 'paid' where id = $1`, [a.id]);
    // 0012 (cart payments) swaps the index for billing_invoices_live_period_inv_uq (… and order_id is null): every row here has no order
    await expect(invoice({ state: 'paid' })).rejects.toMatchObject({ code: '23505', constraint: expect.stringMatching(/^billing_invoices_live_period(_inv)?_uq$/) });
    // once void (cancelled / credited / failed) the period may be invoiced again
    for (const s of ['cancelled', 'credited', 'failed']) {
      await q(`update billing_invoices set state = $2::text, cancel_reason = case when $2::text = 'failed' then null else 'admin' end where id = $1`, [a.id, s]);
      const b = await invoice({ state: 'open' });
      await q(`delete from billing_invoices where id = $1`, [b.id]);
    }
    // another subscription is independent
    await invoice({ sub: ids.sub2, tenant: ids.tenant2 });
    await q(`delete from billing_invoices where id = $1`, [prod.id]);
  });

  it('checks: states, reasons, environments, periods, money, dates', async () => {
    await expect(invoice({ start: '2027-01-31', end: '2027-01-01', state: 'cancelled' })).rejects.toMatchObject({ code: '23514', constraint: 'billing_invoices_period_order_chk' });
    await expect(invoice({ date: '2027-02-02', due: '2027-02-01', start: '2027-02-01', end: '2027-02-28', state: 'cancelled' })).rejects.toMatchObject({ code: '23514', constraint: 'billing_invoices_due_chk' });
    await expect(invoice({ state: 'refunded', start: '2027-03-01', end: '2027-03-31' })).rejects.toMatchObject({ code: '23514', constraint: 'billing_invoices_state_chk' });
    await expect(invoice({ env: 'staging', state: 'cancelled', start: '2027-03-01', end: '2027-03-31' })).rejects.toMatchObject({ code: '23514', constraint: 'billing_invoices_environment_chk' });
    const c = await invoice({ state: 'cancelled', start: '2027-04-01', end: '2027-04-30' });
    await expect(q(`update billing_invoices set cancel_reason = 'whim' where id = $1`, [c.id])).rejects.toMatchObject({ constraint: 'billing_invoices_cancel_reason_chk' });
    await expect(q(`update billing_invoices set expected_gross = 0 where id = $1`, [c.id])).rejects.toMatchObject({ constraint: 'billing_invoices_gross_chk' });
    await expect(q(`update billing_invoices set currency = 'USD' where id = $1`, [c.id])).rejects.toMatchObject({ constraint: 'billing_invoices_currency_chk' });
    await expect(q(`update billing_invoices set reconcile_status = 'maybe' where id = $1`, [c.id])).rejects.toMatchObject({ constraint: 'billing_invoices_reconcile_chk' });
    // the ref is a lowercase uuid, unique; an Odoo move belongs to one invoice (a dry run's move id 0 to many)
    const [row] = await q<{ ref: string }>(`select ref::text as ref from billing_invoices where id = $1`, [c.id]);
    expect(row!.ref).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const d = await invoice({ state: 'cancelled', start: '2027-05-01', end: '2027-05-31' });
    await q(`update billing_invoices set odoo_move_id = 0 where id in ($1, $2)`, [c.id, d.id]);
    await q(`update billing_invoices set odoo_move_id = 1201 where id = $1`, [c.id]);
    await expect(q(`update billing_invoices set odoo_move_id = 1201 where id = $1`, [d.id])).rejects.toMatchObject({ code: '23505', constraint: 'billing_invoices_move_uq' });
    // foreign keys: no invoice for a center or a subscription that does not exist
    await expect(invoice({ tenant: 999_999, state: 'cancelled', start: '2027-06-01', end: '2027-06-30' })).rejects.toMatchObject({ code: '23503' });
    await expect(invoice({ sub: 999_999, state: 'cancelled', start: '2027-06-01', end: '2027-06-30' })).rejects.toMatchObject({ code: '23503' });
  });

  it('payments, the outbox, events and customers: their uniques and checks', async () => {
    const inv = await invoice({ state: 'cancelled', start: '2027-07-01', end: '2027-07-31' });
    const pay = (ref: string, invoiceId = inv.id) => q(`insert into billing_payments (invoice_id, odoo_payment_ref, amount, method, payment_date) values ($1, $2, 1140, 'card', '2026-10-26')`, [invoiceId, ref]);
    await pay('PBNK1/2026/00031');
    await expect(pay('PBNK1/2026/00031')).rejects.toMatchObject({ code: '23505', constraint: 'billing_payments_invoice_ref_uq' });
    // one Odoo payment that settled two invoices: one row per invoice
    const other = await invoice({ state: 'cancelled', start: '2027-08-01', end: '2027-08-31' });
    await pay('PBNK1/2026/00031', other.id);
    await expect(q(`insert into billing_payments (invoice_id, odoo_payment_ref, amount, method, payment_date) values ($1, 'X', 1, 'cash', '2026-10-26')`, [inv.id])).rejects.toMatchObject({ constraint: 'billing_payments_method_chk' });

    const op = (key: string, kind = 'create_invoice', state = 'pending', subject = inv.ref) =>
      q(`insert into billing_ops (kind, environment, subject_ref, op_key, state) values ($1, 'test', $2, $3, $4)`, [kind, subject, key, state]);
    await op(`ecms-test-create_invoice-${inv.ref}-1`);
    await expect(op(`ecms-test-create_invoice-${inv.ref}-1`)).rejects.toMatchObject({ code: '23505', constraint: 'billing_ops_op_key_unique' });
    await expect(op('x'.repeat(129))).rejects.toMatchObject({ constraint: 'billing_ops_op_key_chk' });
    await expect(op('k-1', 'refund')).rejects.toMatchObject({ constraint: 'billing_ops_kind_chk' });
    // pulls of one invoice coalesce while pending; a pull in flight does not block the next pending one
    await op('pull-1', 'pull_invoice', 'pending');
    await expect(op('pull-2', 'pull_invoice', 'pending')).rejects.toMatchObject({ code: '23505', constraint: 'billing_ops_pull_pending_uq' });
    await q(`update billing_ops set state = 'in_flight' where op_key = 'pull-1'`);
    await op('pull-2', 'pull_invoice', 'pending');

    const ev = (eventId: string | null, source = 'callback') => q(`insert into billing_events (source, event_id, type) values ($1, $2, 'invoice.paid')`, [source, eventId]);
    await ev('0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10');
    await expect(ev('0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', 'poll')).rejects.toMatchObject({ code: '23505', constraint: 'billing_events_event_id_unique' });
    await ev(null, 'return');
    await ev(null, 'return'); // events without an Odoo id never collide
    await expect(ev(null, 'webhook')).rejects.toMatchObject({ constraint: 'billing_events_source_chk' });

    const cust = (tenantId: number, env: string, ref: string) =>
      q(`insert into billing_customers (tenant_id, environment, ecms_ref, legal_name, phone_e164) values ($1, $2, $3, 'مركز النور', '+201012345678')`, [tenantId, env, ref]);
    await cust(ids.tenant, 'test', `ecms:dev:test:${ids.tenant}`);
    await cust(ids.tenant, 'production', `ecms:dev:production:${ids.tenant}`);
    await expect(cust(ids.tenant, 'test', `ecms:dev:test:${ids.tenant}x`)).rejects.toMatchObject({ code: '23505', constraint: 'billing_customers_pk' });
    await expect(cust(ids.tenant2, 'test', `ecms:dev:test:${ids.tenant}`)).rejects.toMatchObject({ code: '23505', constraint: 'billing_customers_ecms_ref_unique' });
    await expect(q(`insert into billing_cursor (id) values (2)`)).rejects.toMatchObject({ constraint: 'billing_cursor_singleton_chk' });
  });

  it('the renderer role ecms_site_ro reads none of it, even after a stray GRANT', async () => {
    const su = await client(DB, superConn).catch(() => null);
    if (!su) return; // no local superuser: the guarded block stays untested here (it is guarded by IF EXISTS)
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
    // a DBA's mistake (or default privileges): the table owner grants it
    await q(`GRANT SELECT ON billing_invoices, billing_customers TO ${SITE_ROLE}`);
    await q(`GRANT USAGE ON SEQUENCE billing_invoice_no_seq TO ${SITE_ROLE}`);
    await rerun();
    const priv = async (table: string, p: string) => (await q<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [SITE_ROLE, table, p]))[0]!.ok;
    for (const t of TABLES) for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect(await priv(t, p), `${t} ${p}`).toBe(false);
    for (const c of ['pay_url', 'pdf_url', 'ref']) {
      expect((await q<{ ok: boolean }>(`select has_column_privilege($1, 'billing_invoices', $2, 'SELECT') as ok`, [SITE_ROLE, c]))[0]!.ok, c).toBe(false);
    }
    expect((await q<{ ok: boolean }>(`select has_sequence_privilege($1, 'billing_invoice_no_seq', 'USAGE') as ok`, [SITE_ROLE]))[0]!.ok).toBe(false);
    // and what 0002 granted is untouched
    expect(await priv('plans', 'SELECT')).toBe(true);
  });

  it('the NOWAIT preamble waits for a writer holding tenants instead of queueing behind it', async () => {
    const other = await client(DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE tenants SET name_en = name_en WHERE id = $1`, [ids.tenant]); // ROW EXCLUSIVE until commit
      const started = Date.now();
      const run = (async () => {
        const c = await client(DB);
        try {
          await rerun(c);
        } finally {
          await c.end();
        }
        return Date.now() - started;
      })();
      await new Promise((r) => setTimeout(r, 400));
      // meanwhile a reader is never blocked (the preamble holds nothing yet)
      const t0 = Date.now();
      await db.query(`SELECT count(*) FROM tenants`);
      expect(Date.now() - t0).toBeLessThan(300);
      await other.query('COMMIT');
      expect(await run).toBeGreaterThanOrEqual(350);
    } finally {
      await other.query('ROLLBACK').catch(() => undefined);
      await other.end();
    }
  });
});
