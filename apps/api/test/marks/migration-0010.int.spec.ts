/**
 * Tenant migration 0010_marks, run on a scratch schema (copies of the tables as they were before it, with rows) inside
 * a transaction that is rolled back, so the shared test database is left as it was (ECMS_DOMAIN_TEST_DB):
 *  - every existing student gets its own 22-character results token (unique constraint enforced);
 *  - the attendance and center_settings checks are validated and enforced;
 *  - center_settings gets the marks defaults (both on, maximum 10, templates null);
 *  - the seeded system roles get exactly the plan's grants, appended; custom roles and the owner are untouched;
 *  - a second run changes nothing;
 *  - with live traffic (committed scratch tables, a second connection playing the app), it neither deadlocks nor holds one
 *    table while it waits for another, whichever order the app takes students and attendance in.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { RESULTS_TOKEN_RE } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from exam_results limit 1').then(() => true, () => false);
afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0010_marks.sql', import.meta.url)), 'utf8')
  .replaceAll('REFERENCES "public".', 'REFERENCES "m0010_test".')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

type Client = pg.PoolClient;
const STUDENTS = 30;

async function scratch(fn: (c: Client) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('create schema m0010_test');
    await c.query('create table m0010_test.students (like public.students including all)');
    await c.query('alter table m0010_test.students drop column results_token');
    await c.query('create table m0010_test.attendance (like public.attendance including all)');
    await c.query('alter table m0010_test.attendance drop column recitation_score, drop column recitation_max, drop column homework_score, drop column homework_max');
    await c.query('create table m0010_test.center_settings (like public.center_settings including all)');
    await c.query(`alter table m0010_test.center_settings drop column wa_result_template, drop column wa_result_student_template,
      drop column wa_exam_template, drop column wa_exam_student_template, drop column marks_recitation_enabled, drop column marks_homework_enabled,
      drop column marks_recitation_max, drop column marks_homework_max`);
    await c.query('create table m0010_test.roles (like public.roles including all)');
    await c.query('create table m0010_test.groups (like public.groups including all)');
    await c.query('set local search_path to m0010_test, public');
    await c.query(`insert into students (code, name_ar) select 'M10-' || g, 'طالب ' || g from generate_series(1, ${STUDENTS}) g`);
    await c.query(`insert into attendance (session_id, student_id, group_id, session_date, status)
      select g, g, 1, current_date, (array['present','absent','late','excused'])[1 + g % 4] from generate_series(1, 12) g`);
    await c.query(`insert into center_settings (id, name_ar, wa_absence_template) values (1, 'مركز', 'نص خاص')`);
    await c.query(`insert into roles (key, name_ar, permissions, is_system) values
      ('owner', 'المالك', '{*}', true),
      ('admin', 'مدير المركز', '{student:read,exam:read}', true),
      ('secretary', 'السكرتير', '{student:read}', true),
      ('accountant', 'المحاسب', '{payment:read}', true),
      ('teacher', 'المدرس', '{attendance:mark}', true),
      ('assistant', 'المساعد', '{attendance:mark}', true),
      ('teacher2', 'مدرس خاص', '{attendance:mark}', false),
      ('admin_copy', 'نسخة', '{student:read}', false)`);
    await fn(c);
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

const migrate = async (c: Client) => {
  for (const stmt of MIGRATION) await c.query(stmt);
};

const code = async (c: Client, q: string): Promise<string | undefined> => {
  await c.query('savepoint s');
  try {
    await c.query(q);
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  } finally {
    await c.query('rollback to savepoint s');
  }
};

const roles = async (c: Client) =>
  Object.fromEntries((await c.query<{ key: string; permissions: string[] }>('select key, permissions from roles order by key')).rows.map((r) => [r.key, r.permissions]));

describe.skipIf(!dbUp)(`migration 0010: marks (ecms_t_${NAME})`, () => {
  it('gives every existing student its own 22-character results token, unique', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const r = await c.query<{ t: string }>('select results_token as t from students');
      expect(r.rows).toHaveLength(STUDENTS);
      expect(new Set(r.rows.map((x) => x.t)).size).toBe(STUDENTS);
      for (const { t } of r.rows) expect(t).toMatch(RESULTS_TOKEN_RE);
      // a new student gets one from the default; a duplicate is refused
      const n = await c.query<{ t: string }>("insert into students (code, name_ar) values ('M10-new', 'جديد') returning results_token as t");
      expect(n.rows[0]!.t).toMatch(RESULTS_TOKEN_RE);
      expect(await code(c, `update students set results_token = '${r.rows[0]!.t}' where code = 'M10-new'`)).toBe('23505');
    });
  });

  it('validates the attendance and settings checks and enforces them', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const chk = await c.query<{ conname: string; convalidated: boolean }>(`select conname, convalidated from pg_constraint
        where conname in ('attendance_marks_chk', 'attendance_marks_status_chk', 'center_settings_marks_max_chk')
          and connamespace = 'm0010_test'::regnamespace order by conname`);
      expect(chk.rows).toEqual([
        { conname: 'attendance_marks_chk', convalidated: true },
        { conname: 'attendance_marks_status_chk', convalidated: true },
        { conname: 'center_settings_marks_max_chk', convalidated: true },
      ]);
      const present = "status = 'present'";
      expect(await code(c, `update attendance set recitation_score = 5, recitation_max = 10 where ${present}`)).toBeUndefined();
      expect(await code(c, `update attendance set recitation_score = 11, recitation_max = 10 where ${present}`)).toBe('23514');
      expect(await code(c, `update attendance set recitation_score = 5 where ${present}`)).toBe('23514');
      expect(await code(c, `update attendance set homework_score = -1, homework_max = 10 where ${present}`)).toBe('23514');
      expect(await code(c, `update attendance set homework_score = 1, homework_max = 1001 where ${present}`)).toBe('23514');
      expect(await code(c, "update attendance set recitation_score = 5, recitation_max = 10 where status = 'absent'")).toBe('23514');
      expect(await code(c, 'update center_settings set marks_recitation_max = 0')).toBe('23514');
      expect(await code(c, 'update center_settings set marks_homework_max = 1000.5')).toBe('23514');
      expect(await code(c, "insert into exams (group_id, title, exam_date, max_score) values (1, 'x', current_date, 0)")).toBe('23514');
    });
  });

  it('the settings defaults: both marks on, maximum 10, the new templates empty (existing ones kept)', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const s = await c.query(`select marks_recitation_enabled, marks_homework_enabled, marks_recitation_max, marks_homework_max,
        wa_result_template, wa_result_student_template, wa_exam_template, wa_exam_student_template, wa_absence_template from center_settings`);
      expect(s.rows[0]).toEqual({
        marks_recitation_enabled: true, marks_homework_enabled: true, marks_recitation_max: 10, marks_homework_max: 10,
        wa_result_template: null, wa_result_student_template: null, wa_exam_template: null, wa_exam_student_template: null,
        wa_absence_template: 'نص خاص',
      });
    });
  });

  it('appends the grants to the seeded system roles only', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const crud = (m: string) => ['read', 'create', 'update', 'delete', 'import', 'export'].map((a) => `${m}:${a}`);
      expect(await roles(c)).toEqual({
        owner: ['*'],
        admin: ['student:read', 'exam:read', ...crud('exam').filter((p) => p !== 'exam:read'), ...crud('exam-result'), 'exam:mark', 'result:send'],
        secretary: ['student:read', 'exam:read', 'exam:create', 'exam:update', 'exam-result:read', 'exam-result:export', 'exam:mark', 'result:send'],
        accountant: ['payment:read', 'exam:read', 'exam-result:read', 'result:send'],
        teacher: ['attendance:mark', 'exam:read', 'exam:create', 'exam:update', 'exam:delete', 'exam-result:read', 'exam:mark', 'result:send'],
        assistant: ['attendance:mark', 'exam:read', 'exam-result:read', 'exam:mark'],
        teacher2: ['attendance:mark'],
        admin_copy: ['student:read'],
      });
    });
  });

  it('creates exams / exam_results with their constraints', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const cons = await c.query<{ conname: string }>(`select conname from pg_constraint
        where conrelid in ('m0010_test.exams'::regclass, 'm0010_test.exam_results'::regclass) and contype <> 'n' order by conname`);
      expect(cons.rows.map((r) => r.conname)).toEqual([
        'exam_results_absent_chk', 'exam_results_exam_id_exams_id_fk', 'exam_results_pkey', 'exam_results_score_chk', 'exam_results_student_id_students_id_fk',
        'exams_group_id_groups_id_fk', 'exams_max_chk', 'exams_pkey',
      ]);
      const idx = await c.query<{ indexname: string }>("select indexname from pg_indexes where schemaname = 'm0010_test' and tablename in ('exams', 'exam_results') order by 1");
      expect(idx.rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(['exam_results_exam_student_uq', 'exam_results_student_idx', 'exams_group_date_idx', 'exams_series_idx']));
    });
  });

  it('runs again without changing anything', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const snap = async () => ({
        students: (await c.query('select id, results_token from students order by id')).rows,
        settings: (await c.query('select * from center_settings')).rows,
        roles: await roles(c),
        cons: (await c.query("select count(*)::int as n from pg_constraint where connamespace = 'm0010_test'::regnamespace")).rows,
      });
      const before = await snap();
      await migrate(c);
      expect(await snap()).toEqual(before);
    });
  });
});

/**
 * Live traffic during the migration (the review's lock.mjs as a spec): the tables are committed in their own schema so
 * a second connection — the app — can hold row locks on them while the migration runs in a transaction on the first,
 * under the migrator's settings. The app takes students then attendance (saveAttendance) or attendance then students
 * (removing a guest); taking the tables one statement at a time deadlocked the first, a plain ordered LOCK TABLE the
 * second. The migration's all-or-nothing NOWAIT tries never hold one table while waiting for another: the app's
 * transaction goes through without waiting, then the migration does.
 */
describe.skipIf(!dbUp)('migration 0010 under live traffic (no deadlock)', () => {
  const SCHEMA = `m0010_lock_${process.pid}`;
  const live = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 3 });
  const statements = MIGRATION.map((st) => st.replaceAll('REFERENCES "m0010_test".', `REFERENCES "${SCHEMA}".`));
  afterAll(() => live.end());

  async function setup(): Promise<void> {
    const c = await live.connect();
    try {
      await c.query(`drop schema if exists ${SCHEMA} cascade`);
      await c.query(`create schema ${SCHEMA}`);
      await c.query(`create table ${SCHEMA}.students (like public.students including all)`);
      await c.query(`alter table ${SCHEMA}.students drop column results_token`);
      await c.query(`create table ${SCHEMA}.attendance (like public.attendance including all)`);
      await c.query(`alter table ${SCHEMA}.attendance drop column recitation_score, drop column recitation_max, drop column homework_score, drop column homework_max`);
      await c.query(`create table ${SCHEMA}.center_settings (like public.center_settings including all)`);
      await c.query(`alter table ${SCHEMA}.center_settings drop column wa_result_template, drop column wa_result_student_template,
        drop column wa_exam_template, drop column wa_exam_student_template, drop column marks_recitation_enabled, drop column marks_homework_enabled,
        drop column marks_recitation_max, drop column marks_homework_max`);
      await c.query(`create table ${SCHEMA}.roles (like public.roles including all)`);
      await c.query(`create table ${SCHEMA}.groups (like public.groups including all)`);
      await c.query(`insert into ${SCHEMA}.students (code, name_ar) select 'L10-' || g, 'طالب ' || g from generate_series(1, 5) g`);
      await c.query(`insert into ${SCHEMA}.attendance (session_id, student_id, group_id, session_date, status) values (1, 1, 1, current_date, 'present')`);
      await c.query(`insert into ${SCHEMA}.center_settings (id, name_ar) values (1, 'مركز')`);
    } finally {
      c.release();
    }
  }

  const dropSchema = async () => {
    await live.query(`drop schema if exists ${SCHEMA} cascade`);
  };

  /** The migration in one transaction with the migrator's settings; resolves with 'migrated' or the error's message. */
  async function runMigration(m: pg.PoolClient): Promise<string> {
    try {
      await m.query('begin');
      await m.query(`set local search_path to ${SCHEMA}, public`);
      await m.query("set local statement_timeout = 0; set local lock_timeout = '10s'");
      for (const st of statements) await m.query(st);
      await m.query('commit');
      return 'migrated';
    } catch (e) {
      await m.query('rollback').catch(() => undefined);
      return `failed: ${(e as Error).message}`;
    }
  }

  const within = <T>(p: Promise<T>, ms: number): Promise<T | 'waiting'> => Promise.race([p, new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), ms))]);

  for (const order of [
    { name: 'students then attendance (the sheet\'s save)', first: 'select id from %s.students where id = 1 for update', then: "insert into %s.attendance (session_id, student_id, group_id, session_date, status) values (2, 2, 1, current_date, 'absent')" },
    { name: 'attendance then students (removing a guest)', first: 'select id from %s.attendance where student_id = 1 for update', then: 'select id from %s.students where id = 1 for update' },
  ]) {
    it(`app takes ${order.name}: both finish, the app never waits for the migration`, async () => {
      await setup();
      const app = await live.connect();
      const m = await live.connect();
      try {
        await app.query('begin');
        await app.query(order.first.replace('%s', SCHEMA));
        const migration = runMigration(m);
        // the migration keeps trying (it holds nothing) while the app goes on
        expect(await within(migration, 400)).toBe('waiting');
        const t0 = Date.now();
        await app.query(order.then.replace('%s', SCHEMA));
        expect(Date.now() - t0).toBeLessThan(300);
        await app.query('commit');
        expect(await migration).toBe('migrated');
        const cols = await live.query(`select count(*)::int as n from information_schema.columns where table_schema = $1
          and table_name = 'students' and column_name = 'results_token'`, [SCHEMA]);
        expect(cols.rows[0]).toEqual({ n: 1 });
      } finally {
        await app.query('rollback').catch(() => undefined);
        app.release();
        m.release();
        await dropSchema();
      }
    });
  }
});
