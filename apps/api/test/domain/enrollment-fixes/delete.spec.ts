/**
 * Review #23: hard-deleting an enrollment (engine DELETE) must not leave its student plan active and its
 * installments billing. With money applied to its charges the delete is refused (409 in_use, withdraw instead);
 * without, the plan is closed and every charge cancelled. Exercised through the engine + registered hooks.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { getHooks } from '../../../src/registry/hooks.js';
import { GroupsModule } from '../../../src/modules/groups/groups.module.js';
import { BillingModule } from '../../../src/modules/billing/billing.module.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { one, rows } from '../../../src/modules/billing/sql.js';
import { M0, actor, charges, dbUp, enrollmentIdOf, inTenant, inTx, live, makeStudent, makeWorld, pool } from '../billing-fixes/world.js';

const engine = new EngineService();

beforeAll(async () => {
  // the real wiring: both modules register their hooks on init (merged per model)
  const mod = await Test.createTestingModule({ imports: [GroupsModule, BillingModule] }).compile();
  await mod.init();
  await mod.close();
});
afterAll(() => pool.end());

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
}

describe('hook wiring', () => {
  it('BillingModule adds enrollment beforeDelete without dropping the domain hooks', () => {
    const h = getHooks('enrollment');
    expect(h.beforeDelete).toBeTypeOf('function');
    expect(h.beforeCreate).toBeTypeOf('function');
    expect(h.afterUpdate).toBeTypeOf('function');
  });
});

describe.skipIf(!dbUp)('deleting an enrollment (#23)', () => {
  it('without payments: the enrollment goes, its plan is closed and its charges cancelled', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    const planIds = (await inTenant(() => rows<{ id: number }>(tdb(), sql`select id from student_plans where enrollment_id = ${eid}`))).map((p) => p.id);
    expect(planIds).toHaveLength(1);

    await inTenant(() => engine.remove('enrollment', eid));

    const gone = await inTenant(() => one<{ id: number }>(tdb(), sql`select id from enrollments where id = ${eid}`));
    expect(gone).toBeUndefined();
    const plan = await inTenant(() => one<{ state: string }>(tdb(), sql`select state from student_plans where id = ${planIds[0]!}`));
    expect(plan!.state).toBe('closed');
    expect(live(await charges(sid, w.groupId))).toEqual([]);
    expect(await inTenant(() => studentBalance(tdb(), sid))).toMatchObject({ totalOpen: 0, overdue: 0, dueNow: 0 });
  });

  it('with a payment applied: 409 in_use and nothing changes', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: M0 }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: 100, method: 'cash' }, null, actor));
    const before = await charges(sid, w.groupId);

    expect(await failure(inTenant(() => engine.remove('enrollment', eid)))).toEqual({ status: 409, code: 'in_use' });

    const still = await inTenant(() => one<{ state: string }>(tdb(), sql`select state from enrollments where id = ${eid}`));
    expect(still!.state).toBe('active');
    expect(await charges(sid, w.groupId)).toEqual(before);
  });
});
