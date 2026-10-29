/**
 * Tenant migration 0025_accounting (docs/ACCOUNTING.md; integration, local docker Postgres; a database of its own,
 * `ecms_t_acc_m0025_*`, created and dropped on PLATFORM_DB's server): a center at 0024 with money history (a student, a
 * charge, a receipt), its seeded system roles as they were before «الحسابات» and a custom role. Then 0025: the tables,
 * the chart = ACC_CHART (codes, keys, parents, kinds), acc_settings not live (history present) with the method map, the
 * sequences, the triggers, the roles' default rights (admin / accountant / secretary; owner, teacher, assistant, kiosk and
 * the custom role untouched) = what SEEDED_ROLES gives a new center; nothing queued by the migration itself; a new charge
 * queues its student. Run again — twice — it changes nothing; a later `migrate` is a no-op. A new empty center starts live.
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
import { ACC_CHART, DEFAULT_METHOD_KEYS, SEEDED_ROLES } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';
import { SEED_SEQUENCES } from '../../src/db/seed-data.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_acc_m0025_${SUFFIX}`;
const EMPTY_DB = `ecms_t_acc_m0025e_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = [
  'acc_accounts', 'acc_attachments', 'acc_cash_transfers', 'acc_charge_state', 'acc_entries', 'acc_expenses', 'acc_journal_keys', 'acc_lines',
  'acc_other_income', 'acc_queue', 'acc_settings', 'acc_stock_state', 'cash_sessions',
];
const ACC_MODELS = ['acc-account', 'acc-entry', 'acc-line', 'expense', 'income', 'cash-transfer', 'cash-session'];
const ACC_SPECIALS = ['acc:read', 'acc:journal', 'acc:close', 'cash:shift', 'cash:transfer', 'expense:approve'];
/** The permissions 0025 adds (a role's grants before it = SEEDED_ROLES without them). */
const isNew = (p: string) => ACC_SPECIALS.includes(p) || ACC_MODELS.includes(p.split(':')[0]!);

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0025_accounting.sql');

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

describe.skipIf(!up)('tenant migration 0025_accounting (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async () => {
    for (const s of TENANT_MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) or column_name in ('session_id', 'paid_account_id') order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid::regclass::text = any($1) or conname like '%session_id%' or conname like '%paid_account%' order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) or indexname like '%session%' order by 1, 2`, [TABLES]),
    triggers: await q(`select tgname, tgrelid::regclass::text as t from pg_trigger where tgname like 'acc_%' order by 1`),
    chart: await q(`select code, system_key from acc_accounts order by code`),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let before: Record<string, string[]> = {};

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0025');
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !isNew(p));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('assistant', 'المساعد', $5, true), ('kiosk', 'جهاز الحضور الذاتي', '{kiosk:checkin}', true),
      ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant'), seed('assistant')]);
    before = await roles();
    // money history: a student, a charge, a receipt
    const s = (await one<{ id: number }>(`insert into students (code, name_ar) values ('ST00001', 'طالب') returning id`)).id;
    await q(`insert into installments (student_id, kind, due_date, amount) values ($1, 'monthly', current_date - 30, 300)`, [s]);
    await q(`insert into payments (receipt_no, student_id, amount, method) values ('RC-2026-000001', $1, 100, 'cash')`, [s]);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
    await drop(EMPTY_DB);
  }, 60_000);

  it('creates the tables, the chart, the settings, the sequences and the triggers; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.triggers.map((t) => t['tgname'])).toEqual(expect.arrayContaining([
      'acc_entries_append_only', 'acc_entries_balanced', 'acc_entries_lock', 'acc_lines_append_only', 'acc_lines_insert', 'acc_q_allocations',
      'acc_q_cash_sales', 'acc_q_installments', 'acc_q_installments_upd', 'acc_q_moves', 'acc_q_payments', 'acc_q_payments_state', 'acc_q_receipts',
      'acc_q_refunds', 'acc_q_refunds_state', 'acc_entries_no_truncate', 'acc_lines_no_truncate',
    ]));
    // the chart = ACC_CHART: codes, keys, parents, kinds
    const chart = await q<{ code: string; key: string; parent: string | null; type: string; grp: boolean; treasury: string | null; category: string | null; pos: boolean }>(`
      select a.code, a.system_key as key, p.system_key as parent, a.type, a.is_group as grp, a.treasury_kind as treasury, a.category, a.pos_visible as pos
      from acc_accounts a left join acc_accounts p on p.id = a.parent_id order by a.id`);
    expect(chart).toEqual(ACC_CHART.map((a) => ({
      code: a.code, key: a.key, parent: a.parent, type: a.type, grp: !!a.group, treasury: a.treasury ?? null, category: a.category ?? null, pos: !!a.pos,
    })));
    // history present: not live until its backfill; the method map from DEFAULT_METHOD_KEYS
    const s = await one<{ live: boolean; map: Record<string, number>; limit: string; require: boolean }>(`select live, method_accounts as map, expense_limit as limit, require_shift as require from acc_settings`);
    expect(s.live).toBe(false);
    expect(s.require).toBe(false);
    expect(Number(s.limit)).toBe(1000); // owner decision 2026-10-29
    const byKey = Object.fromEntries((await q<{ key: string; id: number }>(`select system_key as key, id from acc_accounts where system_key is not null`)).map((r) => [r.key, r.id]));
    expect(s.map).toEqual(Object.fromEntries(Object.entries(DEFAULT_METHOD_KEYS).map(([m, k]) => [m, byKey[k]])));
    const seqs = await q<{ code: string; prefix: string; padding: number; next_value: number; reset: string }>(`select code, prefix, padding, next_value, reset from sequences where code like 'acc_%' order by code`);
    const seeded = SEED_SEQUENCES.filter((x) => x.code.startsWith('acc_')).sort((a, b) => a.code.localeCompare(b.code));
    expect(seqs).toEqual(seeded.map((x) => ({ code: x.code, prefix: x.prefix, padding: x.padding, next_value: x.nextValue, reset: x.reset })));
    // the migration queued nothing; a change does
    expect(await one(`select count(*)::int as n from acc_queue`)).toEqual({ n: 0 });
    const granted = await roles();
    // a database that applied an earlier build of 0025 (dev / test): the columns added since come back on a rerun
    await q(`alter table acc_journal_keys drop column fingerprint`);
    await q(`alter table acc_settings drop column backfilled_at, drop column went_live_at, drop column went_live_by, drop column reconcile_at`);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await roles()).toEqual(granted);
    await migrateDb(TENANT_DB, 'tenant');
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('tenant').entries.length });
  });

  it('grants the default rights to the system roles once — what SEEDED_ROLES gives a new center; the others untouched', async () => {
    const after = await roles();
    for (const k of ['admin', 'secretary', 'accountant']) {
      const added = SEEDED_ROLES.find((r) => r.key === k)!.permissions.filter(isNew);
      expect(added.length, k).toBeGreaterThan(0);
      expect([...after[k]!].sort(), k).toEqual([...before[k]!, ...added].sort());
    }
    for (const k of ['owner', 'teacher', 'assistant', 'kiosk', 'reception']) expect(after[k], k).toEqual(before[k]);
    expect(after['secretary']).not.toContain('expense:approve');
    expect(after['accountant']).not.toContain('acc:close');
  });

  it('the triggers queue what changed; the journal refuses an unbalanced entry and any edit', async () => {
    const s = (await one<{ id: number }>(`select id from students limit 1`)).id;
    await q(`insert into installments (student_id, kind, due_date, amount) values ($1, 'monthly', current_date, 200)`, [s]);
    expect(await q(`select kind, ref_id::int as ref from acc_queue order by kind`)).toEqual([{ kind: 'student', ref: s }]);
    const cash = (await one<{ id: number }>(`select id from acc_accounts where system_key = 'cash_main'`)).id;
    const cap = (await one<{ id: number }>(`select id from acc_accounts where system_key = 'capital'`)).id;
    await q('begin');
    const e = (await one<{ id: number }>(`insert into acc_entries (entry_date, kind, source_type, source_id, purpose, total) values (current_date, 'manual', 't', 1, 'x', 10) returning id`)).id;
    await q(`insert into acc_lines (entry_id, account_id, entry_date, debit) values ($1, $2, current_date, 10)`, [e, cash]);
    await q(`insert into acc_lines (entry_id, account_id, entry_date, credit) values ($1, $2, current_date, 9)`, [e, cap]);
    await expect(q('commit')).rejects.toMatchObject({ code: '23514' });
    await q('begin');
    const ok = (await one<{ id: number }>(`insert into acc_entries (entry_date, kind, source_type, source_id, purpose, total) values (current_date, 'manual', 't', 2, 'x', 10) returning id`)).id;
    await q(`insert into acc_lines (entry_id, account_id, entry_date, debit) values ($1, $2, current_date, 10)`, [ok, cash]);
    await q(`insert into acc_lines (entry_id, account_id, entry_date, credit) values ($1, $2, current_date, 10)`, [ok, cap]);
    await q('commit');
    await expect(q(`update acc_lines set debit = 11 where entry_id = $1 and debit > 0`, [ok])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`delete from acc_entries where id = $1`, [ok])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`insert into acc_lines (entry_id, account_id, entry_date, debit) values ($1, $2, current_date, 1)`, [ok, cash])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`truncate acc_lines, acc_entries cascade`)).rejects.toMatchObject({ code: '23001' });
  });

  it('a new center (no history) starts live', async () => {
    await migrateDb(EMPTY_DB, 'tenant');
    const c = await client(EMPTY_DB);
    try {
      expect((await c.query(`select live from acc_settings`)).rows).toEqual([{ live: true }]);
    } finally {
      await c.end();
    }
  });
});
