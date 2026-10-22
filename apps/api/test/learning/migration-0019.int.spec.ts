/**
 * Tenant migration 0019_learning_p2_p3 + platform migration 0017_learning_workers (integration, local docker Postgres
 * on 5433, throw-away databases; docs/CONTRACTS.md «Phase 9b — step 0»).
 * Tenant: a center at 0017 with a P1 world — a course, published YouTube / text / PDF / quiz lessons (a free YouTube
 * preview), a bank with an MCQ and its version, a quiz, a submitted attempt with a 4 KB-limited answer, a play session,
 * the settings singleton accepted and ON — then 0019: every existing row byte-identical (each table's rows as JSON),
 * the new columns' defaults, two reruns and a later migrate change nothing; then every new check (the embed's shape,
 * the kind / preview / published rules, the P3 question types, matching's prompts, the 16 KB answer), the diagram
 * version's immutability and RESTRICT on its media, and the NOWAIT preamble. Platform: at 0015 with a center and a
 * queued job; 0017 adds learning_workers and the job's live columns (defaults on the existing row), reruns no-op.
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
import { parseLrnEmbed } from '@ecms/shared';
import { migrateDb, migrationsFolder, type DbKind } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const SUFFIX = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TENANT_DB = `ecms_t_m0019_${SUFFIX}`;
const PLATFORM_DB = `ecms_platform_m0017_${SUFFIX}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
/** every table 0019 touches or reads through a foreign key */
const TOUCHED = ['lrn_lessons', 'lrn_questions', 'lrn_question_versions', 'lrn_attempt_answers', 'lrn_settings', 'lrn_play_sessions', 'lrn_media', 'teachers'];
const NEW_TABLES = ['lrn_diagram_versions', 'lrn_diagrams'];

const journalOf = (kind: DbKind) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../drizzle/${kind}/meta/_journal.json`, import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const statements = (file: string) => readFileSync(fileURLToPath(new URL(`../../drizzle/${file}`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const TENANT_MIGRATION = statements('tenant/0019_learning_p2_p3.sql');
const PLATFORM_MIGRATION = statements('platform/0017_learning_workers.sql');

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
const doc = (text: string) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

describe.skipIf(!up)('tenant migration 0019_learning_p2_p3 (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const rerun = async (c: pg.Client = db) => {
    for (const s of TENANT_MIGRATION) await c.query(s);
  };
  const schema = async () => ({
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name = any($1) order by 1, 2`, [[...TOUCHED, ...NEW_TABLES]]),
    constraints: await q(`select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text = any($1) order by 1, 2`, [[...TOUCHED, ...NEW_TABLES]]),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes where tablename = any($1) order by 1, 2`, [[...TOUCHED, ...NEW_TABLES]]),
    triggers: await q(`select tgname, tgrelid::regclass::text as t from pg_trigger where tgname like 'lrn_%' order by 1`),
  });
  /** every row of every table 0019 alters, as JSON (the new columns left out): must be identical after it */
  const rowsBefore: Record<string, unknown[]> = {};
  const snapshotRows = async (exclude: Record<string, string[]>) => {
    const out: Record<string, unknown[]> = {};
    for (const t of TOUCHED) {
      const rows = await q(`select * from ${t} order by 1`);
      out[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !(exclude[t] ?? []).includes(k))));
    }
    return out;
  };
  const NEW_COLUMNS: Record<string, string[]> = {
    lrn_lessons: ['embed'], lrn_question_versions: ['prompts'], lrn_attempt_answers: ['graded_by', 'graded_at'],
    lrn_settings: ['video_1080p'], lrn_play_sessions: ['bytes', 'max_bandwidth'],
  };
  const ids = { teacher: 0, course: 0, unit: 0, media: 0, quiz: 0, question: 0, qv: 0, attempt: 0, student: 0, youtube: 0 };

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateBefore(db, 'tenant', '0019');
    ids.teacher = (await one<{ id: number }>(`insert into teachers (name_ar) values ('أحمد سمير') returning id`)).id;
    const grade = (await one<{ id: number }>(`insert into grades (stage, level, name_ar, short_ar, sequence) values ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 33) returning id`)).id;
    ids.student = (await one<{ id: number }>(`insert into students (code, name_ar, grade_id) values ('ST00001', 'طالب', $1) returning id`, [grade])).id;
    await q(`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true, device_limit = 3`);
    ids.media = (await one<{ id: number }>(`insert into lrn_media (kind, status, title, mime, src_key, src_bytes, stored_bytes, ready_at) values ('pdf', 'ready', 'ملزمة', 'application/pdf', 'doc/t1/1/x.pdf', 1000, 1000, now()) returning id`)).id;
    ids.course = (await one<{ id: number }>(`insert into lrn_courses (slug, title, summary, teacher_id, status, visibility, published_at) values ('physics-3', '{"ar":"الفيزياء","en":"Physics"}', '{"ar":"","en":""}', $1, 'published', 'public', now()) returning id`, [ids.teacher])).id;
    ids.unit = (await one<{ id: number }>(`insert into lrn_units (course_id, title, sort) values ($1, '{"ar":"الوحدة الأولى","en":"Unit 1"}', 1) returning id`, [ids.course])).id;
    const bank = (await one<{ id: number }>(`insert into lrn_banks (title, teacher_id) values ('{"ar":"بنك","en":"Bank"}', $1) returning id`, [ids.teacher])).id;
    await q('BEGIN');
    ids.question = (await one<{ id: number }>(`insert into lrn_questions (bank_id, type, status, teacher_id) values ($1, 'mcq_single', 'active', $2) returning id`, [bank, ids.teacher])).id;
    ids.qv = (await one<{ id: number }>(`insert into lrn_question_versions (question_id, version_no, stem, choices, answer, points, hash) values ($1, 1, $2, $3, '{"correct":["c2"]}', 2, 'h1') returning id`,
      [ids.question, JSON.stringify(doc('سؤال')), JSON.stringify([{ id: 'c1', doc: doc('أ'), pinned: false }, { id: 'c2', doc: doc('ب'), pinned: false }])])).id;
    await q(`update lrn_questions set current_version_id = $1 where id = $2`, [ids.qv, ids.question]);
    await q('COMMIT');
    ids.quiz = (await one<{ id: number }>(`insert into lrn_quizzes (course_id, teacher_id, title, status) values ($1, $2, '{"ar":"اختبار","en":"Quiz"}', 'published') returning id`, [ids.course, ids.teacher])).id;
    const pub = (await one<{ id: number }>(`insert into lrn_quiz_publications (quiz_id, version_no, items, total_points, settings) values ($1, 1, $2, 2, '{}') returning id`, [ids.quiz, JSON.stringify([{ kind: 'question', qv: ids.qv, points: 2 }])])).id;
    const lesson = async (kind: string, extra: string, values: unknown[]) => (await one<{ id: number }>(
      `insert into lrn_lessons (course_id, unit_id, kind, title, status, sort${extra ? `, ${extra}` : ''}) values ($1, $2, $3, '{"ar":"درس","en":"Lesson"}', 'published', 1${values.map((_, i) => `, $${i + 4}`).join('')}) returning id`,
      [ids.course, ids.unit, kind, ...values])).id;
    ids.youtube = await lesson('youtube', 'youtube_id, free_preview', ['dQw4w9WgXcQ', true]);
    await lesson('text', 'body, free_preview', [JSON.stringify(doc('نص')), true]);
    await lesson('pdf', 'media_id', [ids.media]);
    await lesson('quiz', 'quiz_id', [ids.quiz]);
    ids.attempt = (await one<{ id: number }>(`insert into lrn_attempts (quiz_id, publication_id, student_id, attempt_no, seed, layout, status, submitted_at, score, max_score) values ($1, $2, $3, 1, 7, $4, 'submitted', now(), 2, 2) returning id`,
      [ids.quiz, pub, ids.student, JSON.stringify([{ qv: ids.qv, perm: ['c2', 'c1'], points: 2 }])])).id;
    await q(`insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response, correct, score) values ($1, 1, $2, '{"choice":"c2"}', true, 2)`, [ids.attempt, ids.qv]);
    await q(`insert into lrn_play_sessions (id, student_id, lesson_id, client, wm_code) values ('00000000-0000-4000-8000-000000000001', $1, $2, 'mse', 'AB12CD')`, [ids.student, ids.youtube]);
    Object.assign(rowsBefore, await snapshotRows({}));
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(TENANT_DB);
  });

  it('keeps every existing row, adds the columns with their defaults and the two tables; reruns and a later migrate change nothing', async () => {
    await migrateDb(TENANT_DB, 'tenant');
    expect(await snapshotRows(NEW_COLUMNS)).toEqual(rowsBefore);
    expect(await one(`select video_1080p, enabled, device_limit, processor_notice_version from lrn_settings`)).toEqual({ video_1080p: false, enabled: true, device_limit: 3, processor_notice_version: 1 });
    expect(await q(`select embed from lrn_lessons`)).toEqual(Array(4).fill({ embed: null }));
    expect(await one(`select prompts from lrn_question_versions`)).toEqual({ prompts: null });
    expect(await one(`select graded_by, graded_at from lrn_attempt_answers`)).toEqual({ graded_by: null, graded_at: null });
    expect(await one(`select bytes, max_bandwidth from lrn_play_sessions`)).toEqual({ bytes: 0, max_bandwidth: null });
    const first = await schema();
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.triggers.map((t) => t['tgname'])).toEqual(['lrn_dv_immutable', 'lrn_qp_immutable', 'lrn_qv_immutable']);
    await rerun();
    await rerun();
    expect(await schema()).toEqual(first);
    await migrateDb(TENANT_DB, 'tenant'); // already applied: a no-op
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('tenant').entries.length });
    expect(await snapshotRows(NEW_COLUMNS)).toEqual(rowsBefore);
  });

  it('lessons from other platforms: the embed is parseLrnEmbed()\'s object only; kinds, previews and the published rule', async () => {
    const vimeo = parseLrnEmbed('https://vimeo.com/76979871');
    const yt = parseLrnEmbed('https://youtu.be/dQw4w9WgXcQ?t=90');
    expect(vimeo.ok && yt.ok).toBe(true);
    if (!vimeo.ok || !yt.ok) return;
    const ins = (kind: string, embed: unknown, status = 'draft', extra: Row = {}) => q(
      `insert into lrn_lessons (course_id, unit_id, kind, title, status, embed, youtube_id, free_preview) values ($1, $2, $3, '{"ar":"د","en":"L"}', $4, $5, $6, $7) returning id`,
      [ids.course, ids.unit, kind, status, embed === null ? null : JSON.stringify(embed), extra['youtube_id'] ?? null, extra['free_preview'] ?? false]);
    // an embed lesson: published with its frame, and as a free preview
    await ins('embed', vimeo.embed, 'published', { free_preview: true });
    // a YouTube lesson keeps its kind and id; its embed (the start) must be YouTube's
    await ins('youtube', yt.embed, 'published', { youtube_id: 'dQw4w9WgXcQ' });
    // refused
    await expect(ins('embed', null, 'published')).rejects.toMatchObject({ constraint: 'lrn_lessons_published_chk' });
    await expect(ins('embed', { ...vimeo.embed, src: 'http://player.vimeo.com/video/1' })).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('embed', { ...vimeo.embed, src: 'javascript:alert(1)' })).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('embed', { ...vimeo.embed, src: 'https://x.example/"><script>' })).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('embed', yt.embed)).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('youtube', vimeo.embed, 'draft', { youtube_id: 'dQw4w9WgXcQ' })).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('embed', '"https://player.vimeo.com/video/1"')).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(ins('embed', { ...vimeo.embed, title: 'x'.repeat(5000) })).rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(q(`insert into lrn_lessons (course_id, unit_id, kind, title, embed) values ($1, $2, 'text', '{"ar":"د","en":"L"}', $3)`, [ids.course, ids.unit, JSON.stringify(vimeo.embed)]))
      .rejects.toMatchObject({ constraint: 'lrn_lessons_embed_chk' });
    await expect(q(`insert into lrn_lessons (course_id, unit_id, kind, title) values ($1, $2, 'webinar', '{"ar":"د","en":"L"}')`, [ids.course, ids.unit]))
      .rejects.toMatchObject({ constraint: 'lrn_lessons_kind_chk' });
    // protected video and PDFs are still never previews
    await expect(q(`insert into lrn_lessons (course_id, unit_id, kind, title, free_preview) values ($1, $2, 'pdf', '{"ar":"د","en":"L"}', true)`, [ids.course, ids.unit]))
      .rejects.toMatchObject({ constraint: 'lrn_lessons_preview_chk' });
  });

  it('P3 questions: the six new types, matching\'s prompts (≤ 10), an answer up to 16 KB; per-item grading', async () => {
    const bank = (await one<{ bank_id: number }>(`select bank_id from lrn_questions limit 1`)).bank_id;
    for (const type of ['numeric', 'short_text', 'cloze', 'matching', 'ordering', 'essay']) {
      await q(`insert into lrn_questions (bank_id, type) values ($1, $2)`, [bank, type]);
    }
    await expect(q(`insert into lrn_questions (bank_id, type) values ($1, 'drawing')`, [bank])).rejects.toMatchObject({ constraint: 'lrn_questions_type_chk' });
    const matching = (await one<{ id: number }>(`select id from lrn_questions where type = 'matching'`)).id;
    const prompts = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, doc: doc(`ب${i}`) })));
    await q(`insert into lrn_question_versions (question_id, version_no, stem, answer, prompts, hash) values ($1, 1, $2, '{"pairs":{"p1":"c1"}}', $3, 'm1')`, [matching, JSON.stringify(doc('صل')), prompts(10)]);
    await expect(q(`insert into lrn_question_versions (question_id, version_no, stem, answer, prompts, hash) values ($1, 2, $2, '{}', $3, 'm2')`, [matching, JSON.stringify(doc('صل')), prompts(11)]))
      .rejects.toMatchObject({ constraint: 'lrn_question_versions_prompts_chk' });
    await expect(q(`insert into lrn_question_versions (question_id, version_no, stem, answer, prompts, hash) values ($1, 3, $2, '{}', '{"p1":1}', 'm3')`, [matching, JSON.stringify(doc('صل'))]))
      .rejects.toMatchObject({ constraint: 'lrn_question_versions_prompts_chk' });
    // an essay's document of ~10 KB fits; 17 KB does not
    const essay = (bytes: number) => JSON.stringify({ doc: doc('م'.repeat(Math.floor(bytes / 2))) });
    await q(`insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response) values ($1, 2, $2, $3)`, [ids.attempt, ids.qv, essay(10_000)]);
    await expect(q(`insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response) values ($1, 3, $2, $3)`, [ids.attempt, ids.qv, essay(17_000)]))
      .rejects.toMatchObject({ constraint: 'lrn_attempt_answers_size_chk' });
    await q(`update lrn_attempt_answers set manual_score = 1.5, feedback = 'جيد', graded_by = 7, graded_at = now() where attempt_id = $1 and item_no = 2`, [ids.attempt]);
    expect(await one(`select manual_score, graded_by from lrn_attempt_answers where attempt_id = $1 and item_no = 2`, [ids.attempt])).toEqual({ manual_score: 1.5, graded_by: 7 });
  });

  it('diagrams: versions are immutable, their SVG / PNG media RESTRICT, a teacher\'s removal keeps the diagram; 1080p and the egress columns', async () => {
    const svg = (await one<{ id: number }>(`insert into lrn_media (kind, status, mime, sha256, variants, stored_bytes) values ('image', 'ready', 'image/svg+xml', $1, '[{"w":800,"path":"/files/t1/lrn/ab/x.svg"}]', 900) returning id`, ['a'.repeat(64)])).id;
    const png = (await one<{ id: number }>(`insert into lrn_media (kind, status, mime, sha256, stored_bytes) values ('image', 'ready', 'image/webp', $1, 5000) returning id`, ['b'.repeat(64)])).id;
    const teacher = (await one<{ id: number }>(`insert into teachers (name_ar) values ('مدرس مؤقت') returning id`)).id;
    const d = (await one<{ id: number }>(`insert into lrn_diagrams (title, owner_teacher_id) values ('دائرة كهربية', $1) returning id`, [teacher])).id;
    const spec = { v: 1, width: 800, height: 600, background: null, shapes: [] };
    const v = (await one<{ id: number }>(`insert into lrn_diagram_versions (diagram_id, version_no, spec, svg_media_id, png_media_id, hash) values ($1, 1, $2, $3, $4, 'd1') returning id`, [d, JSON.stringify(spec), svg, png])).id;
    await expect(q(`insert into lrn_diagram_versions (diagram_id, version_no, spec, svg_media_id, hash) values ($1, 1, $2, $3, 'd2')`, [d, JSON.stringify(spec), svg]))
      .rejects.toMatchObject({ constraint: 'lrn_diagram_versions_no_uq' });
    await expect(q(`update lrn_diagram_versions set hash = 'x' where id = $1`, [v])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`delete from lrn_media where id = $1`, [svg])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`delete from lrn_media where id = $1`, [png])).rejects.toMatchObject({ code: '23001' });
    await expect(q(`insert into lrn_diagram_versions (diagram_id, version_no, spec, svg_media_id, hash) values ($1, 2, '[]', $2, 'd3')`, [d, svg]))
      .rejects.toMatchObject({ constraint: 'lrn_diagram_versions_spec_chk' });
    await expect(q(`insert into lrn_diagrams (title) values ($1)`, ['ع'.repeat(201)])).rejects.toMatchObject({ constraint: 'lrn_diagrams_title_chk' });
    await q(`delete from teachers where id = $1`, [teacher]);
    expect(await one(`select owner_teacher_id from lrn_diagrams where id = $1`, [d])).toEqual({ owner_teacher_id: null });
    // a diagram removed takes its versions (the media stay: the quota's files)
    await q(`delete from lrn_diagrams where id = $1`, [d]);
    expect(await q(`select id from lrn_diagram_versions where diagram_id = $1`, [d])).toEqual([]);
    await q(`update lrn_settings set video_1080p = true`);
    await q(`update lrn_play_sessions set bytes = 123456789012, max_bandwidth = 2100000`);
    expect(await one(`select bytes from lrn_play_sessions`)).toEqual({ bytes: 123456789012 });
  });

  it('the NOWAIT preamble waits for a writer holding lrn_lessons instead of queueing behind it; teachers and lrn_media stay readable', async () => {
    const other = await client(TENANT_DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE lrn_lessons SET sort = sort`); // ROW EXCLUSIVE until commit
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
        await reader.query('select count(*) from teachers');
        await reader.query('select count(*) from lrn_media'); // the migration holds nothing while it waits
        await reader.query('select count(*) from lrn_questions');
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

describe.skipIf(!up)('platform migration 0017_learning_workers (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const one = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T> => (await q<T>(text, params))[0]!;
  const schema = async () => ({
    columns: await q(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_name in ('learning_jobs', 'learning_workers') order by 1, 2`),
    constraints: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text in ('learning_jobs', 'learning_workers') order by 1, 2`),
  });

  beforeAll(async () => {
    db = await client(PLATFORM_DB);
    await migrateBefore(db, 'platform', '0017');
  });
  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await drop(PLATFORM_DB);
  });

  it('adds learning_workers and the job\'s live columns (defaults on an existing job); reruns no-op; the checks', async () => {
    const tenant = (await one<{ id: number }>(`insert into tenants (slug, name_ar, db_name) values ($1, 'مركز', $2) returning id`, [`m19${SUFFIX}`, `ecms_t_m19${SUFFIX}`])).id;
    const before = await one(`insert into learning_jobs (tenant_id, media_id, src_bytes) values ($1, 5, 1000) returning *`, [tenant]);
    await migrateDb(PLATFORM_DB, 'platform');
    const after = await one(`select * from learning_jobs where id = $1`, [before['id']]);
    expect(after).toEqual({ ...before, rendition: null, paused: false, pause_reason: null, heartbeat_at: null, active_sec: 0 });
    const first = await schema();
    for (let i = 0; i < 2; i++) for (const s of PLATFORM_MIGRATION) await db.query(s);
    expect(await schema()).toEqual(first);
    await migrateDb(PLATFORM_DB, 'platform');
    expect(await one(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual({ n: journalOf('platform').entries.length });
    await q(`insert into learning_workers (worker_id, version, state, capacity) values ('vps1', '1.0.0', 'working', '{"load1":0.4,"ffmpeg":"6.1.1"}')`);
    await expect(q(`insert into learning_workers (worker_id, version) values ('VPS 2', '1.0.0')`)).rejects.toMatchObject({ constraint: 'learning_workers_id_chk' });
    await expect(q(`insert into learning_workers (worker_id, version, state) values ('vps2', '1.0.0', 'offline')`)).rejects.toMatchObject({ constraint: 'learning_workers_state_chk' });
    await expect(q(`update learning_jobs set pause_reason = $1`, ['x'.repeat(61)])).rejects.toMatchObject({ constraint: 'learning_jobs_pause_chk' });
    await expect(q(`update learning_jobs set active_sec = -1`)).rejects.toMatchObject({ constraint: 'learning_jobs_pause_chk' });
    await q(`update learning_jobs set paused = true, pause_reason = 'load', active_sec = 3600, rendition = '720p', heartbeat_at = now()`);
  });
});
