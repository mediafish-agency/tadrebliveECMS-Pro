/**
 * Tenant migration 0015_whatsapp + platform migration 0008_whatsapp (integration, local docker Postgres on 5433,
 * throw-away databases). Tenant: a center at 0014 with its seeded system roles, a student and a wa.me reminder; 0015
 * creates the nine tables, reminder_log.wa_message_id and students_whatsapp_idx, the settings singleton OFF; run again —
 * twice — it changes nothing (a settings row the API already wrote stays); a later `migrate` is a no-op. Then the grants
 * (admin: whatsapp:manage + chat:read + chat:reply; secretary: chat:read + chat:reply; nothing else touched), every check,
 * the uniques, the cascades from a conversation, reminder_log's SET NULL, and the NOWAIT preamble. Platform: a platform
 * at 0007 with a center and an OTP challenge; 0008 creates wa_routes and otp_challenges.route (`central` for the existing
 * row), the checks, the hook-key / tenant uniques, phone_number_id unique among ACTIVE routes only, the cascade from the
 * tenant, reruns no-op. Skipped when the database is not reachable.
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
import { SEEDED_ROLES, WA_LIMITS } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_m0015_${SUFFIX}`;
const PLATFORM_DB = `ecms_platform_m0008_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = ['wa_conversations', 'wa_media', 'wa_messages', 'wa_optouts', 'wa_otp_sends', 'wa_outbox', 'wa_settings', 'wa_templates', 'wa_webhook_events'];

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0015_whatsapp.sql');
const PLATFORM_MIGRATION = statements('platform/0008_whatsapp.sql');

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

describe.skipIf(!up)('tenant migration 0015_whatsapp (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async (c: pg.Client = db) => {
    for (const s of TENANT_MIGRATION) await c.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) or (table_name = 'reminder_log' and column_name = 'wa_message_id') order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated from pg_constraint where conrelid::regclass::text = any($1) or conname like 'reminder_log_wa%' order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) or indexname in ('students_whatsapp_idx', 'reminder_log_wa_message_idx') order by 1, 2`, [TABLES]),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let student = 0;
  let before: Record<string, string[]> = {};

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0015');
    // what a live center holds when 0015 runs: its seeded system roles (as SEEDED_ROLES had them before Phase 5), a
    // custom role, a student and a wa.me reminder
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !p.startsWith('chat:') && !p.startsWith('whatsapp:'));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant')]);
    before = await roles();
    student = (await q<{ id: number }>(`insert into students (code, name_ar, guardian_phone, whatsapp) values ('ST00001', 'يوسف أحمد', $1, $1) returning id`, [PHONE]))[0]!.id;
    await q(`insert into reminder_log (kind, student_id, phone, message) values ('absence', $1, $2, 'نص')`, [student, PHONE]);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
  });

  it('creates the nine tables, the column, the indexes and the settings singleton (OFF); reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.indexes.map((i) => i['indexname'])).toEqual(expect.arrayContaining(['students_whatsapp_idx', 'reminder_log_wa_message_idx', 'wa_conversations_phone_e164_unique', 'wa_messages_wamid_unique', 'wa_outbox_idemKey_unique', 'wa_webhook_events_bodySha256_unique']));
    const [s] = await q(`select * from wa_settings`);
    expect(s).toMatchObject({
      id: 1, enabled: false, token_enc: null, phone_number_id: null, otp_enabled: false, auto_absence: false, auto_absence_delay_min: WA_LIMITS.autoDelayMin.absence,
      auto_results: false, auto_results_delay_min: WA_LIMITS.autoDelayMin.results, auto_exams: false, auto_to_students: false, chat_enabled: false,
      read_receipts: false, daily_cap: WA_LIMITS.dailyCapDefault, notice_version: null, paused_reason: null,
    });
    // the existing reminder keeps its row, with no message
    expect(await q(`select channel, wa_message_id from reminder_log`)).toEqual([{ channel: 'wa_link', wa_message_id: null }]);
    // a settings row the API already changed survives a rerun
    await q(`update wa_settings set notice_version = 1, token_enc = 'v1.x', phone_number_id = '1234567890', enabled = true, daily_cap = 20, chat_enabled = true`);
    const granted = await roles();
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await q(`select enabled, daily_cap, chat_enabled, notice_version from wa_settings`)).toEqual([{ enabled: true, daily_cap: 20, chat_enabled: true, notice_version: 1 }]);
    expect(await roles()).toEqual(granted);
    await migrateDb(TENANT_DB, 'tenant'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: journalOf('tenant').entries.length });
    await q(`update wa_settings set enabled = false, daily_cap = 1000, chat_enabled = false, notice_version = null, token_enc = null, phone_number_id = null`);
  });

  it('grants whatsapp:manage + chat:read + chat:reply to the system admin, chat:read + chat:reply to the front desk, appended once', async () => {
    const after = await roles();
    expect(after['admin']).toEqual([...before['admin']!, 'whatsapp:manage', 'chat:read', 'chat:reply']);
    expect(after['secretary']).toEqual([...before['secretary']!, 'chat:read', 'chat:reply']);
    expect(after['owner']).toEqual(['*']);
    expect(after['teacher']).toEqual(before['teacher']);
    expect(after['accountant']).toEqual(before['accountant']);
    expect(after['reception']).toEqual(['attendance:mark']); // a center's own role
    // what new centers get from SEEDED_ROLES matches
    expect(SEEDED_ROLES.find((r) => r.key === 'admin')!.permissions).toEqual(expect.arrayContaining(['whatsapp:manage', 'chat:read', 'chat:reply']));
    expect(SEEDED_ROLES.find((r) => r.key === 'secretary')!.permissions).toEqual(expect.arrayContaining(['chat:read', 'chat:reply']));
    expect(SEEDED_ROLES.find((r) => r.key === 'teacher')!.permissions.some((p) => p.startsWith('chat:'))).toBe(false);
  });

  it('settings: one row; enabled only with the notice, a token and the phone; bounded cap and delays; known pause / quality', async () => {
    await expect(q(`insert into wa_settings (id) values (2)`)).rejects.toMatchObject({ constraint: 'wa_settings_singleton' });
    await expect(q(`update wa_settings set enabled = true`)).rejects.toMatchObject({ constraint: 'wa_settings_enabled_chk' });
    await expect(q(`update wa_settings set enabled = true, notice_version = 1, token_enc = 'v1.x'`)).rejects.toMatchObject({ constraint: 'wa_settings_enabled_chk' });
    await expect(q(`update wa_settings set enabled = true, notice_version = 1, phone_number_id = '1'`)).rejects.toMatchObject({ constraint: 'wa_settings_enabled_chk' });
    await expect(q(`update wa_settings set daily_cap = 100001`)).rejects.toMatchObject({ constraint: 'wa_settings_cap_chk' });
    await expect(q(`update wa_settings set auto_absence_delay_min = 241`)).rejects.toMatchObject({ constraint: 'wa_settings_delays_chk' });
    await expect(q(`update wa_settings set paused_reason = 'whatever'`)).rejects.toMatchObject({ constraint: 'wa_settings_paused_chk' });
    await expect(q(`update wa_settings set quality = 'BLUE'`)).rejects.toMatchObject({ constraint: 'wa_settings_quality_chk' });
    await q(`update wa_settings set paused_reason = 'token_invalid', paused_at = now(), quality = 'GREEN', daily_cap = 0`);
    await q(`update wa_settings set paused_reason = null, paused_at = null, quality = null, daily_cap = 1000`);
  });

  it('templates: known kinds / languages / statuses / categories, one row per (name, language)', async () => {
    await q(`insert into wa_templates (kind, language, name, set_version, category) values ('absence', 'ar', 'ecms_absence_v1', 1, 'UTILITY'), ('otp', 'en', 'ecms_otp_v1', 1, 'AUTHENTICATION')`);
    await expect(q(`insert into wa_templates (kind, language, name, set_version, category) values ('absence', 'ar', 'ecms_absence_v1', 1, 'UTILITY')`)).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into wa_templates (kind, language, name, set_version, category) values ('promo', 'ar', 'x', 1, 'UTILITY')`)).rejects.toMatchObject({ constraint: 'wa_templates_kind_chk' });
    await expect(q(`insert into wa_templates (kind, language, name, set_version, category) values ('due', 'fr', 'x', 1, 'UTILITY')`)).rejects.toMatchObject({ constraint: 'wa_templates_language_chk' });
    await expect(q(`update wa_templates set status = 'APPROVED'`)).rejects.toMatchObject({ constraint: 'wa_templates_status_chk' });
    await expect(q(`update wa_templates set category_changed_to = 'PROMO'`)).rejects.toMatchObject({ constraint: 'wa_templates_category_chk' });
    await q(`update wa_templates set status = 'approved', category_changed_to = 'MARKETING' where kind = 'absence'`);
    expect(await q(`select status, params from wa_templates where kind = 'otp'`)).toEqual([{ status: 'draft', params: [] }]);
  });

  it('conversations, messages, media, outbox, events, OTP sends, opt-outs: checks, uniques, cascades and reminder_log SET NULL', async () => {
    await expect(q(`insert into wa_conversations (phone_e164) values ('01012345678')`)).rejects.toMatchObject({ constraint: 'wa_conversations_phone_chk' });
    const [c] = await q<{ id: number }>(`insert into wa_conversations (phone_e164, profile_name) values ($1, 'أحمد') returning id`, [PHONE]);
    await q(`insert into wa_conversations (phone_e164) values ('+966501234567')`); // a guardian abroad
    await expect(q(`insert into wa_conversations (phone_e164) values ($1)`, [PHONE])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`update wa_conversations set unread = -1`)).rejects.toMatchObject({ constraint: 'wa_conversations_unread_chk' });
    await expect(q(`update wa_conversations set status = 'archived'`)).rejects.toMatchObject({ constraint: 'wa_conversations_status_chk' });
    const [m] = await q<{ id: number }>(`insert into wa_media (conversation_id, direction, meta_media_id) values ($1, 'in', '987') returning id`, [c!.id]);
    await expect(q(`update wa_media set status = 'ok'`)).rejects.toMatchObject({ constraint: 'wa_media_status_chk' });
    const msg = async (extra: string, values: string) => q<{ id: number }>(`insert into wa_messages (conversation_id, direction, kind, source${extra}) values ($1, ${values}) returning id`, [c!.id]);
    const [inbound] = await msg(', wamid, media_id, status', `'in', 'image', 'inbound', 'wamid.A', ${m!.id}, 'received'`);
    const [out] = await msg(', client_key, student_id', `'out', 'template', 'reminder', 'ck-1', ${student}`);
    await expect(msg(', wamid', `'in', 'text', 'inbound', 'wamid.A'`)).rejects.toMatchObject({ code: '23505' });
    await expect(msg(', client_key', `'out', 'text', 'chat', 'ck-1'`)).rejects.toMatchObject({ code: '23505' });
    await expect(msg('', `'up', 'text', 'chat'`)).rejects.toMatchObject({ constraint: 'wa_messages_direction_chk' });
    await expect(msg('', `'out', 'poll', 'chat'`)).rejects.toMatchObject({ constraint: 'wa_messages_kind_chk' });
    await expect(msg('', `'out', 'text', 'marketing'`)).rejects.toMatchObject({ constraint: 'wa_messages_source_chk' });
    await expect(q(`update wa_messages set status = 'seen' where id = $1`, [out!.id])).rejects.toMatchObject({ constraint: 'wa_messages_status_chk' });
    await q(`update reminder_log set channel = 'wa_api', wa_message_id = $1`, [out!.id]);
    await q(`insert into wa_outbox (idem_key, kind, source, phone_e164, conversation_id, message_id, payload) values ('r:1', 'absence', 'reminder', $1, $2, $3, '{}')`, [PHONE, c!.id, out!.id]);
    await q(`insert into wa_outbox (idem_key, kind, source, phone_e164, payload) values ('auto:absence:1:2', 'absence', 'auto', $1, '{}') on conflict (idem_key) do nothing`, [PHONE]);
    expect((await q(`insert into wa_outbox (idem_key, kind, source, phone_e164, payload) values ('auto:absence:1:2', 'absence', 'auto', $1, '{}') on conflict (idem_key) do nothing returning id`, [PHONE]))).toHaveLength(0);
    await expect(q(`update wa_outbox set status = 'done'`)).rejects.toMatchObject({ constraint: 'wa_outbox_status_chk' });
    await q(`insert into wa_webhook_events (body_sha256, payload) values ('h1', '{}')`);
    await expect(q(`insert into wa_webhook_events (body_sha256, payload) values ('h1', '{}')`)).rejects.toMatchObject({ code: '23505' });
    await q(`insert into wa_otp_sends (idem_key, language) values ('otp:x:1', 'ar')`);
    await expect(q(`insert into wa_otp_sends (idem_key, language) values ('otp:x:1', 'ar')`)).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into wa_otp_sends (idem_key, language, status) values ('otp:x:2', 'ar', 'sent')`)).rejects.toMatchObject({ constraint: 'wa_otp_sends_status_chk' });
    expect(await q(`select column_name from information_schema.columns where table_name = 'wa_otp_sends' and (column_name ~ 'phone' or column_name in ('code', 'code_hmac'))`)).toEqual([]);
    await q(`insert into wa_optouts (phone_e164, source) values ($1, 'keyword')`, [PHONE]);
    await expect(q(`insert into wa_optouts (phone_e164, source) values ('+201112345678', 'api')`)).rejects.toMatchObject({ constraint: 'wa_optouts_source_chk' });

    // a deleted conversation takes its messages, media and outbox rows; the reminder keeps its row without the message
    await q(`delete from wa_conversations where id = $1`, [c!.id]);
    expect(await q(`select 1 from wa_messages where conversation_id = $1 union all select 1 from wa_media where conversation_id = $1 union all select 1 from wa_outbox where conversation_id = $1`, [c!.id])).toHaveLength(0);
    expect(await q(`select channel, wa_message_id from reminder_log`)).toEqual([{ channel: 'wa_api', wa_message_id: null }]);
    expect(inbound!.id).toBeGreaterThan(0);
    // the opt-out and the auto row are not about one conversation: they stay
    expect(await q(`select idem_key from wa_outbox`)).toEqual([{ idem_key: 'auto:absence:1:2' }]);
    expect(await q(`select source from wa_optouts`)).toEqual([{ source: 'keyword' }]);
  });

  it('the NOWAIT preamble waits for a writer holding reminder_log instead of queueing behind it; a reader of students is never blocked', async () => {
    const other = await client(TENANT_DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE reminder_log SET message = message`); // ROW EXCLUSIVE until commit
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
        await reader.query('select count(*) from students');
        await reader.query('select count(*) from reminder_log'); // the migration holds nothing while it waits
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

describe.skipIf(!up)('platform migration 0008_whatsapp (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of PLATFORM_MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = 'wa_routes' or (table_name = 'otp_challenges' and column_name = 'route') order by 1, 2`),
    constraints: await q(`select conrelid::regclass::text as t, conname from pg_constraint where conrelid::regclass::text = 'wa_routes' or conname = 'otp_challenges_route_chk' order by 1, 2`),
    indexes: await q(`select indexname, indexdef from pg_indexes where tablename = 'wa_routes' order by 1`),
  });
  let t1 = 0;
  let t2 = 0;

  beforeAll(async () => {
    db = await client(PLATFORM_DB);
    await migrateBefore(db, 'platform', '0008');
    const tenant = async (slug: string) => (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name) values ($1, 'مركز', $2) returning id`, [slug, `ecms_t_${slug}`]))[0]!.id;
    t1 = await tenant(`wa1${SUFFIX}`);
    t2 = await tenant(`wa2${SUFFIX}`);
    await q(`insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at) values ('portal_login', $1, 'ph', 'ch', now() + interval '5 minutes')`, [t1]);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(PLATFORM_DB);
  });

  it('creates wa_routes and otp_challenges.route (`central` for every existing code); reruns and a later migrate change nothing', async () => {
    await migrateDb(PLATFORM_DB, 'platform');
    expect(await q(`select route from otp_challenges`)).toEqual([{ route: 'central' }]);
    const first = await schema();
    expect(first.indexes.map((i) => i['indexname'])).toEqual(['wa_routes_hookKey_unique', 'wa_routes_phone_active_uq', 'wa_routes_pkey', 'wa_routes_tenantId_unique', 'wa_routes_waba_idx']);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    await migrateDb(PLATFORM_DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: journalOf('platform').entries.length });
  });

  it('checks, the uniques (tenant, hook key; phone among ACTIVE routes only) and the cascade from the tenant', async () => {
    await expect(q(`insert into otp_challenges (purpose, phone_hash, code_hmac, expires_at, route) values ('signup', 'p', 'c', now(), 'odoo')`)).rejects.toMatchObject({ constraint: 'otp_challenges_route_chk' });
    await q(`insert into otp_challenges (purpose, phone_hash, code_hmac, expires_at, route) values ('portal_login', 'p', 'c', now(), 'center')`);
    const route = (tenantId: number, key: string, phone: string | null, status = 'active') =>
      q(`insert into wa_routes (tenant_id, hook_key, verify_token, phone_number_id, status) values ($1, $2, 'vt', $3, $4)`, [tenantId, key, phone, status]);
    await route(t1, 'k1', '111');
    await expect(route(t1, 'k9', '999')).rejects.toMatchObject({ code: '23505' }); // one route per center
    await expect(route(t2, 'k1', '222')).rejects.toMatchObject({ code: '23505' }); // hook key
    await expect(route(t2, 'k2', '111')).rejects.toMatchObject({ code: '23505' }); // the phone of an active route
    await q(`update wa_routes set status = 'disabled' where tenant_id = $1`, [t1]);
    await route(t2, 'k2', '111'); // a disabled route frees its number
    await expect(q(`update wa_routes set mode = 'manual'`)).rejects.toMatchObject({ constraint: 'wa_routes_mode_chk' });
    await expect(q(`update wa_routes set status = 'paused'`)).rejects.toMatchObject({ constraint: 'wa_routes_status_chk' });
    expect(await q(`select mode, forged_count, verified_at from wa_routes where tenant_id = $1`, [t2])).toEqual([{ mode: 'byo', forged_count: 0, verified_at: null }]);
    await q(`delete from tenants where id = $1`, [t1]);
    expect(await q(`select tenant_id from wa_routes order by 1`)).toEqual([{ tenant_id: t2 }]);
  });
});
