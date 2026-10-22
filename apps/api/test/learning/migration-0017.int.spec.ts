/**
 * Tenant migration 0017_learning + platform migration 0015_learning (integration, local docker Postgres on 5433,
 * throw-away databases; docs/CONTRACTS.md «Phase 9 — step 0»).
 * Tenant: a center at 0016 with its seeded system roles as they were before Phase 9, a custom role, master data, a
 * student enrolled in a group with a settled monthly installment, and a PHONE portal identity; 0017 creates the 22
 * `lrn_*` tables, the portal identity's code kind, the access functions and the immutability triggers, the settings
 * singleton OFF; run again — twice — it changes nothing (a settings row the API already wrote stays); a later `migrate`
 * is a no-op. Then the grants (admin +3, teacher +2, assistant +1, nothing else), every check, the cascades, the
 * immutability, the portal identity's kinds, ecms_course_access over each rule kind (and its window, status and
 * publication rules) with ecms_course_learners as its set-based mirror, and the NOWAIT preamble.
 * Platform: a platform at 0014 with a center; 0015 creates learning_jobs and learning_usage_daily (one live job per
 * media), reruns no-op, the cascade from the tenant. Skipped when the database is not reachable.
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
import { LEARNING_PERM_LIST, SEEDED_ROLES } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_m0017_${SUFFIX}`;
const PLATFORM_DB = `ecms_platform_m0015_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = [
  'lrn_access_rules', 'lrn_attempt_answers', 'lrn_attempts', 'lrn_banks', 'lrn_courses', 'lrn_devices', 'lrn_exam_links', 'lrn_grants', 'lrn_item_stats',
  'lrn_lessons', 'lrn_media', 'lrn_play_sessions', 'lrn_progress', 'lrn_question_versions', 'lrn_questions', 'lrn_quiz_items', 'lrn_quiz_publications',
  'lrn_quizzes', 'lrn_security_events', 'lrn_settings', 'lrn_student_pins', 'lrn_units',
];

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0017_learning.sql');
const PLATFORM_MIGRATION = statements('platform/0015_learning.sql');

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

describe.skipIf(!up)('tenant migration 0017_learning (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async (c: pg.Client = db) => {
    for (const s of TENANT_MIGRATION) await c.query(s);
  };
  const schema = async () => ({
    tables: await q(`select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1) order by 1`, [TABLES]),
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) or table_name in ('portal_identities', 'portal_auth_attempts') order by 1, 2`, [TABLES]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text = any($1) or conrelid::regclass::text in ('portal_identities', 'portal_auth_attempts') order by 1, 2`, [TABLES]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) or tablename = 'portal_identities' order by 1, 2`, [TABLES]),
    functions: await q(`select proname, pg_get_functiondef(oid) as def from pg_proc where proname in ('ecms_course_access', 'ecms_course_learners', 'ecms_lrn_immutable') order by 1`),
    triggers: await q(`select tgname, tgrelid::regclass::text as t from pg_trigger where tgname like 'lrn_%' order by 1`),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  let before: Record<string, string[]> = {};
  const ids = { student: 0, other: 0, withdrawn: 0, group: 0, otherGroup: 0, teacher: 0, subject: 0, grade: 0, grade2: 0, identity: 0 };

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0017');
    // the system roles as SEEDED_ROLES had them before Phase 9, a custom role
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !(LEARNING_PERM_LIST as readonly string[]).includes(p));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('accountant', 'المحاسب', $4, true), ('assistant', 'المساعد', $5, true),
      ('reception', 'الاستقبال', '{attendance:mark}', false)`,
    [seed('admin'), seed('secretary'), seed('teacher'), seed('accountant'), seed('assistant')]);
    before = await roles();
    ids.grade = (await one<{ id: number }>(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 33) returning id`)).id;
    ids.grade2 = (await one<{ id: number }>(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('secondary', 2, 'الصف الثاني الثانوي', 'الثاني الثانوي', 32) returning id`)).id;
    ids.subject = (await one<{ id: number }>(`insert into subjects (name_ar) values ('الفيزياء') returning id`)).id;
    ids.teacher = (await one<{ id: number }>(`insert into teachers (name_ar) values ('أحمد سمير') returning id`)).id;
    const plan = (await one<{ id: number }>(`insert into payment_plans (name_ar, type, amount) values ('اشتراك شهري', 'monthly', 300) returning id`)).id;
    const group = async (code: string) => (await one<{ id: number }>(`insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id)
      values ($1, $1, $2, $3, $4, '2026-09-01', $5) returning id`, [code, ids.subject, ids.teacher, ids.grade, plan])).id;
    ids.group = await group('G0001');
    ids.otherGroup = await group('G0002');
    const student = async (code: string, status = 'active', grade = ids.grade) => (await one<{ id: number }>(`insert into students (code, name_ar, guardian_phone, grade_id, status)
      values ($1, 'طالب', $2, $3, $4) returning id`, [code, PHONE, grade, status])).id;
    ids.student = await student('ST00001');
    ids.other = await student('ST00002', 'active', ids.grade2);
    ids.withdrawn = await student('ST00003', 'withdrawn');
    for (const s of [ids.student, ids.withdrawn]) await q(`insert into enrollments (student_id, group_id, start_date) values ($1, $2, '2026-09-01')`, [s, ids.group]);
    // a settled October (paid in full) and an unsettled November for the student
    await q(`insert into installments (student_id, group_id, kind, period_month, due_date, amount, paid_amount, state) values
      ($1, $2, 'monthly', '2026-10-01', '2026-10-05', 300, 300, 'paid'), ($1, $2, 'monthly', '2026-11-01', '2026-11-05', 300, 100, 'open')`, [ids.student, ids.group]);
    ids.identity = (await one<{ id: number }>(`insert into portal_identities (phone_e164) values ($1) returning id`, [PHONE])).id;
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
  });

  it('creates the 22 tables, the functions, the triggers and the settings singleton (OFF); reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(TENANT_DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.functions.map((f) => f['proname'])).toEqual(['ecms_course_access', 'ecms_course_learners', 'ecms_lrn_immutable']);
    // migrateDb applies the LATER migrations too (Phase 9b's 0019 adds lrn_dv_immutable; migration-0019.int.spec.ts)
    expect(first.triggers).toEqual([{ tgname: 'lrn_dv_immutable', t: 'lrn_diagram_versions' }, { tgname: 'lrn_qp_immutable', t: 'lrn_quiz_publications' }, { tgname: 'lrn_qv_immutable', t: 'lrn_question_versions' }]);
    expect(first.indexes.map((i) => i['indexname'])).toEqual(expect.arrayContaining([
      'lrn_questions_search_trgm_idx', 'lrn_attempts_open_uq', 'lrn_media_image_sha_uq', 'portal_identities_code_student_uq', 'lrn_courses_slug_unique',
    ]));
    expect(await one(`select * from lrn_settings`)).toMatchObject({
      id: 1, enabled: false, student_sign_in: 'phone_code', guardians_can_study: false, allowed_statuses: ['active'], device_limit: 2, concurrent_streams: 1,
      keep_source_days: 30, native_hls: true, results_to_exams: true, completion_pct: 90, processor_notice_version: null,
      watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 },
    });
    // the existing phone identity reads as a phone, learning notice unanswered
    expect(await one(`select kind, phone_e164, student_id, learning_notice_version from portal_identities where id = $1`, [ids.identity]))
      .toEqual({ kind: 'phone', phone_e164: PHONE, student_id: null, learning_notice_version: null });
    // a settings row the API already changed survives a rerun
    await q(`update lrn_settings set processor_notice_version = 1, enabled = true, device_limit = 3`);
    const granted = await roles();
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    expect(await one(`select enabled, device_limit, processor_notice_version from lrn_settings`)).toEqual({ enabled: true, device_limit: 3, processor_notice_version: 1 });
    expect(await roles()).toEqual(granted);
    await migrateDb(TENANT_DB, 'tenant'); // already applied: a no-op
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('tenant').entries.length });
    await q(`update lrn_settings set enabled = false, device_limit = 2, processor_notice_version = null`);
  });

  it('grants learning:manage + learning:teach + quiz:grade to admin, teach + grade to teacher, grade to assistant — appended once', async () => {
    const after = await roles();
    expect(after['admin']).toEqual([...before['admin']!, 'learning:manage', 'learning:teach', 'quiz:grade']);
    expect(after['teacher']).toEqual([...before['teacher']!, 'learning:teach', 'quiz:grade']);
    expect(after['assistant']).toEqual([...before['assistant']!, 'quiz:grade']);
    for (const k of ['owner', 'secretary', 'accountant', 'reception']) expect(after[k], k).toEqual(before[k]);
    // what new centers get from SEEDED_ROLES matches
    for (const k of ['admin', 'teacher', 'assistant']) {
      expect(SEEDED_ROLES.find((r) => r.key === k)!.permissions.filter((p) => (LEARNING_PERM_LIST as readonly string[]).includes(p)), k)
        .toEqual(after[k]!.filter((p) => (LEARNING_PERM_LIST as readonly string[]).includes(p)));
    }
  });

  it('settings and the portal identity: the notice check, bounded values; phone or code identities, one code per student; code_verify attempts', async () => {
    await expect(q(`insert into lrn_settings (id) values (2)`)).rejects.toMatchObject({ constraint: 'lrn_settings_singleton' });
    await expect(q(`update lrn_settings set enabled = true`)).rejects.toMatchObject({ constraint: 'lrn_settings_notice_chk' });
    await expect(q(`update lrn_settings set student_sign_in = 'sms'`)).rejects.toMatchObject({ constraint: 'lrn_settings_sign_in_chk' });
    await expect(q(`update lrn_settings set device_limit = 6`)).rejects.toMatchObject({ constraint: 'lrn_settings_devices_chk' });
    await expect(q(`update lrn_settings set concurrent_streams = 3`)).rejects.toMatchObject({ constraint: 'lrn_settings_streams_chk' });
    await expect(q(`update lrn_settings set completion_pct = 40`)).rejects.toMatchObject({ constraint: 'lrn_settings_completion_chk' });
    await expect(q(`update lrn_settings set allowed_statuses = '{}'`)).rejects.toMatchObject({ constraint: 'lrn_settings_statuses_chk' });
    await expect(q(`update lrn_settings set allowed_statuses = '{active,archived}'`)).rejects.toMatchObject({ constraint: 'lrn_settings_statuses_chk' });
    const code = (await one<{ id: number }>(`insert into portal_identities (kind, student_id) values ('code', $1) returning id`, [ids.student])).id;
    await expect(q(`insert into portal_identities (kind, student_id) values ('code', $1)`, [ids.student])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into portal_identities (kind, student_id, phone_e164) values ('code', $1, '+201000000001')`, [ids.other])).rejects.toMatchObject({ constraint: 'portal_identities_kind_chk' });
    await expect(q(`insert into portal_identities (kind, student_id, phone_e164) values ('phone', $1, '+201000000001')`, [ids.other])).rejects.toMatchObject({ constraint: 'portal_identities_kind_chk' });
    await expect(q(`insert into portal_identities (phone_e164) values (null)`)).rejects.toMatchObject({ constraint: 'portal_identities_kind_chk' });
    await expect(q(`insert into portal_identities (phone_e164) values ('01012345678')`)).rejects.toMatchObject({ constraint: 'portal_identities_phone_chk' });
    await expect(q(`insert into portal_identities (kind) values ('pin')`)).rejects.toMatchObject({ constraint: 'portal_identities_kind_chk' });
    await q(`insert into portal_auth_attempts (kind, phone_hash, success) values ('code_verify', 'h', false)`);
    await expect(q(`insert into portal_auth_attempts (kind, success) values ('pin_verify', false)`)).rejects.toMatchObject({ constraint: 'portal_auth_attempts_kind_chk' });
    await q(`insert into lrn_student_pins (student_id, pin_hash) values ($1, 'scrypt$x')`, [ids.student]);
    await expect(q(`update lrn_student_pins set status = 'locked'`)).rejects.toMatchObject({ constraint: 'lrn_student_pins_status_chk' });
    await q(`delete from portal_identities where id = $1`, [code]);
    await q(`delete from lrn_student_pins`);
  });

  it('courses, units, lessons, media: checks and cascades; a published lesson needs its content', async () => {
    await expect(q(`insert into lrn_courses (slug, title) values ('Bad Slug', '{"ar":"x","en":""}')`)).rejects.toMatchObject({ constraint: 'lrn_courses_slug_chk' });
    await expect(q(`insert into lrn_courses (slug, title, status) values ('a', '{"ar":"x","en":""}', 'live')`)).rejects.toMatchObject({ constraint: 'lrn_courses_status_chk' });
    await expect(q(`insert into lrn_courses (slug, title, summary) values ('b', '{"ar":"x","en":""}', $1)`, [JSON.stringify({ ar: 'س'.repeat(301), en: '' })])).rejects.toMatchObject({ constraint: 'lrn_courses_texts_chk' });
    const course = (await one<{ id: number }>(`insert into lrn_courses (slug, title, teacher_id) values ('physics-sec3', '{"ar":"الفيزياء","en":""}', $1) returning id`, [ids.teacher])).id;
    await expect(q(`insert into lrn_courses (slug, title) values ('physics-sec3', '{"ar":"x","en":""}')`)).rejects.toMatchObject({ code: '23505' });
    const unit = (await one<{ id: number }>(`insert into lrn_units (course_id, title) values ($1, '{"ar":"الوحدة الأولى","en":""}') returning id`, [course])).id;
    expect(await one(`select release from lrn_units where id = $1`, [unit])).toEqual({ release: { type: 'now' } });
    const lesson = (kind: string, extra = '', values = '') => q(`insert into lrn_lessons (course_id, unit_id, kind, title${extra}) values ($1, $2, '${kind}', '{"ar":"درس","en":""}'${values}) returning id`, [course, unit]);
    const [video] = await lesson('video'); // a draft video lesson waits for its upload
    await expect(q(`update lrn_lessons set status = 'published' where id = $1`, [video!['id']])).rejects.toMatchObject({ constraint: 'lrn_lessons_published_chk' });
    await expect(lesson('youtube', ', youtube_id', `, 'short'`)).rejects.toMatchObject({ constraint: 'lrn_lessons_youtube_chk' });
    await expect(lesson('pdf', ', free_preview', ', true')).rejects.toMatchObject({ constraint: 'lrn_lessons_preview_chk' });
    await expect(lesson('text', ', max_views', ', 51')).rejects.toMatchObject({ constraint: 'lrn_lessons_views_chk' });
    await expect(lesson('live')).rejects.toMatchObject({ constraint: 'lrn_lessons_kind_chk' });
    const [yt] = await lesson('youtube', ', youtube_id, status, free_preview', `, 'dQw4w9WgXcQ', 'published', true`);
    const media = (await one<{ id: number }>(`insert into lrn_media (kind, status, title, src_bytes, reserved_bytes) values ('pdf', 'ready', 'ملخص', 1000, 0) returning id`)).id;
    await q(`update lrn_lessons set media_id = $1, status = 'published' where id = $2`, [media, video!['id']]);
    await expect(q(`delete from lrn_media where id = $1`, [media])).rejects.toMatchObject({ code: '23001' }); // RESTRICT while used
    await expect(q(`update lrn_media set stored_bytes = -1`)).rejects.toMatchObject({ constraint: 'lrn_media_bytes_chk' });
    await expect(q(`update lrn_media set failure = 'oops'`)).rejects.toMatchObject({ constraint: 'lrn_media_failure_chk' });
    await expect(q(`update lrn_media set status = 'done'`)).rejects.toMatchObject({ constraint: 'lrn_media_status_chk' });
    // content-addressed among LIVE images only: a deleted copy of the same image does not count
    await q(`insert into lrn_media (kind, status, sha256, deleted_at) values ('image', 'deleted', 'aa', now()), ('image', 'ready', 'aa', null)`);
    await expect(q(`insert into lrn_media (kind, status, sha256) values ('image', 'ready', 'aa')`)).rejects.toMatchObject({ code: '23505' });
    // progress: multirange union on conflict
    await q(`insert into lrn_progress (student_id, lesson_id, course_id, watched) values ($1, $2, $3, '{[0,30)}')`, [ids.student, yt!['id'], course]);
    await q(`insert into lrn_progress (student_id, lesson_id, course_id, watched) values ($1, $2, $3, '{[20,60),[90,100)}')
      on conflict (student_id, lesson_id) do update set watched = lrn_progress.watched + excluded.watched`, [ids.student, yt!['id'], course]);
    expect(await one(`select watched::text as w from lrn_progress`)).toEqual({ w: '{[0,60),[90,100)}' });
    await expect(q(`update lrn_progress set status = 'done'`)).rejects.toMatchObject({ constraint: 'lrn_progress_status_chk' });
    // a course's deletion takes its units, lessons, progress (the media stays)
    await q(`update lrn_lessons set media_id = null, status = 'draft' where id = $1`, [video!['id']]);
    await q(`delete from lrn_courses where id = $1`, [course]);
    expect(await q(`select 1 from lrn_units union all select 1 from lrn_lessons union all select 1 from lrn_progress`)).toHaveLength(0);
    expect(await q(`select id from lrn_media where id = $1`, [media])).toHaveLength(1);
  });

  it('access rules: per-kind columns, the paid scopes, month boundaries, dates; grants', async () => {
    const course = (await one<{ id: number }>(`insert into lrn_courses (slug, title) values ('rules', '{"ar":"x","en":""}') returning id`)).id;
    const rule = (cols: string, values: string) => q(`insert into lrn_access_rules (course_id${cols}) values ($1${values})`, [course]);
    await expect(rule(', kind', `, 'group'`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_columns_chk' });
    await expect(rule(', kind, teacher_id', `, 'group_family', ${ids.teacher}`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_columns_chk' });
    await expect(rule(', kind', `, 'grade'`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_columns_chk' });
    await expect(rule(', kind, period_month, group_id', `, 'paid_month', '2026-10-01', ${ids.group}`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_scope_chk' });
    await expect(rule(', kind, scope, group_id', `, 'paid_month', 'group', ${ids.group}`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_month_chk' });
    await expect(rule(', kind, scope, period_month, group_id', `, 'paid_month', 'group', '2026-10-15', ${ids.group}`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_month_chk' });
    await expect(rule(', kind, scope, group_id', `, 'all_students', 'group', ${ids.group}`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_scope_chk' });
    await expect(rule(', kind, scope', `, 'paid_full', 'room'`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_scope_chk' });
    await expect(rule(', kind, starts_on, ends_on', `, 'all_students', '2026-10-10', '2026-10-01'`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_dates_chk' });
    await expect(rule(', kind', `, 'everyone'`)).rejects.toMatchObject({ constraint: 'lrn_access_rules_kind_chk' });
    await rule(', kind, scope, grade_id, subject_id', `, 'paid_full', 'grade', ${ids.grade}, ${ids.subject}`);
    await expect(q(`insert into lrn_grants (student_id, course_id, reason) values ($1, $2, $3)`, [ids.student, course, 'س'.repeat(201)])).rejects.toMatchObject({ constraint: 'lrn_grants_reason_chk' });
    await q(`delete from lrn_courses where id = $1`, [course]);
    expect(await q(`select 1 from lrn_access_rules`)).toHaveLength(0);
  });

  it('ecms_course_access: each rule kind, the window, the student\'s status, published courses only; ecms_course_learners mirrors it', async () => {
    const course = async (slug: string, status = 'published') => (await one<{ id: number }>(`insert into lrn_courses (slug, title, status) values ($1, '{"ar":"x","en":""}', $2) returning id`, [slug, status])).id;
    const c = {
      all: await course('c-all'), group: await course('c-group'), family: await course('c-family'), grade: await course('c-grade'),
      month: await course('c-month'), unpaid: await course('c-unpaid'), draft: await course('c-draft', 'draft'), grant: await course('c-grant'),
      window: await course('c-window'), other: await course('c-other-group'),
    };
    const unit = (await one<{ id: number }>(`insert into lrn_units (course_id, title) values ($1, '{"ar":"x","en":""}') returning id`, [c.month])).id;
    const rule = (courseId: number, sqlCols: string, values: unknown[]) => q(`insert into lrn_access_rules (course_id, ${sqlCols}) values ($1, ${values.map((_, i) => `$${i + 2}`).join(', ')})`, [courseId, ...values]);
    await rule(c.all, 'kind', ['all_students']);
    await rule(c.group, 'kind, group_id', ['group', ids.group]);
    await rule(c.family, 'kind, teacher_id, subject_id, grade_id', ['group_family', ids.teacher, ids.subject, ids.grade]);
    await rule(c.grade, 'kind, grade_id, subject_id', ['grade', ids.grade, ids.subject]);
    await rule(c.month, 'kind, scope, group_id, period_month, unit_id', ['paid_month', 'group', ids.group, '2026-10-01', unit]);
    await rule(c.unpaid, 'kind, scope, group_id, period_month', ['paid_month', 'group', ids.group, '2026-11-01']);
    await rule(c.draft, 'kind', ['all_students']);
    await rule(c.window, 'kind, starts_on, ends_on', ['all_students', '2026-12-01', '2026-12-31']);
    await rule(c.other, 'kind, group_id', ['group', ids.otherGroup]);
    await q(`insert into lrn_grants (student_id, course_id, starts_on) values ($1, $2, '2026-10-01')`, [ids.student, c.grant]);
    await q(`insert into lrn_grants (student_id, course_id, starts_on, revoked_at) values ($1, $2, '2026-10-01', now())`, [ids.other, c.grant]);
    const on = '2026-10-21';
    const access = async (student: number, day = on) => (await q<{ course_id: number; unit_id: number | null; source: string }>(
      `select course_id, unit_id, source from ecms_course_access($1, $2::date) order by course_id, source`, [student, day]));
    expect(await access(ids.student)).toEqual([
      { course_id: c.all, unit_id: null, source: 'all_students' }, { course_id: c.group, unit_id: null, source: 'group' },
      { course_id: c.family, unit_id: null, source: 'group_family' }, { course_id: c.grade, unit_id: null, source: 'grade' },
      { course_id: c.month, unit_id: unit, source: 'paid_month' }, { course_id: c.grant, unit_id: null, source: 'grant' },
    ]);
    // the other student: another grade, no enrollment, a revoked grant → only all_students
    expect((await access(ids.other)).map((r) => r.course_id)).toEqual([c.all]);
    // a status outside allowed_statuses sees nothing at all (even all_students)
    expect(await access(ids.withdrawn)).toEqual([]);
    await q(`update lrn_settings set allowed_statuses = '{active,withdrawn}'`);
    expect((await access(ids.withdrawn)).map((r) => r.source)).toEqual(['all_students', 'group', 'group_family', 'grade']);
    await q(`update lrn_settings set allowed_statuses = '{active}'`);
    // the window: in December the window rule opens; an archived student sees nothing
    expect((await access(ids.other, '2026-12-05')).map((r) => r.course_id)).toEqual([c.all, c.window]);
    await q(`update students set active = false where id = $1`, [ids.other]);
    expect(await access(ids.other)).toEqual([]);
    await q(`update students set active = true where id = $1`, [ids.other]);
    // a payment voided → the month closes on the next call (live)
    await q(`update installments set paid_amount = 0, state = 'open' where period_month = '2026-10-01'`);
    expect((await access(ids.student)).some((r) => r.source === 'paid_month')).toBe(false);
    await q(`update installments set paid_amount = 300, state = 'paid' where period_month = '2026-10-01'`);
    // the set-based mirror: per course, exactly the students ecms_course_access names
    for (const id of Object.values(c)) {
      const learners = (await q<{ student_id: number; source: string }>(`select student_id, source from ecms_course_learners($1, $2::date) order by student_id, source`, [id, on]));
      const fromStudents: { student_id: number; source: string }[] = [];
      for (const s of [ids.student, ids.other, ids.withdrawn]) for (const r of await access(s)) if (r.course_id === id) fromStudents.push({ student_id: s, source: r.source });
      expect(learners, `course ${id}`).toEqual(fromStudents);
    }
  });

  it('questions, versions, quizzes, publications, attempts: immutability, uniques, the pool check, cascades', async () => {
    const bank = (await one<{ id: number }>(`insert into lrn_banks (title, teacher_id) values ('{"ar":"بنك","en":""}', $1) returning id`, [ids.teacher])).id;
    // a question and its first version in one transaction (the deferred current_version_id)
    await q('BEGIN');
    const question = (await one<{ id: number }>(`insert into lrn_questions (bank_id, type, current_version_id) values ($1, 'mcq_single', 999999) returning id`, [bank])).id;
    const qv = (await one<{ id: number }>(`insert into lrn_question_versions (question_id, version_no, stem, answer, hash) values ($1, 1, '{}', '{"correct":["c1"]}', 'h') returning id`, [question])).id;
    await q(`update lrn_questions set current_version_id = $1 where id = $2`, [qv, question]);
    await q('COMMIT');
    await expect(q(`update lrn_question_versions set points = 2 where id = $1`, [qv])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`insert into lrn_question_versions (question_id, version_no, stem, answer, hash) values ($1, 1, '{}', '{}', 'h')`, [question])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into lrn_question_versions (question_id, version_no, stem, answer, hash, points) values ($1, 2, '{}', '{}', 'h', 0)`, [question])).rejects.toMatchObject({ constraint: 'lrn_question_versions_points_chk' });
    // 'essay' is a P3 type since 0019 (applied by migrateDb too): an unknown type is still refused
    await expect(q(`update lrn_questions set type = 'drawing'`)).rejects.toMatchObject({ constraint: 'lrn_questions_type_chk' });
    await expect(q(`update lrn_questions set difficulty = 6`)).rejects.toMatchObject({ constraint: 'lrn_questions_difficulty_chk' });
    await expect(q(`update lrn_questions set tags = $1`, [Array.from({ length: 21 }, (_, i) => `t${i}`)])).rejects.toMatchObject({ constraint: 'lrn_questions_labels_chk' });
    await expect(q('BEGIN; insert into lrn_questions (bank_id, type, current_version_id) values ($1, \'mcq_single\', 999999); COMMIT;'.replace('$1', String(bank)))).rejects.toMatchObject({ code: '23503' });
    await q('ROLLBACK').catch(() => undefined);
    const quiz = (await one<{ id: number }>(`insert into lrn_quizzes (title, teacher_id) values ('{"ar":"اختبار","en":""}', $1) returning id`, [ids.teacher])).id;
    await q(`insert into lrn_quiz_items (quiz_id, kind, question_id) values ($1, 'question', $2)`, [quiz, question]);
    await expect(q(`insert into lrn_quiz_items (quiz_id, kind, pool) values ($1, 'pool', '{"bankIds":[1],"count":0}')`, [quiz])).rejects.toMatchObject({ constraint: 'lrn_quiz_items_kind_chk' });
    await expect(q(`insert into lrn_quiz_items (quiz_id, kind, question_id, pool) values ($1, 'question', $2, '{"count":1}')`, [quiz, question])).rejects.toMatchObject({ constraint: 'lrn_quiz_items_kind_chk' });
    await q(`insert into lrn_quiz_items (quiz_id, kind, pool) values ($1, 'pool', '{"bankIds":[1],"count":5}')`, [quiz]);
    await expect(q(`delete from lrn_questions where id = $1`, [question])).rejects.toMatchObject({ code: '23001' }); // used by a quiz item (RESTRICT)
    const pub = (await one<{ id: number }>(`insert into lrn_quiz_publications (quiz_id, version_no, items, total_points, settings) values ($1, 1, '[]', 10, '{}') returning id`, [quiz])).id;
    await expect(q(`update lrn_quiz_publications set total_points = 20 where id = $1`, [pub])).rejects.toMatchObject({ code: '23001' });
    await q(`update lrn_quizzes set publication_id = $1, status = 'published' where id = $2`, [pub, quiz]);
    const attempt = (n: number, status = 'in_progress') => q(`insert into lrn_attempts (quiz_id, publication_id, student_id, attempt_no, seed, layout, status, identity_id)
      values ($1, $2, $3, $4, 42, '[]', $5, $6) returning id`, [quiz, pub, ids.student, n, status, ids.identity]);
    const [a1] = await attempt(1);
    await expect(attempt(2)).rejects.toMatchObject({ code: '23505' }); // one in progress per (quiz, student)
    await expect(attempt(1, 'submitted')).rejects.toMatchObject({ code: '23505' }); // attempt numbers
    await expect(q(`update lrn_attempts set status = 'abandoned'`)).rejects.toMatchObject({ constraint: 'lrn_attempts_status_chk' });
    await q(`insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response) values ($1, 1, $2, '{"choice":"c1"}')`, [a1!['id'], qv]);
    await expect(q(`insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response) values ($1, 2, $2, $3)`, [a1!['id'], qv, JSON.stringify({ x: 'y'.repeat(16_400) })])).rejects.toMatchObject({ constraint: 'lrn_attempt_answers_size_chk' }); // 16 KB since 0019
    // an exam link: one quiz per exam; the exam's deletion takes the link
    const exam = (await one<{ id: number }>(`insert into exams (group_id, title, exam_date, max_score) values ($1, 'اختبار إلكتروني', '2026-10-21', 10) returning id`, [ids.group])).id;
    await q(`insert into lrn_exam_links (quiz_id, exam_id, group_id) values ($1, $2, $3)`, [quiz, exam, ids.group]);
    await expect(q(`insert into lrn_exam_links (quiz_id, exam_id, group_id) values ($1, $2, $3)`, [quiz, exam, ids.group])).rejects.toMatchObject({ code: '23505' });
    // a student with attempts is never hard-deleted (RESTRICT, like exam_results); a quiz with attempts neither
    await expect(q(`delete from lrn_quizzes where id = $1`, [quiz])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`delete from students where id = $1`, [ids.student])).rejects.toMatchObject({ code: '23001' });
    await q(`delete from exams where id = $1`, [exam]);
    expect(await q(`select 1 from lrn_exam_links`)).toHaveLength(0);
    // the identity's deletion keeps the attempt (SET NULL)
    await q(`delete from portal_identities where id = $1`, [ids.identity]);
    expect(await one(`select identity_id from lrn_attempts where id = $1`, [a1!['id']])).toEqual({ identity_id: null });
  });

  it('playback records (P2 data): devices unique per ref, sessions and events checked, events ≤ 1 KB', async () => {
    const dev = (await one<{ id: number }>(`insert into lrn_devices (student_id, kind, ref_hash) values ($1, 'web', 'r1') returning id`, [ids.student])).id;
    await expect(q(`insert into lrn_devices (student_id, kind, ref_hash) values ($1, 'web', 'r1')`, [ids.student])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`insert into lrn_devices (student_id, kind, ref_hash) values ($1, 'tv', 'r2')`, [ids.student])).rejects.toMatchObject({ constraint: 'lrn_devices_kind_chk' });
    await q(`insert into lrn_play_sessions (id, student_id, device_id, client, wm_code) values (gen_random_uuid(), $1, $2, 'mse', 'AB12CD')`, [ids.student, dev]);
    await expect(q(`insert into lrn_play_sessions (id, student_id, client) values (gen_random_uuid(), $1, 'flash')`, [ids.student])).rejects.toMatchObject({ constraint: 'lrn_play_sessions_client_chk' });
    await expect(q(`update lrn_play_sessions set end_reason = 'bored'`)).rejects.toMatchObject({ constraint: 'lrn_play_sessions_end_chk' });
    await q(`insert into lrn_security_events (student_id, kind, detail) values ($1, 'velocity', '{"groups":12}')`, [ids.student]);
    await expect(q(`insert into lrn_security_events (student_id, kind) values ($1, 'hacking')`, [ids.student])).rejects.toMatchObject({ constraint: 'lrn_security_events_kind_chk' });
    await expect(q(`insert into lrn_security_events (student_id, kind, detail) values ($1, 'tamper', $2)`, [ids.student, JSON.stringify({ x: 'y'.repeat(1100) })])).rejects.toMatchObject({ constraint: 'lrn_security_events_detail_chk' });
    await q(`delete from lrn_devices where id = $1`, [dev]);
    expect(await one(`select device_id from lrn_play_sessions`)).toEqual({ device_id: null });
  });

  it('the NOWAIT preamble waits for a writer holding students instead of queueing behind it; a reader is never blocked', async () => {
    const other = await client(TENANT_DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE students SET notes = notes`); // ROW EXCLUSIVE until commit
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
        await reader.query('select count(*) from portal_identities'); // the migration holds nothing while it waits
        await reader.query('select count(*) from exams');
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

describe.skipIf(!up)('platform migration 0015_learning (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of PLATFORM_MIGRATION) await db.query(s);
  };
  const schema = async () => ({
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name in ('learning_jobs', 'learning_usage_daily') order by 1, 2`),
    constraints: await q(`select conrelid::regclass::text as t, conname from pg_constraint where conrelid::regclass::text in ('learning_jobs', 'learning_usage_daily') order by 1, 2`),
    indexes: await q(`select indexname, indexdef from pg_indexes where tablename in ('learning_jobs', 'learning_usage_daily') order by 1`),
  });
  let t1 = 0;

  beforeAll(async () => {
    db = await client(PLATFORM_DB);
    await migrateBefore(db, 'platform', '0015');
    t1 = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name) values ($1, 'مركز', $2) returning id`, [`lrn${SUFFIX}`, `ecms_t_lrn${SUFFIX}`]))[0]!.id;
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(PLATFORM_DB);
  });

  it('creates the two tables; reruns and a later migrate change nothing', async () => {
    await migrateDb(PLATFORM_DB, 'platform');
    const first = await schema();
    expect(first.indexes.map((i) => i['indexname'])).toEqual([
      'learning_jobs_live_uq', 'learning_jobs_pkey', 'learning_jobs_queue_idx', 'learning_jobs_tenant_idx', 'learning_usage_daily_day_idx', 'learning_usage_daily_tenant_id_day_pk',
    ]);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    await migrateDb(PLATFORM_DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: journalOf('platform').entries.length });
  });

  it('one live job per (center, media, kind); checked kinds / statuses / progress; usage per day; the cascade from the tenant', async () => {
    const job = (status = 'queued', kind = 'transcode') => q(`insert into learning_jobs (tenant_id, media_id, kind, status) values ($1, 7, $2, $3)`, [t1, kind, status]);
    await job();
    await expect(job('leased')).rejects.toMatchObject({ code: '23505' });
    await job('done');
    await job('failed');
    await job('queued', 'purge');
    await expect(job('queued', 'thumbnail')).rejects.toMatchObject({ constraint: 'learning_jobs_kind_chk' });
    await expect(job('paused')).rejects.toMatchObject({ constraint: 'learning_jobs_status_chk' });
    await expect(q(`update learning_jobs set progress = 1.5`)).rejects.toMatchObject({ constraint: 'learning_jobs_progress_chk' });
    await q(`insert into learning_usage_daily (tenant_id, day, egress_bytes) values ($1, '2026-10-21', 100)`, [t1]);
    await expect(q(`insert into learning_usage_daily (tenant_id, day) values ($1, '2026-10-21')`, [t1])).rejects.toMatchObject({ code: '23505' });
    await q(`delete from tenants where id = $1`, [t1]);
    expect(await q(`select 1 from learning_jobs union all select 1 from learning_usage_daily`)).toHaveLength(0);
  });
});
