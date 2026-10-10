/**
 * Platform migration 0004_signup_lang (integration, local docker Postgres on 5433, a throw-away platform database): a
 * database at 0003 with signups in every shape (an assisted request awaiting approval whose `assisted_signup` lead is
 * English, one whose lead is Arabic, an instant signup without a lead, a signup with only a `signup_abandoned` lead);
 * 0004 adds the nullable `signups.lang` with its CHECK and copies the language of the assisted leads only; run again —
 * twice — it changes nothing (an operator's or the API's later value is never overwritten); a later `migrate` is a
 * no-op; the column takes 'ar' / 'en' / NULL and refuses anything else. Skipped when the database is not reachable.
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
const DB = `ecms_platform_m0004_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

/** the migrations a full `migrate` applies (this one and every later one) */
const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0004_signup_lang.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0003 only (production before this migration). */
function stageBefore0004(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0004-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  for (const f of ['0000_init.sql', '0001_domain_verification.sql', '0002_sales_cms.sql', '0003_otp_sms_template.sql']) cpSync(join(src, f), join(dir, f));
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0004');
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

describe.skipIf(!up)('platform migration 0004_signup_lang (integration)', () => {
  let db: pg.Client;
  const ids: Record<'assistedEn' | 'assistedAr' | 'instant' | 'abandoned', number> = { assistedEn: 0, assistedAr: 0, instant: 0, abandoned: 0 };
  const langs = async () => {
    const r = await db.query<{ id: number; lang: string | null }>('select id, lang from signups order by id');
    return Object.fromEntries(r.rows.map((x) => [x.id, x.lang]));
  };
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0004();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // the signups production may hold when 0004 runs (the 0003 schema: no lang column yet)
    const signup = async (status: string, phone: string) =>
      (await db.query<{ id: number }>(`insert into signups (status, phone_e164, owner_name) values ($1, $2, 'مالك') returning id`, [status, phone])).rows[0]!.id;
    const lead = async (kind: string, lang: string, signupId: number) =>
      (await db.query<{ id: number }>(`insert into leads (kind, name, phone_e164, lang, signup_id) values ($1, 'مالك', '+201000000000', $2, $3) returning id`, [kind, lang, signupId])).rows[0]!.id;
    ids.assistedEn = await signup('awaiting_approval', '+201000000001');
    ids.assistedAr = await signup('awaiting_approval', '+201000000002');
    ids.instant = await signup('done', '+201000000003');
    ids.abandoned = await signup('expired', '+201000000004');
    for (const [id, lang, kind] of [[ids.assistedEn, 'en', 'assisted_signup'], [ids.assistedAr, 'ar', 'assisted_signup'], [ids.abandoned, 'en', 'signup_abandoned']] as const) {
      await db.query('update signups set lead_id = $1 where id = $2', [await lead(kind, lang, id), id]);
    }
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  it('adds a nullable signups.lang; copies the language of the assisted requests\' leads only; reruns change nothing', async () => {
    const before = await db.query(`select 1 from information_schema.columns where table_name = 'signups' and column_name = 'lang'`);
    expect(before.rowCount).toBe(0);
    await migrateDb(DB, 'platform');
    const col = await db.query<{ is_nullable: string; data_type: string; column_default: string | null }>(
      `select is_nullable, data_type, column_default from information_schema.columns where table_name = 'signups' and column_name = 'lang'`);
    expect(col.rows[0]).toEqual({ is_nullable: 'YES', data_type: 'text', column_default: null });
    const after = await langs();
    // the abandoned signup's lead is not the visitor's choice (written 'ar' by the sweep before 0004): left unknown
    expect(after).toEqual({ [ids.assistedEn]: 'en', [ids.assistedAr]: 'ar', [ids.instant]: null, [ids.abandoned]: null });
    await rerun();
    await rerun();
    expect(await langs()).toEqual(after);
    await migrateDb(DB, 'platform'); // already applied: a no-op
    expect(await langs()).toEqual(after);
    expect((await db.query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).rows[0]).toEqual({ n: JOURNAL_ENTRIES }); // every migration once (later ones too)
    const chk = await db.query<{ convalidated: boolean }>(`select convalidated from pg_constraint where conname = 'signups_lang_chk'`);
    expect(chk.rows).toEqual([{ convalidated: true }]);
  });

  it('a value set later (the API, or a changed lead) is never overwritten by a rerun', async () => {
    await db.query(`update signups set lang = 'ar' where id = $1`, [ids.assistedEn]);
    await db.query(`update leads set lang = 'en' where signup_id = $1`, [ids.assistedAr]);
    await rerun();
    expect(await langs()).toMatchObject({ [ids.assistedEn]: 'ar', [ids.assistedAr]: 'ar' });
  });

  it('the CHECK takes ar / en / NULL and refuses anything else', async () => {
    await db.query(`update signups set lang = 'en' where id = $1`, [ids.instant]);
    await db.query(`update signups set lang = null where id = $1`, [ids.instant]);
    await expect(db.query(`update signups set lang = 'fr' where id = $1`, [ids.instant])).rejects.toMatchObject({ code: '23514', constraint: 'signups_lang_chk' });
  });
});
