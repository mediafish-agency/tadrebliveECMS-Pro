/**
 * Exams through a real Nest HTTP server on an ephemeral port, with the real global guards (route kind, throttler, JWT,
 * permissions) and the request context of a center host (as billing/refund-http.int.spec.ts; ECMS_DOMAIN_TEST_DB).
 * The permission matrix per seeded role:
 *   | role                   | groups | create | sheet | results | publish / unpublish | engine edit / delete |
 *   | admin, secretary       | 200    | 201    | 200   | 200     | 200                | 200 (secretary: no delete) |
 *   | teacher (own group)    | 200    | 201    | 200   | 200     | 200                | 200                  |
 *   | teacher (other group)  | 404    | 422    | 404   | 404     | 404                | 404                  |
 *   | assistant              | 403    | 403    | 200   | 200     | 403                | 403                  |
 *   | accountant             | 403    | 403    | 200   | 403     | 403                | 403                  |
 *   | signed out             | 401 everywhere                                                               |
 * plus: the results link on the sheet only for result:send (accountant yes, assistant no); the generic create is 403.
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
import { API, cairoToday, type CreateExamsResponse, type ExamGroupOption, type ExamSheet, type SaveExamResultsResponse } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { ExamsModule } from '../../src/modules/marks/exams.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { basics, createGroup, enroll, type Basics } from '../domain/sessions/fixtures.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkTeacher, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

interface Res {
  status: number;
  json: unknown;
}

async function call(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text };
}

const ROLES = ['admin', 'secretary', 'accountant', 'teacher', 'otherTeacher', 'assistant'] as const;
type Who = (typeof ROLES)[number];
const users: Partial<Record<Who, TestUser>> = {};
const tok: Partial<Record<Who, string>> = {};
let b: Basics;
let groupId: number;
let studentId: number;

beforeAll(async () => {
  if (!up) return;
  registerDomainHooks();
  b = await basics(db);
  const teacherId = await mkTeacher(db);
  users.admin = await mkUser(db, ['admin'], { session: true });
  users.secretary = await mkUser(db, ['secretary'], { session: true });
  users.accountant = await mkUser(db, ['accountant'], { session: true });
  users.assistant = await mkUser(db, ['assistant'], { session: true });
  users.teacher = await mkUser(db, ['teacher'], { session: true, teacherId });
  users.otherTeacher = await mkUser(db, ['teacher'], { session: true, teacherId: await mkTeacher(db) });
  for (const k of ROLES) tok[k] = await tokens.signAccess(users[k]!.id, 0, audience);
  groupId = await createGroup(db, b, { teacherId });
  studentId = await mkStudent(db, b.gradeId);
  await enroll(db, groupId, [studentId]);

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, ExamsModule, RegistryModule],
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
    const ids = ROLES.map((k) => users[k]?.id ?? 0);
    await db.execute(sql`update users set active = false where id = any(${pgArray(ids)}::int[])`);
  }
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

const createBody = (title: string) => ({ groupIds: [groupId], title, examDate: cairoToday(), maxScore: 20 });

/** An exam of the group, created by the admin. */
async function newExam(title = `اختبار HTTP ${Date.now()}`): Promise<number> {
  const r = await call('POST', API.exams.create, { token: tok.admin, body: createBody(title) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return (r.json as CreateExamsResponse).exams[0]!.id;
}

describe('exams over HTTP: the permission matrix', () => {
  keepActive(db, () => ROLES.map((k) => users[k]));

  it('GET groups and POST create: admin, secretary and the group\'s teacher; 403 assistant / accountant; another teacher 404 / 422', async (t) => {
    need(t);
    const groups = (who: Who) => call('GET', `${API.exams.groups}?groupId=${groupId}`, { token: tok[who] });
    for (const who of ['admin', 'secretary', 'teacher'] as const) {
      const r = await groups(who);
      expect(r.status, who).toBe(200);
      expect((r.json as ExamGroupOption[])[0]).toMatchObject({ groupId, current: true, members: 1 });
      const c = await call('POST', API.exams.create, { token: tok[who], body: createBody(`اختبار ${who} ${Date.now()}`) });
      expect(c.status, `${who} create`).toBe(201);
      expect((c.json as CreateExamsResponse).exams).toHaveLength(1);
    }
    for (const who of ['assistant', 'accountant'] as const) {
      expect((await groups(who)).status, `${who} groups`).toBe(403);
      expect((await call('POST', API.exams.create, { token: tok[who], body: createBody('x') })).status, `${who} create`).toBe(403);
    }
    expect((await groups('otherTeacher')).status).toBe(404);
    const other = await call('POST', API.exams.create, { token: tok.otherTeacher, body: createBody('x') });
    expect(other.status).toBe(422);
    expect(other.json).toMatchObject({ code: 'exam_groups_invalid', details: { groupIds: [groupId] } });
    expect((await groups('admin')).status).toBe(200);
    expect((await call('GET', `${API.exams.groups}?groupId=${groupId}`)).status).toBe(401);
    // a malformed body is a 422 validation error, never a partial create
    const bad = await call('POST', API.exams.create, { token: tok.admin, body: { ...createBody('x'), maxScore: 0 } });
    expect(bad).toMatchObject({ status: 422, json: { code: 'validation' } });
  });

  it('GET sheet: every exam reader (the other teacher 404); the results link only with result:send', async (t) => {
    need(t);
    const examId = await newExam();
    const sheet = (who: Who) => call('GET', API.exams.sheet(examId), { token: tok[who] });
    for (const who of ['admin', 'secretary', 'accountant', 'teacher', 'assistant'] as const) expect((await sheet(who)).status, who).toBe(200);
    expect((await sheet('otherTeacher')).status).toBe(404);
    expect((await call('GET', API.exams.sheet(examId))).status).toBe(401);
    const link = async (who: Who) => ((await sheet(who)).json as ExamSheet).rows.find((r) => r.studentId === studentId)!.resultsUrl;
    expect(await link('accountant')).toMatch(/\/s\/[A-Za-z0-9_-]{22}$/);
    expect(await link('teacher')).toMatch(/\/s\//);
    expect(await link('assistant')).toBeNull();
  });

  it('PUT results: exam:mark (assistant yes, accountant no); the other teacher 404', async (t) => {
    need(t);
    const examId = await newExam();
    const put = (who: Who, score: number) => call('PUT', API.exams.results(examId), { token: tok[who], body: { results: [{ studentId, score, absent: false }] } });
    for (const [who, score] of [['admin', 10], ['secretary', 11], ['teacher', 12], ['assistant', 13]] as const) {
      const r = await put(who, score);
      expect(r.status, who).toBe(200);
      expect(r.json as SaveExamResultsResponse).toMatchObject({ saved: 1, removed: 0, rejected: [], maxScore: 20 });
    }
    expect((await put('accountant', 1)).status).toBe(403);
    expect((await put('otherTeacher', 1)).status).toBe(404);
    const stored = await db.execute(sql`select score, marked_by as "markedBy" from exam_results where exam_id = ${examId}`);
    expect(stored.rows).toEqual([{ score: 13, markedBy: users.assistant!.id }]);
    // more than MARKS_LIMITS.examResultsMax rows is a 422 validation error
    const many = Array.from({ length: 501 }, (_, i) => ({ studentId: i + 1, score: 1, absent: false }));
    expect(await call('PUT', API.exams.results(examId), { token: tok.admin, body: { results: many } })).toMatchObject({ status: 422, json: { code: 'validation' } });
  });

  it('POST / DELETE publish: exam:update (admin, secretary, teacher); 403 assistant / accountant; the other teacher 404', async (t) => {
    need(t);
    const examId = await newExam();
    for (const who of ['admin', 'secretary', 'teacher'] as const) {
      const p = await call('POST', API.exams.publish(examId), { token: tok[who] });
      expect(p.status, `${who} publish`).toBe(200);
      expect((p.json as { publishedAt: string | null }).publishedAt).toBeTruthy();
      const u = await call('DELETE', API.exams.publish(examId), { token: tok[who] });
      expect(u.status, `${who} unpublish`).toBe(200);
      expect(u.json).toEqual({ publishedAt: null, publishedBy: null });
    }
    for (const who of ['assistant', 'accountant'] as const) {
      expect((await call('POST', API.exams.publish(examId), { token: tok[who] })).status, who).toBe(403);
      expect((await call('DELETE', API.exams.publish(examId), { token: tok[who] })).status, who).toBe(403);
    }
    expect((await call('POST', API.exams.publish(examId), { token: tok.otherTeacher })).status).toBe(404);
    expect((await call('POST', API.exams.publish(examId))).status).toBe(401);
  });

  it('the engine: list for readers, edits for exam:update, deletes for exam:delete (never a published exam), no generic create', async (t) => {
    need(t);
    const examId = await newExam();
    const list = await call('POST', API.search('exam'), { token: tok.assistant, body: { limit: 5, domain: ['id', '=', examId] } });
    expect(list.status).toBe(200);
    expect((list.json as { records: { id: number }[] }).records.map((r) => r.id)).toEqual([examId]);
    expect((await call('POST', API.search('exam'), { token: tok.otherTeacher, body: { limit: 5, domain: ['id', '=', examId] } })).json)
      .toMatchObject({ records: [] });
    expect((await call('PATCH', API.record('exam', examId), { token: tok.assistant, body: { title: 'x' } })).status).toBe(403);
    expect((await call('PATCH', API.record('exam', examId), { token: tok.teacher, body: { title: 'تعديل المدرس' } })).status).toBe(200);
    expect((await call('POST', API.m('exam'), { token: tok.admin, body: { title: 'x', groupId, examDate: cairoToday(), maxScore: 10 } })).status).toBe(403);
    // the highest score bounds the maximum
    await call('PUT', API.exams.results(examId), { token: tok.admin, body: { results: [{ studentId, score: 15, absent: false }] } });
    const low = await call('PATCH', API.record('exam', examId), { token: tok.admin, body: { maxScore: 10 } });
    expect(low.status).toBe(409);
    expect(low.json).toMatchObject({ code: 'exam_max_below_scores', details: { highest: 15 } });
    // published: no delete; the secretary has no exam:delete at all
    await call('POST', API.exams.publish(examId), { token: tok.admin });
    const del = await call('DELETE', API.record('exam', examId), { token: tok.admin });
    expect(del.status).toBe(409);
    expect(del.json).toMatchObject({ code: 'exam_published_delete' });
    await call('DELETE', API.exams.publish(examId), { token: tok.admin });
    expect((await call('DELETE', API.record('exam', examId), { token: tok.secretary })).status).toBe(403);
    expect((await call('DELETE', API.record('exam', examId), { token: tok.otherTeacher })).status).toBe(404);
    expect([200, 204]).toContain((await call('DELETE', API.record('exam', examId), { token: tok.teacher })).status);
  });
});
