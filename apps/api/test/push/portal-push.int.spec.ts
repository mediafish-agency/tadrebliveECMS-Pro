/**
 * P8-A3 — the portal's push producers, notifications and preferences on the app world (../mobile/staff-world.ts: c1's
 * students s1, s2 → guardian G1; s3 → guardian G3 and own phone ST3; the portal open, students allowed) with the fake FCM.
 * Portal app devices are rows of `portal_devices` (P8-A2 signs them in; until then the spec writes them):
 *  - every producer through its REAL code path: a late check-in (attendance.service.ts), the kiosk's check-in
 *    (attendance.arrived, off by default), an exam published (marks), a session cancelled / moved (the engine and the
 *    session hooks), a payment collected (billing), the absences of the sweep (attendance-sweep.job.ts);
 *  - one notification per FOLLOWING identity (phone, active, the current notice) and student, ids and dates only;
 *    push rows only where the identity's switch of the kind is on; nothing while push is off or the portal closed;
 *  - the drain sends them (privacy-clean bodies, `id` / `sid`); the re-checks drop a row whose student is no longer
 *    followed, whose switch went off, whose identity lost the notice, whose event is no longer true, while the portal is
 *    closed; the quiet hours move a portal row to 07:00 (never a staff row);
 *  - GET|POST PORTAL_APP_PATHS.notifications* (the follow scope NOW, pages, unread, read, read-all), the prefs routes,
 *    the device route (an `m:p:` token only: a web token 403), the retention.
 */
import { deviceInfo, newDevice, openWorld, listing, sql } from '../mobile/staff-world.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import {
  DEFAULT_PORTAL_PUSH_PREFS, MOBILE_LIMITS, MOBILE_PATHS, PORTAL_APP_PATHS, PORTAL_PRIVACY_NOTICE, cairoToday, pushPrivacyViolations, type MobilePortalAuthResponse,
  type PortalNotificationPage,
} from '@ecms/shared';
import { lastLoggedOtp } from '../../src/commerce/otp/otp-delivery.js';
import { writePlatformSecret } from '../../src/commerce/settings/secrets.js';
import { runInTx, runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import type { TenantConn } from '../../src/db/types.js';
import { checkInStudent } from '../../src/modules/attendance/attendance.service.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { setExamPublished } from '../../src/modules/marks/exams.service.js';
import { AttendanceSweepJob } from '../../src/modules/notifications/attendance-sweep.job.js';
import { kioskCheckIn } from '../../src/modules/pos/kiosk.js';
import { invalidateFcmClient, setFcmEndpointsForTests } from '../../src/modules/push/fcm-credentials.js';
import { drainPushCenter, setPushQuietForTests } from '../../src/modules/push/push-drain.js';
import { quietSql } from '../../src/modules/push/push-outbox.js';
import { purgeAppData } from '../../src/modules/push/push-retention.js';
import { PortalTokens } from '../../src/portal/portal-token.js';
import { startFakeFcm } from '../fakes/fake-fcm.js';

const w = await openWorld();
const fake = await startFakeFcm(0);
const c = w.c1;
const db = () => c.db as unknown as TenantConn;
const ctxOf = (): ReqCtx => ({ kind: 'tenant', tenant: c.tenant, db: c.db, platformDb: platformDb(), lang: 'ar', host: c.host, user: { id: c.users.owner } as never });
/** Run `fn` as a request of c1 would: inside a center context and ONE transaction (the producers' savepoints, afterCommit). */
const inTx = <T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> => runWithContext(ctxOf(), () => runInTx(fn));
const one = async <T>(q: ReturnType<typeof sql>): Promise<T> => (await c.db.execute(q)).rows[0] as T;
const all = async <T>(q: ReturnType<typeof sql>): Promise<T[]> => (await c.db.execute(q)).rows as T[];

const ALL_SECTIONS = { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true };
const G1 = '+201000000201';
const G3 = '+201000000203';
const ST3 = '+201100000203';
const TOKENS = { g1: `fcm-portal-g1-${'y'.repeat(40)}`, st3: `fcm-portal-st3-${'y'.repeat(40)}`, g3: `fcm-portal-g3-${'y'.repeat(40)}` };

let ids: { g1: number; g3: number; st3: number };
let devices: { g1: number; st3: number; g3: number };
let group = 0;
let today = '';
const at = async (hhmm: string, day = today): Promise<Date> =>
  new Date((await one<{ t: string }>(sql`select ((${day}::date + ${hhmm}::time) at time zone 'Africa/Cairo')::text as t`)).t);

type N = { identityId: number; studentId: number; kind: string; params: Record<string, unknown>; dedupeKey: string };
const notes = () => all<N>(sql`select identity_id as "identityId", student_id as "studentId", kind, params, dedupe_key as "dedupeKey" from portal_notifications order by id`);
type O = { id: number; deviceId: number; kind: string; status: string; lastError: string | null; data: Record<string, string>; due: string };
const outbox = () => all<O>(sql`select id::int, device_id as "deviceId", kind, status, last_error as "lastError", data, due_at::text as due from push_outbox where target = 'portal' order by id`);
const drain = () => drainPushCenter(db(), c.tenant);

async function session(day: string, start: string, end: string): Promise<number> {
  return (await one<{ id: number }>(sql`insert into class_sessions (group_id, date, start_time, end_time, starts_at)
    values (${group}, ${day}::date, ${start}::time, ${end}::time, (${day}::date + ${start}::time) at time zone 'Africa/Cairo') returning id`)).id;
}
async function portalToken(identityId: number): Promise<string> {
  const family = `fam-${identityId}-${Date.now()}`;
  await c.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values (${identityId}, ${`h-${family}`}, ${family}, now() + interval '60 days')`);
  return new PortalTokens(new JwtService({ secret: process.env['JWT_SECRET'] })).sign(c.tenant.id, { identityId, tokenVersion: 0, familyId: family });
}

beforeAll(async () => {
  if (!w.up) return;
  registerDomainHooks();
  await writePlatformSecret('fcm.service_account', JSON.stringify(fake.serviceAccount), platformDb());
  setFcmEndpointsForTests({ apiBase: fake.url, tokenUrl: null });
  setPushQuietForTests(null);
  await w.setApps(listing([c.tenant.id], { push: true }));
  today = cairoToday();
  const accepted = PORTAL_PRIVACY_NOTICE.version;
  const ident = async (phone: string, notice: number | null) =>
    (await one<{ id: number }>(sql`insert into portal_identities (phone_e164, accepted_notice_version) values (${phone}, ${notice}) returning id`)).id;
  ids = { g1: await ident(G1, accepted), g3: await ident(G3, null), st3: await ident(ST3, accepted) };
  // each device bound to a LIVE family (a portal_sessions row): a device whose sign-in ended gets no push (P8-Q)
  const dev = async (identityId: number, token: string) => {
    await c.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
      values (${identityId}, ${`h-pfam-${identityId}`}, ${`pfam-${identityId}`}, now() + interval '60 days')`);
    return (await one<{ id: number }>(sql`insert into portal_devices
    (identity_id, family_id, device_hash, platform, app_version, hard_expires_at, push_token) values
    (${identityId}, ${`pfam-${identityId}`}, ${`phash-${identityId}`}, 'android', '1.0.0', now() + interval '180 days', ${token}) returning id`)).id;
  };
  devices = { g1: await dev(ids.g1, TOKENS.g1), st3: await dev(ids.st3, TOKENS.st3), g3: await dev(ids.g3, TOKENS.g3) };
  const subject = (await one<{ id: number }>(sql`insert into subjects (name_ar) values ('الرياضيات') returning id`)).id;
  const teacher = (await one<{ id: number }>(sql`insert into teachers (name_ar) values ('أ. سامي') returning id`)).id;
  const grade = (await one<{ id: number }>(sql`insert into grades (stage, name_ar) values ('secondary', 'الأول الثانوي') returning id`)).id;
  const plan = (await one<{ id: number }>(sql`insert into payment_plans (name_ar, type, amount) values ('اشتراك شهري', 'monthly', 300) returning id`)).id;
  group = (await one<{ id: number }>(sql`insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id)
    values ('G-P8', 'مجموعة الأحد', ${subject}, ${teacher}, ${grade}, '2026-01-01', ${plan}) returning id`)).id;
  for (const s of [c.students.s1, c.students.s3]) await c.db.execute(sql`insert into enrollments (student_id, group_id, start_date) values (${s}, ${group}, '2026-01-01')`);
  await c.db.execute(sql`insert into sequences (code, prefix, padding, next_value, reset) values ('receipt', 'RC', 6, 1, 'yearly'), ('student', 'ST', 5, 100, 'never') on conflict do nothing`);
}, 120_000);

afterAll(async () => {
  setFcmEndpointsForTests(null);
  setPushQuietForTests(undefined);
  invalidateFcmClient();
  await fake.close();
  if (w.up) await w.end();
}, 120_000);

beforeEach(async () => {
  if (!w.up) return;
  fake.reset();
  await c.db.execute(sql`delete from push_outbox`);
  await c.db.execute(sql`delete from portal_notifications`);
  await c.db.execute(sql`update portal_identities set push_prefs = '{}'::jsonb, accepted_notice_version = case when id = ${ids.g3} then null else ${PORTAL_PRIVACY_NOTICE.version}::int end`);
  await c.db.execute(sql`delete from portal_blocks`);
  // the portal's sections all on and money shown: the producers' kinds are all visible (P8-Q: a hidden one is never told)
  await c.db.execute(sql`update portal_settings set enabled = true, show_money = true, sections = ${JSON.stringify(ALL_SECTIONS)}::jsonb`);
  await w.setApps(listing([c.tenant.id], { push: true }));
});

describe.skipIf(!w.up)('the portal producers (their real code paths)', () => {
  it('a late check-in: one notification per following identity, the push 5 minutes later; present is no event', async () => {
    const sid = await session(today, '10:00', '12:00');
    // the check-in's clock: 10:30 Cairo today (the 15 minutes rule → late)
    await inTx(async (tx) => checkInStudent(tx, sid, { studentId: c.students.s1 }, null, c.users.owner, await at('10:30')));
    expect(await notes()).toEqual([{ identityId: ids.g1, studentId: c.students.s1, kind: 'attendance.late', params: { sessionId: sid, groupId: group, date: today }, dedupeKey: `attendance.late:${sid}:${c.students.s1}` }]);
    const [row] = await outbox();
    expect(row).toMatchObject({ deviceId: devices.g1, kind: 'attendance.late', status: 'queued' });
    expect(row!.data).toMatchObject({ v: '1', k: 'attendance.late', r: 'p.attendance', sid: String(c.students.s1) });
    const wait = (await one<{ s: number }>(sql`select extract(epoch from due_at - now())::int as s from push_outbox where id = ${row!.id}`)).s;
    expect(wait === 0 || (wait >= 4 * 60 && wait <= 5 * 60) || wait > 5 * 60).toBe(true); // 5 minutes (or the end of the quiet hours)
    // s3 checked in on time: present — no portal event
    await inTx(async (tx) => checkInStudent(tx, sid, { studentId: c.students.s3 }, null, c.users.owner, await at('10:05')));
    expect(await notes()).toHaveLength(1);
  });

  it('the kiosk: attendance.arrived for the followers; no push while their switch is off (the default), a push once on', async () => {
    const sid = await session(today, '14:00', '16:00');
    await inTx(async (tx) => kioskCheckIn(tx, 'ST00003', c.users.kiosk, await at('14:02')));
    // s3: followed by ST3 (allow_students) — G3 has not accepted the notice
    expect((await notes()).map((n) => [n.identityId, n.studentId, n.kind])).toEqual([[ids.st3, c.students.s3, 'attendance.arrived']]);
    expect((await notes())[0]!.params).toMatchObject({ sessionId: sid, groupId: group, date: today });
    expect(await outbox()).toEqual([]);
    expect(DEFAULT_PORTAL_PUSH_PREFS.arrived).toBe(false);
    await c.db.execute(sql`update portal_identities set push_prefs = '{"arrived": true}'::jsonb where id = ${ids.st3}`);
    const sid2 = await session(today, '17:00', '19:00');
    await inTx(async (tx) => kioskCheckIn(tx, 'ST00003', c.users.kiosk, await at('17:01')));
    expect((await outbox()).map((o) => [o.deviceId, o.kind])).toEqual([[devices.st3, 'attendance.arrived']]);
    expect(sid2).toBeGreaterThan(sid);
  });

  it('an exam published: every student with a result; unpublish + publish again tells once', async () => {
    const exam = (await one<{ id: number }>(sql`insert into exams (group_id, title, exam_date, max_score) values (${group}, 'اختبار الشهر', ${today}::date, 20) returning id`)).id;
    await c.db.execute(sql`insert into exam_results (exam_id, student_id, score) values (${exam}, ${c.students.s1}, 18)`);
    await c.db.execute(sql`insert into exam_results (exam_id, student_id, absent) values (${exam}, ${c.students.s3}, true)`);
    await inTx((tx) => setExamPublished(tx, exam, true, null, { userId: c.users.owner, ip: null }));
    expect((await notes()).map((n) => [n.identityId, n.studentId, n.kind]).sort()).toEqual([[ids.g1, c.students.s1, 'exam.results_published'], [ids.st3, c.students.s3, 'exam.results_published']].sort());
    expect((await notes()).every((n) => JSON.stringify(n.params) === JSON.stringify({ examId: exam }))).toBe(true);
    expect((await outbox()).map((o) => o.deviceId).sort()).toEqual([devices.g1, devices.st3].sort());
    await inTx((tx) => setExamPublished(tx, exam, false, null, { userId: c.users.owner, ip: null }));
    await inTx((tx) => setExamPublished(tx, exam, true, null, { userId: c.users.owner, ip: null }));
    expect(await notes()).toHaveLength(2);
  });

  it('a session cancelled, a session moved (the engine): the group\'s members\' followers', async () => {
    const tomorrow = (await one<{ d: string }>(sql`select to_char(${today}::date + 1, 'YYYY-MM-DD') as d`)).d;
    const later = (await one<{ d: string }>(sql`select to_char(${today}::date + 2, 'YYYY-MM-DD') as d`)).d;
    const s1 = await session(tomorrow, '10:00', '12:00');
    const s2 = await session(tomorrow, '15:00', '17:00');
    const owner = await w.webToken(c, 'owner');
    const cancel = await w.call('PATCH', `/api/m/session/${s1}`, { token: owner, body: { state: 'cancelled' } });
    expect(cancel.status, cancel.text).toBe(200);
    expect((await notes()).map((n) => [n.identityId, n.studentId, n.kind]).sort()).toEqual([[ids.g1, c.students.s1, 'session.cancelled'], [ids.st3, c.students.s3, 'session.cancelled']].sort());
    await c.db.execute(sql`delete from portal_notifications`);
    const move = await w.call('PATCH', `/api/m/session/${s2}`, { token: owner, body: { date: later } });
    expect(move.status, move.text).toBe(200);
    const moved = await notes();
    expect(moved.map((n) => n.kind)).toEqual(['session.moved', 'session.moved']);
    expect(moved[0]!.params).toEqual({ sessionId: s2, groupId: group, date: tomorrow, from: `${tomorrow}T15:00`, to: `${later}T15:00` });
    // a substitute teacher is no portal event
    await c.db.execute(sql`delete from portal_notifications`);
    const other = (await one<{ id: number }>(sql`insert into teachers (name_ar) values ('أ. منى') returning id`)).id;
    expect((await w.call('PATCH', `/api/m/session/${s2}`, { token: owner, body: { teacherId: other } })).status).toBe(200);
    expect(await notes()).toEqual([]);
  });

  it('a payment collected: the student\'s followers, ids only (never the amount)', async () => {
    const r = await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 150, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    const n = await notes();
    expect(n.map((x) => [x.identityId, x.studentId, x.kind])).toEqual([[ids.g1, c.students.s1, 'payment.recorded']]);
    expect(n[0]!.params).toEqual({ paymentId: r.paymentId });
    expect(JSON.stringify(n)).not.toContain('150');
  });

  it('a section the center hides is never told — money while `showMoney` is off (the default), attendance with its section off (P8-Q)', async () => {
    await c.db.execute(sql`update portal_settings set show_money = false`);
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 150, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    expect(await notes()).toEqual([]);
    expect(await outbox()).toEqual([]);
    await c.db.execute(sql`update portal_settings set sections = ${JSON.stringify({ ...ALL_SECTIONS, attendance: false })}::jsonb`);
    const sid = await session(today, '12:30', '13:30');
    await inTx(async (tx) => checkInStudent(tx, sid, { studentId: c.students.s1 }, null, c.users.owner, await at('12:50')));
    expect(await notes()).toEqual([]);
    // on again: the next event is told
    await c.db.execute(sql`update portal_settings set show_money = true, sections = ${JSON.stringify(ALL_SECTIONS)}::jsonb`);
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 150, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    expect((await notes()).map((n) => n.kind)).toEqual(['payment.recorded']);
  });

  it('a device whose sign-in ended (its family expired before the absolute cap) gets no push row (P8-Q)', async () => {
    await c.db.execute(sql`update portal_sessions set expires_at = now() - interval '1 second' where family_id = ${`pfam-${ids.g1}`}`);
    try {
      await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 150, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
      expect((await notes()).map((n) => n.kind)).toEqual(['payment.recorded']);
      expect(await outbox()).toEqual([]);
    } finally {
      await c.db.execute(sql`update portal_sessions set expires_at = now() + interval '60 days' where family_id = ${`pfam-${ids.g1}`}`);
    }
  });

  it('the sweep\'s absences: a taken session over by 15 minutes, absent students, once', async () => {
    // a session that ended two hours ago (Cairo) — inside the sweep's window (over by 15 minutes, ended within 24 hours)
    // whatever the time of day (a fixed «yesterday 20:00–21:00» fell out of the 24 hours every evening after 21:00)
    const w = await one<{ d: string; s: string; e: string }>(sql`select to_char(t - interval '1 minute', 'YYYY-MM-DD') as d,
      to_char(t - interval '1 minute', 'HH24:MI') as s, to_char(t, 'HH24:MI') as e from (select date_trunc('minute', now() at time zone 'Africa/Cairo') - interval '2 hours' as t) x`);
    const sid = await session(w.d, w.s, w.e);
    await c.db.execute(sql`update class_sessions set attendance_taken_at = now(), state = 'done' where id = ${sid}`);
    await c.db.execute(sql`insert into attendance (session_id, student_id, group_id, session_date, status) values
      (${sid}, ${c.students.s1}, ${group}, ${w.d}::date, 'absent'), (${sid}, ${c.students.s3}, ${group}, ${w.d}::date, 'present')`);
    const job = new AttendanceSweepJob();
    await job.sweepCenter(db(), c.tenant, today);
    expect((await notes()).map((n) => [n.identityId, n.studentId, n.kind])).toEqual([[ids.g1, c.students.s1, 'attendance.absent']]);
    await job.sweepCenter(db(), c.tenant, today);
    expect(await notes()).toHaveLength(1);
  });

  it('nothing at all while push is off, or the portal closed', async () => {
    const sid = await session(today, '08:00', '09:00');
    await w.setApps(listing([c.tenant.id], { push: false }));
    await inTx(async (tx) => checkInStudent(tx, sid, { studentId: c.students.s1 }, null, c.users.owner, await at('08:40')));
    await w.setApps(listing([c.tenant.id], { push: true }));
    await c.db.execute(sql`update portal_settings set enabled = false`);
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 10, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    expect(await notes()).toEqual([]);
    expect(await outbox()).toEqual([]);
  });
});

describe.skipIf(!w.up)('the portal rows at send', () => {
  async function queued(): Promise<O[]> {
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 20, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    await c.db.execute(sql`update push_outbox set due_at = now()`);
    return outbox();
  }

  it('sends the rows: loc-keys and ids, the notification id and the student id; privacy-clean', async () => {
    const [row] = await queued();
    expect(await drain()).toMatchObject({ sent: 1, dropped: 0 });
    const m = fake.to(TOKENS.g1)[0]!.message as { data: Record<string, string>; android: { notification: Record<string, string> } };
    expect(pushPrivacyViolations(m)).toEqual([]);
    const n = await one<{ id: number }>(sql`select id::int from portal_notifications`);
    expect(m.data).toEqual({ v: '1', s: expect.any(String), k: 'payment.recorded', r: 'p.receipts', id: String(n.id), sid: String(c.students.s1) });
    expect(m.android.notification['title_loc_key']).toBe('push_p_payment_recorded_t');
    expect((await outbox())[0]).toMatchObject({ id: row!.id, status: 'sent' });
  });

  it('drops a row whose student is no longer followed, whose switch went off, whose identity lost the notice, whose event is no longer true, or while the portal is closed', async () => {
    const cases: [string, () => Promise<unknown>][] = [
      ['follow', () => c.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${G1}, ${c.students.s1})`)],
      ['prefs', () => c.db.execute(sql`update portal_identities set push_prefs = '{"money": false}'::jsonb where id = ${ids.g1}`)],
      ['identity', () => c.db.execute(sql`update portal_identities set accepted_notice_version = null where id = ${ids.g1}`)],
      ['stale', () => c.db.execute(sql`update payments set state = 'void', void_reason = 'test', voided_at = now() where student_id = ${c.students.s1} and state = 'posted'`)],
      ['portal_closed', () => c.db.execute(sql`update portal_settings set enabled = false`)],
      ['device', () => c.db.execute(sql`update portal_devices set revoked_at = now(), revoke_reason = 'logout', push_token = null where id = ${devices.g1}`)],
      // P8-Q: the center hid money since the row was queued; the device's sign-in ended (its family expired) since
      ['section_off', () => c.db.execute(sql`update portal_settings set show_money = false`)],
      ['device', () => c.db.execute(sql`update portal_sessions set expires_at = now() - interval '1 second' where family_id = ${`pfam-${ids.g1}`}`)],
    ];
    for (const [why, apply] of cases) {
      await c.db.execute(sql`delete from push_outbox`);
      await c.db.execute(sql`delete from portal_blocks`);
      await c.db.execute(sql`update portal_settings set enabled = true, show_money = true`);
      await c.db.execute(sql`update portal_devices set revoked_at = null, revoke_reason = null, push_token = ${TOKENS.g1} where id = ${devices.g1}`);
      await c.db.execute(sql`update portal_sessions set expires_at = now() + interval '60 days' where family_id = ${`pfam-${ids.g1}`}`);
      await c.db.execute(sql`update portal_identities set push_prefs = '{}'::jsonb, accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version} where id = ${ids.g1}`);
      const rows = await queued();
      expect(rows, why).toHaveLength(1);
      await apply();
      const res = await drain();
      expect(res.sent, why).toBe(0);
      expect((await outbox())[0], why).toMatchObject({ status: 'dropped', lastError: why });
    }
    await c.db.execute(sql`update portal_devices set revoked_at = null, revoke_reason = null, push_token = ${TOKENS.g1} where id = ${devices.g1}`);
    await c.db.execute(sql`update portal_sessions set expires_at = now() + interval '60 days' where family_id = ${`pfam-${ids.g1}`}`);
    expect(fake.messages).toEqual([]);
  });

  it('the quiet hours: 22:00–07:00 Cairo becomes 07:00; a portal row due then waits until their end', async () => {
    const q = async (local: string) => (await one<{ t: string }>(sql`select to_char(${quietSql(sql`((${local}::timestamp) at time zone 'Africa/Cairo')`)} at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') as t`)).t;
    expect(await q('2026-10-22 21:59')).toBe('2026-10-22 21:59');
    expect(await q('2026-10-22 22:00')).toBe('2026-10-23 07:00');
    expect(await q('2026-10-23 03:30')).toBe('2026-10-23 07:00');
    expect(await q('2026-10-23 07:00')).toBe('2026-10-23 07:00');
    expect(await q('2026-10-23 12:00')).toBe('2026-10-23 12:00');
    expect(MOBILE_LIMITS.push.portalQuietHours).toEqual({ from: '22:00', to: '07:00' });
    const [row] = await queued();
    const until = new Date(Date.now() + 3 * 3600_000);
    setPushQuietForTests(until);
    try {
      expect(await drain()).toMatchObject({ quiet: 1, sent: 0 });
    } finally {
      setPushQuietForTests(null);
    }
    const after = await one<{ status: string; due: string }>(sql`select status, due_at::text as due from push_outbox where id = ${row!.id}`);
    expect(after.status).toBe('queued');
    expect(new Date(after.due).getTime()).toBe(until.getTime());
    expect(fake.messages).toEqual([]);
  });
});

describe.skipIf(!w.up)('PORTAL_APP_PATHS: notifications, prefs, the device', () => {
  it('the list is the follow scope NOW; pages, unread, read, read-all', async () => {
    for (let i = 0; i < 3; i++) await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 5 + i, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s2, amount: 9, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    const token = await portalToken(ids.g1);
    const page = (q = '') => w.call<PortalNotificationPage>('GET', `${PORTAL_APP_PATHS.notifications}${q}`, { token });
    const first = await page('?limit=3');
    expect(first.status, first.text).toBe(200);
    expect(first.body.items).toHaveLength(3);
    expect(first.body.unread).toBe(4);
    expect(first.body.items.map((i) => i.studentId)).toEqual([c.students.s2, c.students.s1, c.students.s1]);
    expect(first.body.items[0]).toMatchObject({ kind: 'payment.recorded', readAt: null });
    const second = await page(`?limit=3&before=${first.body.nextBefore}`);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextBefore).toBeNull();
    // s2 blocked for G1: its rows disappear from the list and the count at once
    await c.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${G1}, ${c.students.s2})`);
    const scoped = await page();
    expect(scoped.body.items.every((i) => i.studentId === c.students.s1)).toBe(true);
    expect(scoped.body.unread).toBe(3);
    expect((await w.call('POST', PORTAL_APP_PATHS.notificationRead(scoped.body.items[0]!.id), { token })).status).toBe(204);
    expect((await page()).body.unread).toBe(2);
    // the center hides money (P8-Q): its rows leave the list and the count, and read-all leaves them unread
    await c.db.execute(sql`update portal_settings set show_money = false`);
    expect((await page()).body).toMatchObject({ items: [], unread: 0, nextBefore: null });
    expect((await w.call('POST', PORTAL_APP_PATHS.notificationsReadAll, { token })).status).toBe(204);
    await c.db.execute(sql`update portal_settings set show_money = true`);
    expect((await page()).body.unread).toBe(2);
    expect((await w.call('POST', PORTAL_APP_PATHS.notificationsReadAll, { token })).status).toBe(204);
    expect((await page()).body.unread).toBe(0);
    // another identity's row is never touched
    const st3 = await portalToken(ids.st3);
    expect((await w.call<PortalNotificationPage>('GET', PORTAL_APP_PATHS.notifications, { token: st3 })).body.items).toEqual([]);
    expect((await w.call('POST', PORTAL_APP_PATHS.notificationRead(scoped.body.items[0]!.id), { token: st3 })).status).toBe(204);
    // a staff token never opens it
    expect((await w.call('GET', PORTAL_APP_PATHS.notifications, { token: await w.webToken(c, 'owner') })).status).toBe(401);
  });

  it('prefs: the defaults, a full object stored, unknown keys refused; the device route takes an app token only', async () => {
    const token = await portalToken(ids.g1);
    expect((await w.call('GET', PORTAL_APP_PATHS.pushPrefs, { token })).body).toEqual(DEFAULT_PORTAL_PUSH_PREFS);
    const next = { ...DEFAULT_PORTAL_PUSH_PREFS, money: false, arrived: true };
    const put = await w.call('PUT', PORTAL_APP_PATHS.pushPrefs, { token, body: next });
    expect(put.status, put.text).toBe(200);
    expect(put.body).toEqual(next);
    expect((await w.call('GET', PORTAL_APP_PATHS.pushPrefs, { token })).body).toEqual(next);
    expect((await w.call('PUT', PORTAL_APP_PATHS.pushPrefs, { token, body: { ...next, extra: true } })).status).toBe(422);
    expect((await w.call('PUT', PORTAL_APP_PATHS.pushPrefs, { token, body: { money: false } })).status).toBe(422);
    const dev = await w.call('PUT', PORTAL_APP_PATHS.devicePush, { token, body: { token: TOKENS.g1, enabled: true, lang: 'ar' } });
    expect(dev.status).toBe(403);
  });
});

describe.skipIf(!w.up)('retention (the daily center pass)', () => {
  it('outbox 7 days, portal notifications 90, revoked devices 30, pairings 7; nothing live or recent', async () => {
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 30, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    await c.db.execute(sql`update push_outbox set status = 'sent', updated_at = now() - interval '8 days'`);
    await c.db.execute(sql`insert into push_outbox (target, device_id, kind, data, ttl_sec, status, updated_at) values ('portal', ${devices.g1}, 'payment.recorded', '{}'::jsonb, 3600, 'sent', now() - interval '6 days')`);
    await c.db.execute(sql`insert into portal_notifications (identity_id, student_id, kind, params, created_at) values (${ids.g1}, ${c.students.s1}, 'payment.recorded', '{}'::jsonb, now() - interval '91 days')`);
    const gone = (await one<{ id: number }>(sql`insert into portal_devices (identity_id, family_id, device_hash, platform, app_version, hard_expires_at, revoked_at, revoke_reason)
      values (${ids.g1}, 'pfam-old', 'phash-old', 'ios', '1.0.0', now() + interval '10 days', now() - interval '31 days', 'logout') returning id`)).id;
    const before = { notes: (await notes()).length, outbox: (await outbox()).length };
    const r = await purgeAppData(db());
    expect(r).toMatchObject({ outbox: 1, portalNotifications: 1, portalDevices: 1 });
    expect((await notes()).length).toBe(before.notes - 1);
    expect((await outbox()).length).toBe(before.outbox - 1);
    expect(await all(sql`select id from portal_devices where id = ${gone}`)).toEqual([]);
    expect((await all(sql`select id from portal_devices where revoked_at is null`)).length).toBe(3);
  });
});

describe.skipIf(!w.up)('the portal app device (P8-A2\'s m:p: tokens)', () => {
  /** A2's request + verify on a device: an m:p: token bound to a portal_devices row. */
  async function appSignIn(phone: string) {
    const d = newDevice();
    const r = await w.call<{ challengeId: string }>('POST', MOBILE_PATHS.portal.request, { app: d, body: { phone } });
    expect(r.status, r.text).toBe(200);
    const v = await w.call<MobilePortalAuthResponse>('POST', MOBILE_PATHS.portal.verify, {
      app: d, body: { challengeId: r.body.challengeId, phone, code: lastLoggedOtp(phone), device: deviceInfo(d) },
    });
    expect(v.status, v.text).toBe(200);
    return { d, access: v.body.accessToken, refresh: v.body.refreshToken, publicId: v.body.device.id };
  }
  const register = (s: { d: ReturnType<typeof newDevice>; access: string }, token: string | null) =>
    w.call('PUT', PORTAL_APP_PATHS.devicePush, { app: s.d, token: s.access, body: { token, enabled: true, lang: 'en' } });
  const rowOf = (publicId: string) => one<{ id: number; push_token: string | null; push_lang: string }>(sql`select id, push_token, push_lang from portal_devices where public_id = ${publicId}::uuid`);

  it('registers the install\'s token (409 while off), a producer pushes to it, sign-out clears it', async () => {
    const g1 = await appSignIn(G1);
    await w.setApps(listing([c.tenant.id], { push: false }));
    const off = await register(g1, TOKENS.g1);
    expect(off.status).toBe(409);
    expect((off.body as { code?: string }).code).toBe('push_unavailable');
    await w.setApps(listing([c.tenant.id], { push: true }));
    expect((await register(g1, TOKENS.g1)).status).toBe(204);
    // the same install's token held by the older device row: taken from it
    expect((await one<{ t: string | null }>(sql`select push_token as t from portal_devices where id = ${devices.g1}`)).t).toBeNull();
    expect(await rowOf(g1.publicId)).toMatchObject({ push_token: TOKENS.g1, push_lang: 'en' });
    // prefs through the app token too
    expect((await w.call('GET', PORTAL_APP_PATHS.pushPrefs, { app: g1.d, token: g1.access })).body).toEqual(DEFAULT_PORTAL_PUSH_PREFS);
    await inTx((tx) => collectPayment(tx, { studentId: c.students.s1, amount: 40, method: 'cash' }, null, { userId: c.users.owner, ip: null }));
    await c.db.execute(sql`update push_outbox set due_at = now()`);
    expect((await outbox()).map((o) => o.deviceId)).toEqual([(await rowOf(g1.publicId)).id]);
    expect(await drain()).toMatchObject({ sent: 1 });
    const m = fake.to(TOKENS.g1)[0]!.message as { data: Record<string, string> };
    expect(m.data['s']).toBe(g1.publicId);
    expect(pushPrivacyViolations(m)).toEqual([]);
    // the app signs out (A2): the device revoked, its token cleared
    const out = await w.call('POST', MOBILE_PATHS.portal.logout, { app: g1.d, body: { refreshToken: g1.refresh, deviceId: g1.d.id } });
    expect(out.status, out.text).toBe(204);
    expect((await rowOf(g1.publicId)).push_token).toBeNull();
    await c.db.execute(sql`update portal_devices set push_token = ${TOKENS.g1} where id = ${devices.g1}`);
  });

  it('a staff app token never registers a portal device (and a portal one never a staff device)', async () => {
    const st3 = await appSignIn(ST3);
    const staff = await w.login(c, 'owner', newDevice());
    expect((await w.call('PUT', PORTAL_APP_PATHS.devicePush, { token: staff.access, body: { token: TOKENS.st3, enabled: true, lang: 'ar' } })).status).toBe(401);
    expect((await w.call('PUT', '/api/auth/devices/current/push', { app: st3.d, token: st3.access, body: { token: TOKENS.st3, enabled: true, lang: 'ar' } })).status).toBe(401);
  });
});
