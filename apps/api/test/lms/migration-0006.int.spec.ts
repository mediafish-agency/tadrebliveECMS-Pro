/**
 * Tenant migration 0006_lms_integration: the installments triggers (ecms_lms_enqueue) mark (student, month) dirty in
 * lms_queue exactly when a monthly installment's settled state flips, its group changes, or a settled one is deleted —
 * and only while lms_settings.enabled; the role data SQL grants the LMS permissions once. Every case runs in a
 * transaction that is rolled back, so the shared test database is left as it was. Local DB
 * `scripts/dev-tenant-db.sh <name>`; ECMS_LMS_TEST_DB (else ECMS_DOMAIN_TEST_DB, else 'a4') = <name>. Skipped when the
 * database is not reachable or has no migration 0006.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SEEDED_ROLES } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_LMS_TEST_DB'] ?? process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from lms_queue limit 1').then(() => true, () => false);
afterAll(() => pool.end());

type Client = pg.PoolClient;

/** Run `fn` in a transaction that is always rolled back. */
async function tx(fn: (c: Client) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await fn(c);
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

const enable = (c: Client, on: boolean) => c.query('update lms_settings set enabled = $1 where id = 1', [on]);

async function student(c: Client, code: string): Promise<number> {
  const r = await c.query<{ id: number }>("insert into students (code, name_ar) values ($1, 'طالب اختبار المنصة') returning id", [code]);
  return r.rows[0]!.id;
}

async function installment(c: Client, studentId: number, o: { kind?: string; month?: string | null; amount?: number; discount?: number; paid?: number; state?: string; groupId?: number | null } = {}): Promise<number> {
  const r = await c.query<{ id: number }>(
    `insert into installments (student_id, kind, period_month, due_date, amount, discount_amount, paid_amount, state, group_id)
     values ($1, $2, $3::date, coalesce($3::date, '2026-10-01'::date), $4, $5, $6, $7, $8) returning id`,
    [studentId, o.kind ?? 'monthly', o.month === undefined ? '2026-10-01' : o.month, o.amount ?? 300, o.discount ?? 0, o.paid ?? 0, o.state ?? 'open', o.groupId ?? null],
  );
  return r.rows[0]!.id;
}

/** A group (with its own subject, teacher, grade and plan) for the group-change case. */
async function group(c: Client, code: string): Promise<number> {
  const one = async (q: string, params: unknown[] = []) => (await c.query<{ id: number }>(q, params)).rows[0]!.id;
  const subject = await one("insert into subjects (name_ar) values ('مادة اختبار المنصة') returning id");
  const teacher = await one("insert into teachers (name_ar) values ('مدرس اختبار المنصة') returning id");
  const grade = await one("insert into grades (stage, name_ar) values ('secondary', 'صف اختبار المنصة') returning id");
  const plan = await one("insert into payment_plans (name_ar, type, amount) values ('خطة اختبار المنصة', 'monthly', 300) returning id");
  return one(
    "insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id) values ($1, $1, $2, $3, $4, '2026-09-01', $5) returning id",
    [code, subject, teacher, grade, plan],
  );
}

/**
 * The queued pairs ('<student>:<YYYY-MM-DD>') of this spec's students (codes 'LMS-T…'), then empties them so the next
 * step starts clean. Only ours: other specs on the shared database (lms.int.spec.ts keeps the integration enabled while
 * it runs) commit queue rows of their own students at any time.
 */
async function drain(c: Client): Promise<string[]> {
  const r = await c.query<{ k: string }>(`delete from lms_queue where student_id in (select id from students where code like 'LMS-T%')
    returning student_id || ':' || period_month::text as k`);
  return r.rows.map((x) => x.k).sort();
}

describe.skipIf(!dbUp)(`migration 0006: installments → lms_queue triggers (ecms_t_${NAME})`, () => {
  it('a full payment queues the (student, month); an unpaid insert and a partial payment do not', async () => {
    await tx(async (c) => {
      await enable(c, true);
      await drain(c);
      const s = await student(c, 'LMS-T1');
      const i = await installment(c, s);
      expect(await drain(c)).toEqual([]);
      await c.query('update installments set paid_amount = 100 where id = $1', [i]);
      expect(await drain(c)).toEqual([]);
      await c.query('update installments set paid_amount = 300 where id = $1', [i]);
      expect(await drain(c)).toEqual([`${s}:2026-10-01`]);
      // paid → state 'paid' with the same residual: no flip, nothing
      await c.query("update installments set state = 'paid' where id = $1", [i]);
      expect(await drain(c)).toEqual([]);
      // a void takes the money back: unsettled → queued again
      await c.query("update installments set paid_amount = 0, state = 'open' where id = $1", [i]);
      expect(await drain(c)).toEqual([`${s}:2026-10-01`]);
    });
  });

  it('does nothing while the integration is disabled', async () => {
    await tx(async (c) => {
      await enable(c, false);
      await drain(c);
      const s = await student(c, 'LMS-T2');
      const i = await installment(c, s);
      await c.query('update installments set paid_amount = 300 where id = $1', [i]);
      await installment(c, s, { month: '2026-11-01', discount: 300 });
      await c.query('delete from installments where id = $1', [i]);
      expect(await drain(c)).toEqual([]);
    });
  });

  it('queues a month inserted already settled (100% discount) and re-queues a pending row (due_at bumped)', async () => {
    await tx(async (c) => {
      await enable(c, true);
      await drain(c);
      const s = await student(c, 'LMS-T3');
      await c.query("insert into lms_queue (student_id, period_month, due_at) values ($1, '2026-10-01', now() - interval '1 hour')", [s]);
      await installment(c, s, { discount: 300 });
      const r = await c.query<{ fresh: boolean }>("select due_at >= now() - interval '1 second' as fresh from lms_queue where student_id = $1", [s]);
      expect(r.rows).toEqual([{ fresh: true }]);
      expect(await drain(c)).toEqual([`${s}:2026-10-01`]);
    });
  });

  it('cancel / waive / delete of a settled month and a group change queue it; unsettled or non-monthly rows do not', async () => {
    await tx(async (c) => {
      await enable(c, true);
      const s = await student(c, 'LMS-T4');
      const a = await installment(c, s, { month: '2026-10-01', paid: 300 });
      const b = await installment(c, s, { month: '2026-11-01', paid: 300 });
      const u = await installment(c, s, { month: '2026-12-01' });
      const reg = await installment(c, s, { kind: 'registration', month: null, amount: 50 });
      await drain(c);

      await c.query("update installments set state = 'cancelled' where id = $1", [a]);
      expect(await drain(c)).toEqual([`${s}:2026-10-01`]);
      await c.query("update installments set state = 'waived' where id = $1", [u]); // unsettled → unsettled
      expect(await drain(c)).toEqual([]);
      await c.query('update installments set paid_amount = 50 where id = $1', [reg]); // registration fee settled
      expect(await drain(c)).toEqual([]);

      const groupId = await group(c, 'LMS-G4');
      await c.query('update installments set group_id = $2 where id = $1', [b, groupId]);
      expect(await drain(c)).toEqual([`${s}:2026-11-01`]);
      await c.query('update installments set note = $2 where id = $1', [b, 'ملاحظة']); // unrelated column
      expect(await drain(c)).toEqual([]);
      await c.query('delete from installments where id = $1', [b]);
      expect(await drain(c)).toEqual([`${s}:2026-11-01`]);
      await c.query('delete from installments where id = $1', [u]); // waived: was not settled
      expect(await drain(c)).toEqual([]);
    });
  });

  it('an update that moves a settled month to another month queues both pairs', async () => {
    await tx(async (c) => {
      await enable(c, true);
      const s = await student(c, 'LMS-T5');
      const a = await installment(c, s, { month: '2026-10-01' });
      await drain(c);
      // settled on the way: the new pair, and the old one too (reconcile is level-based, an extra pair is harmless)
      await c.query("update installments set period_month = '2026-11-01', paid_amount = 300 where id = $1", [a]);
      expect(await drain(c)).toEqual([`${s}:2026-10-01`, `${s}:2026-11-01`]);
      await c.query("update installments set period_month = '2026-12-01', paid_amount = 0 where id = $1", [a]);
      expect(await drain(c)).toEqual([`${s}:2026-11-01`, `${s}:2026-12-01`].sort());
    });
  });
});

/* ------------------------------------------------------------------ role data */

const DATA_SQL = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0006_lms_integration.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
  .filter((s) => /^UPDATE roles\b/i.test(s));

describe.skipIf(!dbUp)('migration 0006: role permissions data', () => {
  it('grants the LMS permissions to the seeded admin / accountant / secretary once, matching SEEDED_ROLES', async () => {
    expect(DATA_SQL).toHaveLength(2);
    await tx(async (c) => {
      await c.query('create schema m0006_test');
      await c.query('create table m0006_test.roles (like public.roles including all)');
      await c.query('set local search_path to m0006_test, public');
      const old = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions.filter((p) => !p.startsWith('lms'));
      for (const key of ['owner', 'admin', 'secretary', 'accountant', 'teacher', 'assistant']) {
        await c.query('insert into roles (key, name_ar, permissions, is_system) values ($1, $1, $2, true)', [key, key === 'owner' ? ['*'] : old(key)]);
      }
      // a custom role that happens to be called like nothing seeded, and one already holding a permission
      await c.query("insert into roles (key, name_ar, permissions, is_system) values ('custom', 'مخصص', '{lms:sync}', false)");
      await c.query("update roles set permissions = permissions || '{lms:sync}' where key = 'secretary'");

      for (const s of DATA_SQL) await c.query(s);
      const read = async () => Object.fromEntries((await c.query<{ key: string; permissions: string[] }>('select key, permissions from roles')).rows.map((r) => [r.key, r.permissions]));
      const after = await read();
      const lms = (p: string[]) => p.filter((x) => x.startsWith('lms'));
      expect(lms(after['admin']!)).toEqual(['lms:manage', 'lms:sync', 'lms-subscription:read', 'lms-subscription:export']);
      expect(lms(after['accountant']!)).toEqual(['lms:sync', 'lms-subscription:read']);
      expect(lms(after['secretary']!)).toEqual(['lms:sync', 'lms-subscription:read']);
      expect(after['owner']).toEqual(['*']);
      expect(lms(after['teacher']!)).toEqual([]);
      expect(lms(after['assistant']!)).toEqual([]);
      expect(after['custom']).toEqual(['lms:sync']);
      // the same LMS grants as a new center's seed (admin also gets the engine's other lms-subscription actions there)
      for (const key of ['accountant', 'secretary']) {
        expect(new Set(after[key]), key).toEqual(new Set(SEEDED_ROLES.find((r) => r.key === key)!.permissions));
      }

      for (const s of DATA_SQL) await c.query(s);
      expect(await read()).toEqual(after);
    });
  });
});
