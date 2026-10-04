/**
 * Review #10: promoting a waitlisted enrollment, or reactivating a withdrawn one, bills from the activation day —
 * never from the original start date — and never bills a period twice. Exercised through the generic engine
 * (PATCH enrollment.state), the path the web app uses.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cairoToday } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../../src/registry/engine.service.js';
import { registerDomainHooks } from '../../../src/modules/groups/domain-hooks.js';
import { activationStartDate, enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { ensureMonthlyCharges } from '../../../src/modules/billing/plans.js';
import { one } from '../../../src/modules/billing/sql.js';
import { M0, charges, dbUp, enrollmentIdOf, inTenant, inTx, live, makeStudent, makeWorld, month, perPeriod, pool } from '../billing-fixes/world.js';

const engine = new EngineService();
const today = cairoToday();

beforeAll(() => registerDomainHooks());
afterAll(() => pool.end());

describe('activationStartDate (pure)', () => {
  it('is the latest of the enrollment start, the group start and today', () => {
    expect(activationStartDate('2026-09-01', '2026-08-15', '2026-10-03')).toBe('2026-10-03');
    expect(activationStartDate('2026-11-01', '2026-11-01', '2026-10-03')).toBe('2026-11-01');
    expect(activationStartDate('2026-09-01', '2026-10-10', '2026-10-03')).toBe('2026-10-10');
  });
});

describe.skipIf(!dbUp)('activation bills from the activation day (#10)', () => {
  it('waitlist promotion: no charge before today, and the enrollment starts today', async () => {
    const w = await makeWorld({ capacity: 1 });
    const [a, b] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [a], startDate: month(-1) }, 1));
    const wait = await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [b], startDate: month(-1), waitlist: true }, 1));
    expect(wait.waitlisted).toEqual([b]);
    const ea = await enrollmentIdOf(a, w.groupId);
    const eb = await enrollmentIdOf(b, w.groupId, 'waitlist');

    await inTenant(() => engine.update('enrollment', ea, { state: 'withdrawn' }));
    await inTenant(() => engine.update('enrollment', eb, { state: 'active' }));

    const billed = live(await charges(b, w.groupId));
    expect(billed.length).toBeGreaterThan(0);
    expect(billed.every((c) => c.dueDate >= today), JSON.stringify(billed)).toBe(true);
    expect(billed.every((c) => c.periodMonth! >= M0)).toBe(true);
    expect(billed.some((c) => c.periodMonth === month(-1))).toBe(false);
    const e = await inTenant(() => one<{ startDate: string }>(tdb(), sql`select start_date as "startDate" from enrollments where id = ${eb}`));
    expect(e!.startDate).toBe(today);
  });

  it('reactivation after a withdrawal: billing restarts today, keeps the discount, no period twice', async () => {
    const w = await makeWorld({ plan: { amount: 300, registrationFee: 50 } });
    const sid = await makeStudent(w.gradeId);
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [sid], startDate: month(-1), discountType: 'percent', discountValue: 10 }, 1));
    const eid = await enrollmentIdOf(sid, w.groupId);
    const before = await charges(sid, w.groupId);

    await inTenant(() => engine.update('enrollment', eid, { state: 'withdrawn' }));
    await inTenant(() => engine.update('enrollment', eid, { state: 'active' }));
    // the months already billed stay; the reactivated plan bills next month when it starts
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: month(1) }));

    const after = await charges(sid, w.groupId);
    const counts = perPeriod(after);
    expect(Object.values(counts).every((n) => n === 1), JSON.stringify(counts)).toBe(true);
    expect(live(after).filter((c) => c.kind === 'registration')).toHaveLength(1);
    const added = after.filter((c) => !before.some((o) => o.id === c.id));
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((c) => c.dueDate >= today && c.periodMonth! >= M0), JSON.stringify(added)).toBe(true);
    expect(added.every((c) => c.discountAmount === 30)).toBe(true);
    expect(added.some((c) => c.periodMonth === month(1))).toBe(true);
    const plan = await inTenant(() => one<{ discountType: string; discountValue: number; startDate: string }>(tdb(), sql`
      select discount_type as "discountType", discount_value::float8 as "discountValue", start_date as "startDate"
      from student_plans where enrollment_id = ${eid} and state = 'active'`));
    expect(plan).toEqual({ discountType: 'percent', discountValue: 10, startDate: today });
  });

  it('an enrollment created through the engine with a past start date is still billed from that date', async () => {
    const w = await makeWorld();
    const sid = await makeStudent(w.gradeId);
    const rec = await inTenant(() => engine.create('enrollment', { studentId: sid, groupId: w.groupId, startDate: month(-1) }));
    const billed = live(await charges(sid, w.groupId));
    expect(billed[0]).toMatchObject({ periodMonth: month(-1), enrollmentId: rec['id'] });
  });
});
