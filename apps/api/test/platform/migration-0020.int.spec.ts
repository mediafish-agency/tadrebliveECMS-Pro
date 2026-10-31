/**
 * Platform migration 0020_tenant_wipes («إعادة تهيئة بيانات المركز» / «حذف المركز», @ecms/shared center-wipe.ts;
 * integration, local docker Postgres on 5433, a throw-away platform database `ecms_platform_m0020_…`): a database at 0019
 * (production's state) holding centers and codes of every existing purpose; while a writer holds the centers (an open
 * transaction updating `tenants`), 0020 waits without blocking any reader (the NOWAIT preamble), then widens
 * otp_challenges_purpose_chk with `center_reset` and creates `tenant_wipes` — nothing else. Reruns (twice) and a later
 * migrate change nothing; every row keeps its data (expand only); one live job per center; a center with jobs cannot be
 * deleted (a delete archives it); the renderer role ecms_site_ro reads nothing of it. Skipped when the database is not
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
const DB = `ecms_platform_m0020_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const SITE_ROLE = 'ecms_site_ro';

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0020_tenant_wipes.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding every migration before 0020 (production's platform state). */
function stageBefore0020(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0020-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0020');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0020_tenant_wipes (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const purposeCheck = async () =>
    (await q<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'otp_challenges_purpose_chk'`))[0]?.def ?? '';
  // everything but the new table and the widened check (expand only: nothing else changes)
  const shape = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name not in ('tenant_wipes', 'leads', 'lead_activities', 'leads_merged') order by 1`),
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where connamespace = 'public'::regnamespace and conrelid::regclass::text not in ('tenant_wipes', 'leads', 'lead_activities', 'leads_merged') and conname <> 'otp_challenges_purpose_chk' order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename not in ('tenant_wipes', 'leads', 'lead_activities', 'leads_merged') order by 1, 2`),
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name not in ('tenant_wipes', 'leads', 'lead_activities', 'leads_merged') order by 1, 2`),
  });
  const own = async () => ({
    cols: await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'tenant_wipes' order by ordinal_position`),
    cons: await q(`select conname, contype, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'tenant_wipes'::regclass order by 1`),
    idx: await q(`select indexname, indexdef from pg_indexes where tablename = 'tenant_wipes' order by 1`),
  });
  const centers = () => q(`select * from tenants order by id`);
  const codes = () => q(`select purpose, tenant_id, code_hmac, send_count from otp_challenges order by purpose`);
  const challenge = (purpose: string, tenantId: number | null) =>
    q(`insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count) values ($1, $2, 'ph', 'hm', now() + interval '5 minutes', 1)`, [purpose, tenantId]);
  const job = (tenantId: number, o: Partial<Record<'kind' | 'actor' | 'reason' | 'state' | 'dump_file', string | null>> = {}) =>
    q(`insert into tenant_wipes (tenant_id, kind, actor, reason, prev_status, state, dump_file) values ($1, $2, $3, $4, 'active', $5, $6) returning id`,
      [tenantId, o.kind ?? 'reset', o.actor ?? 'admin:1', o.reason === undefined ? 'a reason' : o.reason, o.state ?? 'queued', o.dump_file ?? null]);
  let before: Awaited<ReturnType<typeof shape>>;
  let tenantRows: Row[] = [];
  let codeRows: Row[] = [];
  const ids: number[] = [];

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0020();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    for (const slug of ['m20a', 'm20b']) ids.push((await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [slug, `ecms_t_${slug}`]))[0]!.id);
    for (const p of ['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center']) await challenge(p, p === 'signup' || p === 'find_center' || p === 'app_find_center' ? null : ids[0]!);
    before = await shape();
    tenantRows = await centers();
    codeRows = await codes();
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

  it('before 0020 there is no tenant_wipes and the new purpose is refused', async () => {
    expect(await q(`select to_regclass('public.tenant_wipes') as t`)).toEqual([{ t: null }]);
    expect(await purposeCheck()).not.toContain('center_reset');
    await expect(challenge('center_reset', ids[0]!)).rejects.toMatchObject({ constraint: 'otp_challenges_purpose_chk' });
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
      // the tries release what they took: the centers and the codes stay readable meanwhile
      const t0 = Date.now();
      await reader.query(`select count(*) from tenants`);
      await reader.query(`select count(*) from otp_challenges`);
      expect(Date.now() - t0).toBeLessThan(1000);
      await writer.query('commit');
      await run;
      expect(done).toBe(true);
    } finally {
      await writer.end().catch(() => undefined);
      await reader.end().catch(() => undefined);
    }
  }, 60_000);

  it('creates tenant_wipes and widens the purpose check only; rows kept; two reruns and a later migrate change nothing', async () => {
    expect(await shape()).toEqual(before);
    expect(await centers()).toEqual(tenantRows);
    expect(await codes()).toEqual(codeRows);
    const check = await purposeCheck();
    for (const p of ['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center', 'center_reset']) expect(check).toContain(`'${p}'`);
    const created = await own();
    expect(created.cols.map((c) => c['column_name'])).toEqual([
      'id', 'tenant_id', 'kind', 'actor', 'reason', 'prev_status', 'state', 'step', 'steps', 'collected', 'counts', 'dump_file', 'dump_bytes',
      'dump_expires_at', 'dump_deleted_at', 'recheck_at', 'error', 'created_at', 'updated_at', 'finished_at',
    ]);
    // (Postgres 18 lists the NOT NULL constraints too)
    expect(created.cons.filter((c) => c['contype'] !== 'n').map((c) => c['conname'])).toEqual([
      'tenant_wipes_actor_chk', 'tenant_wipes_dump_file_chk', 'tenant_wipes_kind_chk', 'tenant_wipes_pkey', 'tenant_wipes_reason_chk', 'tenant_wipes_state_chk',
      'tenant_wipes_tenant_id_tenants_id_fk',
    ]);
    expect(created.cons.find((c) => c['conname'] === 'tenant_wipes_tenant_id_tenants_id_fk')!['def']).not.toContain('ON DELETE');
    expect(created.idx.map((i) => i['indexname'])).toEqual(['tenant_wipes_dump_expiry_idx', 'tenant_wipes_live_uq', 'tenant_wipes_pkey', 'tenant_wipes_tenant_idx']);
    await rerun();
    await rerun();
    expect(await own()).toEqual(created);
    expect(await shape()).toEqual(before);
    expect(await purposeCheck()).toBe(check);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('the new purpose is accepted, an unknown one still refused', async () => {
    await challenge('center_reset', ids[0]!);
    expect(await q(`select purpose from otp_challenges where purpose = 'center_reset'`)).toEqual([{ purpose: 'center_reset' }]);
    await expect(challenge('center_wipe', ids[0]!)).rejects.toMatchObject({ constraint: 'otp_challenges_purpose_chk' });
  });

  it('one live job per center; the checks; a center with jobs is never deleted', async () => {
    const [a] = await job(ids[0]!);
    await expect(job(ids[0]!, { kind: 'delete' })).rejects.toMatchObject({ constraint: 'tenant_wipes_live_uq' });
    await q(`update tenant_wipes set state = 'running' where id = $1`, [a!['id']]);
    await expect(job(ids[0]!)).rejects.toMatchObject({ constraint: 'tenant_wipes_live_uq' });
    await q(`update tenant_wipes set state = 'failed' where id = $1`, [a!['id']]);
    await job(ids[0]!, { state: 'done', actor: 'owner:7', reason: null });
    await job(ids[1]!);
    await expect(job(ids[1]!, { kind: 'wipe', state: 'done' })).rejects.toMatchObject({ constraint: 'tenant_wipes_kind_chk' });
    await expect(job(ids[1]!, { state: 'paused' })).rejects.toMatchObject({ constraint: 'tenant_wipes_state_chk' });
    await expect(job(ids[1]!, { actor: 'system', state: 'done' })).rejects.toMatchObject({ constraint: 'tenant_wipes_actor_chk' });
    await expect(job(ids[1]!, { reason: 'x', state: 'done' })).rejects.toMatchObject({ constraint: 'tenant_wipes_reason_chk' });
    await expect(job(ids[1]!, { reason: 'x'.repeat(501), state: 'done' })).rejects.toMatchObject({ constraint: 'tenant_wipes_reason_chk' });
    await job(ids[1]!, { state: 'done', dump_file: 'ecms_t_m20b.w12.20261027T101500Z.dump' });
    for (const bad of ['../etc/passwd', 'ecms_t_m20b.w12.20261027T101500Z.dump.tmp', 'ecms_t_m20b/x.w1.20261027T101500Z.dump', 'other.w1.20261027T101500Z.dump']) {
      await expect(job(ids[1]!, { state: 'done', dump_file: bad })).rejects.toMatchObject({ constraint: 'tenant_wipes_dump_file_chk' });
    }
    await expect(job(999_999, { state: 'done' })).rejects.toMatchObject({ constraint: 'tenant_wipes_tenant_id_tenants_id_fk' });
    await expect(q(`delete from tenants where id = $1`, [ids[1]])).rejects.toMatchObject({ constraint: 'tenant_wipes_tenant_id_tenants_id_fk' });
  });

  it('the renderer role reads nothing of it', async () => {
    const role = await q(`select 1 from pg_roles where rolname = $1`, [SITE_ROLE]);
    if (!role.length) return;
    expect(await q(`select has_table_privilege($1, 'tenant_wipes', 'SELECT') as ok`, [SITE_ROLE])).toEqual([{ ok: false }]);
  });
});
