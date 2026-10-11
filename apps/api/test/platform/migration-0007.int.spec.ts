/**
 * Platform migration 0007_site_publications (integration, local docker Postgres on 5433, a throw-away platform
 * database): a database at 0006 with two centers; 0007 creates site_publications and site_refresh_queue; run again —
 * twice — it changes nothing (a publication already written stays); a later `migrate` is a no-op. Then the payload's
 * backstop cap (1 MiB of jsonb, current and previous: looser than the API's 512 KB of compact JSON), "published needs a payload", versions only grow, the cascade from tenants, the
 * renderer role's grants (ecms_site_ro reads the live columns of site_publications — never prev_payload — and nothing
 * of the queue, even after a stray GRANT) and the NOWAIT preamble (it waits for a writer holding tenants instead of
 * queueing behind it). Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0007_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
/** the local docker superuser (docker-compose.yml): only to create the renderer role when it is missing */
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';
const TABLES = ['site_publications', 'site_refresh_queue'];

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0007_site_publications.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0006 only (production before this migration). */
function stageBefore0007(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0007-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0007');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0007_site_publications (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async (c: pg.Client = db) => {
    for (const s of MIGRATION) await c.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated from pg_constraint where conrelid::regclass::text = any($1) order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) order by 1, 2`, [TABLES]),
  });
  const ids = { a: 0, b: 0 };
  const payload = (tenantId: number, version: number, pad = 0) => JSON.stringify({ v: 1, tenantId, slug: 'nour', version, pages: [], pad: 'x'.repeat(pad) });

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0007();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    const center = async (slug: string) =>
      (await db.query<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ($1, 'مركز', $2, 'active') returning id`, [slug, `ecms_t_${slug}`])).rows[0]!.id;
    ids.a = await center('nour');
    ids.b = await center('amal');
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
  });

  it('creates the two tables; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(DB, 'platform');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    // a publication already written survives a rerun
    await q(`insert into site_publications (tenant_id, version, published, payload, payload_bytes, published_at) values ($1, 1, true, $2, 40, now())`, [ids.a, payload(ids.a, 1)]);
    await q(`insert into site_refresh_queue (tenant_id, reason) values ($1, 'group')`, [ids.a]);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await q(`select tenant_id, version, published from site_publications`)).toEqual([{ tenant_id: ids.a, version: 1, published: true }]);
    expect(await q(`select tenant_id, reason from site_refresh_queue`)).toEqual([{ tenant_id: ids.a, reason: 'group' }]);
    await migrateDb(DB, 'platform'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('a looser backstop than the API\'s 512 KB of compact JSON: 1 MiB of jsonb (current and previous); published needs a payload; versions only grow', async () => {
    // jsonb is bigger than the compact JSON the API caps (CENTER_SITE_LIMITS.payloadMaxBytes, payloadBytesOf): 12–22% on
    // a real snapshot, twice on tiny objects — a snapshot the API took must never be refused here
    const dense = JSON.stringify({ v: 1, tenantId: ids.b, slug: 'nour', version: 1, pages: [], items: Array.from({ length: 20_000 }, (_, i) => ({ k: i + 1, t: 'ab' })) });
    expect(Buffer.byteLength(dense)).toBeLessThan(512 * 1024);
    await q(`insert into site_publications (tenant_id, version, published, payload) values ($1, 1, true, $2)`, [ids.b, dense]);
    // what the CHECK measures: the jsonb datum before it is stored (compressed on disk)
    const [size] = await q(`select pg_column_size($1::jsonb) as n`, [dense]);
    expect(Number(size!['n'])).toBeGreaterThan(512 * 1024);
    await q(`delete from site_publications where tenant_id = $1`, [ids.b]);
    const big = payload(ids.b, 1, 1_100_000);
    await expect(q(`insert into site_publications (tenant_id, version, published, payload) values ($1, 1, true, $2)`, [ids.b, big]))
      .rejects.toMatchObject({ code: '23514', constraint: 'site_publications_payload_size_chk' });
    await expect(q(`insert into site_publications (tenant_id, version, published) values ($1, 1, true)`, [ids.b]))
      .rejects.toMatchObject({ constraint: 'site_publications_published_chk' });
    // a switched-off site keeps no payload at all, or its last one
    await q(`insert into site_publications (tenant_id) values ($1)`, [ids.b]);
    await q(`update site_publications set version = 1, published = true, payload = $2 where tenant_id = $1`, [ids.b, payload(ids.b, 1, 1_000_000)]);
    // a publish moves the current one to prev (the one-step rollback); a rollback is a NEW version
    await q(`update site_publications set prev_version = version, prev_payload = payload, version = version + 1, payload = $2 where tenant_id = $1`, [ids.b, payload(ids.b, 2)]);
    await expect(q(`update site_publications set version = prev_version where tenant_id = $1`, [ids.b])).rejects.toMatchObject({ constraint: 'site_publications_version_chk' });
    await expect(q(`update site_publications set prev_payload = $2 where tenant_id = $1`, [ids.b, big])).rejects.toMatchObject({ constraint: 'site_publications_prev_size_chk' });
    await expect(q(`insert into site_publications (tenant_id) values (999999)`)).rejects.toMatchObject({ code: '23503' });
  });

  it('a deleted center takes its publication and its dirty mark with it', async () => {
    const id = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ('gone', 'مركز', 'ecms_t_gone', 'archived') returning id`))[0]!.id;
    await q(`insert into site_publications (tenant_id) values ($1)`, [id]);
    await q(`insert into site_refresh_queue (tenant_id) values ($1)`, [id]);
    await q(`delete from tenants where id = $1`, [id]);
    expect(await q(`select 1 from site_publications where tenant_id = $1 union all select 1 from site_refresh_queue where tenant_id = $1`, [id])).toHaveLength(0);
  });

  it('the renderer role reads the live columns of site_publications only, and none of the queue, even after a stray GRANT', async () => {
    const su = await client(DB, superConn).catch(() => null);
    if (!su) return; // no local superuser: the guarded block stays untested here (it is guarded by IF EXISTS)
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
    await q(`GRANT SELECT ON site_publications, site_refresh_queue TO ${SITE_ROLE}`);
    await rerun();
    const tablePriv = async (table: string, p: string) => (await q<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [SITE_ROLE, table, p]))[0]!.ok;
    const colPriv = async (col: string) => (await q<{ ok: boolean }>(`select has_column_privilege($1, 'site_publications', $2, 'SELECT') as ok`, [SITE_ROLE, col]))[0]!.ok;
    for (const t of TABLES) for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect(await tablePriv(t, p), `${t} ${p}`).toBe(false);
    for (const c of ['tenant_id', 'version', 'published', 'payload', 'published_at', 'data_refreshed_at']) expect(await colPriv(c), c).toBe(true);
    for (const c of ['prev_payload', 'prev_version', 'payload_bytes', 'updated_at']) expect(await colPriv(c), c).toBe(false);
    expect((await q<{ ok: boolean }>(`select has_column_privilege($1, 'site_refresh_queue', 'tenant_id', 'SELECT') as ok`, [SITE_ROLE]))[0]!.ok).toBe(false);
  });

  it('the NOWAIT preamble waits for a writer holding tenants instead of queueing behind it', async () => {
    const other = await client(DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE tenants SET name_en = name_en WHERE id = $1`, [ids.a]);
      const started = Date.now();
      const run = (async () => {
        const c = await client(DB);
        try {
          await rerun(c);
        } finally {
          await c.end();
        }
      })();
      await new Promise((r) => setTimeout(r, 400));
      const reader = await client(DB);
      try {
        await reader.query('SET statement_timeout = 2000');
        await reader.query('select count(*) from tenants');
      } finally {
        await reader.end();
      }
      await other.query('COMMIT');
      await run;
      expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    } finally {
      await other.end().catch(() => undefined);
    }
  });
});
