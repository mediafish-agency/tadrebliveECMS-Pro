/**
 * Platform migration 0009_cms_sync (integration, local docker Postgres on 5433, a throw-away platform database): a
 * database at 0008; 0009 creates cms_sync_state (cli/cms-sync.ts's fingerprints); run again — twice — it changes nothing
 * (a fingerprint already written stays); a later `migrate` is a no-op; the kind CHECK and the (kind, key) key; the
 * renderer role ecms_site_ro gets nothing of it, even after a stray GRANT. Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0009_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
/** the local docker superuser (docker-compose.yml): only to create the renderer role when it is missing */
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';
const TABLE = 'cms_sync_state';

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0009_cms_sync.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0008 only (production before this migration). */
function stageBefore0009(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0009-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0009');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0009_cms_sync (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    columns: await q(`select column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = $1 order by 1`, [TABLE]),
    constraints: await q(`select conname, contype, convalidated from pg_constraint where conrelid = $1::regclass and contype in ('c', 'p', 'u', 'f') order by 1`, [TABLE]),
  });

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0009();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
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

  it('creates cms_sync_state; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = $1`, [TABLE])).toHaveLength(0);
    await migrateDb(DB, 'platform');
    const first = await schema();
    expect(first.columns.map((c) => [c['column_name'], c['data_type'], c['is_nullable']])).toEqual([
      ['hash', 'text', 'NO'], ['key', 'text', 'NO'], ['kind', 'text', 'NO'], ['row_id', 'integer', 'YES'], ['synced_at', 'timestamp with time zone', 'NO'],
    ]);
    expect(first.constraints.map((c) => [c['conname'], c['contype']])).toEqual([['cms_sync_state_kind_chk', 'c'], ['cms_sync_state_pk', 'p']]);
    await q(`insert into cms_sync_state (kind, key, row_id, hash) values ('page', 'home', 1, 'abc')`);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await q(`select kind, key, row_id, hash from cms_sync_state`)).toEqual([{ kind: 'page', key: 'home', row_id: 1, hash: 'abc' }]);
    await migrateDb(DB, 'platform'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('one fingerprint per (kind, key); only the kinds of item', async () => {
    await expect(q(`insert into cms_sync_state (kind, key, hash) values ('page', 'home', 'x')`)).rejects.toMatchObject({ code: '23505' });
    // ('media' joined the kinds in 0010_media, which migrateDb above also applied)
    await expect(q(`insert into cms_sync_state (kind, key, hash) values ('plan', 'x', 'x')`)).rejects.toMatchObject({ constraint: 'cms_sync_state_kind_chk' });
    for (const kind of ['global', 'post', 'category']) await q(`insert into cms_sync_state (kind, key, hash) values ($1, 'k', 'h')`, [kind]);
  });

  it('the renderer role gets nothing of it, even after a stray GRANT', async () => {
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
    await q(`GRANT SELECT ON ${TABLE} TO ${SITE_ROLE}`);
    await rerun();
    for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect((await q<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [SITE_ROLE, TABLE, p]))[0]!.ok, p).toBe(false);
    }
  });
});
