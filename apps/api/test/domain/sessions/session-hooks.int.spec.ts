/**
 * Session rules through the generic engine (review round 1):
 * #4  a session's group is fixed and only the administration assigns a substitute teacher;
 * #16 reassigning a group moves its upcoming sessions to the new teacher;
 * #22 cancelling / deleting a session settles its per-session charges;
 * #25 generation never back-fills past days nor re-creates moved sessions.
 * Runs against the local tenant DB (see fixtures.ts); skipped when it is not reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type M2O } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../../src/core/tenancy/tenant-context.js';
import { dayCards, saveAttendance } from '../../../src/modules/attendance/attendance.service.js';
import { collectPayment } from '../../../src/modules/billing/payments.js';
import { studentBalance } from '../../../src/modules/billing/ledger.js';
import { generateSessions, pruneFutureSessions } from '../../../src/modules/groups/sessions.js';
import {
  basics, createGroup, createStudents, createTeacher, engine, enroll, failure, gate, lostAllocations, openDomainDb, roleUser,
  sessionCharges, sessionOn, sidePool, today, type Basics,
} from './fixtures.js';

const { db, end, up } = await openDomainDb();
const actor = { userId: 1, ip: null };

describe.skipIf(!up)('session hooks (generic engine)', () => {
  let b: Basics;
  let tA: number;
  let tB: number;
  let tC: number;

  beforeAll(async () => {
    b = await basics(db);
    tA = await createTeacher(db, 'أحمد');
    tB = await createTeacher(db, 'بسمة');
    tC = await createTeacher(db, 'كريم');
  });
  afterAll(() => end());

  describe('#4 a session stays in its group', () => {
    it('a teacher cannot move their own session into another teacher\'s group (PATCH or bulk); nobody can', async () => {
      const gA = await createGroup(db, b, { teacherId: tA });
      const gB = await createGroup(db, b, { teacherId: tB });
      const s = (await sessionOn(db, gA, addDays(today, 1)))!;
      const teacherA = roleUser('teacher', 9001, tA);
      const free = addDays(today, 200);

      const patch = await failure(withTenant(db, () => engine.update('session', s.id, { groupId: gB, date: free }), teacherA));
      expect(patch).toMatchObject({ status: 409, code: 'session_group_locked' });
      // a bulk update takes only `bulkEdit` fields: closed for these
      const bulk = await failure(withTenant(db, () => engine.bulk('session', { action: 'update', ids: [s.id], values: { groupId: gB, date: free } }), teacherA));
      expect(bulk).toMatchObject({ status: 422, code: 'bulk_field_not_allowed' });
      const admin = await failure(withTenant(db, () => engine.update('session', s.id, { groupId: gB })));
      expect(admin.code).toBe('session_group_locked');

      const after = await withTenant(db, () => engine.get('session', s.id));
      expect((after['groupId'] as M2O).id).toBe(gA);
      // the rest of the session stays editable by its teacher; sending the same group is fine
      await withTenant(db, () => engine.update('session', s.id, { groupId: gA, topic: 'مراجعة الباب الأول' }), teacherA);
    });

    it('only the administration assigns a substitute teacher', async () => {
      const g = await createGroup(db, b, { teacherId: tA });
      const day = addDays(today, 2);
      const s = (await sessionOn(db, g, day))!;
      const teacherA = roleUser('teacher', 9001, tA);
      const r = await failure(withTenant(db, () => engine.update('session', s.id, { teacherId: tB }), teacherA));
      expect(r).toMatchObject({ status: 403, code: 'session_teacher_locked' });
      const bulk = await failure(withTenant(db, () => engine.bulk('session', { action: 'update', ids: [s.id], values: { teacherId: tB } }), teacherA));
      expect(bulk).toMatchObject({ status: 422, code: 'bulk_field_not_allowed' });
      expect((await sessionOn(db, g, day))!.teacherId).toBe(tA);

      await withTenant(db, () => engine.update('session', s.id, { teacherId: tC }));
      expect((await sessionOn(db, g, day))!.teacherId).toBe(tC);
    });

    it('make-up sessions are still created through the generic form, as the group teacher\'s, and only in own groups', async () => {
      const g = await createGroup(db, b, { teacherId: tA });
      const s = await withTenant(db, () => engine.create('session', { groupId: g, date: addDays(today, 3), startTime: '20:00', endTime: '21:00', kind: 'makeup' }));
      expect((s['teacherId'] as M2O).id).toBe(tA);
      expect(s['startsAt']).toBeTruthy();

      const t = roleUser('teacher', 9002, tB);
      const withCreate = { ...t, perms: new Set([...t.perms, 'session:create']) };
      const r = await failure(withTenant(db, () => engine.create('session', {
        groupId: g, date: addDays(today, 4), startTime: '20:00', endTime: '21:00', teacherId: tB,
      }), withCreate));
      expect(r).toMatchObject({ status: 404, code: 'group_not_found' });

      // in their own group a teacher cannot hand the new session to someone else either
      const tA_ = roleUser('teacher', 9001, tA);
      const ownCreate = { ...tA_, perms: new Set([...tA_.perms, 'session:create']) };
      const other = await failure(withTenant(db, () => engine.create('session', {
        groupId: g, date: addDays(today, 4), startTime: '20:00', endTime: '21:00', teacherId: tB,
      }), ownCreate));
      expect(other).toMatchObject({ status: 403, code: 'session_teacher_locked' });
      const own = await withTenant(db, () => engine.create('session', { groupId: g, date: addDays(today, 4), startTime: '20:00', endTime: '21:00' }), ownCreate);
      expect((own['teacherId'] as M2O).id).toBe(tA);
    });
  });

  it('#16 reassigning a group moves its upcoming sessions to the new teacher; history and substitutes stay', async () => {
    const g = await createGroup(db, b, { teacherId: tA, startDate: addDays(today, -14) });
    const past = await withTenant(db, () => engine.create('session', { groupId: g, date: addDays(today, -7), startTime: '16:00', endTime: '18:00', teacherId: tA }));
    const [st] = await createStudents(db, b, 1);
    await enroll(db, g, [st!]);
    const taken = (await sessionOn(db, g, today))!;
    await withTenant(db, () => runInTx((tx) => saveAttendance(tx, taken.id, [{ studentId: st!, status: 'present' }], null, 1)));
    const sub = (await sessionOn(db, g, addDays(today, 3)))!;
    await withTenant(db, () => engine.update('session', sub.id, { teacherId: tC }));

    await withTenant(db, () => engine.update('group', g, { teacherId: tB }));

    const all = (await db.execute(sql`select id, teacher_id as "teacherId" from class_sessions where group_id = ${g}`)).rows as { id: number; teacherId: number }[];
    expect(all.length).toBeGreaterThan(10);
    for (const r of all) {
      const want = r.id === past.id || r.id === taken.id ? tA : r.id === sub.id ? tC : tB;
      expect([r.id, r.teacherId]).toEqual([r.id, want]);
    }

    const teacherA = roleUser('teacher', 9001, tA);
    const seenA = await withTenant(db, () => engine.search('session', { domain: ['groupId', '=', g], limit: 200 }), teacherA);
    expect(seenA.records.map((r) => r.id).sort()).toEqual([past.id, taken.id].sort());
    const next = (await sessionOn(db, g, addDays(today, 1)))!;
    const denied = await failure(withTenant(db, () => runInTx((tx) => saveAttendance(tx, next.id, [{ studentId: st!, status: 'present' }], tA, 9001)), teacherA));
    expect(denied.code).toBe('session_not_found');

    const seenB = await withTenant(db, () => engine.search('session', { domain: ['groupId', '=', g], limit: 200 }), roleUser('teacher', 9003, tB));
    expect(seenB.total).toBe(all.length - 3);
  });

  describe('#22 cancelling or deleting a session settles its per-session charges', () => {
    it('cancel: charges cancelled, the paid part goes back to credit; restoring the session charges again', async () => {
      const g = await createGroup(db, b, { teacherId: tA, defaultPlanId: b.perSessionPlanId });
      const [s1, s2] = (await createStudents(db, b, 2)) as [number, number];
      await enroll(db, g, [s1, s2]);
      const sess = (await sessionOn(db, g, addDays(today, 1)))!;
      await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sess.id, [{ studentId: s1, status: 'present' }, { studentId: s2, status: 'late' }], null, 1)));
      await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: s1, amount: 50, method: 'cash' }, null, actor)));
      expect((await sessionCharges(db, sess.id, s1))[0]).toMatchObject({ state: 'open', paidAmount: 50, residual: 30 });

      await withTenant(db, () => engine.update('session', sess.id, { state: 'cancelled' }), roleUser('secretary', 9010));
      expect(await sessionCharges(db, sess.id, s1)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
      expect(await sessionCharges(db, sess.id, s2)).toMatchObject([{ state: 'cancelled' }]);
      expect(await withTenant(db, () => studentBalance(tdb(), s1))).toMatchObject({ credit: 50, totalOpen: 0 });
      expect(await withTenant(db, () => studentBalance(tdb(), s2))).toMatchObject({ credit: 0, totalOpen: 0 });
      expect(await lostAllocations(db, s1)).toBe(0);
      const marks = await db.execute(sql`select count(*)::int as n from attendance where session_id = ${sess.id} and charge_id is not null`);
      expect(marks.rows[0]).toEqual({ n: 0 });

      // restored (cancelled by mistake): the marks charge again and the credit is spent on them
      await withTenant(db, () => engine.update('session', sess.id, { state: 'done' }));
      expect(await sessionCharges(db, sess.id, s1)).toMatchObject([{ state: 'open', paidAmount: 50 }]);
      expect(await sessionCharges(db, sess.id, s2)).toMatchObject([{ state: 'open', paidAmount: 0 }]);
      expect(await withTenant(db, () => studentBalance(tdb(), s1))).toMatchObject({ credit: 0, totalOpen: 30 });
    });

    it('delete: charges cancelled and refunded to credit', async () => {
      const g = await createGroup(db, b, { teacherId: tA, defaultPlanId: b.perSessionPlanId });
      const [s1] = (await createStudents(db, b, 1)) as [number];
      await enroll(db, g, [s1]);
      const sess = (await sessionOn(db, g, addDays(today, 2)))!;
      await withTenant(db, () => runInTx((tx) => saveAttendance(tx, sess.id, [{ studentId: s1, status: 'present' }], null, 1)));
      await withTenant(db, () => runInTx((tx) => collectPayment(tx, { studentId: s1, amount: 80, method: 'cash' }, null, actor)));
      expect(await sessionCharges(db, sess.id, s1)).toMatchObject([{ state: 'paid', paidAmount: 80 }]);

      await withTenant(db, () => engine.remove('session', sess.id));
      expect(await sessionCharges(db, sess.id, s1)).toMatchObject([{ state: 'cancelled', paidAmount: 0 }]);
      expect(await withTenant(db, () => studentBalance(tdb(), s1))).toMatchObject({ credit: 80, totalOpen: 0 });
      expect(await lostAllocations(db, s1)).toBe(0);
    });
  });

  describe('#25 session generation', () => {
    it('never back-fills past days (day view or generate)', async () => {
      const g = await createGroup(db, b, { teacherId: tA, startDate: addDays(today, -30) });
      const pastDay = addDays(today, -7);
      await withTenant(db, () => dayCards(tdb(), pastDay, null, 'ar'));
      expect(await sessionOn(db, g, pastDay)).toBeUndefined();
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, g, { from: addDays(today, -14) })));
      const n = await db.execute(sql`select count(*)::int as n from class_sessions where group_id = ${g} and date < ${today}::date`);
      expect(n.rows[0]).toEqual({ n: 0 });
    });

    it('does not re-create a session moved to another time or day; moving it back reuses its slot', async () => {
      const g = await createGroup(db, b, { teacherId: tA });
      const s = (await sessionOn(db, g, today))!;
      await withTenant(db, () => engine.update('session', s.id, { startTime: '18:00', endTime: '20:00' }), roleUser('teacher', 9001, tA));
      await withTenant(db, () => dayCards(tdb(), today, null, 'ar'));
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, g)));
      const sameDay = await db.execute(sql`
        select id, to_char(start_time, 'HH24:MI') as start, state, to_char(starts_at at time zone 'Africa/Cairo', 'HH24:MI') as at
        from class_sessions where group_id = ${g} and date = ${today}::date order by start_time`);
      expect(sameDay.rows).toMatchObject([{ start: '16:00', state: 'cancelled' }, { id: s.id, start: '18:00', state: 'scheduled', at: '18:00' }]);

      const d5 = addDays(today, 5);
      const s5 = (await sessionOn(db, g, d5))!;
      await withTenant(db, () => engine.update('session', s5.id, { date: addDays(today, 6), startTime: '19:00', endTime: '21:00' }));
      await withTenant(db, () => runInTx((tx) => generateSessions(tx, g)));
      await withTenant(db, () => dayCards(tdb(), d5, null, 'ar'));
      const onD5 = await db.execute(sql`select state from class_sessions where group_id = ${g} and date = ${d5}::date`);
      expect(onD5.rows).toEqual([{ state: 'cancelled' }]);

      await withTenant(db, () => engine.update('session', s5.id, { date: d5, startTime: '16:00', endTime: '18:00' }));
      const back = await db.execute(sql`select id, state from class_sessions where group_id = ${g} and date = ${d5}::date`);
      expect(back.rows).toEqual([{ id: s5.id, state: 'scheduled' }]);
    });

    it('opening the day while the group is being closed creates no session for it', async () => {
      for (const slotMissing of [false, true]) {
        const g = await createGroup(db, b, { teacherId: tA });
        if (slotMissing) await db.execute(sql`delete from class_sessions where group_id = ${g} and date = ${today}::date`);
        const side = sidePool();
        try {
          const closed = gate();
          const commit = gate();
          // T1: what closing the group through the engine does (row lock, state, prune), held open
          const t1 = withTenant(db, () => runInTx(async (tx) => {
            await tx.execute(sql`update groups set state = 'closed' where id = ${g}`);
            await pruneFutureSessions(tx, g, today);
            closed.open();
            await commit.wait;
          }));
          await closed.wait;
          // T2: someone opens today's attendance screen
          const t2 = withTenant(side.db, () => dayCards(tdb(), today, null, 'ar'));
          await side.blockedOrDone(t2);
          commit.open();
          await t1;
          await t2;
          const n = await db.execute(sql`select count(*)::int as n from class_sessions where group_id = ${g} and date >= ${today}::date`);
          expect([slotMissing, n.rows[0]]).toEqual([slotMissing, { n: 0 }]);
        } finally {
          await side.end();
        }
      }
    });

    it('a schedule/date change still rebuilds the future from the schedule (placeholders too); real cancellations stay', async () => {
      const g = await createGroup(db, b, { teacherId: tA });
      const [d3, d4] = [addDays(today, 3), addDays(today, 4)];
      const s3 = (await sessionOn(db, g, d3))!;
      const s4 = (await sessionOn(db, g, d4))!;
      await withTenant(db, () => engine.update('session', s3.id, { startTime: '19:00', endTime: '21:00' }));
      await withTenant(db, () => engine.update('session', s4.id, { state: 'cancelled' }));

      await withTenant(db, () => engine.update('group', g, { endDate: addDays(today, 100) }));

      const day = (d: string) => db.execute(sql`
        select to_char(start_time, 'HH24:MI') as start, state from class_sessions where group_id = ${g} and date = ${d}::date order by start_time`);
      expect((await day(d3)).rows).toEqual([{ start: '16:00', state: 'scheduled' }]);
      expect((await day(d4)).rows).toEqual([{ start: '16:00', state: 'cancelled' }]);
    });
  });
});
