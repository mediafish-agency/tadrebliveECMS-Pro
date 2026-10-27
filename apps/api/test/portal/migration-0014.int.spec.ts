/**
 * Tenant migration 0014_portal (integration, local docker Postgres on 5433, a throw-away center database): a center at
 * 0013 with its seeded system roles and a student; 0014 creates the eight portal tables and the settings singleton (the
 * portal OFF, money hidden, SMS off, active students only, every section on); run again — twice — it changes nothing (a
 * settings row the API already wrote stays); a later `migrate` is a no-op. Then the grants of the existing system roles
 * (admin: portal:manage + portal:access; secretary: portal:access; a center's own roles and the other system roles
 * untouched), the checks (phones, statuses, the cap, the singleton, `enabled` only with the processor notice, link
 * expiry, attempt kinds), the cascades from students and identities, and the NOWAIT preamble (it waits for a writer
 * holding students instead of queueing behind it, never blocking a reader). Skipped when the database is not reachable.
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
import { DEFAULT_PORTAL_SETTINGS, SEEDED_ROLES } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_t_m0014_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = [
  'portal_access_log', 'portal_auth_attempts', 'portal_blocks', 'portal_contacts', 'portal_identities', 'portal_login_links', 'portal_sessions', 'portal_settings',
];

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0014_portal.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding 0000–0013 only (production before this migration). */
function stageBefore0014(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0014-'));
  const src = migrationsFolder('tenant');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0014');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;
const PHONE = '+201012345678';

describe.skipIf(!up)('tenant migration 0014_portal (integration)', () => {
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
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let student = 0;
  let before: Record<string, string[]> = {};

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0014();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // what a live center holds when 0014 runs: its seeded system roles (as SEEDED_ROLES had them before Phase 4), a
    // custom role, and a student
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !p.startsWith('portal:'));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant')]);
    before = await roles();
    student = (await q<{ id: number }>(`insert into students (code, name_ar, guardian_phone) values ('ST00001', 'يوسف أحمد', $1) returning id`, [PHONE]))[0]!.id;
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

  it('creates the eight tables and the settings singleton (the portal OFF); reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    const [s] = await q(`select * from portal_settings`);
    expect(s).toMatchObject({
      // the sections as 0014 wrote the row (0022 adds «كتبي» to the column default only: a missing `books` reads as on)
      id: 1, enabled: false, allow_guardians: true, allow_students: false, allowed_statuses: ['active'],
      sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true },
      show_money: false, sms_fallback: false, daily_otp_cap: DEFAULT_PORTAL_SETTINGS.dailyOtpCap, processor_notice_version: null,
    });
    // a settings row the API already changed survives a rerun
    await q(`update portal_settings set processor_notice_version = 1, enabled = true, show_money = true, daily_otp_cap = 20`);
    const granted = await roles();
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await q(`select enabled, show_money, daily_otp_cap, processor_notice_version from portal_settings`))
      .toEqual([{ enabled: true, show_money: true, daily_otp_cap: 20, processor_notice_version: 1 }]);
    expect(await roles()).toEqual(granted);
    await migrateDb(DB, 'tenant'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
    await q(`update portal_settings set enabled = false, show_money = false, daily_otp_cap = 50, processor_notice_version = null`);
  });

  it('grants portal:manage + portal:access to the system admin, portal:access to the front desk, appended once', async () => {
    const after = await roles();
    expect(after['admin']).toEqual([...before['admin']!, 'portal:manage', 'portal:access']);
    expect(after['secretary']).toEqual([...before['secretary']!, 'portal:access']);
    expect(after['owner']).toEqual(['*']);
    expect(after['teacher']).toEqual(before['teacher']);
    expect(after['accountant']).toEqual(before['accountant']);
    expect(after['reception']).toEqual(['attendance:mark']); // a center's own role
    // what new centers get from SEEDED_ROLES matches
    expect(SEEDED_ROLES.find((r) => r.key === 'admin')!.permissions).toEqual(expect.arrayContaining(['portal:manage', 'portal:access']));
    expect(SEEDED_ROLES.find((r) => r.key === 'secretary')!.permissions).toContain('portal:access');
    expect(SEEDED_ROLES.find((r) => r.key === 'secretary')!.permissions).not.toContain('portal:manage');
  });

  it('settings: one row, known statuses, a bounded cap, and never enabled without the processor notice', async () => {
    await expect(q(`insert into portal_settings (id) values (2)`)).rejects.toMatchObject({ constraint: 'portal_settings_singleton' });
    await expect(q(`update portal_settings set enabled = true`)).rejects.toMatchObject({ constraint: 'portal_settings_notice_chk' });
    await expect(q(`update portal_settings set allowed_statuses = '{}'`)).rejects.toMatchObject({ constraint: 'portal_settings_statuses_chk' });
    await expect(q(`update portal_settings set allowed_statuses = '{active,archived}'`)).rejects.toMatchObject({ constraint: 'portal_settings_statuses_chk' });
    await expect(q(`update portal_settings set daily_otp_cap = 5001`)).rejects.toMatchObject({ constraint: 'portal_settings_cap_chk' });
    await q(`update portal_settings set allowed_statuses = '{active,graduated}', daily_otp_cap = 0`);
    await q(`update portal_settings set allowed_statuses = '{active}', daily_otp_cap = 50`);
  });

  it('identities, sessions, contacts, blocks, links, the log and the attempts: checks and cascades', async () => {
    await expect(q(`insert into portal_identities (phone_e164) values ('01012345678')`)).rejects.toMatchObject({ constraint: 'portal_identities_phone_chk' });
    await expect(q(`insert into portal_identities (phone_e164) values ('+20223456789')`)).rejects.toMatchObject({ constraint: 'portal_identities_phone_chk' });
    const [ident] = await q<{ id: number }>(`insert into portal_identities (phone_e164) values ($1) returning id`, [PHONE]);
    await expect(q(`insert into portal_identities (phone_e164) values ($1)`, [PHONE])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`update portal_identities set status = 'locked'`)).rejects.toMatchObject({ constraint: 'portal_identities_status_chk' });
    await expect(q(`update portal_identities set lang = 'fr'`)).rejects.toMatchObject({ constraint: 'portal_identities_lang_chk' });
    await q(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'h1', 'f1.v0', now() + interval '60 days')`, [ident!.id]);
    await expect(q(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'h1', 'f2.v0', now())`, [ident!.id])).rejects.toMatchObject({ code: '23505' });
    await q(`insert into portal_access_log (identity_id, student_id, route_key) values ($1, $2, 'overview')`, [ident!.id, student]);

    await q(`insert into portal_contacts (student_id, phone_e164, relation) values ($1, '+201112345678', 'الأم')`, [student]);
    await expect(q(`insert into portal_contacts (student_id, phone_e164) values ($1, '+201112345678')`, [student])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into portal_contacts (student_id, phone_e164) values ($1, '0111')`, [student])).rejects.toMatchObject({ constraint: 'portal_contacts_phone_chk' });
    await expect(q(`insert into portal_contacts (student_id, phone_e164) values (999999, '+201212345678')`)).rejects.toMatchObject({ code: '23503' });
    await q(`insert into portal_blocks (phone_e164, student_id, reason) values ($1, $2, 'طلب ولي الأمر')`, [PHONE, student]);
    await expect(q(`insert into portal_blocks (phone_e164, student_id) values ($1, $2)`, [PHONE, student])).rejects.toMatchObject({ code: '23505' });

    await q(`insert into portal_login_links (token_hash, phone_e164, student_id, expires_at) values ('lh1', $1, $2, now() + interval '24 hours')`, [PHONE, student]);
    await expect(q(`insert into portal_login_links (token_hash, phone_e164, expires_at) values ('lh2', $1, now() - interval '1 hour')`, [PHONE]))
      .rejects.toMatchObject({ constraint: 'portal_login_links_expiry_chk' });
    await q(`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success) values ('otp_verify', 'ph', 'ih', false)`);
    await expect(q(`insert into portal_auth_attempts (kind, success) values ('password', false)`)).rejects.toMatchObject({ constraint: 'portal_auth_attempts_kind_chk' });

    // a deleted student takes its contacts and blocks; links and the log keep their plain ids
    await q(`delete from students where id = $1`, [student]);
    expect(await q(`select 1 from portal_contacts union all select 1 from portal_blocks`)).toHaveLength(0);
    expect(await q(`select student_id from portal_login_links`)).toEqual([{ student_id: student }]);
    // a deleted identity takes its sessions and its log
    await q(`delete from portal_identities where id = $1`, [ident!.id]);
    expect(await q(`select 1 from portal_sessions union all select 1 from portal_access_log`)).toHaveLength(0);
    student = (await q<{ id: number }>(`insert into students (code, name_ar, guardian_phone) values ('ST00002', 'مريم أحمد', $1) returning id`, [PHONE]))[0]!.id;
  });

  it('the NOWAIT preamble waits for a writer holding students instead of queueing behind it', async () => {
    const other = await client(DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE students SET notes = notes`); // ROW EXCLUSIVE until commit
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
      // meanwhile a reader is never blocked by the waiting migration
      const reader = await client(DB);
      try {
        await reader.query('SET statement_timeout = 2000');
        await reader.query('select count(*) from students');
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
