/**
 * Platform migration 0011_tracking (Phase 7, P7-B; integration, local docker Postgres on 5433, a throw-away platform
 * database `ecms_platform_p7b_m0011_…`): a database before 0011 with a lead, a signup and the Phase 6 secrets; 0011 adds
 * leads.event_id (unique) / utm_first, signups.utm_first / ad_ctx, widens the platform_secrets key check with
 * `tiktok.events_token` and creates ecms_utm_channel(jsonb) — whose answers equal @ecms/shared utmChannel() over the same
 * corpus. Run again — twice — it changes nothing; a later `migrate` is a no-op; the existing rows keep their data (expand
 * only); the renderer role ecms_site_ro reads none of it. Skipped when the database is not reachable.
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
import { UTM_CHANNEL_SOURCES, utmChannel, type SaasUtm } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_p7b_m0011_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0011_tracking.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding every migration before 0011 (production before this one; 0010 when it is merged). */
function stageBefore0011(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0011-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0011');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

/** Every utm shape the channel rules distinguish (click ids, each source, case and spaces, other tags, nothing). */
const CORPUS: (SaasUtm | Record<string, unknown> | null)[] = [
  null, {}, { source: '' }, { source: '   ' }, { gclid: 'Cj0' }, { gbraid: 'x' }, { wbraid: 'x' }, { fbclid: 'IwAR' }, { ttclid: 'E.C.P' },
  { gclid: 'x', fbclid: 'y' }, { fbclid: 'y', ttclid: 'z' }, { gclid: ' ', source: 'tiktok' },
  ...Object.values(UTM_CHANNEL_SOURCES).flat().flatMap((s) => [{ source: s }, { source: ` ${s.toUpperCase()} ` }]),
  { source: 'newsletter' }, { medium: 'email' }, { campaign: 'p7' }, { term: 'k' }, { content: 'c' }, { source: 'FaceBook', medium: 'paid_social' },
];

describe.skipIf(!up)('platform migration 0011_tracking (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const columns = (table: string) => q(`select column_name, data_type, is_nullable from information_schema.columns where table_name = $1 order by 1`, [table]);
  const keyCheck = async () => (await q<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'platform_secrets_key_chk'`))[0]?.def ?? '';

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0011();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // what a Phase 6 database holds
    await q(`insert into leads (kind, name, phone_e164, utm) values ('demo', 'قديم', '+201000000001', '{"source":"google"}')`);
    await q(`insert into signups (phone_e164, consents, utm, cid) values ('+201000000002', '{}', '{"fbclid":"x"}', 'cid12345678')`);
    await q(`insert into platform_secrets (key, sealed) values ('meta.capi_token', 'v1.sealed')`);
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

  it('adds the columns, the unique index, the TikTok secret key and the channel function; reruns and a later migrate change nothing', async () => {
    expect(await keyCheck()).not.toContain('tiktok');
    await migrateDb(DB, 'platform');
    const leadCols = await columns('leads');
    const signupCols = await columns('signups');
    expect(leadCols.filter((c) => ['event_id', 'utm_first'].includes(String(c['column_name'])))).toEqual([
      { column_name: 'event_id', data_type: 'text', is_nullable: 'YES' }, { column_name: 'utm_first', data_type: 'jsonb', is_nullable: 'YES' },
    ]);
    expect(signupCols.filter((c) => ['ad_ctx', 'utm_first'].includes(String(c['column_name'])))).toEqual([
      { column_name: 'ad_ctx', data_type: 'jsonb', is_nullable: 'YES' }, { column_name: 'utm_first', data_type: 'jsonb', is_nullable: 'YES' },
    ]);
    expect(await keyCheck()).toContain('tiktok.events_token');
    const first = { leadCols, signupCols, check: await keyCheck(), idx: await q(`select indexdef from pg_indexes where indexname = 'leads_event_id_uq'`) };
    expect(first.idx[0]!['indexdef']).toMatch(/UNIQUE INDEX leads_event_id_uq ON public\.leads USING btree \(event_id\)/);
    await rerun();
    await rerun();
    expect({ leadCols: await columns('leads'), signupCols: await columns('signups'), check: await keyCheck(), idx: await q(`select indexdef from pg_indexes where indexname = 'leads_event_id_uq'`) }).toEqual(first);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('expand only: the Phase 6 rows keep their data; the new key, unique event ids', async () => {
    // (0021 gives the signup its own lead)
    expect(await q(`select name, utm, event_id, utm_first from leads where name = 'قديم'`)).toEqual([{ name: 'قديم', utm: { source: 'google' }, event_id: null, utm_first: null }]);
    expect(await q(`select cid, ad_ctx from signups`)).toEqual([{ cid: 'cid12345678', ad_ctx: null }]);
    await q(`insert into platform_secrets (key, sealed) values ('tiktok.events_token', 'v1.sealed')`);
    await expect(q(`insert into platform_secrets (key, sealed) values ('tiktok.other', 'x')`)).rejects.toMatchObject({ constraint: 'platform_secrets_key_chk' });
    await q(`insert into leads (kind, name, phone_e164, event_id) values ('demo', 'أ', '+201000000003', 'ld.AAAAAAAAAAAAAAAAAAAAAA')`);
    await expect(q(`insert into leads (kind, name, phone_e164, event_id) values ('demo', 'ب', '+201000000004', 'ld.AAAAAAAAAAAAAAAAAAAAAA')`)).rejects.toMatchObject({ code: '23505' });
    // many leads without an id (every older row)
    await q(`insert into leads (kind, name, phone_e164) values ('contact', 'ج', '+201000000005'), ('contact', 'د', '+201000000006')`);
  });

  it('ecms_utm_channel equals @ecms/shared utmChannel over the corpus (and is immutable: usable in an index)', async () => {
    for (const u of CORPUS) {
      const [r] = await q<{ ch: string }>(`select ecms_utm_channel($1::jsonb) as ch`, [u === null ? null : JSON.stringify(u)]);
      expect(r!.ch, JSON.stringify(u)).toBe(utmChannel(u as SaasUtm | null));
    }
    expect((await q<{ ch: string }>(`select ecms_utm_channel('null'::jsonb) as ch`))[0]!.ch).toBe('direct');
    expect((await q<{ ch: string }>(`select ecms_utm_channel('[1]'::jsonb) as ch`))[0]!.ch).toBe('direct');
    expect((await q<{ v: string }>(`select provolatile as v from pg_proc where proname = 'ecms_utm_channel'`))[0]!.v).toBe('i');
  });

  it('the renderer role reads none of the new columns', async () => {
    const su = await client(DB, superConn).catch(() => null);
    if (!su) return;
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
    await rerun();
    for (const [table, column] of [['leads', 'event_id'], ['leads', 'utm_first'], ['signups', 'utm_first'], ['signups', 'ad_ctx']] as const) {
      expect((await q<{ ok: boolean }>(`select has_column_privilege($1, $2, $3, 'SELECT') as ok`, [SITE_ROLE, table, column]))[0]!.ok, `${table}.${column}`).toBe(false);
    }
    expect((await q<{ ok: boolean }>(`select has_table_privilege($1, 'platform_secrets', 'SELECT') as ok`, [SITE_ROLE]))[0]!.ok).toBe(false);
  });
});
