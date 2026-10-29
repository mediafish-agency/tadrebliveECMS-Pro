/**
 * Tenant migration 0024_site_redirects (SEO-B; integration, local docker Postgres, a throw-away `ecms_t_seob_m0024_*`
 * database): a center at 0023 (tours') with a published course (group_public) and teacher profile. Then 0024: the table
 * site_redirects with its checks and unique old path, `seo` on group_public and teacher_profiles (null for every row —
 * nothing rewritten); run again — twice — it changes nothing, and a later `migrate` is a no-op. The checks refuse a
 * loop, a cross-kind row and a path of another shape; the rows of before keep their values.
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
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_seob_m0024_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TAG = '0024_site_redirects';

const journal = () => JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const STATEMENTS = readFileSync(fileURLToPath(new URL(`../../drizzle/tenant/${TAG}.sql`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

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

/** The tenant migrations before 0024 only (production before this release: tours' 0023 included). */
async function migrateBefore(db: pg.Client): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0024-'));
  try {
    const src = migrationsFolder('tenant');
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const j = journal();
    j.entries = j.entries.filter((e) => e.tag < '0024');
    for (const e of j.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j));
    await migrate(drizzle({ client: db }), { migrationsFolder: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('tenant migration 0024_site_redirects (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const schema = async () => ({
    table: await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'site_redirects' order by 1`),
    seo: await q(`select table_name, data_type, is_nullable, column_default from information_schema.columns where column_name = 'seo' and table_name in ('group_public', 'teacher_profiles') order by 1`),
    constraints: await q(`select conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'site_redirects'::regclass and contype <> 'n' order by 1`),
  });
  let rowsBefore: Row[] = [];

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db);
    await q(`insert into subjects (name_ar) values ('الرياضيات')`);
    await q(`insert into grades (stage, level, name_ar, sequence) values ('secondary', 3, 'الثالث الثانوي', 33)`);
    await q(`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300)`);
    await q(`insert into teachers (code, name_ar) values ('T001', 'أحمد')`);
    await q(`insert into groups (code, name, subject_id, teacher_id, grade_id, capacity, audience, schedule, start_date, default_plan_id, state)
      values ('G1', 'مجموعة', 1, 1, 1, 10, 'mixed', '[]', '2026-11-01', 1, 'active')`);
    await q(`insert into group_public (group_id, visible, slug, title) values (1, true, 'math-sec3', '{"ar":"الرياضيات","en":"Mathematics"}')`);
    await q(`insert into teacher_profiles (teacher_id, visible, slug, display_name) values (1, true, 'ahmed', '{"ar":"أ. أحمد","en":"Mr Ahmed"}')`);
    rowsBefore = [...await q('select * from group_public'), ...await q('select * from teacher_profiles')];
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(TENANT_DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  }, 60_000);

  it('the table and the columns; the rows of before untouched; again — twice — and a later migrate change nothing', async () => {
    // after tours' 0023 (accounting's 0025 comes after it)
    expect(journal().entries.map((e) => e.tag).indexOf(TAG)).toBe(journal().entries.map((e) => e.tag).indexOf('0023_user_tours') + 1);
    expect(await q(`select 1 from information_schema.tables where table_name = 'site_redirects'`)).toHaveLength(0);
    // tours' 0023 is there before
    expect(await q(`select 1 from information_schema.columns where table_name = 'user_settings' and column_name = 'tours'`)).toHaveLength(1);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.table.map((r) => r['column_name'])).toEqual(['created_at', 'created_by', 'from_path', 'id', 'to_path']);
    expect(first.seo).toEqual([
      { table_name: 'group_public', data_type: 'jsonb', is_nullable: 'YES', column_default: null },
      { table_name: 'teacher_profiles', data_type: 'jsonb', is_nullable: 'YES', column_default: null },
    ]);
    expect(first.constraints.map((r) => r['conname'])).toEqual([
      'site_redirects_fromPath_unique', 'site_redirects_kind_chk', 'site_redirects_loop_chk', 'site_redirects_path_chk', 'site_redirects_pkey',
    ]);
    expect(first.constraints.every((r) => r['convalidated'] === true)).toBe(true);
    const after = [...await q('select * from group_public'), ...await q('select * from teacher_profiles')];
    expect(after).toEqual(rowsBefore.map((r) => ({ ...r, seo: null })));
    for (let i = 0; i < 2; i++) for (const s of STATEMENTS) await db.query(s);
    expect(await schema()).toEqual(first);
    await migrateDb(TENANT_DB, 'tenant');
    expect(await schema()).toEqual(first);
  });

  it('the checks: a redirect of one kind, between two well-formed paths, never to itself; one row per old path', async () => {
    await q(`insert into site_redirects (from_path, to_path) values ('/courses/old', '/courses/math-sec3'), ('/teachers/a', '/teachers/ahmed'), ('/p/x', '/p/y')`);
    for (const [from, to] of [
      ['/courses/a', '/courses/a'], ['/courses/a', '/teachers/a'], ['/courses/A', '/courses/b'], ['/courses/a/b', '/courses/b'], ['/news/a', '/news/b'],
      ['courses/a', '/courses/b'], [`/courses/${'a'.repeat(80)}`, '/courses/b'],
    ]) {
      await expect(q('insert into site_redirects (from_path, to_path) values ($1, $2)', [from, to]), `${from} → ${to}`).rejects.toThrow();
    }
    await expect(q(`insert into site_redirects (from_path, to_path) values ('/courses/old', '/courses/other')`)).rejects.toThrow(/unique/i);
    expect(await q(`select count(*)::int as n from site_redirects`)).toEqual([{ n: 3 }]);
  });
});
