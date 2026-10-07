/**
 * Marks over HTTP: a real Nest server on an ephemeral port with the real global guards (route kind, throttler, JWT,
 * permissions) and a center host's request context (ECMS_DOMAIN_TEST_DB, see notifications/fixtures.ts):
 * - GET /api/public/results/:token needs no sign-in: 200 with no-store / noindex / no-referrer; a malformed token is a
 *   404 results_link_invalid without touching the database; an unknown one the same 404; the 61st a minute → 429;
 * - the permission matrix of the seeded roles: the «الدرجات» tab (student:read), regenerating the link (student:update,
 *   never a teacher), saving session marks (attendance:mark) and logging a marks message (result:send).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { API, addDays, type PublicResultsData, type ResultsLinkResponse, type StudentResultsData } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb, TenantDb } from '../../src/db/types.js';
import { AttendanceModule } from '../../src/modules/attendance/attendance.module.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { MarksModule } from '../../src/modules/marks/marks.module.js';
import { RemindersModule } from '../../src/modules/reminders/reminders.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { basics, createGroup, createStudents, enroll, sessionOn, today } from '../domain/sessions/fixtures.js';
import { DB_NAME, TEST_TENANT, keepActive, mkTeacher, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up: notifUp, end } = await openNotifDb();
const { db: realDb, pool } = devTenantDb(DB_NAME);
const up = notifUp && await realDb.execute(sql`select to_regclass('exam_results') is not null as ok`).then((r) => (r.rows[0] as { ok: boolean }).ok, () => false);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

let dbTouches = 0;
const db = new Proxy(realDb, {
  get(target, prop, receiver) {
    dbTouches++;
    const v = Reflect.get(target, prop, receiver) as unknown;
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
  },
}) as TenantDb;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

interface Res {
  status: number;
  headers: Headers;
  json: unknown;
}

async function call(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  let body: string | undefined;
  if (o.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  const res = await fetch(base + path, { method, headers, body });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : null };
}

const ROLES = ['admin', 'secretary', 'accountant', 'teacher', 'assistant'] as const;
const users: Partial<Record<(typeof ROLES)[number], TestUser>> = {};
const jwt: Partial<Record<(typeof ROLES)[number], string>> = {};
let studentId = 0;
let sessionId = 0;
let token = '';
let publicCalls = 0;

beforeAll(async () => {
  if (!up) return;
  const b = await basics(realDb);
  const teacherId = await mkTeacher(realDb, 'مدرس HTTP');
  const groupId = await createGroup(realDb, b, { teacherId });
  [studentId] = await createStudents(realDb, b, 1) as [number];
  await enroll(realDb, groupId, [studentId]);
  sessionId = (await sessionOn(realDb, groupId, addDays(today, 1)))!.id;
  await realDb.execute(sql`update students set guardian_phone = '+201099990011' where id = ${studentId}`);
  token = ((await realDb.execute(sql`select results_token as t from students where id = ${studentId}`)).rows[0] as { t: string }).t;
  for (const r of ROLES) {
    users[r] = await mkUser(realDb, [r], { session: true, teacherId: r === 'teacher' ? teacherId : null });
    jwt[r] = await tokens.signAccess(users[r]!.id, 0, audience);
  }

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, MarksModule, AttendanceModule, RemindersModule],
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
  if (up) {
    const ids = Object.values(users).map((u) => u!.id);
    await realDb.execute(sql`update users set active = false where id = any(${pgArray(ids)}::int[])`);
  }
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

const results = (t: string) => {
  publicCalls++;
  return call('GET', API.publicResults(t));
};

describe.skipIf(!up)('public results over HTTP (no sign-in)', () => {
  it('200 for a valid token with no-store / noindex / no-referrer and the whitelisted body', async (t) => {
    need(t);
    const r = await results(token);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    const body = r.json as PublicResultsData;
    expect(Object.keys(body).sort()).toEqual(['center', 'period', 'student', 'subjects']);
    expect(body.student).toEqual({ code: expect.any(String), name: expect.any(String), grade: expect.any(String) });
    expect(JSON.stringify(body)).not.toContain('1099990011');
  });

  it('a malformed token: 404 results_link_invalid without touching the database (headers too)', async (t) => {
    need(t);
    for (const bad of ['short', 'A'.repeat(23), `${'A'.repeat(21)}!`, `${'A'.repeat(21)}%2F`, '1 or 1=1--aaaaaaaaaaaa']) {
      const before = dbTouches;
      const r = await results(encodeURIComponent(bad));
      expect(r.status, bad).toBe(404);
      expect(r.json).toMatchObject({ code: 'results_link_invalid', message: { ar: expect.any(String), en: expect.any(String) } });
      expect(r.headers.get('cache-control')).toBe('no-store');
      expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(dbTouches - before, `database used for ${bad}`).toBe(0);
    }
  });

  it('an unknown token: the same 404 after a lookup', async (t) => {
    need(t);
    const before = dbTouches;
    const r = await results('Zz9_-'.repeat(4) + 'ab');
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ code: 'results_link_invalid' });
    expect(dbTouches).toBeGreaterThan(before);
  });

  it('throttled: the 61st request within a minute is 429', async (t) => {
    need(t);
    let ok = publicCalls;
    let limited: Res | null = null;
    for (let i = 0; i < 80 && !limited; i++) {
      const r = await results('x');
      if (r.status === 429) limited = r;
      else ok++;
    }
    expect(limited?.status).toBe(429);
    expect(ok).toBe(60);
  });
});

describe.skipIf(!up)('marks permissions of the seeded roles over HTTP', () => {
  keepActive(realDb, () => Object.values(users));

  it('the «الدرجات» tab: every staff role reads it; the link only with result:send', async (t) => {
    need(t);
    for (const r of ROLES) {
      const res = await call('GET', API.marks.student(studentId), { token: jwt[r] });
      expect(res.status, r).toBe(200);
      const body = res.json as StudentResultsData;
      expect(body.resultsUrl === null, r).toBe(r === 'assistant');
      expect(body.canRegenerate, r).toBe(r === 'admin' || r === 'secretary');
    }
    expect((await call('GET', API.marks.student(studentId))).status).toBe(401);
  });

  it('regenerating the link: admin and secretary; accountant, teacher and assistant get 403', async (t) => {
    need(t);
    for (const r of ROLES) {
      const res = await call('POST', API.marks.regenerateLink(studentId), { token: jwt[r] });
      expect(res.status, r).toBe(r === 'admin' || r === 'secretary' ? 200 : 403);
      if (res.status === 200) token = (res.json as ResultsLinkResponse).resultsUrl.split('/s/')[1]!;
    }
  });

  it('saving session marks needs attendance:mark (the accountant has none)', async (t) => {
    need(t);
    for (const r of ROLES) {
      const res = await call('PUT', API.attendance.save(sessionId), { token: jwt[r], body: { marks: [{ studentId, status: 'present', recitation: 7 }] } });
      expect(res.status, r).toBe(r === 'accountant' ? 403 : 200);
    }
  });

  it('logging a marks message needs result:send (the assistant has none)', async (t) => {
    need(t);
    for (const r of ROLES) {
      const res = await call('POST', API.reminders.log, {
        token: jwt[r], body: { kind: 'result', studentId, phone: '01099990011', message: 'درجات', ref: { sessionId } },
      });
      expect(res.status, r).toBe(r === 'assistant' ? 403 : 201);
    }
  });
});
