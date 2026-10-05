/**
 * The read-only registry model `lms-subscription` through the generic engine against a real tenant DB: the current-
 * setup computed filter, the attention filter, grouping, the teacher record rule, permissions and the CRUD switches.
 * Local DB `scripts/dev-tenant-db.sh <name>`; ECMS_LMS_TEST_DB (else ECMS_ENGINE_TEST_DB, else 'a1') = <name>.
 * Skipped when the database is not reachable or has no migration 0006. Cleans up its rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LMS_ATTENTION_STATUSES, type Domain, type M2O } from '@ecms/shared';
import { EngineService } from '../../src/registry/engine.service.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { devTenantDb, testOwner, withTenant } from '../helpers/tenant-ctx.js';

const NAME = process.env['ECMS_LMS_TEST_DB'] ?? process.env['ECMS_ENGINE_TEST_DB'] ?? 'a1';
const { db, pool } = devTenantDb(NAME);
const engine = new EngineService();
const ready = await pool.query('select 1 from lms_subscriptions limit 1').then(() => true, () => false);
const CODE = `LMS-R-${Date.now().toString(36)}`;
let studentId = 0;
let saved: { environment: string; instance_id: number | null } | undefined;

const user = (roles: string[], perms: string[]): AuthUser => ({ ...testOwner, id: 99, isOwner: false, roles, perms: new Set(perms), teacherId: roles.includes('teacher') ? 5 : null });
const mine = (): Domain => ['studentId', '=', studentId];
const failure = async (p: Promise<unknown>): Promise<{ status?: number; code?: string }> => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
};

beforeAll(async () => {
  if (!ready) return;
  saved = (await pool.query<{ environment: string; instance_id: number | null }>('select environment, instance_id from lms_settings where id = 1')).rows[0];
  await pool.query("update lms_settings set environment = 'test', instance_id = 1001 where id = 1");
  studentId = (await pool.query<{ id: number }>("insert into students (code, name_ar) values ($1, 'طالب سجل المنصة') returning id", [CODE])).rows[0]!.id;
  const row = (month: string, env: string, inst: number, status: string, course: string) => pool.query(
    `insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, course_name)
     values ($1, $2, $3, $4, 'g1', $5, $6)`, [studentId, month, env, inst, status, course]);
  await row('2026-09-01', 'test', 1001, 'active', 'Physics 101');
  await row('2026-10-01', 'test', 1001, 'no_account', 'Physics 101');
  await row('2026-10-01', 'production', 7, 'failed', 'Chemistry');
});

afterAll(async () => {
  if (ready) {
    await pool.query('delete from lms_subscriptions where student_id = $1', [studentId]);
    await pool.query('delete from students where id = $1', [studentId]);
    if (saved) await pool.query('update lms_settings set environment = $1, instance_id = $2 where id = 1', [saved.environment, saved.instance_id]);
  }
  await pool.end();
});

describe.skipIf(!ready)(`registry model lms-subscription on ecms_t_${NAME}`, () => {
  it('lists the rows with the student as many2one; «الإعداد الحالي» hides the frozen environment', async () => {
    const all = await withTenant(db, () => engine.search('lms-subscription', { domain: mine(), order: 'periodMonth asc' }));
    expect(all.total).toBe(3);
    expect((all.records[0]!['studentId'] as M2O).id).toBe(studentId);
    const current = await withTenant(db, () => engine.search('lms-subscription', { domain: { and: [mine(), ['isCurrent', '=', true]] } }));
    expect(current.records.map((r) => r['status']).sort()).toEqual(['active', 'no_account']);
  });

  it('filters «تحتاج متابعة» and groups by status', async () => {
    const attention = await withTenant(db, () => engine.search('lms-subscription', { domain: { and: [mine(), ['status', 'in', [...LMS_ATTENTION_STATUSES]]] } }));
    expect(attention.records.map((r) => r['status']).sort()).toEqual(['failed', 'no_account']);
    const groups = await withTenant(db, () => engine.readGroup('lms-subscription', { domain: mine(), groupBy: ['status'] }));
    expect(groups.groups.map((g) => [g.key[0], g.count]).sort()).toEqual([['active', 1], ['failed', 1], ['no_account', 1]]);
    expect(groups.groups.find((g) => g.key[0] === 'active')!.labels[0]).toBe('مشترك');
    const months = await withTenant(db, () => engine.readGroup('lms-subscription', { domain: mine(), groupBy: ['periodMonth:month'] }));
    expect(months.groups).toHaveLength(2);
  });

  it('needs lms-subscription:read; a teacher-limited user sees nothing even with it', async () => {
    const reader = user(['accountant'], ['lms-subscription:read']);
    expect((await withTenant(db, () => engine.search('lms-subscription', { domain: mine() }), reader)).total).toBe(3);
    expect(await failure(withTenant(db, () => engine.search('lms-subscription', { domain: mine() }), user(['secretary'], ['student:read'])))).toMatchObject({ status: 403 });
    const teacher = user(['teacher'], ['lms-subscription:read']);
    expect((await withTenant(db, () => engine.search('lms-subscription', { domain: mine() }), teacher)).total).toBe(0);
  });

  it('is read-only in the engine', async () => {
    expect(await failure(withTenant(db, () => engine.create('lms-subscription', { studentId })))).toMatchObject({ status: 403, code: 'crud_disabled' });
    const id = (await withTenant(db, () => engine.search('lms-subscription', { domain: mine(), limit: 1 }))).records[0]!.id;
    expect(await failure(withTenant(db, () => engine.update('lms-subscription', id, { courseName: 'x' })))).toMatchObject({ status: 403, code: 'crud_disabled' });
    expect(await failure(withTenant(db, () => engine.remove('lms-subscription', id)))).toMatchObject({ status: 403, code: 'crud_disabled' });
  });
});
