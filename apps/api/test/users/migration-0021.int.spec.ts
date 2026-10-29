/**
 * Tenant migration 0021_user_avatars («الصورة الشخصية»; integration, local docker Postgres on 5433, a throw-away
 * database): a center at 0020 with users → 0021: three new columns, null on every existing row (each row otherwise
 * byte-identical); users_avatar_path_chk takes only `/files/t<id>/u/<aa>/<hex64>-256.webp`; users_avatar_consent_chk
 * refuses a consent without a photo; two reruns and a later migrate change nothing; the NOWAIT preamble waits for a live
 * reader instead of queueing behind it. Skipped when the database is not reachable.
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
const TENANT_DB = `ecms_t_m0021_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const journal = () => JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: { tag: string; when: number }[] };
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0021_user_avatars.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const HEX = 'ab'.repeat(32);
const PATH = `/files/t7/u/ab/${HEX}-256.webp`;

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

/** The tenant migrations before 0021 only (production before this release). */
async function migrateBefore0021(db: pg.Client): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0021-'));
  try {
    const src = migrationsFolder('tenant');
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const j = journal();
    j.entries = j.entries.filter((e) => e.tag < '0021');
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

describe.skipIf(!up)('tenant migration 0021_user_avatars (integration)', () => {
  let db: pg.Client;
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const constraints = async () => q<{ name: string; def: string; v: boolean }>(
    `select conname as name, pg_get_constraintdef(oid) as def, convalidated as v from pg_constraint where conrelid = 'users'::regclass and conname like 'users_avatar_%' order by conname`);
  const setPath = (id: number, path: string | null) => db.query(`update users set avatar_path = $2 where id = $1`, [id, path]);
  let before: Record<string, unknown>[] = [];
  let ids: number[] = [];

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore0021(db);
    await db.query(`insert into users (name, login, password_hash, is_owner) values ('مالك المركز', 'owner', 'x', true), ('هالة سمير', 'hala', 'x', false), ('Mona Adel', 'mona', 'x', false)`);
    before = await q(`select * from users order by id`);
    ids = before.map((r) => Number(r['id']));
  });

  afterAll(async () => {
    await db?.end();
  });

  it('is in the journal right after 0020 (later migrations follow it: 0022_inventory, 0023_user_tours)', () => {
    const e = journal().entries;
    const i = e.findIndex((x) => x.tag === '0021_user_avatars');
    expect(e[i - 1]!.tag).toBe('0020_learning_storage_full');
    expect(e[i]!.when).toBeGreaterThan(e[i - 1]!.when);
    for (const later of e.slice(i + 1)) expect(later.when, later.tag).toBeGreaterThan(e[i]!.when);
  });

  it('adds the columns (null on every row, the rest identical) and the two checks; reruns and a later migrate change nothing', async () => {
    await expect(setPath(ids[0]!, PATH)).rejects.toMatchObject({ code: '42703' });
    await migrateDb(TENANT_DB, 'tenant');
    const after = await q(`select * from users order by id`);
    expect(after.map(({ avatar_path, avatar_portal_consent_at, avatar_portal_consent_by, ...rest }) => {
      expect([avatar_path, avatar_portal_consent_at, avatar_portal_consent_by]).toEqual([null, null, null]);
      return rest;
    })).toEqual(before);
    const c = await constraints();
    expect(c.map((x) => [x.name, x.v])).toEqual([['users_avatar_consent_chk', true], ['users_avatar_path_chk', true]]);
    for (const s of MIGRATION) await db.query(s);
    for (const s of MIGRATION) await db.query(s);
    await migrateDb(TENANT_DB, 'tenant');
    expect(await constraints()).toEqual(c);
    expect(await q(`select * from users order by id`)).toEqual(after);
  });

  it('users_avatar_path_chk: an avatar\'s 256 px path only; users_avatar_consent_chk: no consent without a photo', async () => {
    const [a, b] = ids as [number, number];
    await setPath(a, PATH);
    await setPath(a, `/files/t1234567890/u/00/${'0f'.repeat(32)}-256.webp`);
    for (const bad of [
      `/files/t7/u/ab/${HEX}-64.webp`, `/files/t7/ab/${HEX}-256.webp`, `/files/t0/u/ab/${HEX}-256.webp`, `/files/t7/u/AB/${HEX}-256.webp`,
      `/files/t7/u/ab/${HEX}-256.png`, `/files/t7/u/../${HEX}-256.webp`, `files/t7/u/ab/${HEX}-256.webp`, `/files/t7/u/ab/${HEX}-256.webp?x`,
      `https://cdn.example/files/t7/u/ab/${HEX}-256.webp`, '',
    ]) await expect(setPath(b, bad), bad).rejects.toMatchObject({ code: '23514', constraint: 'users_avatar_path_chk' });
    await expect(db.query(`update users set avatar_portal_consent_at = now(), avatar_portal_consent_by = $1 where id = $2`, [a, b]))
      .rejects.toMatchObject({ code: '23514', constraint: 'users_avatar_consent_chk' });
    await db.query(`update users set avatar_portal_consent_at = now(), avatar_portal_consent_by = $1 where id = $1`, [a]);
    // the photo goes: so must the consent (one UPDATE clears both)
    await expect(setPath(a, null)).rejects.toMatchObject({ code: '23514', constraint: 'users_avatar_consent_chk' });
    await db.query(`update users set avatar_path = null, avatar_portal_consent_at = null, avatar_portal_consent_by = null where id = $1`, [a]);
  });

  it('the NOWAIT preamble: a live reader is served meanwhile, the migration waits for it', async () => {
    const reader = await client(TENANT_DB);
    try {
      await reader.query('BEGIN');
      await reader.query('select count(*) from users');
      const run = (async () => { for (const s of MIGRATION) await db.query(s); })();
      await new Promise((r) => setTimeout(r, 300));
      // still served while the migration retries its lock
      expect((await reader.query('select count(*)::int as n from users')).rows[0].n).toBe(3);
      await reader.query('COMMIT');
      await run;
    } finally {
      await reader.end();
    }
  });
});
