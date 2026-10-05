/**
 * The daily pass (digests.ts) against the domain test DB: the monthly-billing summary and the overdue digest are sent
 * once per date — a second tick or a NEW job instance sends nothing more; yesterday's untaken sessions are caught up
 * with the sweep's keys; retention deletes old notifications (receipts cascade) and old notifications nobody holds,
 * and keeps the rest.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { addOpeningBalance } from '../../src/modules/billing/plans.js';
import { MonthlyBillingJob } from '../../src/modules/billing/monthly-billing.job.js';
import { dailyNotifications, deliverSessionDigests, purgeNotifications } from '../../src/modules/notifications/digests.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, today, type Basics } from '../domain/sessions/fixtures.js';
import { RUN, TEST_TENANT, countNotifications, mkStudent, mkTeacher, mkUser, openNotifDb, receivers, keepActive, type TestUser } from './fixtures.js';

const { db, end, up } = await openNotifDb();

/** A job instance that only runs the daily notifications (no billing of the shared test DB). */
class NotifyOnlyJob extends MonthlyBillingJob {
  run(dbh: TenantDb, t: TenantRecord, asOf: string, billed: number): Promise<void> {
    return this.notifyDaily(dbh, t, asOf, billed);
  }
}

/** A date no other run of this suite used (dedupe keys are per date). */
const uniqueDate = () => addDays('2091-01-01', Math.floor(Math.random() * 3000));

describe.skipIf(!up)('daily notifications', () => {
  let b: Basics;
  let accountant: TestUser;
  let teacherUser: TestUser;
  let teacherId: number;

  beforeAll(async () => {
    b = await basics(db);
    accountant = await mkUser(db, ['accountant']);
    teacherId = await mkTeacher(db);
    teacherUser = await mkUser(db, ['teacher'], { teacherId });
    // at least one student with overdue money (one is enough: repeated runs must not pile up debtors in the shared DB)
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from student_balances where overdue >= 250`)).rows as { n: number }[];
    if (!n) {
      const s = await mkStudent(db);
      await withTenant(db, () => runInTx((tx) => addOpeningBalance(tx, s, 250, '2020-01-01')));
    }
  });
  afterAll(() => end());
  keepActive(db, () => [accountant, teacherUser]);

  it('billing summary + overdue digest once per date, across ticks and job instances', async () => {
    const asOf = uniqueDate();
    const first = await dailyNotifications(db, TEST_TENANT, asOf, { billed: 7 });
    expect(first.monthlyRan).toBeGreaterThan(0);
    expect(first.overdueDigest).toBeGreaterThan(0);
    const again = await dailyNotifications(db, TEST_TENANT, asOf, { billed: 7 });
    expect(again).toMatchObject({ monthlyRan: 0, overdueDigest: 0 });
    await new NotifyOnlyJob().run(db, TEST_TENANT, asOf, 7); // "after a restart"
    expect(await countNotifications(db, sql`n.dedupe_key in (${`monthly-billing:${asOf}`}, ${`overdue-digest:${asOf}`})`)).toBe(2);

    expect(await receivers(db, [accountant.id, teacherUser.id], sql`n.dedupe_key = ${`monthly-billing:${asOf}`}`)).toEqual([accountant.id]);
    // money never reaches the teacher
    expect(await receivers(db, [accountant.id, teacherUser.id], sql`n.dedupe_key = ${`overdue-digest:${asOf}`}`)).toEqual([accountant.id]);
    const digest = (await db.execute(sql`select params, link from notifications where dedupe_key = ${`overdue-digest:${asOf}`}`)).rows[0] as {
      params: { count: number; amount: number }; link: string;
    };
    expect(digest.params.count).toBeGreaterThan(0);
    expect(digest.params.amount).toBeGreaterThanOrEqual(250);
    expect(digest.link).toBe('/reminders?tab=due&scope=overdue');

    // nothing billed: no billing summary for that date
    const quiet = uniqueDate();
    expect((await dailyNotifications(db, TEST_TENANT, quiet, { billed: 0 })).monthlyRan).toBe(0);
    expect(await countNotifications(db, sql`n.dedupe_key = ${`monthly-billing:${quiet}`}`)).toBe(0);
  });

  it("catch-up: yesterday's sessions (not taken, absences), once each, with the sweep's keys", async () => {
    const groupId = await createGroup(db, b, { teacherId, schedule: [], startDate: addDays(today, -3) });
    const yesterday = addDays(today, -1);
    const at = (start: string, end: string) => db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time, starts_at, teacher_id)
      values (${groupId}, ${yesterday}::date, ${start}::time, ${end}::time, (${yesterday}::date + ${start}::time) at time zone 'Africa/Cairo', ${teacherId})
      returning id`).then((r) => (r.rows[0] as { id: number }).id);
    const untaken = await at('10:00', '11:00');
    const absent = await at('12:00', '13:00');
    const studs = await createStudents(db, b, 2);
    await withTenant(db, () => runInTx((tx) => enrollStudents(tx, groupId, { studentIds: studs, startDate: addDays(today, -3) }, 1)));
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, absent, studs.map((studentId) => ({ studentId, status: 'absent' as const })), null, null)));
    const only = { sessionIds: [untaken, absent] };
    const d = await deliverSessionDigests(db, { date: yesterday }, only);
    const mine = d.filter((x) => x.userId === teacherUser.id).map((x) => [x.item.kind, x.item.params['sessionId'], x.item.params['count'] ?? null]);
    expect(mine.sort()).toEqual([['attendance.absences', absent, 2], ['attendance.not_taken', untaken, null]]);
    expect(await deliverSessionDigests(db, { date: yesterday }, only)).toEqual([]);
    expect(await countNotifications(db, sql`n.dedupe_key in (${`att-missing:${untaken}`}, ${`absences:${absent}`})`)).toBe(2);
  });

  it('retention: old notifications and old orphans go, the rest stays', async () => {
    const mk = async (age: string, kind = 'import.done', receipt = true) => {
      const id = ((await db.execute(sql`
        insert into notifications (kind, category, params, ref, created_at)
        values (${kind}, ${kind === 'announcement' ? 'announcement' : 'system'}, '{}'::jsonb, ${JSON.stringify({ retention: RUN })}::jsonb, now() - ${age}::interval)
        returning id`)).rows[0] as { id: number }).id;
      if (receipt) await db.execute(sql`insert into notification_receipts (user_id, notification_id, category) values (${accountant.id}, ${id}, 'system')`);
      return id;
    };
    const old = await mk('100 days');
    const recent = await mk('10 days');
    const orphanOld = await mk('2 days', 'import.done', false);
    const orphanNew = await mk('1 hour', 'import.done', false);
    const announcement = await mk('2 days', 'announcement', false);
    // nobody holds it, but its dedupe key must stay armed until the retention
    const keyed = await mk('2 days', 'import.done', false);
    await db.execute(sql`update notifications set dedupe_key = ${`retention-test:${RUN}`} where id = ${keyed}`);
    const r = await purgeNotifications(db);
    expect(r.old).toBeGreaterThanOrEqual(1);
    expect(r.orphans).toBeGreaterThanOrEqual(1);
    const left = (await db.execute(sql`select id from notifications where ref ->> 'retention' = ${RUN} order by id`)).rows.map((x) => (x as { id: number }).id);
    expect(left).toEqual([recent, orphanNew, announcement, keyed]);
    expect(left).not.toContain(old);
    expect(left).not.toContain(orphanOld);
    const receipts = await db.execute(sql`select count(*)::int as n from notification_receipts where notification_id = ${old}`);
    expect((receipts.rows[0] as { n: number }).n).toBe(0);
  });
});
