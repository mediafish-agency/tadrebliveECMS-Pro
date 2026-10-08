/**
 * The self check-in device (POST API.kiosk.checkIn → kioskCheckIn), against the local tenant DB (ECMS_DOMAIN_TEST_DB):
 * - the window [start − selfCheckinBeforeMin, end): both edges; late after start + lateAfterMin;
 * - back-to-back sessions: the next one, and a re-scan is `already` (never a late mark on the skipped one);
 * - the reasons: not_found, inactive (suspended / archived), no_session_now (outside the window, or a guest: guests never
 *   check in at the door), excused (marked «بعذر»: nothing recorded, never greeted);
 * - the code as scanned through the Arabic layout or typed in lower case;
 * - the answer is the whitelist only (first name, group, subject, start, status); the session is never marked taken.
 * The 403 for staff is in pos-http.int.spec.ts.
 */
import '../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { withTenant } from '../helpers/tenant-ctx.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { kioskCheckIn } from '../../src/modules/pos/kiosk.js';
import { arabicLayout } from './fixtures.js';
import {
  RUN, basics, createGroup, createStudents, createTeacher, enroll, openDomainDb, sessionOn, today, type Basics,
} from '../domain/sessions/fixtures.js';

const { db, end, up } = await openDomainDb();

const WHITELIST = ['firstName', 'groupName', 'ok', 'result', 'startTime', 'status', 'subject'];

describe.skipIf(!up)('the self check-in (kiosk)', () => {
  let b: Basics;
  let teacherId: number;
  let g1: number;
  let g2: number;
  let sid1: number;
  let start: Date;
  let end1: Date;
  let before: number;
  let late: number;
  let st: number[];
  const code = new Map<number, string>();

  beforeAll(async () => {
    b = await basics(db);
    teacherId = await createTeacher(db, 'مدرس الحضور الذاتي');
    g1 = await createGroup(db, b, { teacherId, name: `مجموعة الباب ${RUN}` });
    g2 = await createGroup(db, b, {
      teacherId, name: `مجموعة الباب التالية ${RUN}`, schedule: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '18:00', end: '20:00' })),
    });
    st = await createStudents(db, b, 9);
    await enroll(db, g1, st.slice(0, 8));
    await enroll(db, g2, [st[4]!]);
    sid1 = (await sessionOn(db, g1, today))!.id;
    const r = (await db.execute(sql`
      select s.starts_at as "startsAt", (s.date + s.end_time) at time zone 'Africa/Cairo' as "endsAt",
        coalesce((select self_checkin_before_min from center_settings where id = 1), 30) as before,
        coalesce((select late_after_min from center_settings where id = 1), 15) as late
      from class_sessions s where s.id = ${sid1}`)).rows[0] as { startsAt: Date; endsAt: Date; before: number; late: number };
    [start, end1, before, late] = [new Date(r.startsAt), new Date(r.endsAt), r.before, r.late];
    const codes = await db.execute(sql`select id, code from students where id = any(${pgArray(st)}::int[])`);
    for (const c of codes.rows as { id: number; code: string }[]) code.set(c.id, c.code);
  });
  afterAll(() => end());

  const min = (m: number, from = start) => new Date(from.getTime() + m * 60_000);
  const scan = (text: string, now: Date) => withTenant(db, () => runInTx((tx) => kioskCheckIn(tx, text, 1, now)));
  const mark = async (sessionId: number, studentId: number) =>
    ((await db.execute(sql`select status from attendance where session_id = ${sessionId} and student_id = ${studentId}`)).rows[0] as { status: string } | undefined)?.status;

  it('opens selfCheckinBeforeMin before the start (edge included) and closes at the end (edge excluded)', async () => {
    expect(await scan(code.get(st[0]!)!, min(-before - 1))).toEqual({ ok: false, reason: 'no_session_now' });
    const r = await scan(code.get(st[0]!)!, min(-before));
    expect(r).toMatchObject({ ok: true, result: 'checked_in', status: 'present', groupName: `مجموعة الباب ${RUN}`, startTime: '16:00' });
    expect(Object.keys(r).sort()).toEqual(WHITELIST);
    expect(await scan(code.get(st[1]!)!, end1)).toEqual({ ok: false, reason: 'no_session_now' });
    expect(await scan(code.get(st[1]!)!, min(-1, end1))).toMatchObject({ ok: true, result: 'checked_in', status: 'late' });
    expect(await mark(sid1, st[1]!)).toBe('late');
  });

  it('late after start + lateAfterMin; a re-scan is `already`; the session is never marked taken', async () => {
    const s = st[2]!;
    expect(await scan(code.get(s)!, min(late + 1))).toMatchObject({ ok: true, result: 'checked_in', status: 'late' });
    const again = await scan(code.get(s)!, min(late + 2));
    expect(again).toMatchObject({ ok: true, result: 'already', status: 'late' });
    expect(Object.keys(again).sort()).toEqual(WHITELIST);
    const sess = (await db.execute(sql`select state, attendance_taken_at as "takenAt" from class_sessions where id = ${sid1}`)).rows[0];
    expect(sess).toEqual({ state: 'scheduled', takenAt: null });
    expect((await db.execute(sql`select count(*)::int as n from attendance where session_id = ${sid1} and student_id = ${s}`)).rows[0]).toEqual({ n: 1 });
  });

  it('back-to-back: the next session at 17:50, and a second scan is `already` (the skipped one stays unmarked)', async () => {
    const s = st[4]!;
    const sid2 = (await sessionOn(db, g2, today, '18:00'))!.id;
    const r = await scan(code.get(s)!, min(110));
    expect(r).toMatchObject({ ok: true, result: 'checked_in', status: 'present', startTime: '18:00', groupName: `مجموعة الباب التالية ${RUN}` });
    expect(await scan(code.get(s)!, min(112))).toMatchObject({ ok: true, result: 'already', startTime: '18:00' });
    expect(await mark(sid2, s)).toBe('present');
    expect(await mark(sid1, s)).toBeUndefined();
  });

  it('the code as scanned through the Arabic layout, or typed in lower case', async () => {
    expect(await scan(arabicLayout(code.get(st[3]!)!), min(5))).toMatchObject({ ok: true, result: 'checked_in' });
    expect(await scan(`  ${code.get(st[3]!)!.toLowerCase()}\r\n`, min(6))).toMatchObject({ ok: true, result: 'already' });
  });

  it('the greeting carries the given name only («عبد الرحمن» whole)', async () => {
    const s = st[5]!;
    await db.execute(sql`update students set name_ar = 'عبد الرحمن خالد محمود' where id = ${s}`);
    expect(await scan(code.get(s)!, min(5))).toMatchObject({ ok: true, firstName: 'عبد الرحمن' });
  });

  it('an excused student is sent to the desk (`excused`), never greeted; nothing is recorded', async () => {
    const [s] = await createStudents(db, b, 1);
    await enroll(db, g1, [s!]);
    const c = ((await db.execute(sql`select code from students where id = ${s!}`)).rows[0] as { code: string }).code;
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sid1, [{ studentId: s!, status: 'excused', note: 'مريض' }], null, 1, [], { markTaken: false })));
    expect(await scan(c, min(5))).toEqual({ ok: false, reason: 'excused' });
    expect(await mark(sid1, s!)).toBe('excused');
  });

  it('reasons: not_found, inactive (suspended or archived), no_session_now for a guest', async () => {
    expect(await scan(`NOPE-${RUN}`, min(5))).toEqual({ ok: false, reason: 'not_found' });
    expect(await scan('   ', min(5))).toEqual({ ok: false, reason: 'not_found' });
    await db.execute(sql`update students set status = 'suspended' where id = ${st[6]!}`);
    expect(await scan(code.get(st[6]!)!, min(5))).toEqual({ ok: false, reason: 'inactive' });
    await db.execute(sql`update students set active = false where id = ${st[7]!}`);
    expect(await scan(code.get(st[7]!)!, min(5))).toEqual({ ok: false, reason: 'inactive' });
    // st[8] is in no group: never checked in as a guest at the door
    expect(await scan(code.get(st[8]!)!, min(5))).toEqual({ ok: false, reason: 'no_session_now' });
    expect(await mark(sid1, st[8]!)).toBeUndefined();
  });
});
