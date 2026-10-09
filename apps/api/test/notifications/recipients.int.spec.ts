/**
 * Who receives what (audience.ts hard rules) against the domain test DB, for a matrix of users: owner, admin,
 * accountant, secretary, assistant, teachers T1 / T2, a teacher who also holds the accountant role (T3) and one who
 * also holds the secretary role (T4), an inactive admin and an admin who muted every mutable category.
 *  - money never reaches a teacher-limited user (whatever else they hold);
 *  - group / attendance events reach only the teachers in scope;
 *  - the actor is left out; inactive users never; muted categories skipped;
 *  - account events reach only their target (also when the target muted everything).
 * Through the real producers (collectPayment, enrollStudents, saveAttendance, engine session update, UsersService,
 * announcements) and through deliver() directly.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays } from '@ecms/shared';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { createAnnouncement, listAnnouncements } from '../../src/modules/notifications/announcements.js';
import { deliver, type Delivery } from '../../src/modules/notifications/deliver.js';
import { deliverSessionDigest } from '../../src/modules/notifications/digests.js';
import { MONEY_PERMS, SEATS_PERMS } from '../../src/modules/notifications/events.js';
import { UsersService } from '../../src/modules/users/users.service.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, engine, enroll, failure, sessionOn, today, type Basics } from '../domain/sessions/fixtures.js';
import { RUN, mkTeacher, mkUser, openNotifDb, receivers, keepActive, type TestUser } from './fixtures.js';

const { db, end, up } = await openNotifDb();
const usersSvc = new UsersService();

describe.skipIf(!up)('notification recipients', () => {
  let b: Basics;
  const u: Record<string, TestUser> = {};
  const teacher: Record<string, number> = {};
  let g1: number;
  const names = new Map<number, string>();
  const ids = () => [...names.keys()];
  const who = (list: readonly number[]) => list.map((id) => names.get(id)).filter((x): x is string => !!x).sort();
  const got = (d: Delivery[]) => who([...new Set(d.map((x) => x.userId))]);

  beforeAll(async () => {
    b = await basics(db);
    for (const k of ['t1', 't2', 't3', 't4']) teacher[k] = await mkTeacher(db);
    const spec: [string, string[], Parameters<typeof mkUser>[2]?][] = [
      ['owner', ['owner']], ['admin', ['admin']], ['accountant', ['accountant']], ['secretary', ['secretary']], ['assistant', ['assistant']],
      ['T1', ['teacher'], { teacherId: teacher['t1'] }], ['T2', ['teacher'], { teacherId: teacher['t2'] }],
      ['T3', ['teacher', 'accountant'], { teacherId: teacher['t3'] }], ['T4', ['teacher', 'secretary'], { teacherId: teacher['t4'] }],
      ['inactive', ['admin'], { active: false }],
      ['muted', ['admin'], { muted: ['money', 'attendance', 'groups', 'system', 'account'] }],
    ];
    for (const [name, roles, o] of spec) {
      u[name] = await mkUser(db, roles, o);
      names.set(u[name]!.id, name);
    }
    g1 = await createGroup(db, b, { teacherId: teacher['t1'] });
  });
  afterAll(async () => {
    // leave no extra active owner behind: other specs on this DB count owners
    await db.execute(sql`update users set active = false where is_owner and login like ${`nt-${RUN}-%`}`);
    await end();
  });
  keepActive(db, () => Object.entries(u).filter(([k]) => k !== 'inactive').map(([, x]) => x));

  const run = <T>(actor: TestUser, fn: () => Promise<T>) => withTenant(db, fn, actor.actor);
  const direct = (actor: TestUser, ev: Parameters<typeof deliver>[1]) => run(actor, () => deliver(tdb(), ev, actor.id));

  it('money: finance holders only — never a teacher-limited user, never the actor, the inactive or the muted', async () => {
    const d = await direct(u['secretary']!, { kind: 'payment.voided', params: { n: 1 }, audience: { perms: MONEY_PERMS }, ref: { run: RUN } });
    expect(got(d)).toEqual(['accountant', 'admin', 'owner']);

    // the real producer: a payment collected by the accountant
    const [student] = await createStudents(db, b, 1);
    const pay = await run(u['accountant']!, () => runInTx((tx) => collectPayment(tx, { studentId: student!, amount: 50, method: 'cash' }, null, { userId: u['accountant']!.id })));
    const rec = await receivers(db, ids(), sql`n.kind = 'payment.collected' and n.ref ->> 'paymentId' = ${String(pay.paymentId)}`);
    expect(who(rec)).toEqual(['admin', 'owner']);
  });

  it('groups: holders of the seat permissions in scope + the group teacher; teachers of other groups never', async () => {
    const d = await direct(u['admin']!, {
      kind: 'group.low_seats', params: { n: 1 }, ref: { run: RUN },
      audience: { perms: SEATS_PERMS, teacherIds: [teacher['t1']], scope: { groupId: g1 } },
    });
    // T4 holds group:update (secretary role) but teaches another group; the muted admin muted «groups»
    expect(got(d)).toEqual(['T1', 'owner', 'secretary']);

    // the real producer: the group becomes full
    const g2 = await createGroup(db, b, { teacherId: teacher['t2'], capacity: 2 });
    const studs = await createStudents(db, b, 2);
    await run(u['secretary']!, () => runInTx((tx) => enrollStudents(tx, g2, { studentIds: studs }, u['secretary']!.id)));
    expect(who(await receivers(db, ids(), sql`n.dedupe_key = ${`seats:${g2}:${today}:full`}`))).toEqual(['T2', 'admin', 'owner']);
  });

  it('attendance: the absences summary (once the session is over) to reminder:send holders in scope and the teacher', async () => {
    const g = await createGroup(db, b, { teacherId: teacher['t1'], schedule: [], startDate: addDays(today, -3) });
    const yesterday = addDays(today, -1);
    const sid = ((await db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time, starts_at, teacher_id)
      values (${g}, ${yesterday}::date, '16:00', '18:00', (${yesterday}::date + '16:00'::time) at time zone 'Africa/Cairo', ${teacher['t1']})
      returning id`)).rows[0] as { id: number }).id;
    const studs = await createStudents(db, b, 2);
    await run(u['admin']!, () => runInTx((tx) => enrollStudents(tx, g, { studentIds: studs, startDate: addDays(today, -3) }, u['admin']!.id)));
    const t1 = u['T1']!;
    await run(t1, () => runInTx((tx) => saveAttendance(tx, sid, studs.map((studentId) => ({ studentId, status: 'absent' as const })), teacher['t1']!, t1.id)));
    expect(await receivers(db, ids(), sql`n.dedupe_key = ${`absences:${sid}`}`)).toEqual([]); // not while saving
    await deliverSessionDigest(db, 'attendance.absences', { date: yesterday }, { sessionIds: [sid] });
    const rec = await receivers(db, ids(), sql`n.dedupe_key = ${`absences:${sid}`}`);
    // T3 / T4 hold reminder:send but are teacher-limited and out of scope; the assistant has no reminder:send
    expect(who(rec)).toEqual(['T1', 'accountant', 'admin', 'owner', 'secretary']);
    const [n] = (await db.execute(sql`select params from notifications where dedupe_key = ${`absences:${sid}`}`)).rows as { params: Record<string, unknown> }[];
    expect(n!.params).toMatchObject({ sessionId: sid, groupId: g, count: 2, date: yesterday, startTime: '16:00' });
  });

  it('a confirmed guest who attended: the session\'s teachers only, without the guest\'s own group', async () => {
    const own = await createGroup(db, b, { teacherId: teacher['t2'] });
    const [guest] = await createStudents(db, b, 1);
    await enroll(db, own, [guest!]);
    const s5 = (await sessionOn(db, g1, addDays(today, 5)))!.id;
    await run(u['admin']!, () => runInTx((tx) => saveAttendance(tx, s5, [{ studentId: guest!, status: 'present' }], null, u['admin']!.id, [guest!])));
    expect(who(await receivers(db, ids(), sql`n.dedupe_key = ${`guest:${s5}:${guest}`}`))).toEqual(['T1']);
    const [n] = (await db.execute(sql`select params from notifications where dedupe_key = ${`guest:${s5}:${guest}`}`)).rows as { params: Record<string, unknown> }[];
    const groupName = ((await db.execute(sql`select name from groups where id = ${g1}`)).rows[0] as { name: string }).name;
    expect(n!.params).toMatchObject({ sessionId: s5, groupId: g1, groupName, startTime: '16:00', studentId: guest, studentName: { ar: expect.any(String) } });
    // the guest's own group is not the notification's group (an id check: a substring of the JSON matched other ids)
    expect(n!.params['groupId']).toBe(g1);
    expect(n!.params['groupId']).not.toBe(own);
  });

  it('a user who becomes a teacher keeps no money notification', async () => {
    const acc = await mkUser(db, ['accountant']);
    await direct(u['secretary']!, { kind: 'payment.collected', params: {}, audience: { userIds: [acc.id], perms: MONEY_PERMS }, ref: { run: RUN } });
    await direct(u['secretary']!, { kind: 'import.done', params: {}, audience: { userIds: [acc.id] }, ref: { run: RUN } });
    const count = async (category: string) => ((await db.execute(sql`
      select count(*)::int as n from notification_receipts where user_id = ${acc.id} and category = ${category}`)).rows[0] as { n: number }).n;
    expect([await count('money'), await count('system')]).toEqual([1, 1]);
    const teacherRole = ((await db.execute(sql`select id from roles where key = 'teacher'`)).rows[0] as { id: number }).id;
    await run(u['admin']!, () => usersSvc.setRoles(acc.id, [teacherRole]));
    expect([await count('money'), await count('system')]).toEqual([0, 1]);
  });

  it('a substitute teacher: the group teacher and both session teachers, nobody else', async () => {
    const s2 = (await sessionOn(db, g1, addDays(today, 2)))!.id;
    await run(u['admin']!, () => engine.update('session', s2, { teacherId: teacher['t2'] }));
    expect(who(await receivers(db, ids(), sql`n.kind = 'session.substitute' and n.ref ->> 'sessionId' = ${String(s2)}`))).toEqual(['T1', 'T2']);
    // back to T1 and cancelled in one edit: substitute + cancelled, still only those two
    await run(u['admin']!, () => engine.update('session', s2, { teacherId: teacher['t1'], state: 'cancelled' }));
    expect(who(await receivers(db, ids(), sql`n.kind = 'session.cancelled' and n.ref ->> 'sessionId' = ${String(s2)}`))).toEqual(['T1', 'T2']);
  });

  it('a bulk edit of one teacher\'s sessions in one transaction → one summary for that teacher', async () => {
    const sessions: number[] = [];
    for (let d = 3; d <= 7; d++) sessions.push((await sessionOn(db, g1, addDays(today, d)))!.id);
    const since = ((await db.execute(sql`select coalesce(max(id), 0)::int8 as id from notifications`)).rows[0] as { id: number }).id;
    await run(u['admin']!, () => runInTx(async () => {
      for (const id of sessions) await engine.update('session', id, { state: 'cancelled' });
    }));
    const got = (await db.execute(sql`
      select n.params, x.user_id as "userId" from notifications n join notification_receipts x on x.notification_id = n.id
      where n.id > ${since} and n.kind = 'session.cancelled' and x.user_id = any(${pgArray(ids())}::int[])`)).rows;
    expect(got).toEqual([{ params: { count: 5 }, userId: u['T1']!.id }]);
  });

  it('account: only the target (also when they muted everything); a self-change of roles tells nobody', async () => {
    await run(u['admin']!, () => usersSvc.setPassword(u['muted']!.id, 'Secret#2026-x'));
    expect(who(await receivers(db, ids(), sql`n.kind = 'account.password_reset' and n.ref ->> 'userId' = ${String(u['muted']!.id)}`))).toEqual(['muted']);

    const roleIds = (await db.execute(sql`select id, key from roles where key in ('assistant', 'secretary')`)).rows as { id: number }[];
    await run(u['admin']!, () => usersSvc.setRoles(u['assistant']!.id, roleIds.map((r) => r.id)));
    expect(who(await receivers(db, ids(), sql`n.kind = 'account.roles_changed' and n.ref ->> 'userId' = ${String(u['assistant']!.id)}`))).toEqual(['assistant']);
    const before = await receivers(db, ids(), sql`n.kind = 'account.roles_changed'`);
    const self = await mkUser(db, ['owner']);
    const ownerRole = ((await db.execute(sql`select id from roles where key = 'owner'`)).rows[0] as { id: number }).id;
    await run(self, () => usersSvc.setRoles(self.id, [ownerRole, ...roleIds.map((r) => r.id)]));
    expect(await receivers(db, ids(), sql`n.kind = 'account.roles_changed'`)).toEqual(before);
  });

  it('system: a new user to users:manage holders (not the actor, not the muted)', async () => {
    const r = await run(u['admin']!, () => usersSvc.create({ name: `جديد ${RUN}`, login: `nt-new-${RUN}`, roleIds: [] }));
    expect(who(await receivers(db, ids(), sql`n.kind = 'user.created' and n.ref ->> 'userId' = ${String(r.id)}`))).toEqual(['owner']);
  });

  /** Earlier runs on this DB count toward the hourly limit: push them out of the window. */
  const freshHour = () => db.execute(sql`
    update notifications set created_at = created_at - interval '2 hours' where kind = 'announcement' and created_at > now() - interval '1 hour'`);

  it('announcements: by role or to everyone active (mutes do not apply), never the sender or the inactive', async () => {
    await freshHour();
    const toTeachers = await run(u['owner']!, () => runInTx((tx) => createAnnouncement(tx, 1, u['owner']!.id, { title: 'اجتماع', body: 'غدًا', audience: { roles: ['teacher'] } })));
    expect(who(await receivers(db, ids(), sql`n.id = ${toTeachers.id}`))).toEqual(['T1', 'T2', 'T3', 'T4']);
    const toAll = await run(u['owner']!, () => runInTx((tx) => createAnnouncement(tx, 1, u['owner']!.id, { title: 'إجازة', body: 'يوم الخميس', audience: { all: true } })));
    expect(who(await receivers(db, ids(), sql`n.id = ${toAll.id}`))).toEqual(
      ['T1', 'T2', 'T3', 'T4', 'accountant', 'admin', 'assistant', 'muted', 'secretary'],
    );
  });

  it('announcements: plain text cleaned, at most 10 per hour per center (429), unknown roles refused', async () => {
    await freshHour();
    const send = (title: string, body = 'نص') =>
      run(u['owner']!, () => runInTx((tx) => createAnnouncement(tx, 1, u['owner']!.id, { title, body, audience: { all: true } })));
    const first = await send('  عنوان\nعلى سطرين\u0007 ', 'سطر أول\r\n\r\n\r\n\r\nسطر ثانٍ\u0000');
    expect(first).toMatchObject({ title: 'عنوان على سطرين', body: 'سطر أول\n\nسطر ثانٍ', audience: { all: true }, read: 0 });
    expect(first.recipients).toBeGreaterThan(0);
    for (let i = 2; i <= 10; i++) await send(`إعلان ${i}`);
    expect(await failure(send('الحادي عشر'))).toEqual({ status: 429, code: 'announcement_rate_limited' });
    expect(await failure(run(u['owner']!, () => runInTx((tx) =>
      createAnnouncement(tx, 1, u['owner']!.id, { title: 'x', body: 'y', audience: { roles: ['no-such-role'] } }))))).toEqual({ status: 422, code: 'invalid_roles' });
    await freshHour();
    const history = await run(u['owner']!, () => listAnnouncements(tdb()));
    expect(history[0]).toMatchObject({ title: 'إعلان 10', actorName: u['owner']!.login });
  });

  it('a muted user still gets what they did not mute; excludeActor: false reaches the actor', async () => {
    const mutedOnlyMoney = await mkUser(db, ['admin'], { muted: ['money'] });
    names.set(mutedOnlyMoney.id, 'mutedMoney');
    const d1 = await direct(u['admin']!, { kind: 'payment.collected', params: {}, audience: { perms: MONEY_PERMS }, ref: { run: RUN } });
    expect(got(d1)).not.toContain('mutedMoney');
    const d2 = await direct(u['owner']!, { kind: 'import.done', params: {}, audience: { perms: ['users:manage'] }, ref: { run: RUN } });
    expect(got(d2)).toContain('mutedMoney');
    const d3 = await direct(u['admin']!, { kind: 'import.done', params: {}, audience: { userIds: [u['admin']!.id], excludeActor: false } });
    expect(got(d3)).toEqual(['admin']);
    const d4 = await direct(u['admin']!, { kind: 'import.done', params: {}, audience: { userIds: [u['admin']!.id] } });
    expect(d4).toEqual([]);
  });
});
