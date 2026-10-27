/**
 * Tenant migration 0022_inventory (docs/INVENTORY.md; integration, local docker Postgres): a center at 0021 with its
 * seeded system roles as they were before «الكتب والمذكرات», a custom role, a portal notification and a portal settings
 * row. Then 0022: the thirteen tables, the default location, the five sequences, the roles' default rights (admin every
 * inv-* action + the three specials; secretary / accountant / assistant theirs; owner, teacher, kiosk and the custom role
 * untouched) — equal to what a new center gets from SEEDED_ROLES; book.ready accepted by portal_notifications_kind_chk
 * (the existing row still valid); the sections' new default; inv_moves append-only. Run again — twice — it changes
 * nothing; a later `migrate` is a no-op. The checks: barcodes always set, a free item linked, a free line one copy at no
 * price, a walk-in pickup + prepaid only, the phase-2 values accepted, a second given grant refused, cash sale signs.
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
const TENANT_DB = `ecms_t_m0022_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = [
  'inv_cash_sales', 'inv_count_lines', 'inv_counts', 'inv_free_grants', 'inv_items', 'inv_locations', 'inv_moves', 'inv_order_lines', 'inv_orders',
  'inv_receipts', 'inv_returns', 'inv_stock', 'inv_suppliers',
];
/** The permissions 0022 adds (a role's grants before it = SEEDED_ROLES without them). */
const isNew = (p: string) => p.startsWith('inv-') || ['book:sell', 'book:return', 'stock:manage'].includes(p);

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0022_inventory.sql');

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(TENANT_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  await c.end();
  return true;
}, () => false);

/** The migrations before `tag` only (production before this release). */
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

describe.skipIf(!up)('tenant migration 0022_inventory (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async () => {
    for (const s of TENANT_MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text = any($1) or conname = 'portal_notifications_kind_chk' order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) order by 1, 2`, [TABLES]),
    triggers: await q(`select tgname, tgrelid::regclass::text as t from pg_trigger where tgname like 'inv_%' order by 1`),
    sectionsDefault: await q(`select column_default from information_schema.columns where table_name = 'portal_settings' and column_name = 'sections'`),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let before: Record<string, string[]> = {};
  const ids = { identity: 0, student: 0 };

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0022');
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !isNew(p));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('assistant', 'المساعد', $5, true), ('kiosk', 'جهاز الحضور الذاتي', '{kiosk:checkin}', true),
      ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant'), seed('assistant')]);
    before = await roles();
    // the sequences of a center seeded before 0022 (receipts already numbered)
    await q(`insert into sequences (code, prefix, padding, next_value, reset) values ('student','ST',5,12,'never'),('receipt','RC',6,40,'yearly')
      on conflict (code) do nothing`);
    ids.student = (await one<{ id: number }>(`insert into students (code, name_ar) values ('ST00001', 'طالب') returning id`)).id;
    ids.identity = (await one<{ id: number }>(`insert into portal_identities (phone_e164) values ('+201012345678') returning id`)).id;
    await q(`insert into portal_notifications (identity_id, student_id, kind) values ($1, $2, 'payment.recorded')`, [ids.identity, ids.student]);
    await q(`update portal_settings set sections = '{"attendance": true, "marks": false}' where id = 1`);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
  }, 60_000);

  it('creates the tables, the trigger, the location and the sequences; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.triggers).toEqual([{ tgname: 'inv_moves_append_only', t: 'inv_moves' }]);
    expect(String(first.sectionsDefault[0]!['column_default'])).toContain('"books": true');
    expect(await q(`select name_ar, is_default, active from inv_locations`)).toEqual([{ name_ar: 'المخزن الرئيسي', is_default: true, active: true }]);
    const seqs = await q<{ code: string; prefix: string; padding: number; next_value: number; reset: string }>(`select code, prefix, padding, next_value, reset from sequences where code like 'inv_%' order by code`);
    const seeded = SEED_SEQUENCES.filter((s) => s.code.startsWith('inv_')).sort((a, b) => a.code.localeCompare(b.code));
    expect(seqs).toEqual(seeded.map((s) => ({ code: s.code, prefix: s.prefix, padding: s.padding, next_value: s.nextValue, reset: s.reset })));
    // existing rows untouched: the receipt counter, the stored sections, the notification (still valid under the new check)
    expect(await one(`select next_value from sequences where code = 'receipt'`)).toEqual({ next_value: 40 });
    expect(await one(`select sections from portal_settings`)).toEqual({ sections: { attendance: true, marks: false } });
    const granted = await roles();
    await q(`update sequences set next_value = 7 where code = 'inv_order'`);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await roles()).toEqual(granted);
    expect(await one(`select count(*)::int as n from inv_locations`)).toEqual({ n: 1 });
    expect(await one(`select next_value from sequences where code = 'inv_order'`)).toEqual({ next_value: 7 });
    await migrateDb(TENANT_DB, 'tenant');
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('tenant').entries.length });
  });

  it('grants the default rights to the system roles once — what SEEDED_ROLES gives a new center; the others untouched', async () => {
    const after = await roles();
    for (const k of ['admin', 'secretary', 'accountant', 'assistant']) {
      const added = SEEDED_ROLES.find((r) => r.key === k)!.permissions.filter(isNew);
      expect(added.length, k).toBeGreaterThan(0);
      expect(after[k], k).toEqual([...before[k]!, ...added]);
    }
    for (const k of ['owner', 'teacher', 'kiosk', 'reception']) expect(after[k], k).toEqual(before[k]);
    expect(after['assistant']).toContain('book:sell');
    expect(after['assistant']).not.toContain('payment:collect');
  });

  it('the checks: barcode set, free items linked, free lines, walk-ins, phase-2 values, one given grant, cash sale signs, book.ready', async () => {
    await q(`insert into portal_notifications (identity_id, student_id, kind) values ($1, $2, 'book.ready')`, [ids.identity, ids.student]);
    await expect(q(`insert into portal_notifications (identity_id, student_id, kind) values ($1, $2, 'book.shipped')`, [ids.identity, ids.student]))
      .rejects.toMatchObject({ constraint: 'portal_notifications_kind_chk' });
    const item = async (barcode: string | null, extra = '') => (await one<{ id: number }>(`insert into inv_items (code, name_ar, barcode, barcode_type${extra ? ', free_for_enrolled' : ''})
      values ($1, 'كتاب', $2, 'internal'${extra ? ', true' : ''}) returning id`, [`IT${Math.random()}`, barcode])).id;
    await expect(item(null)).rejects.toMatchObject({ constraint: 'inv_items_barcode_chk' });
    await expect(item('')).rejects.toMatchObject({ constraint: 'inv_items_barcode_chk' });
    await expect(item('2900000000018', 'free')).rejects.toMatchObject({ constraint: 'inv_items_free_link_chk' });
    const it1 = await item('2900000000018');
    await expect(item('2900000000018')).rejects.toMatchObject({ constraint: 'inv_items_barcode_unique' });
    // a walk-in order is pickup + prepaid; a student's may be phase 2's shipping / cod / statuses
    await expect(q(`insert into inv_orders (order_no, channel, pay_mode, status) values ('BO-1', 'pickup', 'free', 'delivered')`)).rejects.toMatchObject({ constraint: 'inv_orders_walk_in_chk' });
    const walk = (await one<{ id: number }>(`insert into inv_orders (order_no, channel, pay_mode, status) values ('BO-2', 'pickup', 'prepaid', 'delivered') returning id`)).id;
    for (const [i, status] of ['shipping', 'return_pending', 'awaiting_stock'].entries()) {
      await q(`insert into inv_orders (order_no, student_id, channel, pay_mode, status) values ($1, $2, 'shipping', 'cod', $3)`, [`BO-S${i}`, ids.student, status]);
    }
    await expect(q(`insert into inv_orders (order_no, student_id, channel, pay_mode, status) values ('BO-X', $1, 'mail', 'cod', 'ready')`, [ids.student])).rejects.toMatchObject({ constraint: 'inv_orders_channel_chk' });
    await expect(q(`insert into inv_order_lines (order_id, item_id, qty, unit_price, free) values ($1, $2, 2, 0, true)`, [walk, it1])).rejects.toMatchObject({ constraint: 'inv_order_lines_free_chk' });
    await expect(q(`insert into inv_order_lines (order_id, item_id, qty, returned_qty) values ($1, $2, 1, 2)`, [walk, it1])).rejects.toMatchObject({ constraint: 'inv_order_lines_returned_chk' });
    await q(`insert into inv_free_grants (item_id, student_id) values ($1, $2)`, [it1, ids.student]);
    await expect(q(`insert into inv_free_grants (item_id, student_id) values ($1, $2)`, [it1, ids.student])).rejects.toMatchObject({ constraint: 'inv_free_grants_given_uq' });
    await q(`update inv_free_grants set state = 'void', voided_at = now() where item_id = $1`, [it1]);
    await q(`insert into inv_free_grants (item_id, student_id) values ($1, $2)`, [it1, ids.student]);
    await expect(q(`insert into inv_cash_sales (sale_no, order_id, kind, amount) values ('WS-1', $1, 'sale', -5)`, [walk])).rejects.toMatchObject({ constraint: 'inv_cash_sales_amount_chk' });
    const sale = (await one<{ id: number }>(`insert into inv_cash_sales (sale_no, order_id, kind, amount) values ('WS-2', $1, 'sale', 50) returning id`, [walk])).id;
    await q(`insert into inv_cash_sales (sale_no, order_id, kind, amount, return_of) values ('WS-3', $1, 'return', -50, $2)`, [walk, sale]);
    // the stock ledger is append-only
    const loc = (await one<{ id: number }>(`select id from inv_locations`)).id;
    await q(`insert into inv_moves (item_id, location_id, kind, qty) values ($1, $2, 'receive', 3)`, [it1, loc]);
    await expect(q(`update inv_moves set qty = 4`)).rejects.toMatchObject({ code: '23001' });
    await expect(q(`delete from inv_moves`)).rejects.toMatchObject({ code: '23001' });
    await expect(q(`insert into inv_moves (item_id, location_id, kind, qty) values ($1, $2, 'receive', 0)`, [it1, loc])).rejects.toMatchObject({ constraint: 'inv_moves_qty_chk' });
  });
});
