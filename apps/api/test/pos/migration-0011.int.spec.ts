/**
 * Tenant migration 0011_pos_kiosk, run on a scratch schema (copies of the tables as they were before it) inside a
 * transaction that is rolled back, so the shared test database is left as it was (ECMS_DOMAIN_TEST_DB):
 * - center_settings.self_checkin_before_min: default 30 on the existing row, the 0–180 check validated and enforced;
 * - the three indexes; the system role `kiosk` with kiosk:checkin only, in a center already seeded (a new center gets it
 *   from its seed, after the other system roles);
 * - a center's own role already named `kiosk` is left exactly as it is;
 * - a second run changes nothing;
 * - under live traffic (committed scratch tables, a second connection playing the app: the student row locked, then a
 *   payment written), the migration holds nothing while it waits, and finishes once the app's transaction is over.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SEEDED_ROLES } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 3 });
const dbUp = await pool.query('select 1 from exam_results limit 1').then(() => true, () => false);
afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0011_pos_kiosk.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

type Client = pg.PoolClient;

/** The tables 0011 touches, as before it (no column, no indexes), in `schema`. */
async function tablesBefore(c: Client, schema: string): Promise<void> {
  await c.query(`create schema ${schema}`);
  for (const t of ['students', 'payments', 'refunds']) await c.query(`create table ${schema}.${t} (like public.${t} including all excluding indexes)`);
  await c.query(`create table ${schema}.center_settings (like public.center_settings including all excluding indexes)`);
  await c.query(`alter table ${schema}.center_settings drop column if exists self_checkin_before_min`);
  await c.query(`create table ${schema}.roles (like public.roles including all)`);
  await c.query(`insert into ${schema}.center_settings (id, name_ar) values (1, 'مركز')`);
  await c.query(`insert into ${schema}.students (code, name_ar) select 'M11-' || g, 'طالب ' || g from generate_series(1, 5) g`);
}

async function scratch(fn: (c: Client) => Promise<void>, roles = `('owner', 'المالك', '{*}', true), ('teacher', 'المدرس', '{attendance:mark}', true)`): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await tablesBefore(c, 'm0011_test');
    if (roles) await c.query(`insert into m0011_test.roles (key, name_ar, permissions, is_system) values ${roles}`);
    await c.query('set local search_path to m0011_test, public');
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

const roleRows = async (c: Client) =>
  (await c.query<{ key: string; name_ar: string; name_en: string | null; permissions: string[]; is_system: boolean }>(
    'select key, name_ar, name_en, permissions, is_system from roles order by key')).rows;

describe.skipIf(!dbUp)(`migration 0011: POS and self check-in (ecms_t_${NAME})`, () => {
  it('adds self_checkin_before_min (30 on the existing row) with its 0–180 check, validated', async () => {
    await scratch(async (c) => {
      await migrate(c);
      expect((await c.query('select self_checkin_before_min as v from center_settings')).rows).toEqual([{ v: 30 }]);
      const chk = await c.query(`select convalidated from pg_constraint where conname = 'center_settings_self_checkin_chk'
        and connamespace = 'm0011_test'::regnamespace`);
      expect(chk.rows).toEqual([{ convalidated: true }]);
      expect(await code(c, 'update center_settings set self_checkin_before_min = 0')).toBeUndefined();
      expect(await code(c, 'update center_settings set self_checkin_before_min = 180')).toBeUndefined();
      expect(await code(c, 'update center_settings set self_checkin_before_min = 181')).toBe('23514');
      expect(await code(c, 'update center_settings set self_checkin_before_min = -1')).toBe('23514');
    });
  });

  it('creates the three indexes', async () => {
    await scratch(async (c) => {
      await migrate(c);
      const idx = await c.query<{ indexname: string; indexdef: string }>(`select indexname, indexdef from pg_indexes where schemaname = 'm0011_test'
        and indexname in ('payments_received_by_created_idx', 'refunds_paid_by_created_idx', 'students_code_lower_idx') order by 1`);
      expect(idx.rows.map((r) => r.indexname)).toEqual(['payments_received_by_created_idx', 'refunds_paid_by_created_idx', 'students_code_lower_idx']);
      expect(idx.rows[2]!.indexdef).toContain('lower(code)');
    });
  });

  it('adds the system role kiosk with kiosk:checkin only; the other roles are untouched', async () => {
    await scratch(async (c) => {
      await migrate(c);
      expect(await roleRows(c)).toEqual([
        { key: 'kiosk', name_ar: 'جهاز الحضور الذاتي', name_en: 'Self check-in kiosk', permissions: ['kiosk:checkin'], is_system: true },
        { key: 'owner', name_ar: 'المالك', name_en: null, permissions: ['*'], is_system: true },
        { key: 'teacher', name_ar: 'المدرس', name_en: null, permissions: ['attendance:mark'], is_system: true },
      ]);
    });
  });

  it('a center not seeded yet (provisioning migrates first): no role; the seed adds kiosk after the others', async () => {
    await scratch(async (c) => {
      await migrate(c);
      expect(await roleRows(c)).toEqual([]);
      // what seedTenant does next: SEEDED_ROLES in order, the kiosk last
      for (const r of SEEDED_ROLES) {
        await c.query('insert into roles (key, name_ar, name_en, permissions, is_system) values ($1, $2, $3, $4, true) on conflict (key) do nothing',
          [r.key, r.nameAr, r.nameEn, r.permissions]);
      }
      const keys = (await c.query<{ key: string }>('select key from roles order by id')).rows.map((r) => r.key);
      expect(keys).toEqual(SEEDED_ROLES.map((r) => r.key));
      expect(keys.at(-1)).toBe('kiosk');
      expect(keys[0]).toBe('owner');
    }, '');
  });

  it('leaves a center\'s own role named kiosk exactly as it is', async () => {
    await scratch(async (c) => {
      await migrate(c);
      expect((await roleRows(c)).find((r) => r.key === 'kiosk')).toEqual(
        { key: 'kiosk', name_ar: 'كشك الدخول', name_en: null, permissions: ['attendance:mark', 'student:read'], is_system: false });
    }, `('kiosk', 'كشك الدخول', '{attendance:mark,student:read}', false)`);
  });

  it('runs again without changing anything', async () => {
    await scratch(async (c) => {
      await migrate(c);
      await c.query('update center_settings set self_checkin_before_min = 45');
      const snap = async () => ({
        settings: (await c.query('select * from center_settings')).rows,
        roles: await roleRows(c),
        idx: (await c.query("select indexname from pg_indexes where schemaname = 'm0011_test' order by 1")).rows,
        cons: (await c.query("select conname from pg_constraint where connamespace = 'm0011_test'::regnamespace order by 1")).rows,
      });
      const before = await snap();
      await migrate(c);
      expect(await snap()).toEqual(before);
    });
  });
});

describe.skipIf(!dbUp)('migration 0011 under live traffic (holds nothing while it waits)', () => {
  const SCHEMA = `m0011_lock_${process.pid}`;

  it('the app locks a student then writes a payment: it never waits for the migration, which finishes after it', async () => {
    const setup = await pool.connect();
    try {
      await setup.query(`drop schema if exists ${SCHEMA} cascade`);
      await tablesBefore(setup, SCHEMA);
    } finally {
      setup.release();
    }
    const app = await pool.connect();
    const m = await pool.connect();
    const within = <T>(p: Promise<T>, ms: number): Promise<T | 'waiting'> => Promise.race([p, new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), ms))]);
    try {
      // collectPayment's order: the student row, then the payment (ROW EXCLUSIVE on payments: the migration's SHARE waits)
      await app.query('begin');
      await app.query(`select id from ${SCHEMA}.students where id = (select min(id) from ${SCHEMA}.students) for update`);
      await app.query(`insert into ${SCHEMA}.payments (receipt_no, student_id, amount) values ('RC-L11-1', (select min(id) from ${SCHEMA}.students), 10)`);
      const migration = (async () => {
        try {
          await m.query('begin');
          await m.query(`set local search_path to ${SCHEMA}, public`);
          await m.query("set local statement_timeout = 0; set local lock_timeout = '10s'");
          for (const st of MIGRATION) await m.query(st);
          await m.query('commit');
          return 'migrated';
        } catch (e) {
          await m.query('rollback').catch(() => undefined);
          return `failed: ${(e as Error).message}`;
        }
      })();
      expect(await within(migration, 400)).toBe('waiting');
      // the migration keeps trying and holds nothing: the app reads the settings and writes a refund without waiting
      const t0 = Date.now();
      await app.query(`select * from ${SCHEMA}.center_settings`);
      await app.query(`insert into ${SCHEMA}.refunds (refund_no, student_id, amount, reason, breakdown) values
        ('RF-L11-1', (select min(id) from ${SCHEMA}.students), 5, 'سبب', '{}'::jsonb)`);
      await app.query(`update ${SCHEMA}.students set notes = 'x' where id = (select min(id) from ${SCHEMA}.students)`);
      expect(Date.now() - t0).toBeLessThan(300);
      await app.query('commit');
      expect(await migration).toBe('migrated');
      const v = await pool.query(`select self_checkin_before_min as v from ${SCHEMA}.center_settings`);
      expect(v.rows).toEqual([{ v: 30 }]);
    } finally {
      await app.query('rollback').catch(() => undefined);
      app.release();
      m.release();
      await pool.query(`drop schema if exists ${SCHEMA} cascade`);
    }
  });
});
