/**
 * Platform migration 0010_media (integration, local docker Postgres on 5433, a throw-away platform database;
 * docs/PHASE7-PLAN.md §C.1): a database at 0009 with an image and a fingerprint; 0010 adds cms_media.kind (the existing
 * image is 'image'), duration_ms and poster_media_id, widens the mime / source / cms_sync_state checks and adds the
 * coherence checks — every constraint validated; run again (twice) it changes nothing; a later `migrate` is a no-op.
 * What the checks allow and refuse; the previous release's insert (no kind) still works; the poster's foreign key is
 * ON DELETE SET NULL. Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0010_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0010_media.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0009 only (production before this migration). */
function stageBefore0010(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0010-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0010');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;
const sha = (c: string) => c.repeat(64);
const L = `'{"ar":"","en":""}'::jsonb`;

describe.skipIf(!up)('platform migration 0010_media (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    columns: await q(`select column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = 'cms_media' order by 1`),
    constraints: await q(`select conrelid::regclass::text as tbl, conname, contype, convalidated, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid in ('cms_media'::regclass, 'cms_sync_state'::regclass) order by 1, 2`),
  });
  /** insert a cms_media row; `cols` overrides the defaults */
  const media = (cols: Record<string, string>) => {
    const all: Record<string, string> = { sha256: `'${sha('0')}'`, mime: `'image/png'`, width: '10', height: '10', bytes: '1', alt: L, ...cols };
    return q(`insert into cms_media (${Object.keys(all).join(', ')}) values (${Object.values(all).join(', ')}) returning id`);
  };

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0010();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // production's state before the release: images and fingerprints only
    await media({ sha256: `'${sha('a')}'`, source: `'youtube_poster'`, mime: `'image/jpeg'` });
    await q(`insert into cms_sync_state (kind, key, row_id, hash) values ('page', 'home', 1, 'abc')`);
  }, 60_000);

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

  it('adds the columns and checks (all validated) and keeps the rows; reruns and a later migrate change nothing', async () => {
    await migrateDb(DB, 'platform');
    const first = await schema();
    const cols = first.columns.map((c) => [c['column_name'], c['data_type'], c['is_nullable']]);
    expect(cols).toEqual(expect.arrayContaining([['kind', 'text', 'NO'], ['duration_ms', 'integer', 'YES'], ['poster_media_id', 'integer', 'YES']]));
    const names = first.constraints.map((c) => `${c['tbl']}.${c['conname']}`);
    for (const n of ['cms_media.cms_media_kind_chk', 'cms_media.cms_media_kind_mime_chk', 'cms_media.cms_media_video_chk', 'cms_media.cms_media_mime_chk',
      'cms_media.cms_media_source_chk', 'cms_media.cms_media_poster_media_id_cms_media_id_fk', 'cms_sync_state.cms_sync_state_kind_chk']) expect(names).toContain(n);
    expect(first.constraints.filter((c) => c['convalidated'] !== true)).toEqual([]);
    expect(await q(`select kind, duration_ms, poster_media_id, source from cms_media`)).toEqual([{ kind: 'image', duration_ms: null, poster_media_id: null, source: 'youtube_poster' }]);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await q(`select kind, key, row_id, hash from cms_sync_state`)).toEqual([{ kind: 'page', key: 'home', row_id: 1, hash: 'abc' }]);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('allows a video with its duration and poster, `cms_sync` items and `media` fingerprints', async () => {
    const [poster] = await media({ sha256: `'${sha('b')}'`, source: `'cms_sync'` });
    const [video] = await media({ sha256: `'${sha('c')}'`, mime: `'video/mp4'`, kind: `'video'`, duration_ms: '6000', poster_media_id: String(poster!['id']) });
    expect(video).toBeTruthy();
    await q(`insert into cms_sync_state (kind, key, row_id, hash) values ('media', 'feat.attendance.sheet', $1, 'h')`, [poster!['id']]);
    // the previous release's insert (no kind, an image): still accepted
    await media({ sha256: `'${sha('d')}'` });
    // deleting the poster row (never done by the app: it soft-deletes) clears the video's reference
    await q(`delete from cms_media where id = $1`, [poster!['id']]);
    expect(await q(`select poster_media_id from cms_media where id = $1`, [video!['id']])).toEqual([{ poster_media_id: null }]);
  });

  it('refuses what is incoherent: kind vs mime, a video without its duration, a poster on an image or on itself, unknown values', async () => {
    let n = 0;
    const bad = async (cols: Record<string, string>, ...constraints: string[]) => {
      const e = await media({ sha256: `'bad-${++n}'`, ...cols }).then(() => null, (err: { constraint?: string }) => err);
      expect(constraints, JSON.stringify(cols)).toContain(e?.constraint);
    };
    await bad({ mime: `'video/mp4'` }, 'cms_media_kind_mime_chk');
    await bad({ kind: `'video'` }, 'cms_media_kind_mime_chk');
    await bad({ mime: `'video/mp4'`, kind: `'video'` }, 'cms_media_video_chk');
    await bad({ mime: `'video/mp4'`, kind: `'video'`, duration_ms: '0' }, 'cms_media_video_chk');
    await bad({ duration_ms: '5000' }, 'cms_media_video_chk');
    const [img] = await q(`select id from cms_media where kind = 'image' limit 1`);
    await bad({ poster_media_id: String(img!['id']) }, 'cms_media_video_chk');
    await bad({ mime: `'video/webm'`, kind: `'video'`, duration_ms: '5' }, 'cms_media_mime_chk');
    await bad({ kind: `'audio'`, mime: `'audio/mp4'` }, 'cms_media_kind_chk', 'cms_media_mime_chk');
    await bad({ source: `'import'` }, 'cms_media_source_chk');
    const [v] = await media({ sha256: `'${sha('e')}'`, mime: `'video/mp4'`, kind: `'video'`, duration_ms: '5' });
    await expect(q(`update cms_media set poster_media_id = id where id = $1`, [v!['id']])).rejects.toMatchObject({ constraint: 'cms_media_video_chk' });
    await expect(q(`insert into cms_sync_state (kind, key, hash) values ('plan', 'x', 'x')`)).rejects.toMatchObject({ constraint: 'cms_sync_state_kind_chk' });
  });
});
