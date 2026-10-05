/**
 * The session digests sweep against the domain test DB, limited to this spec's own sessions (the database is shared):
 *  - «attendance not taken»: a session over (15+ minutes after its end) without attendance → reported exactly once,
 *    whatever the ticks / job instances; one taken, or not over yet → never;
 *  - a user concerned by several due sessions gets ONE summary (`params.count`, link /attendance) per run, while each
 *    session keeps its own row (its dedupe key: never reported twice);
 *  - absences: the FINAL sheet once the session is over (not the first autosave), absences covered by the same lesson in
 *    another group not counted, to reminder:send holders and the teacher;
 *  - only active centers with an open pool are swept, and only on this schema version.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../src/db/types.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { AttendanceSweepJob } from '../../src/modules/notifications/attendance-sweep.job.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, today, type Basics } from '../domain/sessions/fixtures.js';
import { TEST_TENANT, countNotifications, keepActive, mkTeacher, mkUser, openNotifDb, receivers, type TestUser } from './fixtures.js';

const { db, end, up } = await openNotifDb();

class TestSweep extends AttendanceSweepJob {
  leases = 0;
  constructor(private readonly centers: TenantRecord[], private readonly only: number[], private readonly open = true) {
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
  /** never generate today's sessions of the whole shared database from a test */
  protected override async ensureToday(): Promise<void> {}
  protected override onlySessions(): readonly number[] {
    return this.only;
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

describe.skipIf(!up)('session digests sweep', () => {
  let b: Basics;
  let teacherId: number;
  let teacherUser: TestUser;
  let otherTeacher: TestUser;
  let marker: TestUser;
  let secretary: TestUser;
  let seq = 0;

  /** A group of `teacher` that started 3 days ago, no schedule (only the sessions a test inserts). */
  const group = (teacher = teacherId) => createGroup(db, b, { teacherId: teacher, schedule: [], startDate: addDays(today, -3) });

  /** A session ending `endInMin` minutes from now (negative = in the past), 30 minutes long, on the same Cairo day. */
  async function session(groupId: number, endInMin: number, teacher = teacherId): Promise<number> {
    const e = cairoAt(endInMin);
    const s = cairoAt(endInMin - 30);
    const start = s.date === e.date ? s.time : `00:0${++seq % 10}`;
    const r = await db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time, starts_at, teacher_id)
      values (${groupId}, ${e.date}::date, ${start}::time, ${e.time}::time, (${e.date}::date + ${start}::time) at time zone 'Africa/Cairo', ${teacher})
      returning id`);
    return (r.rows[0] as { id: number }).id;
  }

  const enroll = (groupId: number, studentIds: number[]) =>
    withTenant(db, () => runInTx((tx) => enrollStudents(tx, groupId, { studentIds, startDate: addDays(today, -3) }, 1)));
  const save = (sid: number, marks: { studentId: number; status: 'present' | 'absent' }[]) =>
    withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid, marks, null, teacherUser.id)));

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await mkTeacher(db);
    teacherUser = await mkUser(db, ['teacher'], { teacherId });
    otherTeacher = await mkUser(db, ['teacher'], { teacherId: await mkTeacher(db) });
    marker = await mkUser(db, ['assistant']); // attendance:mark, not teacher-limited, no reminder:send
    secretary = await mkUser(db, ['secretary']); // attendance:mark and reminder:send
  });
  afterAll(() => end());
  keepActive(db, () => [teacherUser, otherTeacher, marker, secretary]);

  const users = () => [teacherUser.id, otherTeacher.id, marker.id, secretary.id].sort((a, c) => a - c);

  it('not taken: once per session; never when taken or not over yet', async () => {
    const g = await group();
    const due = await session(g, -60);
    const taken = await session(g, -120);
    const notYet = await session(g, -5); // ended 5 minutes ago: not over yet
    const [st] = await createStudents(db, b, 1);
    await enroll(g, [st!]);
    await save(taken, [{ studentId: st!, status: 'present' }]);

    const only = [due, taken, notYet];
    const job = new TestSweep([TEST_TENANT], only);
    expect(await job.tick()).toMatchObject({ centers: 1, skipped: 0, failed: 0 });
    await job.tick();
    await new TestSweep([TEST_TENANT], only).tick(); // a restart

    expect(await countNotifications(db, sql`n.dedupe_key = ${`att-missing:${due}`}`)).toBe(1);
    expect(await countNotifications(db, sql`n.dedupe_key in (${`att-missing:${taken}`}, ${`att-missing:${notYet}`})`)).toBe(0);
    expect(await countNotifications(db, sql`n.dedupe_key = ${`absences:${taken}`}`)).toBe(0); // nobody absent
    // the teacher and the attendance markers who are not teacher-limited; never another teacher
    expect(await receivers(db, users(), sql`n.dedupe_key = ${`att-missing:${due}`}`)).toEqual([teacherUser.id, marker.id, secretary.id].sort((a, c) => a - c));
    const n = (await db.execute(sql`select kind, params, link from notifications where dedupe_key = ${`att-missing:${due}`}`)).rows[0];
    expect(n).toMatchObject({ kind: 'attendance.not_taken', link: `/attendance/${due}`, params: { sessionId: due, groupId: g } });
    expect(job.leases).toBe(0); // every lease released
  });

  it('several due sessions for one user → one summary per run; each session still reported once', async () => {
    const g = await group();
    const s1 = await session(g, -70);
    const s2 = await session(g, -100);
    const since = ((await db.execute(sql`select coalesce(max(id), 0)::int8 as id from notifications`)).rows[0] as { id: number }).id;
    await new TestSweep([TEST_TENANT], [s1, s2]).tick();
    await new TestSweep([TEST_TENANT], [s1, s2]).tick();
    expect(await countNotifications(db, sql`n.dedupe_key in (${`att-missing:${s1}`}, ${`att-missing:${s2}`})`)).toBe(2);
    const got = (await db.execute(sql`
      select x.user_id as "userId", n.params, n.link, n.dedupe_key as "key" from notification_receipts x join notifications n on n.id = x.notification_id
      where n.id > ${since} and n.kind = 'attendance.not_taken' and x.user_id = any(${`{${users().join(',')}}`}::int[])
      order by x.user_id`)).rows;
    expect(got).toEqual([teacherUser.id, marker.id, secretary.id].sort((a, c) => a - c).map((userId) => ({
      userId, params: { count: 2 }, link: '/attendance', key: null,
    })));
  });

  it('absences: the final sheet once the session is over, to reminder:send holders and the teacher, once', async () => {
    const g = await group();
    const sid = await session(g, -60);
    const studs = await createStudents(db, b, 3);
    await enroll(g, studs);
    await save(sid, [{ studentId: studs[0]!, status: 'absent' }]); // first autosave: 1 absent
    await save(sid, studs.map((studentId, i) => ({ studentId, status: i < 2 ? ('absent' as const) : ('present' as const) }))); // final: 2
    await new TestSweep([TEST_TENANT], [sid]).tick();
    await new TestSweep([TEST_TENANT], [sid]).tick();
    expect(await countNotifications(db, sql`n.dedupe_key = ${`absences:${sid}`}`)).toBe(1);
    const n = (await db.execute(sql`select params, link from notifications where dedupe_key = ${`absences:${sid}`}`)).rows[0];
    expect(n).toMatchObject({ link: `/attendance/${sid}`, params: { sessionId: sid, groupId: g, count: 2 } });
    // the assistant marks attendance but sends no reminders
    expect(await receivers(db, users(), sql`n.dedupe_key = ${`absences:${sid}`}`)).toEqual([teacherUser.id, secretary.id].sort((a, c) => a - c));
  });

  it('skips a center without an open pool, and a center on another schema version', async () => {
    const closed = await new TestSweep([TEST_TENANT], [], false).tick();
    expect(closed).toMatchObject({ centers: 0, skipped: 1 });
    const older = await new TestSweep([{ ...TEST_TENANT, schemaVersion: TEST_TENANT.schemaVersion - 1 }], []).tick();
    expect(older).toMatchObject({ centers: 0, skipped: 0 });
  });
});
