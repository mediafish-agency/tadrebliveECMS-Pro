/**
 * Platform migration 0003_otp_sms_template (integration, local docker Postgres on 5433, a throw-away platform
 * database): a database at 0002 keeps 0002's two-SMS Arabic OTP template; 0003 moves it to the one-SMS default of
 * DEFAULT_PLATFORM_SETTINGS (version + 1, the English text and every other otp field untouched); run again — twice —
 * it changes nothing; an operator's own template is never overwritten; a later `migrate` is a no-op.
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
import { DEFAULT_PLATFORM_SETTINGS, PLATFORM_SETTINGS_SCHEMAS } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_m0003_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

/** 0002's default Arabic template (two SMS parts with a 6-digit code) */
const OLD_AR = 'رمز التحقق في ECMS Pro هو {{code}}، وهو صالح لمدة 5 دقائق. لا تشارك هذا الرمز مع أحد.';
const NEW_AR = DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate.ar;

/** the migrations a full `migrate` applies (this one and every later one) */
const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0003_otp_sms_template.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0002 only (production before this migration). */
function stageBefore0003(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0003-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  for (const f of ['0000_init.sql', '0001_domain_verification.sql', '0002_sales_cms.sql']) cpSync(join(src, f), join(dir, f));
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0003');
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

describe.skipIf(!up)('platform migration 0003_otp_sms_template (integration)', () => {
  let db: pg.Client;
  const otpRow = async () => (await db.query<{ value: typeof DEFAULT_PLATFORM_SETTINGS.otp; version: number }>(`select value, version from platform_settings where key = 'otp'`)).rows[0]!;
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0003();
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
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  it('the new default is one SMS part (UCS-2: ≤ 70 characters with a 6-digit code) and keeps the placeholder', () => {
    expect(NEW_AR).not.toBe(OLD_AR);
    expect(NEW_AR.replace('{{code}}', '123456').length).toBeLessThanOrEqual(70);
    expect(OLD_AR.replace('{{code}}', '123456').length).toBeGreaterThan(70);
    expect(PLATFORM_SETTINGS_SCHEMAS.otp.safeParse(DEFAULT_PLATFORM_SETTINGS.otp).success).toBe(true);
  });

  it('moves 0002\'s stored default to the new text (version + 1), nothing else; a second and third run change nothing', async () => {
    const before = await otpRow();
    expect(before.value.smsTemplate.ar).toBe(OLD_AR);
    expect(before.version).toBe(1);
    await migrateDb(DB, 'platform');
    const after = await otpRow();
    expect(after.value).toEqual({ ...before.value, smsTemplate: { ...before.value.smsTemplate, ar: NEW_AR } });
    expect(after.value).toEqual(DEFAULT_PLATFORM_SETTINGS.otp);
    expect(after.version).toBe(2);
    await rerun();
    await rerun();
    expect(await otpRow()).toEqual(after);
    await migrateDb(DB, 'platform'); // already applied: a no-op
    expect(await otpRow()).toEqual(after);
    expect((await db.query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).rows[0]).toEqual({ n: JOURNAL_ENTRIES }); // every migration once (later ones too)
  });

  it('never overwrites an operator\'s own template', async () => {
    const own = 'كود الدخول لمركزك: {{code}} (صالح 5 دقائق)';
    await db.query(`update platform_settings set value = jsonb_set(value, '{smsTemplate,ar}', to_jsonb($1::text)), version = version + 1 where key = 'otp'`, [own]);
    const before = await otpRow();
    await rerun();
    expect(await otpRow()).toEqual(before);
    expect(before.value.smsTemplate.ar).toBe(own);
  });
});
