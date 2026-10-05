/**
 * Review #26: when a group closes or its end date moves earlier, closeBillingAfter(tx, {groupId, after}) cancels
 * the monthly charges for periods after the group's last day (prepaid ones too: their money becomes credit).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { addDays } from '@ecms/shared';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { enrollStudents } from '../../../src/modules/groups/enrollment.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { closeBillingAfter } from '../../../src/modules/billing/plans.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { M0, actor, billAhead, charges, dbUp, inTenant, inTx, live, makeStudent, makeWorld, month, pool } from './world.js';

afterAll(() => pool.end());

describe.skipIf(!dbUp)('group ends earlier: monthly billing stops (#26)', () => {
  it('cancels the months after the new end, moves prepaid months to credit, keeps the rest', async () => {
    const w = await makeWorld();
    const [payer, debtor] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    await inTx((tx) => enrollStudents(tx, w.groupId, { studentIds: [payer, debtor], startDate: M0 }, 1));
    expect(await billAhead([payer, debtor], 5)).toBe(10); // M+1..M+5 have started
    await inTx((tx) => collectPayment(tx, { studentId: payer, amount: 900, method: 'cash' }, null, actor)); // M0, M+1, M+2

    const lastDay = addDays(month(1), 14); // group now ends mid next month
    const cancelled = await inTx((tx) => closeBillingAfter(tx, { groupId: w.groupId, after: lastDay }));
    expect(cancelled).toBe(8); // M+2..M+5 for both students

    for (const sid of [payer, debtor]) {
      expect(live(await charges(sid, w.groupId)).map((c) => c.periodMonth)).toEqual([M0, month(1)]);
    }
    expect(await inTenant(() => studentBalance(tdb(), payer))).toMatchObject({ credit: 300, totalOpen: 0 });
    expect((await inTenant(() => studentBalance(tdb(), debtor))).totalOpen).toBe(600);

    // idempotent: nothing left to cancel
    expect(await inTx((tx) => closeBillingAfter(tx, { groupId: w.groupId, after: lastDay }))).toBe(0);
  });

  it('leaves other groups and non-monthly charges alone', async () => {
    const a = await makeWorld();
    const b = await makeWorld({ plan: { amount: 900, type: 'full_course' } });
    const sid = await makeStudent(a.gradeId);
    await inTx((tx) => enrollStudents(tx, a.groupId, { studentIds: [sid], startDate: M0 }, 1));
    await inTx((tx) => enrollStudents(tx, b.groupId, { studentIds: [sid], startDate: addDays(M0, 40) }, 1));
    await billAhead([sid], 5);
    expect(await inTx((tx) => closeBillingAfter(tx, { groupId: b.groupId, after: M0 }))).toBe(0);
    expect(live(await charges(sid, a.groupId))).toHaveLength(6);
    expect(live(await charges(sid, b.groupId))).toMatchObject([{ kind: 'full', amount: 900 }]);
  });
});
