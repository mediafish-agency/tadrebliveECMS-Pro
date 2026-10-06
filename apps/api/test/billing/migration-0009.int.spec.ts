/**
 * Tenant migration 0009_refunds, run on a scratch schema (empty copies of the tables as they were before it) inside a
 * transaction that is rolled back, so the shared test database is left as it was (ECMS_DOMAIN_TEST_DB,
 * `scripts/dev-tenant-db.sh <name>`):
 *  - payments.refunded_amount is 0 on every existing payment, NOT NULL, and its check (≥ 0) is validated;
 *  - the `refund` sequence (RF, yearly, 6 digits) is inserted once, and an existing row is left alone;
 *  - payment:refund / refund:read / refund:export go to the system admin and accountant roles only, appended;
 *  - the refunds / refund_sources tables exist with their constraints;
 *  - a second run changes nothing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from refunds limit 1').then(() => true, () => false);
afterAll(() => pool.end());

/**
 * The migration with its foreign keys pointed at the scratch schema: a key to a `public` table would take a SHARE ROW
 * EXCLUSIVE lock on it until the rollback, blocking (and deadlocking) the specs that write money in parallel.
 */
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0009_refunds.sql', import.meta.url)), 'utf8')
  .replaceAll('REFERENCES "public".', 'REFERENCES "m0009_test".')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

type Client = pg.PoolClient;
const ROWS = 25;
const GRANTS = ['payment:refund', 'refund:read', 'refund:export'];

/**
 * payments / sequences / roles as they were before 0009 (with rows), and empty students / installments, in a scratch
 * schema; then `fn`; then roll everything back.
 */
async function scratch(fn: (c: Client) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('create schema m0009_test');
    await c.query('create table m0009_test.payments (like public.payments including all)');
    await c.query('alter table m0009_test.payments drop column refunded_amount');
    await c.query('create table m0009_test.sequences (like public.sequences including all)');
    await c.query('create table m0009_test.roles (like public.roles including all)');
    // what refunds / refund_sources refer to (empty): no foreign key reaches a public table
    await c.query('create table m0009_test.students (like public.students including all)');
    await c.query('create table m0009_test.installments (like public.installments including all)');
    await c.query('set local search_path to m0009_test, public');
    await c.query(`insert into payments (receipt_no, student_id, amount, method, unallocated_amount)
      select 'M9-' || g, 1, 100 + g, 'cash', g from generate_series(1, ${ROWS}) g`);
    await c.query(`insert into sequences (code, prefix, padding, next_value, reset) values
      ('student', 'ST', 5, 40, 'never'), ('receipt', 'RC', 6, 12, 'yearly')`);
    await c.query(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true),
      ('admin', 'مدير المركز', '{student:read,refund:read}', true),
      ('accountant', 'المحاسب', '{payment:read,payment:void}', true),
      ('secretary', 'السكرتير', '{payment:collect}', true),
      ('cashier', 'أمين الخزينة', '{payment:collect}', false)`);
    await fn(c);
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

const migrate = async (c: Client) => {
  for (const stmt of MIGRATION) await c.query(stmt);
};

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

const roles = async (c: Client) =>
  Object.fromEntries((await c.query<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).rows.map((r) => [r.key, r.permissions]));

describe.skipIf(!dbUp)(`migration 0009: refunds (ecms_t_${NAME})`, () => {
  it('payments.refunded_amount: 0 on every existing payment, not null, the check validated and enforced', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const r = await c.query<{ n: number; zero: number }>("select count(*)::int as n, count(*) filter (where refunded_amount = 0)::int as zero from payments");
      expect(r.rows[0]).toEqual({ n: ROWS, zero: ROWS });
      const col = await c.query(`select is_nullable, column_default from information_schema.columns
        where table_schema = 'm0009_test' and table_name = 'payments' and column_name = 'refunded_amount'`);
      expect(col.rows[0]).toEqual({ is_nullable: 'NO', column_default: '0' });
      const chk = await c.query("select convalidated from pg_constraint where conname = 'payments_refunded_chk' and conrelid = 'payments'::regclass");
      expect(chk.rows).toEqual([{ convalidated: true }]);
      await c.query('savepoint s');
      expect(await code(c.query("update payments set refunded_amount = -1 where receipt_no = 'M9-1'"))).toBe('23514');
      await c.query('rollback to savepoint s');
    });
  });

  it('the refund sequence: RF, yearly, 6 digits, inserted once; an existing row is left as it is', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const seq = await c.query('select code, prefix, padding, next_value, reset, year from sequences order by code');
      expect(seq.rows).toEqual([
        { code: 'receipt', prefix: 'RC', padding: 6, next_value: 12, reset: 'yearly', year: null },
        { code: 'refund', prefix: 'RF', padding: 6, next_value: 1, reset: 'yearly', year: null },
        { code: 'student', prefix: 'ST', padding: 5, next_value: 40, reset: 'never', year: null },
      ]);
      await c.query("update sequences set next_value = 7, year = 2026 where code = 'refund'");
      await migrate(c);
      expect((await c.query("select next_value, year from sequences where code = 'refund'")).rows).toEqual([{ next_value: 7, year: 2026 }]);
    });
  });

  it('grants the refund permissions to the system admin and accountant roles only (appended, nothing twice)', async () => {
    await scratch(async (c) => {
      await migrate(c);
      expect(await roles(c)).toEqual({
        owner: ['*'],
        admin: ['student:read', 'refund:read', 'payment:refund', 'refund:export'],
        accountant: ['payment:read', 'payment:void', ...GRANTS],
        secretary: ['payment:collect'],
        cashier: ['payment:collect'],
      });
    });
  });

  it('creates refunds / refund_sources with their constraints', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const cons = await c.query<{ conname: string }>(`select conname from pg_constraint
        where conrelid in ('m0009_test.refunds'::regclass, 'm0009_test.refund_sources'::regclass) and contype <> 'n' order by conname`);
      expect(cons.rows.map((r) => r.conname)).toEqual([
        'refund_sources_amount_chk', 'refund_sources_payment_id_payments_id_fk', 'refund_sources_pkey', 'refund_sources_refund_id_refunds_id_fk',
        'refunds_amount_chk', 'refunds_deduction_chk', 'refunds_deduction_installment_id_installments_id_fk', 'refunds_idempotencyKey_unique',
        'refunds_pkey', 'refunds_refundNo_unique', 'refunds_student_id_students_id_fk',
      ]);
      const idx = await c.query<{ indexname: string }>("select indexname from pg_indexes where schemaname = 'm0009_test' and tablename in ('refunds', 'refund_sources') order by 1");
      expect(idx.rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(['refund_sources_payment_idx', 'refund_sources_uq', 'refunds_date_idx', 'refunds_student_idx']));
    });
  });

  it('runs again without changing anything', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const snap = async () => ({
        payments: (await c.query('select id, refunded_amount from payments order by id')).rows,
        sequences: (await c.query('select * from sequences order by code')).rows,
        roles: await roles(c),
        cons: (await c.query("select count(*)::int as n from pg_constraint where conrelid = 'payments'::regclass and conname = 'payments_refunded_chk'")).rows,
      });
      const before = await snap();
      await migrate(c);
      expect(await snap()).toEqual(before);
    });
  });
});
