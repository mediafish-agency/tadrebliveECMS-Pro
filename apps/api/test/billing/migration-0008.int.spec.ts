/**
 * Tenant migration 0008_receipt_public_token, run on a scratch schema (empty copies of the tables as they were before
 * it) inside a transaction that is rolled back, so the shared test database is left as it was
 * (ECMS_DOMAIN_TEST_DB, `scripts/dev-tenant-db.sh <name>`):
 *  - the volatile default gives every existing payment its own 22-character base64url token, in the same ALTER;
 *  - the unique constraint holds; a new row gets a token of its own;
 *  - center_logo accepts only id 1 and the three image types;
 *  - a second run changes nothing (a database where any of it exists already still migrates).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { RECEIPT_TOKEN_RE } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from payments limit 1').then(() => true, () => false);
afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0008_receipt_public_token.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

type Client = pg.PoolClient;
const ROWS = 40;

/** `payments` as it was before 0008 (with this many rows) in a scratch schema; then `fn`; then roll everything back. */
async function scratch(fn: (c: Client) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('create schema m0008_test');
    await c.query('create table m0008_test.payments (like public.payments including all)');
    await c.query('alter table m0008_test.payments drop column public_token, drop column balance_snapshot');
    await c.query('set local search_path to m0008_test, public');
    await c.query(`insert into payments (receipt_no, student_id, amount, method)
      select 'M8-' || g, 1, 100 + g, 'cash' from generate_series(1, ${ROWS}) g`);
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

describe.skipIf(!dbUp)(`migration 0008: receipt tokens and the center logo (ecms_t_${NAME})`, () => {
  it('backfills a distinct 22-character token on every existing payment; the unique constraint holds', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const r = await c.query<{ public_token: string; balance_snapshot: unknown }>('select public_token, balance_snapshot from payments');
      expect(r.rows).toHaveLength(ROWS);
      for (const row of r.rows) {
        expect(row.public_token).toMatch(RECEIPT_TOKEN_RE);
        expect(row.balance_snapshot).toBeNull();
      }
      expect(new Set(r.rows.map((x) => x.public_token)).size).toBe(ROWS);

      // a row inserted afterwards gets its own; a copied token is refused
      const added = await c.query<{ public_token: string }>("insert into payments (receipt_no, student_id, amount) values ('M8-new', 1, 5) returning public_token");
      expect(added.rows[0]!.public_token).toMatch(RECEIPT_TOKEN_RE);
      expect(r.rows.map((x) => x.public_token)).not.toContain(added.rows[0]!.public_token);
      await c.query('savepoint dup');
      expect(await code(c.query("update payments set public_token = $1 where receipt_no = 'M8-new'", [r.rows[0]!.public_token]))).toBe('23505');
      await c.query('rollback to savepoint dup');
      const uq = await c.query("select 1 from pg_constraint where conname = 'payments_publicToken_unique' and conrelid = 'payments'::regclass and contype = 'u'");
      expect(uq.rowCount).toBe(1);
    });
  });

  it('center_logo: only id 1, only PNG / JPEG / WebP', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const insert = (id: number, mime: string) =>
        c.query("insert into center_logo (id, data, mime, etag, width, height) values ($1, '\\x89504e47'::bytea, $2, 'e', 1, 1)", [id, mime]);
      for (const [id, mime, expected] of [[2, 'image/png', '23514'], [1, 'image/svg+xml', '23514'], [1, 'image/gif', '23514'], [1, 'text/html', '23514']] as const) {
        await c.query('savepoint s');
        expect(await code(insert(id, mime)), `${id} ${mime}`).toBe(expected);
        await c.query('rollback to savepoint s');
      }
      for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
        await c.query('delete from center_logo');
        await insert(1, mime);
      }
      await c.query('savepoint s');
      expect(await code(insert(1, 'image/png'))).toBe('23505'); // the singleton
      await c.query('rollback to savepoint s');
      const t = await c.query("select table_schema from information_schema.tables where table_name = 'center_logo' and table_schema = 'm0008_test'");
      expect(t.rowCount).toBe(1);
    });
  });

  it('runs again without changing anything', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const before = await c.query('select id, public_token from payments order by id');
      await migrate(c);
      const after = await c.query('select id, public_token from payments order by id');
      expect(after.rows).toEqual(before.rows);
      const cons = await c.query("select count(*)::int as n from pg_constraint where conrelid = 'payments'::regclass and contype = 'u' and conname = 'payments_publicToken_unique'");
      expect(cons.rows[0]).toEqual({ n: 1 });
    });
  });
});
