/**
 * Tenant migration 0020_learning_storage_full (the second Phase 10 review, F2; integration, local docker Postgres on
 * 5433, a throw-away database): a center at 0019 with videos failed in every earlier way → 0020: `storage_full` refused
 * before and accepted after, every existing lrn_media row byte-identical, an unknown failure still refused, two reruns
 * and a later migrate change nothing, the NOWAIT preamble waits for a live reader instead of queueing behind it.
 * Skipped when the database is not reachable.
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
import { LRN_MEDIA_FAILURES } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const TENANT_DB = `ecms_t_m0020_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const journal = () => JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: { tag: string; when: number }[] };
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0020_learning_storage_full.sql', import.meta.url)), 'utf8')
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

/** The tenant migrations before 0020 only (production before this release). */
async function migrateBefore0020(db: pg.Client): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0020-'));
  try {
    const src = migrationsFolder('tenant');
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const j = journal();
    j.entries = j.entries.filter((e) => e.tag < '0020');
    for (const e of j.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j));
    await migrate(drizzle({ client: db }), { migrationsFolder: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

afterAll(async () => {
  if (!up) return;
  const admin = await client(ADMIN_DB);
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(TENANT_DB)} WITH (FORCE)`);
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

describe.skipIf(!up)('tenant migration 0020_learning_storage_full (integration)', () => {
  let db: pg.Client;
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const constraint = async () => (await q<{ def: string; v: boolean }>(`select pg_get_constraintdef(oid) as def, convalidated as v from pg_constraint where conname = 'lrn_media_failure_chk'`))[0]!;
  const insertFailed = (failure: string) => db.query(`insert into lrn_media (kind, status, title, src_key, src_bytes, stored_bytes, failure) values ('video', 'failed', 'x', 'src/t1/x', 10, 10, $1)`, [failure]);
  let before: unknown[] = [];

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore0020(db);
    for (const f of LRN_MEDIA_FAILURES.filter((x) => x !== 'storage_full')) await insertFailed(f);
    await db.query(`insert into lrn_media (kind, status, title, mime, src_key, src_bytes, stored_bytes, ready_at) values ('pdf', 'ready', 'ملزمة', 'application/pdf', 'doc/t1/1/x.pdf', 1000, 1000, now())`);
    before = await q(`select * from lrn_media order by id`);
  });

  afterAll(async () => {
    await db?.end();
  });

  it('is in the journal right after 0019', () => {
    const e = journal().entries;
    const i = e.findIndex((x) => x.tag === '0020_learning_storage_full');
    expect(e[i - 1]!.tag).toBe('0019_learning_p2_p3');
    expect(e[i]!.when).toBeGreaterThan(e[i - 1]!.when);
  });

  it('before: storage_full refused; after: accepted, every existing row identical, an unknown code still refused; reruns and a later migrate change nothing', async () => {
    await expect(insertFailed('storage_full')).rejects.toMatchObject({ code: '23514' });
    await migrateDb(TENANT_DB, 'tenant');
    expect(await q(`select * from lrn_media order by id`)).toEqual(before);
    const c = await constraint();
    expect(c.v).toBe(true);
    expect(c.def).toContain(`'storage_full'`);
    await insertFailed('storage_full');
    await expect(insertFailed('quota')).rejects.toMatchObject({ code: '23514' });
    const after = await constraint();
    for (const s of MIGRATION) await db.query(s);
    for (const s of MIGRATION) await db.query(s);
    await migrateDb(TENANT_DB, 'tenant');
    expect(await constraint()).toEqual(after);
  });

  it('the NOWAIT preamble: a live reader is served meanwhile, the migration waits for it', async () => {
    const reader = await client(TENANT_DB);
    try {
      await reader.query('BEGIN');
      await reader.query('select count(*) from lrn_media');
      const run = (async () => { for (const s of MIGRATION) await db.query(s); })();
      await new Promise((r) => setTimeout(r, 300));
      // still served while the migration retries its lock
      expect((await reader.query('select count(*)::int as n from lrn_media')).rows[0].n).toBeGreaterThan(0);
      await reader.query('COMMIT');
      await run;
    } finally {
      await reader.end();
    }
  });
});
