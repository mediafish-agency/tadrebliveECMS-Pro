/**
 * The reception screen, the self check-in device and the student cards through a real Nest HTTP server on an ephemeral
 * port, with the real global guards (route kind, throttler, JWT, permissions) and a center host's request context
 * (as refund-http.int.spec.ts; ECMS_DOMAIN_TEST_DB). The permission matrix:
 * - /api/pos/lookup and /api/pos/students/:id: secretary, accountant, teacher, assistant 200; the kiosk device 403;
 * - /api/pos/summary: secretary and accountant 200; teacher, assistant, kiosk 403;
 * - POST /api/kiosk/check-in: the kiosk device and the owner 200 (the whitelist only); secretary, admin, teacher 403;
 *   throttled (429 past POS_LIMITS.kioskPerMinute a minute);
 * - POST /api/sessions/:id/check-in and PATCH …/marks: attendance:mark (accountant and kiosk 403);
 * - GET /api/students/cards: student:read (kiosk 403), exactly one of ids / groupId (422), a teacher's other group 404;
 * - GET /api/dashboard: never for the kiosk device (403);
 * - 401 without a sign-in everywhere; a malformed request 422 (ZodPipe).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { API, POS_LIMITS, cairoToday, type CheckInResponse, type KioskCheckInResult, type PosLookupResponse, type StudentCardsResponse } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { AttendanceModule } from '../../src/modules/attendance/attendance.module.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { PosModule } from '../../src/modules/pos/pos.module.js';
import { DashboardModule } from '../../src/modules/dashboard/dashboard.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { DB_NAME, RUN, TEST_TENANT, keepActive, mkStudent, mkTeacher, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

// A FIXED clock (Date only: timers and the database stay real), for the server too (same process): the session below
// runs 00:00–23:59 today and the kiosk's answer is «متأخر» only past 00:00 + lateAfterMin, so the real clock made this
// spec fail between 00:00 and 00:15 Cairo (and after 23:59). Today's noon in Cairo (10:00 UTC: 12:00 or 13:00 there),
// moving on with real time from there. So never build a unique code from Date.now() below: it repeats on every run
// (the same fake instant plus the same few ticks), and a reused tenant DB already holds the last run's rows — RUN
// (fixtures: the real clock at import + a random part) tells the runs apart.
vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
vi.setSystemTime(new Date(`${cairoToday()}T10:00:00Z`));

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

async function call(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = {};
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text };
}

const users: Record<string, TestUser> = {};
const tok: Record<string, string> = {};
let teacherId = 0;
let otherGroup = 0;
let ownGroup = 0;
let sessionId = 0;
let student = 0;
let studentCode = '';

beforeAll(async () => {
  if (!up) return;
  registerDomainHooks();
  teacherId = await mkTeacher(db);
  for (const [k, roles] of Object.entries({
    owner: ['owner'], admin: ['admin'], secretary: ['secretary'], accountant: ['accountant'], assistant: ['assistant'], kiosk: ['kiosk'],
  })) users[k] = await mkUser(db, roles, { session: true });
  users['teacher'] = await mkUser(db, ['teacher'], { session: true, teacherId });
  for (const [k, u] of Object.entries(users)) tok[k] = await tokens.signAccess(u.id, 0, audience);

  // a group of the teacher with a session today, one of another teacher, and a member student
  const subject = ((await db.execute(sql`insert into subjects (name_ar, code) values ('مادة الاستقبال', ${`POS${RUN}`}) returning id`)).rows[0] as { id: number }).id;
  const grade = ((await db.execute(sql`select id from grades order by id limit 1`)).rows[0] as { id: number }).id;
  const mkGroup = async (t: number) => ((await db.execute(sql`
    insert into groups (code, name, subject_id, grade_id, teacher_id, capacity, state, start_date, schedule, default_plan_id)
    values (${`GH-${t}-${RUN}`}, ${`مجموعة HTTP ${t} ${RUN}`}, ${subject}, ${grade}, ${t}, 20, 'active', ${cairoToday()}::date, '[]'::jsonb,
      (select id from payment_plans order by id limit 1)) returning id`)).rows[0] as { id: number }).id;
  ownGroup = await mkGroup(teacherId);
  otherGroup = await mkGroup(await mkTeacher(db));
  student = await mkStudent(db, grade);
  studentCode = ((await db.execute(sql`select code from students where id = ${student}`)).rows[0] as { code: string }).code;
  await db.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${student}, ${ownGroup}, 'active', ${cairoToday()}::date)`);
  sessionId = ((await db.execute(sql`
    insert into class_sessions (group_id, date, start_time, end_time, starts_at, teacher_id)
    values (${ownGroup}, ${cairoToday()}::date, '00:00', '23:59', (${cairoToday()}::date + time '00:00') at time zone 'Africa/Cairo', ${teacherId})
    returning id`)).rows[0] as { id: number }).id;

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, AttendanceModule, PosModule, DashboardModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.use((req: { ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant: TEST_TENANT, db, lang: 'ar', host: 'test.ecms.localhost', ip: req.ip,
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  vi.useRealTimers();
  if (up) await db.execute(sql`update users set active = false where id = any(${pgArray(Object.values(users).map((u) => u.id))}::int[])`);
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

describe('POS / kiosk / cards over HTTP', () => {
  keepActive(db, () => Object.values(users));

  it('/api/pos/lookup and /api/pos/students/:id: any of the POS permissions; never the kiosk device; 401 signed out', async (t) => {
    need(t);
    const q = `${API.pos.lookup}?q=${encodeURIComponent(studentCode)}`;
    for (const who of ['secretary', 'accountant', 'teacher', 'assistant', 'owner']) {
      const r = await call('GET', q, { token: tok[who] });
      expect(r.status, who).toBe(200);
      expect((r.json as PosLookupResponse).card?.student.id, who).toBe(student);
      expect((await call('GET', API.pos.student(student), { token: tok[who] })).status, who).toBe(200);
    }
    // money only for those who may see balances
    expect(((await call('GET', API.pos.student(student), { token: tok['teacher'] })).json as { money: unknown }).money).toBeNull();
    expect(((await call('GET', API.pos.student(student), { token: tok['secretary'] })).json as { money: unknown }).money).not.toBeNull();
    expect((await call('GET', q, { token: tok['kiosk'] })).status).toBe(403);
    expect((await call('GET', API.pos.student(student), { token: tok['kiosk'] })).status).toBe(403);
    expect((await call('GET', q)).status).toBe(401);
    expect((await call('GET', `${API.pos.lookup}?q=`, { token: tok['secretary'] })).status).toBe(422);
    expect((await call('GET', API.pos.student(2_000_000_000), { token: tok['secretary'] })).json).toMatchObject({ code: 'student_not_found' });
  });

  it('/api/pos/summary: the secretary and the accountant; teacher, assistant and kiosk 403', async (t) => {
    need(t);
    for (const who of ['secretary', 'accountant', 'owner']) {
      const r = await call('GET', API.pos.summary, { token: tok[who] });
      expect(r.status, who).toBe(200);
      expect(r.json).toMatchObject({ date: cairoToday(), cashier: { id: users[who]!.id } });
    }
    for (const who of ['teacher', 'assistant', 'kiosk']) expect((await call('GET', API.pos.summary, { token: tok[who] })).status, who).toBe(403);
    expect((await call('GET', `${API.pos.summary}?date=2026-13-40`, { token: tok['secretary'] })).status).toBe(422);
  });

  it('check-in and one student\'s marks: attendance:mark (accountant and kiosk 403); the session is not marked taken', async (t) => {
    need(t);
    for (const who of ['accountant', 'kiosk']) {
      expect((await call('POST', API.attendance.checkIn(sessionId), { token: tok[who], body: { studentId: student } })).status, who).toBe(403);
      expect((await call('PATCH', API.attendance.studentMarks(sessionId, student), { token: tok[who], body: { recitation: 5 } })).status, who).toBe(403);
    }
    const r = await call('POST', API.attendance.checkIn(sessionId), { token: tok['teacher'], body: { studentId: student } });
    expect(r.status).toBe(200);
    expect(r.json as CheckInResponse).toMatchObject({ result: 'checked_in', sessionId, studentId: student });
    const again = await call('POST', API.attendance.checkIn(sessionId), { token: tok['secretary'], body: { studentId: student } });
    expect(again.json as CheckInResponse).toMatchObject({ result: 'already' });
    const m = await call('PATCH', API.attendance.studentMarks(sessionId, student), { token: tok['assistant'], body: { recitation: 6 } });
    expect(m.status).toBe(200);
    expect(m.json).toMatchObject({ marksRejected: [], marks: { recitationScore: 6 } });
    expect((await call('POST', API.attendance.checkIn(sessionId), { token: tok['secretary'], body: { studentId: 'x' } })).status).toBe(422);
    const s = (await db.execute(sql`select state, attendance_taken_at as "takenAt" from class_sessions where id = ${sessionId}`)).rows[0];
    expect(s).toEqual({ state: 'scheduled', takenAt: null });
  });

  it('/api/students/cards: student:read; one of ids / groupId; a teacher\'s other group 404', async (t) => {
    need(t);
    const byIds = await call('GET', `${API.cards}?ids=${student},2000000000`, { token: tok['secretary'] });
    expect(byIds.status).toBe(200);
    expect((byIds.json as StudentCardsResponse).students.map((x) => x.code)).toEqual([studentCode]);
    const byGroup = await call('GET', `${API.cards}?groupId=${ownGroup}`, { token: tok['teacher'] });
    expect(byGroup.status).toBe(200);
    expect(byGroup.json as StudentCardsResponse).toMatchObject({ group: { id: ownGroup }, students: [{ id: student }] });
    expect((await call('GET', `${API.cards}?groupId=${otherGroup}`, { token: tok['teacher'] })).json).toMatchObject({ code: 'group_not_found' });
    expect((await call('GET', API.cards, { token: tok['secretary'] })).json).toMatchObject({ code: 'cards_selection_invalid' });
    expect((await call('GET', `${API.cards}?ids=1&groupId=${ownGroup}`, { token: tok['secretary'] })).status).toBe(422);
    expect((await call('GET', `${API.cards}?ids=${student}`, { token: tok['kiosk'] })).status).toBe(403);
    expect((await call('GET', `${API.cards}?ids=${student}`)).status).toBe(401);
  });

  it('a group\'s cards: today\'s members AND those enrolled from a later date; not an ended, waitlisted or suspended enrollment', async (t) => {
    need(t);
    const group = ((await db.execute(sql`
      insert into groups (code, name, subject_id, grade_id, teacher_id, capacity, state, start_date, schedule, default_plan_id)
      select ${`GC-${RUN}`}, ${`مجموعة البطاقات ${RUN}`}, subject_id, grade_id, teacher_id, 20, 'active', ${cairoToday()}::date, '[]'::jsonb, default_plan_id
      from groups where id = ${ownGroup} returning id`)).rows[0] as { id: number }).id;
    const [now, later, ended, waiting, held] = [await mkStudent(db), await mkStudent(db), await mkStudent(db), await mkStudent(db), await mkStudent(db)];
    await db.execute(sql`insert into enrollments (student_id, group_id, state, start_date, end_date) values
      (${now}, ${group}, 'active', ${cairoToday()}::date, null),
      (${later}, ${group}, 'active', ${cairoToday()}::date + 3, null),
      (${ended}, ${group}, 'active', ${cairoToday()}::date - 30, ${cairoToday()}::date - 1),
      (${waiting}, ${group}, 'waitlist', ${cairoToday()}::date, null),
      (${held}, ${group}, 'suspended', ${cairoToday()}::date, null)`);
    const res = await call('GET', `${API.cards}?groupId=${group}`, { token: tok['secretary'] });
    expect(res.status).toBe(200);
    expect((res.json as StudentCardsResponse).students.map((x) => x.id).sort((a, b) => a - b)).toEqual([now, later].sort((a, b) => a - b));
  });

  it('the kiosk device gets no dashboard (403); cards: a teacher\'s former student is not printed; an id past int4 is 422', async (t) => {
    need(t);
    expect((await call('GET', API.dashboard, { token: tok['kiosk'] })).status).toBe(403);
    expect((await call('GET', API.dashboard, { token: tok['secretary'] })).status).toBe(200);
    expect((await call('GET', API.dashboard, { token: tok['teacher'] })).status).toBe(200);

    const former = await mkStudent(db);
    await db.execute(sql`insert into enrollments (student_id, group_id, state, start_date, end_date)
      values (${former}, ${ownGroup}, 'withdrawn', ${cairoToday()}::date - 30, ${cairoToday()}::date - 1)`);
    const forTeacher = await call('GET', `${API.cards}?ids=${student},${former}`, { token: tok['teacher'] });
    expect((forTeacher.json as StudentCardsResponse).students.map((x) => x.id)).toEqual([student]);
    const forSecretary = await call('GET', `${API.cards}?ids=${student},${former}`, { token: tok['secretary'] });
    expect((forSecretary.json as StudentCardsResponse).students.map((x) => x.id)).toEqual([student, former]);
    expect((await call('GET', `${API.cards}?ids=1,9999999999`, { token: tok['secretary'] })).status).toBe(422);
    expect((await call('GET', `${API.cards}?ids=0`, { token: tok['secretary'] })).status).toBe(422);
  });

  it('POST /api/kiosk/check-in: the kiosk device, the owner and the administrator only; the whitelist; 401 signed out; then 429 past the limit', async (t) => {
    need(t);
    for (const who of ['secretary', 'teacher', 'accountant']) {
      expect((await call('POST', API.kiosk.checkIn, { token: tok[who], body: { code: studentCode } })).status, who).toBe(403);
    }
    // the administrator holds kiosk:checkin since 0012 (opens «الحضور الذاتي» from the menu): already checked in → «مسبقًا»
    const byAdmin = await call('POST', API.kiosk.checkIn, { token: tok['admin'], body: { code: studentCode } });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.json as KioskCheckInResult).toMatchObject({ ok: true, result: 'already' });
    expect((await call('POST', API.kiosk.checkIn, { body: { code: studentCode } })).status).toBe(401);
    const r = await call('POST', API.kiosk.checkIn, { token: tok['kiosk'], body: { code: studentCode } });
    expect(r.status).toBe(200);
    // checked in at the reception already (the session started at 00:00: «متأخر»)
    expect(r.json as KioskCheckInResult).toMatchObject({ ok: true, result: 'already', status: 'late', startTime: '00:00' });
    expect(Object.keys(r.json as object).sort()).toEqual(['firstName', 'groupName', 'ok', 'result', 'startTime', 'status', 'subject']);
    expect((await call('POST', API.kiosk.checkIn, { token: tok['owner'], body: { code: `NOPE${RUN}` } })).json).toEqual({ ok: false, reason: 'not_found' });
    expect((await call('POST', API.kiosk.checkIn, { token: tok['kiosk'], body: { code: '' } })).status).toBe(422);

    let status = 0;
    for (let i = 0; i < POS_LIMITS.kioskPerMinute + 2 && status !== 429; i++) {
      status = (await call('POST', API.kiosk.checkIn, { token: tok['kiosk'], body: { code: `NOPE${i}` } })).status;
    }
    expect(status).toBe(429);
  });
});
