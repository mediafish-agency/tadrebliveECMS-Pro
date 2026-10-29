/**
 * Tenant migration 0026_acc2_vendors (docs/ACCOUNTING.md §16–§21; integration, local docker Postgres; databases of its
 * own, `ecms_t_acc2_m0026_*`, created and dropped on PLATFORM_DB's server): a center at 0025 with ACC-1 data — a vendor, a
 * goods receipt on account (its 2105 entry), an accountant's own account already holding code 5104, the system roles as
 * they were before ACC-2 and a custom role. Then 0026: the tables and the vendors' tax id; `price_variance` takes the
 * first free code (5105) under «المصروفات»; the VB / VP sequences = SEED_SEQUENCES; the roles' ACC-2 defaults (admin,
 * accountant; nobody else) = what SEEDED_ROLES gives a new center; the existing ledger untouched and the receipt billable;
 * nothing queued. Run again — twice — it changes nothing; a later `migrate` is a no-op. A center whose owner took
 * accounting (`acc:read`) away from its admin / accountant roles keeps them cut (review fix 6), and gets 5104.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../core/test-env.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED_ROLES } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';
import { SEED_SEQUENCES } from '../../src/db/seed-data.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_acc2_m0026_${SUFFIX}`;
const EMPTY_DB = `ecms_t_acc2_m0026e_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = ['acc_openings', 'acc_vendor_allocations', 'acc_vendor_bill_lines', 'acc_vendor_bill_receipts', 'acc_vendor_bills', 'acc_vendor_payments'];
/** The permissions 0026 adds to a role (its grants before it = SEEDED_ROLES without them): the admin had every inv-supplier action already. */
const isNew = (role: string) => (p: string) => ['vendor-bill', 'vendor-payment'].includes(p.split(':')[0]!)
  || (role === 'accountant' && (p === 'inv-supplier:create' || p === 'inv-supplier:update'));

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const MIGRATION = statements('tenant/0026_acc2_vendors.sql');

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  for (const name of [TENANT_DB, EMPTY_DB]) {
    await c.query(`CREATE DATABASE ${c.escapeIdentifier(name)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  }
  await c.end();
  return true;
}, () => false);

async function migrateBefore(db: pg.Client, kind: DbKind, tag: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `ecms-m${tag}-`));
  try {
    const src = migrationsFolder(kind);
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const journal = journalOf(kind);
    journal.entries = journal.entries.filter((e) => e.tag < tag);
    for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
    await migrate(drizzle({ client: db }), { migrationsFolder: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function drop(name: string): Promise<void> {
  const admin = await client(ADMIN_DB);
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(name)} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('tenant migration 0026_acc2_vendors (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns
      where table_name = any($1) or (table_name = 'inv_suppliers' and column_name = 'tax_id') order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text = any($1) order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) order by 1, 2`, [TABLES]),
    chart: await q(`select code, system_key from acc_accounts order by id`),
    sequences: await q(`select code, prefix, padding, next_value, reset from sequences where code like 'acc_vendor%' order by code`),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let before: Record<string, string[]> = {};
  let ledgerBefore: Row[] = [];
  let receiptId = 0;
  let queueBefore: Row[] = [];

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0026');
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !isNew(key)(p));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('assistant', 'المساعد', $5, true), ('kiosk', 'جهاز الحضور الذاتي', '{kiosk:checkin}', true),
      ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant'), seed('assistant')]);
    before = await roles();
    // ACC-1 data: a vendor, a goods receipt on account with its 2105 entry, an accountant's account on code 5104
    const v = (await one<{ id: number }>(`insert into inv_suppliers (name) values ('مكتبة النور') returning id`)).id;
    receiptId = (await one<{ id: number }>(`insert into inv_receipts (receipt_no, supplier_id, total_qty, total_cost) values ('GR-2026-000001', $1, 10, 300) returning id`, [v])).id;
    const id = (k: string) => one<{ id: number }>(`select id from acc_accounts where system_key = $1`, [k]).then((r) => r.id);
    await q(`insert into acc_accounts (code, name_ar, type, parent_id) values ('5104', 'مصروفات نقل', 'expense', $1)`, [await id('expenses')]);
    await q('begin');
    const e = (await one<{ id: number }>(`insert into acc_entries (entry_date, kind, source_type, source_id, purpose, source_ref, total) values (current_date, 'auto', 'inv_receipt', $1, 'stock:1', 'GR-2026-000001', 300) returning id`, [receiptId])).id;
    await q(`insert into acc_lines (entry_id, account_id, entry_date, debit) values ($1, $2, current_date, 300)`, [e, await id('inventory')]);
    await q(`insert into acc_lines (entry_id, account_id, entry_date, credit) values ($1, $2, current_date, 300)`, [e, await id('grni')]);
    await q('commit');
    ledgerBefore = await q(`select l.* from acc_lines l order by l.id`);
    queueBefore = await q(`select kind, ref_id from acc_queue order by 1, 2`); // the fixture's receipt queued itself (0025's trigger)
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
    await drop(EMPTY_DB);
  }, 60_000);

  it('creates the tables, the 5104 account (the next free code), the sequences; the ledger untouched; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.columns.some((c) => c['table_name'] === 'inv_suppliers' && c['column_name'] === 'tax_id')).toBe(true);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.indexes.map((i) => i['indexname'])).toContain('acc_vendor_bill_receipts_active_uq');
    // 5104 was the accountant's: the system account takes 5105, under «المصروفات»
    const pv = await one<{ code: string; parent: string; type: string; ar: string }>(`
      select a.code, p.system_key as parent, a.type, a.name_ar as ar from acc_accounts a join acc_accounts p on p.id = a.parent_id where a.system_key = 'price_variance'`);
    expect(pv).toEqual({ code: '5105', parent: 'expenses', type: 'expense', ar: 'فروق أسعار المشتريات' });
    const seeded = SEED_SEQUENCES.filter((x) => x.code.startsWith('acc_vendor')).sort((a, b) => a.code.localeCompare(b.code));
    expect(first.sequences).toEqual(seeded.map((x) => ({ code: x.code, prefix: x.prefix, padding: x.padding, next_value: x.nextValue, reset: x.reset })));
    // nothing posted, nothing queued; the receipt's 2105 stays until a bill covers it
    expect(await q(`select l.* from acc_lines l order by l.id`)).toEqual(ledgerBefore);
    expect(await q(`select kind, ref_id from acc_queue order by 1, 2`)).toEqual(queueBefore);
    expect(await one(`select count(*)::int as n from acc_vendor_bill_receipts where receipt_id = $1`, [receiptId])).toEqual({ n: 0 });
    const granted = await roles();
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await roles()).toEqual(granted);
    await migrateDb(TENANT_DB, 'tenant');
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('tenant').entries.length });
  });

  it('grants ACC-2\'s defaults to admin and the accountant once — what SEEDED_ROLES gives a new center; the others untouched', async () => {
    const after = await roles();
    for (const k of ['admin', 'accountant']) {
      const added = SEEDED_ROLES.find((r) => r.key === k)!.permissions.filter(isNew(k));
      expect(added.length, k).toBeGreaterThan(0);
      expect([...after[k]!].sort(), k).toEqual([...before[k]!, ...added].sort());
    }
    for (const k of ['owner', 'secretary', 'teacher', 'assistant', 'kiosk', 'reception']) expect(after[k], k).toEqual(before[k]);
    expect(after['accountant']).toContain('vendor-payment:delete');
    expect(after['accountant']).not.toContain('acc:close');
  });

  it('one live bill per goods receipt; the database\'s checks', async () => {
    const v = (await one<{ id: number }>(`select id from inv_suppliers limit 1`)).id;
    const bill = async (no: string) => (await one<{ id: number }>(`insert into acc_vendor_bills (bill_no, vendor_id, kind, date, due_date, amount) values ($1, $2, 'receipt', current_date, current_date, 300) returning id`, [no, v])).id;
    const b1 = await bill('VB-T-1');
    await q(`insert into acc_vendor_bill_receipts (bill_id, receipt_id, grni) values ($1, $2, 300)`, [b1, receiptId]);
    const b2 = await bill('VB-T-2');
    await expect(q(`insert into acc_vendor_bill_receipts (bill_id, receipt_id, grni) values ($1, $2, 300)`, [b2, receiptId])).rejects.toMatchObject({ code: '23505' });
    await q(`update acc_vendor_bill_receipts set active = false where bill_id = $1`, [b1]);
    await q(`insert into acc_vendor_bill_receipts (bill_id, receipt_id, grni) values ($1, $2, 300)`, [b2, receiptId]);
    await expect(q(`update acc_vendor_bills set paid_amount = 301 where id = $1`, [b2])).rejects.toMatchObject({ code: '23514' });
    await expect(q(`insert into acc_vendor_bills (bill_no, vendor_id, kind, date, due_date, amount) values ('VB-T-3', $1, 'expense', current_date, current_date - 1, 5)`, [v])).rejects.toMatchObject({ code: '23514' });
  });

  it('roles the owner cut down (no acc:read) get nothing; the center gets 5104', async () => {
    const c = await client(EMPTY_DB);
    try {
      await migrateBefore(c, 'tenant', '0026');
      const cut = ['payment:read', 'payment:collect', 'inv-supplier:read'];
      await c.query(`insert into roles (key, name_ar, permissions, is_system) values ('admin', 'مدير المركز', $1, true), ('accountant', 'المحاسب', $1, true)`, [cut]);
      await migrateDb(EMPTY_DB, 'tenant');
      const after = Object.fromEntries((await c.query<{ key: string; permissions: string[] }>('select key, permissions from roles')).rows.map((r) => [r.key, r.permissions]));
      expect(after).toEqual({ admin: cut, accountant: cut });
      expect((await c.query(`select code from acc_accounts where system_key = 'price_variance'`)).rows).toEqual([{ code: '5104' }]);
    } finally {
      await c.end();
    }
  });
});
