/**
 * Tenant migration 0013_center_site (integration, local docker Postgres on 5433, a throw-away center database): a center
 * at 0012 with its seeded system roles, a teacher and a group; 0013 creates the seven website tables and the settings
 * singleton (the site OFF, fees hidden, seats shown, English off, the 404 / 503 texts); run again — twice — it changes
 * nothing (a settings row the API already wrote stays); a later `migrate` is a no-op. Then the grants of the existing
 * system roles (admin: site:edit / site:publish / site-inquiry:*; secretary: site-inquiry:read / :update; a center's
 * own roles and the other system roles untouched), the checks (kinds, slugs, one live page per fixed kind, the 256 KB
 * documents, statuses), the append-only versions, the cascades from teachers / groups, and the NOWAIT preamble (it waits
 * for a writer holding groups instead of queueing behind it). Skipped when the database is not reachable.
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
import { DEFAULT_CENTER_SITE_SETTINGS, SEEDED_ROLES, hasPerm } from '@ecms/shared';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_t_m0013_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const TABLES = ['group_public', 'site_inquiries', 'site_media', 'site_page_versions', 'site_pages', 'site_settings', 'teacher_profiles'];

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0013_center_site.sql', import.meta.url)), 'utf8')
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

/** A migrations folder holding 0000–0012 only (production before this migration). */
function stageBefore0013(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0013-'));
  const src = migrationsFolder('tenant');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0013');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;
const ADMIN_NEW = ['site:edit', 'site:publish', 'site-inquiry:read', 'site-inquiry:create', 'site-inquiry:update', 'site-inquiry:delete', 'site-inquiry:import', 'site-inquiry:export'];

describe.skipIf(!up)('tenant migration 0013_center_site (integration)', () => {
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
    triggers: await q(`select tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text = any($1) order by 1`, [TABLES]),
  });
  const roles = async () => Object.fromEntries((await q<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).map((r) => [r.key, r.permissions]));
  const ids = { teacher: 0, group: 0 };
  let before: Record<string, string[]> = {};

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0013();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // what a live center holds when 0013 runs: its seeded system roles (as SEEDED_ROLES had them before Phase 3), a
    // custom role named like nothing seeded, a teacher and a group
    const seed = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !p.startsWith('site'));
    await q(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true), ('admin', 'مدير المركز', $1, true), ('secretary', 'السكرتير', $2, true),
      ('teacher', 'المدرس', $3, true), ('reception', 'الاستقبال', '{attendance:mark}', false)`, [seed('admin'), seed('secretary'), seed('teacher')]);
    before = await roles();
    ids.teacher = (await q<{ id: number }>(`insert into teachers (name_ar) values ('أحمد محمود') returning id`))[0]!.id;
    const subject = (await q<{ id: number }>(`insert into subjects (name_ar) values ('الرياضيات') returning id`))[0]!.id;
    const grade = (await q<{ id: number }>(`insert into grades (stage, name_ar) values ('secondary', 'الصف الثالث الثانوي') returning id`))[0]!.id;
    const plan = (await q<{ id: number }>(`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300) returning id`))[0]!.id;
    ids.group = (await q<{ id: number }>(
      `insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id) values ('G0001', 'رياضيات ٣ث', $1, $2, $3, '2026-10-01', $4) returning id`,
      [subject, ids.teacher, grade, plan],
    ))[0]!.id;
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

  it('creates the seven tables and the settings singleton; reruns and a later migrate change nothing', async () => {
    expect(await q(`select 1 from information_schema.tables where table_name = any($1)`, [TABLES])).toHaveLength(0);
    await migrateDb(DB, 'tenant');
    const first = await schema();
    expect(first.tables.map((r) => r['table_name'])).toEqual(TABLES);
    expect(first.constraints.every((c) => c['convalidated'] === true)).toBe(true);
    expect(first.triggers.map((t) => t['tgname'])).toEqual(['site_page_versions_append_only']);
    const [s] = await q(`select * from site_settings`);
    expect(s).toMatchObject({
      id: 1, enabled: false, theme_key: 'signal', langs: ['ar'], show_fees: false, show_seats: true, auto_publish_groups: false, powered_by: true,
      canonical_domain: null, draft_rev: 1, tokens: DEFAULT_CENTER_SITE_SETTINGS.tokens, not_found_text: DEFAULT_CENTER_SITE_SETTINGS.notFoundText,
      unavailable_text: DEFAULT_CENTER_SITE_SETTINGS.unavailableText, header: DEFAULT_CENTER_SITE_SETTINGS.header, contact: DEFAULT_CENTER_SITE_SETTINGS.contact,
    });
    // a settings row the API already changed survives a rerun
    await q(`update site_settings set enabled = true, theme_key = 'academic', draft_rev = 4`);
    const granted = await roles();
    await rerun();
    await rerun();
    const again = await schema();
    expect(again).toEqual(first);
    expect((await q(`select enabled, theme_key, draft_rev from site_settings`))).toEqual([{ enabled: true, theme_key: 'academic', draft_rev: 4 }]);
    expect(await roles()).toEqual(granted);
    await migrateDb(DB, 'tenant'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
    await q(`update site_settings set enabled = false, theme_key = 'signal', draft_rev = 1`);
  });

  it('grants the website permissions to the system admin and the front desk only, appended once', async () => {
    const after = await roles();
    expect(after['admin']).toEqual([...before['admin']!, ...ADMIN_NEW]);
    expect(after['secretary']).toEqual([...before['secretary']!, 'site-inquiry:read', 'site-inquiry:update']);
    expect(after['owner']).toEqual(['*']);
    expect(after['teacher']).toEqual(before['teacher']);
    expect(after['reception']).toEqual(['attendance:mark']); // a center's own role
    // what new centers get from SEEDED_ROLES matches
    for (const p of ADMIN_NEW) expect(hasPerm(SEEDED_ROLES.find((r) => r.key === 'admin')!.permissions, p), p).toBe(true);
    for (const p of ['site-inquiry:read', 'site-inquiry:update']) expect(SEEDED_ROLES.find((r) => r.key === 'secretary')!.permissions).toContain(p);
  });

  it('pages: kinds, slugs, one live page per fixed kind, 256 KB documents, append-only versions', async () => {
    const page = (kind: string, slug = '', status = 'draft') =>
      q<{ id: number }>(`insert into site_pages (kind, slug, title, status) values ($1, $2, '{"ar":"صفحة","en":""}', $3) returning id`, [kind, slug, status]);
    const [home] = await page('home');
    await expect(page('home')).rejects.toMatchObject({ code: '23505', constraint: 'site_pages_kind_uq' });
    await q(`update site_pages set status = 'archived' where id = $1`, [home!.id]);
    await page('home'); // an archived page frees its kind
    await expect(page('about', 'about')).rejects.toMatchObject({ constraint: 'site_pages_slug_chk' }); // a fixed page has no slug
    await expect(page('custom', '')).rejects.toMatchObject({ constraint: 'site_pages_slug_chk' });
    await expect(page('custom', 'Summer Camp')).rejects.toMatchObject({ constraint: 'site_pages_slug_chk' });
    await expect(page('blog')).rejects.toMatchObject({ constraint: 'site_pages_kind_chk' });
    const [camp] = await page('custom', 'summer-camp');
    await expect(page('custom', 'summer-camp')).rejects.toMatchObject({ code: '23505', constraint: 'site_pages_custom_slug_uq' });
    await expect(q(`update site_pages set draft = jsonb_build_object('sections', '[]'::jsonb, 'pad', repeat('x', 262200)) where id = $1`, [camp!.id]))
      .rejects.toMatchObject({ constraint: 'site_pages_draft_size_chk' });
    const [v] = await q<{ id: number }>(`insert into site_page_versions (page_id, version_no, doc) values ($1, 1, '{"sections":[]}') returning id`, [camp!.id]);
    await expect(q(`insert into site_page_versions (page_id, version_no, doc) values ($1, 1, '{}')`, [camp!.id])).rejects.toMatchObject({ code: '23505' });
    await expect(q(`update site_page_versions set note = 'x' where id = $1`, [v!.id])).rejects.toMatchObject({ code: '23514' });
    await q(`delete from site_pages where id = $1`, [camp!.id]); // versions go with their page
    expect(await q(`select 1 from site_page_versions where id = $1`, [v!.id])).toHaveLength(0);
  });

  it('teacher profiles and public groups follow their teacher / group; inquiries and media check their values', async () => {
    const [m] = await q<{ id: number }>(`insert into site_media (sha256, mime, width, height, bytes, total_bytes) values ('ab12', 'image/webp', 800, 600, 1000, 5000) returning id`);
    await expect(q(`insert into site_media (sha256, mime, width, height, bytes) values ('cd34', 'image/svg+xml', 1, 1, 1)`)).rejects.toMatchObject({ constraint: 'site_media_mime_chk' });
    await q(`insert into teacher_profiles (teacher_id, slug, display_name, photo_media_id) values ($1, 'mr-ahmed', '{"ar":"أ. أحمد محمود","en":""}', $2)`, [ids.teacher, m!.id]);
    await expect(q(`insert into teacher_profiles (teacher_id, slug, display_name) values ($1, 'x', '{"ar":"","en":""}')`, [ids.teacher])).rejects.toMatchObject({ code: '23505' });
    await q(`insert into group_public (group_id, slug, cover_media_id) values ($1, 'math-sec3', $2)`, [ids.group, m!.id]);
    await expect(q(`insert into group_public (group_id, slug) values ($1, 'Math')`, [ids.group])).rejects.toMatchObject({ code: '23514' });
    // a deleted image leaves the profile / course without a picture
    await q(`delete from site_media where id = $1`, [m!.id]);
    expect(await q(`select photo_media_id from teacher_profiles`)).toEqual([{ photo_media_id: null }]);
    expect(await q(`select cover_media_id, visible, show_fee from group_public`)).toEqual([{ cover_media_id: null, visible: false, show_fee: null }]);
    // the group and the teacher take their public rows with them
    await q(`delete from groups where id = $1`, [ids.group]);
    await q(`delete from teachers where id = $1`, [ids.teacher]);
    expect(await q(`select 1 from group_public union all select 1 from teacher_profiles`)).toHaveLength(0);

    const inquiry = (kind = 'registration', status = 'new') =>
      q<{ id: number; search_text: string }>(`insert into site_inquiries (kind, status, student_name, phone_e164, consent, group_id) values ($1, $2, 'يوسف أحمد', '+201012345678', '{"contact":true}', 999) returning id, search_text`, [kind, status]);
    const [i] = await inquiry();
    expect(i!.search_text).toContain('201012345678');
    await expect(inquiry('lead')).rejects.toMatchObject({ constraint: 'site_inquiries_kind_chk' });
    await expect(inquiry('inquiry', 'won')).rejects.toMatchObject({ constraint: 'site_inquiries_status_chk' });
    await expect(q(`insert into site_settings (id) values (2)`)).rejects.toMatchObject({ constraint: 'site_settings_singleton' });
    await expect(q(`update site_settings set langs = '{en}'`)).rejects.toMatchObject({ constraint: 'site_settings_langs_chk' });
    await expect(q(`update site_settings set theme_key = 'neon'`)).rejects.toMatchObject({ constraint: 'site_settings_theme_chk' });
  });

  it('the NOWAIT preamble waits for a writer holding groups instead of queueing behind it', async () => {
    const other = await client(DB);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE groups SET notes = notes`); // ROW EXCLUSIVE until commit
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
        await reader.query('select count(*) from groups');
        await reader.query('select count(*) from teachers');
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
