/**
 * Tenant migration 0018_mobile_apps + platform migration 0016_mobile_apps (Phase 8, p8-0; integration, local docker
 * Postgres on 5433, throw-away databases; docs/CONTRACTS.md «Phase 8 — step 0»).
 * Tenant: a center at 0017 with a staff user and two web sessions, a phone portal identity with a session and sign-in
 * attempts; 0018 creates staff_devices, portal_devices, device_pairings, push_outbox and portal_notifications and the
 * three columns — every existing row keeps its data and reads `client = 'web'`, `push_prefs = {}`, `device_hash` null;
 * run again — twice — it changes nothing; a later `migrate` is a no-op. Then every check, unique and cascade, and the
 * NOWAIT preamble (a writer on users: the migration waits; readers of user_sessions / portal_identities never block).
 * Platform: a platform at 0015 with a center, a challenge and a secret; 0016 adds otp_challenges.device_hash, widens the
 * purpose and secret-key checks, creates app_directory (cascade, PK); reruns no-op; ecms_site_ro reads neither.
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
import { DEVICE_REVOKE_REASONS, PORTAL_PUSH_KIND_LIST } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_m0018_${SUFFIX}`;
const PLATFORM_DB = `ecms_platform_m0016_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = ['device_pairings', 'portal_devices', 'portal_notifications', 'push_outbox', 'staff_devices'];
const ALTERED = ['portal_auth_attempts', 'portal_identities', 'user_sessions'];

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0018_mobile_apps.sql');
const PLATFORM_MIGRATION = statements('platform/0016_mobile_apps.sql');

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  for (const db of [TENANT_DB, PLATFORM_DB]) await c.query(`CREATE DATABASE ${c.escapeIdentifier(db)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding the migrations before `tag` only (production before this release). */
function stageBefore(kind: DbKind, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `ecms-m${tag}-`));
  const src = migrationsFolder(kind);
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = journalOf(kind);
  journal.entries = journal.entries.filter((e) => e.tag < tag);
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

async function migrateBefore(db: pg.Client, kind: DbKind, tag: string): Promise<void> {
  const staged = stageBefore(kind, tag);
  try {
    await migrate(drizzle({ client: db }), { migrationsFolder: staged });
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

async function drop(name: string): Promise<void> {
  const admin = await client(ADMIN_DB);
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(name)} WITH (FORCE)`);
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  } finally {
    await admin.end();
  }
}

type Row = Record<string, unknown>;
const PHONE = '+201012345678';
const FUTURE = `now() + interval '180 days'`;

describe.skipIf(!up)('tenant migration 0018_mobile_apps (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async (c: pg.Client = db) => {
    for (const s of TENANT_MIGRATION) await c.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_schema = 'public' and table_name = any($1) order by 1, 2`, [[...TABLES, ...ALTERED]]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text = any($1) order by 1, 2`, [[...TABLES, ...ALTERED]]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = any($1) order by 1, 2`, [[...TABLES, ...ALTERED]]),
  });
  const ids = { user: 0, other: 0, kioskUser: 0, identity: 0, student: 0 };
  const staffDevice = async (o: { user?: number; hash?: string; family?: string; token?: string | null; mode?: string } = {}) =>
    (await one<{ id: number; public_id: string }>(`insert into staff_devices (user_id, family_id, device_hash, mode, platform, app_version, push_token, hard_expires_at)
      values ($1, $2, $3, $4, 'android', '1.0.0', $5, ${FUTURE}) returning id, public_id`,
    [o.user ?? ids.user, o.family ?? `fam-${Math.random()}`, o.hash ?? `h-${Math.random()}`, o.mode ?? 'staff', o.token ?? null]));

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0018');
    const user = async (login: string) => (await one<{ id: number }>(`insert into users (name, login, password_hash) values ($1, $1, 'x') returning id`, [login])).id;
    ids.user = await user('admin');
    ids.other = await user('secretary');
    ids.kioskUser = await user('kiosk');
    await q(`insert into user_sessions (user_id, token_hash, family_id, expires_at, user_agent, ip) values
      ($1, 'h1', 'fam-web-1.v0', now() + interval '30 days', 'Mozilla/5.0', '127.0.0.1'), ($1, 'h2', 'fam-web-1.v0', now() + interval '30 days', null, null)`, [ids.user]);
    ids.identity = (await one<{ id: number }>(`insert into portal_identities (phone_e164, lang) values ($1, 'ar') returning id`, [PHONE])).id;
    await q(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'p1', 'pfam-1.v0', now() + interval '60 days')`, [ids.identity]);
    await q(`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success) values ('otp_verify', 'ph', 'ih', false), ('link', null, 'ih', true)`);
    const grade = (await one<{ id: number }>(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 33) returning id`)).id;
    ids.student = (await one<{ id: number }>(`insert into students (code, name_ar, guardian_phone, grade_id) values ('ST00001', 'طالب', $1, $2) returning id`, [PHONE, grade])).id;
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
  }, 60_000);

  it('creates the five tables and the three columns; existing rows read web / {} / null; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    const sessionsBefore = await q(`select id, user_id, token_hash, family_id, expires_at, revoked_at, user_agent, ip, created_at from user_sessions order by id`);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.indexes.map((i) => i['indexname'])).toEqual(expect.arrayContaining([
      'staff_devices_user_device_live_uq', 'staff_devices_push_token_uq', 'portal_devices_identity_device_live_uq', 'portal_devices_push_token_uq',
      'push_outbox_due_idx', 'push_outbox_terminal_idx', 'portal_notifications_identity_idx', 'portal_notifications_dedupe_uq', 'portal_auth_attempts_device_idx',
    ]));
    // expand only: the existing rows are unchanged, the new columns read their defaults
    expect(await q(`select id, user_id, token_hash, family_id, expires_at, revoked_at, user_agent, ip, created_at from user_sessions order by id`)).toEqual(sessionsBefore);
    expect(await q(`select client from user_sessions`)).toEqual([{ client: 'web' }, { client: 'web' }]);
    expect(await one(`select push_prefs, phone_e164, kind from portal_identities where id = $1`, [ids.identity])).toEqual({ push_prefs: {}, phone_e164: PHONE, kind: 'phone' });
    expect(await q(`select device_hash from portal_auth_attempts`)).toEqual([{ device_hash: null }, { device_hash: null }]);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    await migrateDb(TENANT_DB, 'tenant');
    expect((await one(`select count(*)::int as n from drizzle.__drizzle_migrations`))['n']).toBe(journalOf('tenant').entries.length);
  });

  it('staff_devices: the checks, one live row per (user, device), one live row per push token, unique family and public id', async () => {
    const d = await staffDevice({ hash: 'dev-a', family: 'fam-app-1.v0', token: 'tok-1' });
    expect(d.public_id).toMatch(/^[0-9a-f-]{36}$/);
    // one live row per (user, device) — a revoked one does not count
    await expect(staffDevice({ hash: 'dev-a' })).rejects.toMatchObject({ code: '23505', constraint: 'staff_devices_user_device_live_uq' });
    await expect(staffDevice({ user: ids.other, hash: 'dev-a', family: 'fam-app-1.v0' })).rejects.toMatchObject({ code: '23505' });
    await expect(staffDevice({ hash: 'dev-b', token: 'tok-1' })).rejects.toMatchObject({ code: '23505', constraint: 'staff_devices_push_token_uq' });
    await q(`update staff_devices set revoked_at = now(), revoke_reason = 'replaced', push_token = null where id = $1`, [d.id]);
    const again = await staffDevice({ hash: 'dev-a', token: 'tok-1' });
    expect(again.id).not.toBe(d.id);
    // the checks
    const bad = (sql: string) => expect(db.query(sql)).rejects.toMatchObject({ code: '23514' });
    await bad(`update staff_devices set mode = 'tablet' where id = ${again.id}`);
    await bad(`update staff_devices set platform = 'web' where id = ${again.id}`);
    await bad(`update staff_devices set app_version = '1.0' where id = ${again.id}`);
    await bad(`update staff_devices set label = repeat('x', 61) where id = ${again.id}`);
    await bad(`update staff_devices set push_lang = 'fr' where id = ${again.id}`);
    await bad(`update staff_devices set revoked_at = now() where id = ${again.id}`); // a revoke needs its reason
    await bad(`update staff_devices set revoke_reason = 'logout' where id = ${again.id}`); // a reason needs the revoke
    await bad(`update staff_devices set revoked_at = now(), revoke_reason = 'stolen' where id = ${again.id}`);
    for (const reason of DEVICE_REVOKE_REASONS) {
      await q(`update staff_devices set revoked_at = now(), revoke_reason = $2 where id = $1`, [again.id, reason]);
    }
    expect(await one(`select mode, push_enabled, push_lang from staff_devices where id = $1`, [again.id])).toEqual({ mode: 'staff', push_enabled: true, push_lang: 'ar' });
  });

  it('device_pairings: one code hash, expiry after creation; a user\'s deletion takes its devices and pairings; the paired device SET NULL', async () => {
    const tablet = await staffDevice({ user: ids.kioskUser, hash: 'tab-1', mode: 'kiosk' });
    const pairing = (await one<{ id: number }>(`insert into device_pairings (user_id, code_hash, created_by, expires_at, used_at, device_id)
      values ($1, 'code-1', $2, now() + interval '10 minutes', now(), $3) returning id`, [ids.kioskUser, ids.user, tablet.id])).id;
    await expect(db.query(`insert into device_pairings (user_id, code_hash, expires_at) values ($1, 'code-1', now() + interval '10 minutes')`, [ids.kioskUser]))
      .rejects.toMatchObject({ code: '23505' });
    await expect(db.query(`insert into device_pairings (user_id, code_hash, expires_at, created_at) values ($1, 'code-2', now(), now())`, [ids.kioskUser]))
      .rejects.toMatchObject({ code: '23514' });
    await q(`delete from staff_devices where id = $1`, [tablet.id]);
    expect(await one(`select device_id from device_pairings where id = $1`, [pairing])).toEqual({ device_id: null });
    // the creator's deletion keeps the pairing (SET NULL); the kiosk user's deletion takes it and its devices
    const creator = (await one<{ id: number }>(`insert into users (name, login, password_hash) values ('c', 'creator', 'x') returning id`)).id;
    await q(`update device_pairings set created_by = $1 where id = $2`, [creator, pairing]);
    await q(`delete from users where id = $1`, [creator]);
    expect(await one(`select created_by from device_pairings where id = $1`, [pairing])).toEqual({ created_by: null });
    await staffDevice({ user: ids.kioskUser, hash: 'tab-2', mode: 'kiosk' });
    await q(`delete from users where id = $1`, [ids.kioskUser]);
    expect(await q(`select id from device_pairings where user_id = $1`, [ids.kioskUser])).toEqual([]);
    expect(await q(`select id from staff_devices where user_id = $1`, [ids.kioskUser])).toEqual([]);
  });

  it('portal_devices and portal_notifications: checks, dedupe per identity, the cascades from the identity and the student', async () => {
    await q(`insert into portal_devices (identity_id, family_id, device_hash, platform, app_version, hard_expires_at) values ($1, 'pfam-app.v0', 'pd-1', 'ios', '1.2.3', ${FUTURE})`, [ids.identity]);
    await expect(db.query(`insert into portal_devices (identity_id, family_id, device_hash, platform, app_version, hard_expires_at) values ($1, 'pfam-app2.v0', 'pd-1', 'ios', '1.2.3', ${FUTURE})`, [ids.identity]))
      .rejects.toMatchObject({ code: '23505', constraint: 'portal_devices_identity_device_live_uq' });
    for (const kind of PORTAL_PUSH_KIND_LIST) {
      await q(`insert into portal_notifications (identity_id, student_id, kind, params, dedupe_key) values ($1, $2, $3, '{"sessionId": 5, "date": "2026-10-21"}', $3 || ':5')`, [ids.identity, ids.student, kind]);
    }
    await expect(db.query(`insert into portal_notifications (identity_id, student_id, kind) values ($1, $2, 'payment.collected')`, [ids.identity, ids.student]))
      .rejects.toMatchObject({ code: '23514', constraint: 'portal_notifications_kind_chk' });
    await expect(db.query(`insert into portal_notifications (identity_id, student_id, kind, params) values ($1, $2, 'attendance.absent', jsonb_build_object('x', repeat('y', 1100)))`, [ids.identity, ids.student]))
      .rejects.toMatchObject({ code: '23514', constraint: 'portal_notifications_params_chk' });
    await expect(db.query(`insert into portal_notifications (identity_id, student_id, kind, dedupe_key) values ($1, $2, 'attendance.absent', 'attendance.absent:5')`, [ids.identity, ids.student]))
      .rejects.toMatchObject({ code: '23505', constraint: 'portal_notifications_dedupe_uq' });
    // a student's deletion takes its notifications; the identity's deletion takes its devices and the rest
    const other = (await one<{ id: number }>(`insert into students (code, name_ar, guardian_phone) values ('ST00002', 'طالب آخر', $1) returning id`, [PHONE])).id;
    await q(`insert into portal_notifications (identity_id, student_id, kind) values ($1, $2, 'session.moved')`, [ids.identity, other]);
    await q(`delete from students where id = $1`, [other]);
    expect((await one(`select count(*)::int as n from portal_notifications`))['n']).toBe(PORTAL_PUSH_KIND_LIST.length);
    await q(`delete from portal_identities where id = $1`, [ids.identity]);
    expect((await one(`select (select count(*) from portal_notifications)::int + (select count(*) from portal_devices)::int as n`))['n']).toBe(0);
  });

  it('push_outbox and user_sessions.client: the checks and the dedupe key', async () => {
    const row = (o: Record<string, unknown> = {}) => db.query(`insert into push_outbox (target, device_id, kind, data, dedupe_key, ttl_sec, status) values ($1, 1, 'chat.inbound', $2, $3, $4, $5)`,
      [o['target'] ?? 'staff', o['data'] ?? { k: 'chat.inbound', r: 'chat' }, o['dedupe'] ?? null, o['ttl'] ?? 3600, o['status'] ?? 'queued']);
    await row({ dedupe: 'n:1:1' });
    await expect(row({ dedupe: 'n:1:1' })).rejects.toMatchObject({ code: '23505' });
    await expect(row({ target: 'web' })).rejects.toMatchObject({ code: '23514', constraint: 'push_outbox_target_chk' });
    await expect(row({ status: 'in_doubt' })).rejects.toMatchObject({ code: '23514', constraint: 'push_outbox_status_chk' });
    await expect(row({ ttl: 30 })).rejects.toMatchObject({ code: '23514', constraint: 'push_outbox_ttl_chk' });
    await expect(row({ data: { x: 'y'.repeat(2100) } })).rejects.toMatchObject({ code: '23514', constraint: 'push_outbox_data_chk' });
    await expect(db.query(`update user_sessions set client = 'tablet'`)).rejects.toMatchObject({ code: '23514', constraint: 'user_sessions_client_chk' });
    await q(`insert into user_sessions (user_id, token_hash, family_id, expires_at, client) values ($1, 'h-app', 'fam-app-9.v0', now() + interval '30 days', 'app')`, [ids.user]);
  });

  it('the NOWAIT preamble waits for a writer holding users instead of queueing behind it; readers are never blocked', async () => {
    const other = await client(TENANT_DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE users SET name = name`); // ROW EXCLUSIVE until commit
      const started = Date.now();
      const run = (async () => {
        const c = await client(TENANT_DB);
        try {
          await rerun(c);
        } finally {
          await c.end();
        }
      })();
      await new Promise((r) => setTimeout(r, 400));
      const reader = await client(TENANT_DB);
      try {
        await reader.query('SET statement_timeout = 2000');
        await reader.query('select count(*) from user_sessions'); // the migration holds nothing while it waits
        await reader.query('select count(*) from portal_identities');
        await reader.query('select count(*) from users');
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

describe.skipIf(!up)('platform migration 0016_mobile_apps (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const shape = async () => ({
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text in ('otp_challenges', 'platform_secrets', 'app_directory') order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where tablename in ('otp_challenges', 'app_directory') order by 1, 2`),
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_name in ('otp_challenges', 'app_directory') order by 1, 2`),
  });
  const rerun = async () => {
    for (const s of PLATFORM_MIGRATION) await db.query(s);
  };
  let tenantId = 0;

  beforeAll(async () => {
    db = await client(PLATFORM_DB);
    await migrateBefore(db, 'platform', '0016');
    tenantId = ((await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status) values ('m16', 'مركز', 'ecms_t_m16', 'active') returning id`))[0]!).id;
    await q(`insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count) values ('find_center', null, 'ph', 'hm', now() + interval '5 minutes', 1)`);
    await q(`insert into platform_secrets (key, sealed) values ('odoo.secret', 'v1.x')`);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(PLATFORM_DB);
  }, 60_000);

  it('before 0016 the new purpose and secret key are refused', async () => {
    await expect(db.query(`insert into otp_challenges (purpose, phone_hash, code_hmac, expires_at) values ('app_find_center', 'ph', 'hm', now())`))
      .rejects.toMatchObject({ constraint: 'otp_challenges_purpose_chk' });
    await expect(db.query(`insert into platform_secrets (key, sealed) values ('fcm.service_account', 'v1.y')`)).rejects.toMatchObject({ constraint: 'platform_secrets_key_chk' });
  });

  it('adds the column, widens the two checks, creates app_directory; every row keeps its data; reruns and a later migrate change nothing', async () => {
    await migrateDb(PLATFORM_DB, 'platform');
    const first = await shape();
    expect(first.cols.filter((c) => c['table_name'] === 'otp_challenges' && c['column_name'] === 'device_hash')).toEqual([
      { table_name: 'otp_challenges', column_name: 'device_hash', data_type: 'text', is_nullable: 'YES', column_default: null },
    ]);
    expect(await q(`select purpose, device_hash, send_count from otp_challenges`)).toEqual([{ purpose: 'find_center', device_hash: null, send_count: 1 }]);
    expect(await q(`select key, sealed from platform_secrets`)).toEqual([{ key: 'odoo.secret', sealed: 'v1.x' }]);
    await q(`insert into otp_challenges (purpose, phone_hash, code_hmac, expires_at, device_hash) values ('app_find_center', 'ph', 'hm', now(), 'dh')`);
    await q(`insert into platform_secrets (key, sealed) values ('fcm.service_account', 'v1.y')`);
    await expect(db.query(`insert into otp_challenges (purpose, phone_hash, code_hmac, expires_at) values ('other', 'ph', 'hm', now())`)).rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`insert into platform_secrets (key, sealed) values ('fcm.other', 'v1.z')`)).rejects.toMatchObject({ code: '23514' });
    await rerun();
    await rerun();
    expect(await shape()).toEqual(first);
    await migrateDb(PLATFORM_DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: journalOf('platform').entries.length });
  });

  it('app_directory: one row per (phone hash, center, kind), its kinds, deleted with the center; the renderer role reads nothing', async () => {
    await q(`insert into app_directory (phone_hash, tenant_id, kind) values ('ph', $1, 'owner'), ('ph', $1, 'guardian')`, [tenantId]);
    await expect(db.query(`insert into app_directory (phone_hash, tenant_id, kind) values ('ph', $1, 'owner')`, [tenantId])).rejects.toMatchObject({ code: '23505' });
    await expect(db.query(`insert into app_directory (phone_hash, tenant_id, kind) values ('ph', $1, 'teacher')`, [tenantId])).rejects.toMatchObject({ code: '23514' });
    const site = await q<{ has: boolean }>(`select exists (select 1 from pg_roles where rolname = 'ecms_site_ro') as has`);
    if (site[0]!.has) {
      expect(await q(`select has_table_privilege('ecms_site_ro', 'app_directory', 'SELECT') as a, has_table_privilege('ecms_site_ro', 'otp_challenges', 'SELECT') as o`))
        .toEqual([{ a: false, o: false }]);
    }
    await q(`delete from tenants where id = $1`, [tenantId]);
    expect(await q(`select * from app_directory`)).toEqual([]);
  });
});
