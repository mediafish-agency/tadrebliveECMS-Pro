/**
 * Platform migration 0019_tenant_activity (sales: a center's activity, @ecms/shared sales.ts; integration, local docker
 * Postgres on 5433, a throw-away platform database `ecms_platform_m0019_…`): a database at 0018 (production's state)
 * holding centers; while a writer holds the centers (an open transaction updating `tenants`), 0019 waits without
 * blocking any reader (the NOWAIT preamble), then creates `tenant_activity` (one row per center, deleted with it, metrics
 * a small json object) and nothing else. Reruns (twice) and a later migrate change nothing; every center row keeps its
 * data (expand only); the renderer role ecms_site_ro reads nothing of it. Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0019_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const SITE_ROLE = 'ecms_site_ro';

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0019_tenant_activity.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)}`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding every migration before 0019 (production's platform state). */
function stageBefore0019(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0019-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0019');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0019_tenant_activity (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  // everything but the new table (expand only: nothing else changes); the objects of LATER migrations are left out too
  // (`migrateDb` applies them): 0020_tenant_wipes — tenant_wipes and the widened otp_challenges_purpose_chk;
  // 0021_leads_one_per_phone — leads, lead_activities, leads_merged
  const OURS = `'tenant_activity', 'tenant_wipes', 'leads', 'lead_activities', 'leads_merged'`;
  const shape = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name not in (${OURS}) order by 1`),
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where connamespace = 'public'::regnamespace and conrelid::regclass::text not in (${OURS}) and conname <> 'otp_challenges_purpose_chk' order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename not in (${OURS}) order by 1, 2`),
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name not in (${OURS}) order by 1, 2`),
  });
  const own = async () => ({
    cols: await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'tenant_activity' order by ordinal_position`),
    cons: await q(`select conname, contype, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'tenant_activity'::regclass order by 1`),
    idx: await q(`select indexname, indexdef from pg_indexes where tablename = 'tenant_activity' order by 1`),
  });
  const centers = () => q(`select * from tenants order by id`);
  let before: Awaited<ReturnType<typeof shape>>;
  let tenantRows: Row[] = [];
  const ids: number[] = [];

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0019();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    for (const slug of ['m19a', 'm19b']) ids.push((await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [slug, `ecms_t_${slug}`]))[0]!.id);
    before = await shape();
    tenantRows = await centers();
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

  it('before 0019 there is no tenant_activity', async () => {
    expect(await q(`select to_regclass('public.tenant_activity') as t`)).toEqual([{ t: null }]);
  });

  it('waits for a writer holding the centers without blocking readers (NOWAIT retries), then applies', async () => {
    const writer = await client(DB);
    const reader = await client(DB);
    try {
      await writer.query('begin');
      await writer.query(`update tenants set name_ar = name_ar`); // ROW EXCLUSIVE until commit
      let done = false;
      const run = migrateDb(DB, 'platform').then(() => {
        done = true;
      });
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false);
      // the tries release what they took: the centers stay readable meanwhile
      const t0 = Date.now();
      await reader.query(`select count(*) from tenants`);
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

  it('creates tenant_activity only; every center keeps its data; two reruns and a later migrate change nothing', async () => {
    expect(await shape()).toEqual(before);
    expect(await centers()).toEqual(tenantRows);
    const created = await own();
    expect(created.cols).toEqual([
      { column_name: 'tenant_id', data_type: 'integer', is_nullable: 'NO', column_default: null },
      { column_name: 'metrics', data_type: 'jsonb', is_nullable: 'NO', column_default: null },
      { column_name: 'first_student_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'first_group_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'first_attendance_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'first_payment_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'computed_at', data_type: 'timestamp with time zone', is_nullable: 'NO', column_default: 'now()' },
    ]);
    // (Postgres 18 lists the NOT NULL constraints too)
    expect(created.cons.filter((c) => c['contype'] !== 'n').map((c) => c['conname']))
      .toEqual(['tenant_activity_metrics_chk', 'tenant_activity_pkey', 'tenant_activity_tenant_id_tenants_id_fk']);
    expect(created.cons.find((c) => c['conname'] === 'tenant_activity_tenant_id_tenants_id_fk')!['def']).toContain('ON DELETE CASCADE');
    await rerun();
    await rerun();
    expect(await own()).toEqual(created);
    expect(await shape()).toEqual(before);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('one row per center, a small json object of metrics, deleted with its center', async () => {
    const put = (tenantId: number, metrics: string) => db.query(`insert into tenant_activity (tenant_id, metrics) values ($1, $2::jsonb)`, [tenantId, metrics]);
    await put(ids[0]!, '{"students":3,"groups":1,"sessionsTaken":0,"attendanceMarks":0,"payments":0}');
    await expect(put(ids[0]!, '{}')).rejects.toMatchObject({ constraint: 'tenant_activity_pkey' });
    await expect(put(ids[1]!, '[1,2]')).rejects.toMatchObject({ constraint: 'tenant_activity_metrics_chk' });
    await expect(put(ids[1]!, JSON.stringify({ pad: 'x'.repeat(1100) }))).rejects.toMatchObject({ constraint: 'tenant_activity_metrics_chk' });
    await expect(put(999_999, '{}')).rejects.toMatchObject({ constraint: 'tenant_activity_tenant_id_tenants_id_fk' });
    expect((await q(`select computed_at is not null as ok from tenant_activity where tenant_id = $1`, [ids[0]]))[0]).toEqual({ ok: true });
    await q(`delete from tenants where id = $1`, [ids[0]]);
    expect(await q(`select tenant_id from tenant_activity`)).toEqual([]);
  });

  it('the renderer role reads nothing of it', async () => {
    const role = await q(`select 1 from pg_roles where rolname = $1`, [SITE_ROLE]);
    if (!role.length) return;
    expect(await q(`select has_table_privilege($1, 'tenant_activity', 'SELECT') as ok`, [SITE_ROLE])).toEqual([{ ok: false }]);
  });
});
