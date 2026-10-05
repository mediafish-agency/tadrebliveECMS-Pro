/**
 * The «attendance not taken» sweep against the domain test DB: a session that ended 15+ minutes ago without
 * attendance → exactly ONE notification (to its teacher and the attendance:mark holders who are not teacher-limited),
 * however many ticks / job instances run; a session whose attendance was saved, or that has not ended yet, → none.
 * Only active centers with an open pool are swept, and only on this schema version.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../src/db/types.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { AttendanceSweepJob } from '../../src/modules/notifications/attendance-sweep.job.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, enroll, type Basics } from '../domain/sessions/fixtures.js';
import { TEST_TENANT, countNotifications, mkTeacher, mkUser, openNotifDb, receivers, keepActive, type TestUser } from './fixtures.js';

const { db, end, up } = await openNotifDb();

class TestSweep extends AttendanceSweepJob {
  leases = 0;
  constructor(private readonly centers: TenantRecord[], private readonly open = true) {
    super();
  }
  protected override activeCenters(): TenantRecord[] {
    return this.centers;
  }
  protected override lease(): { db: TenantConn; release: () => void } | null {
    if (!this.open) return null;
    this.leases++;
    return { db: db as unknown as TenantConn, release: () => this.leases-- };
  }
}

/** Cairo date + HH:mm of a moment `minutes` from now. */
function cairoAt(minutes: number): { date: string; time: string } {
  const d = new Date(Date.now() + minutes * 60_000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return { date: `${parts['year']}-${parts['month']}-${parts['day']}`, time: `${parts['hour']}:${parts['minute']}` };
}

describe.skipIf(!up)('attendance-not-taken sweep', () => {
  let b: Basics;
  let teacherId: number;
  let teacherUser: TestUser;
  let otherTeacher: TestUser;
  let marker: TestUser;
  let groupId: number;

  /** A session ending `endInMin` minutes from now (negative = in the past), 30 minutes long (same Cairo day). */
  async function session(endInMin: number): Promise<number> {
    const e = cairoAt(endInMin);
    const s = cairoAt(endInMin - 30);
    const start = s.date === e.date ? s.time : '00:00';
    const r = await db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time, starts_at, teacher_id)
      values (${groupId}, ${e.date}::date, ${start}::time, ${e.time}::time, (${e.date}::date + ${start}::time) at time zone 'Africa/Cairo', ${teacherId})
      on conflict (group_id, date, start_time) do nothing
      returning id`);
    return (r.rows[0] as { id: number }).id;
  }

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await mkTeacher(db);
    teacherUser = await mkUser(db, ['teacher'], { teacherId });
    otherTeacher = await mkUser(db, ['teacher'], { teacherId: await mkTeacher(db) });
    marker = await mkUser(db, ['assistant']); // attendance:mark, not teacher-limited
    groupId = await createGroup(db, b, { teacherId, schedule: [] });
  });
  afterAll(() => end());
  keepActive(db, () => [teacherUser, otherTeacher, marker]);

  it('exactly one notification per untaken session, none once attendance is saved or before the end', async () => {
    const due = await session(-60);
    const taken = await session(-120);
    const notYet = await session(-5); // ended 5 minutes ago: not yet
    const [st] = await createStudents(db, b, 1);
    await enroll(db, groupId, [st!]);
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, taken, [{ studentId: st!, status: 'present' }], null, teacherUser.id)));

    const job = new TestSweep([TEST_TENANT]);
    const r1 = await job.tick();
    expect(r1).toMatchObject({ centers: 1, skipped: 0, failed: 0 });
    await job.tick();
    await new TestSweep([TEST_TENANT]).tick(); // a restart

    expect(await countNotifications(db, sql`n.dedupe_key = ${`att-missing:${due}`}`)).toBe(1);
    expect(await countNotifications(db, sql`n.dedupe_key in (${`att-missing:${taken}`}, ${`att-missing:${notYet}`})`)).toBe(0);
    const users = [teacherUser.id, otherTeacher.id, marker.id];
    expect(await receivers(db, users, sql`n.dedupe_key = ${`att-missing:${due}`}`)).toEqual([teacherUser.id, marker.id].sort((a, b2) => a - b2));
    const n = (await db.execute(sql`select kind, params, link from notifications where dedupe_key = ${`att-missing:${due}`}`)).rows[0];
    expect(n).toMatchObject({ kind: 'attendance.not_taken', link: `/attendance/${due}`, params: { sessionId: due, groupId } });
    expect(job.leases).toBe(0); // every lease released
  });

  it('skips a center without an open pool, and a center on another schema version', async () => {
    const closed = await new TestSweep([TEST_TENANT], false).tick();
    expect(closed).toMatchObject({ centers: 0, skipped: 1 });
    const older = await new TestSweep([{ ...TEST_TENANT, schemaVersion: TEST_TENANT.schemaVersion - 1 }]).tick();
    expect(older).toMatchObject({ centers: 0, skipped: 0 });
  });
});
