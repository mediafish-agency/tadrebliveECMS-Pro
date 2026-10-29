/**
 * Money is never for a teacher-limited user, whatever their roles grant (teachers never see money: canSeeBalances,
 * canCollectAtPos, canRefund), through a real Nest HTTP server with the real guards (as refund-http.int.spec.ts;
 * ECMS_DOMAIN_TEST_DB). A user who is both teacher and accountant holds payment:collect / payment:read / payment:void /
 * installment:read, and still gets 403 on:
 * - POST /api/payments (collect), GET /api/payments/:id/receipt, POST /api/payments/:id/void;
 * - GET /api/students/:id/account (also for a teacher granted student-plan:read only);
 * - POST /api/plans/preview and POST /api/students/:id/plans (they show and create amounts);
 * - the generic engine on the money models (/api/m/payment, installment, student-plan, refund: ModelDef.money);
 * - GET /api/pos/summary.
 * The accountant gets each of them.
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
import { API, cairoToday, type CollectPaymentResponse } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { BillingModule } from '../../src/modules/billing/billing.module.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { PosModule } from '../../src/modules/pos/pos.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkTeacher, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

async function call(method: string, path: string, o: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text };
}

const users: Record<string, TestUser> = {};
const tok: Record<string, string> = {};
let student = 0;
let planId = 0;
let customRole = 0;

beforeAll(async () => {
  if (!up) return;
  registerDomainHooks();
  users['accountant'] = await mkUser(db, ['accountant'], { session: true });
  users['teacherAccountant'] = await mkUser(db, ['teacher', 'accountant'], { session: true, teacherId: await mkTeacher(db) });
  for (const [k, u] of Object.entries(users)) tok[k] = await tokens.signAccess(u.id, 0, `t:${TEST_TENANT.id}`);
  student = await mkStudent(db);
  planId = ((await db.execute(sql`select id from payment_plans where type = 'monthly' order by id limit 1`)).rows[0] as { id: number }).id;

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, BillingModule, RegistryModule, PosModule],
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
    await db.execute(sql`update users set active = false where id = any(${pgArray(Object.values(users).map((u) => u.id))}::int[])`);
    if (customRole) await db.execute(sql`delete from roles where id = ${customRole}`);
  }
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

describe('money endpoints refuse teacher-limited users', () => {
  keepActive(db, () => Object.values(users));

  it('collect, the receipt, void, the account: 403 for a teacher who is also an accountant; the accountant gets them', async (t) => {
    need(t);
    const body = { studentId: student, amount: 50, method: 'cash' };
    const refused = await call('POST', API.billing.collect, { token: tok['teacherAccountant'], body });
    expect(refused).toMatchObject({ status: 403, json: { code: 'forbidden' } });
    expect((await db.execute(sql`select count(*)::int as n from payments where student_id = ${student}`)).rows[0]).toEqual({ n: 0 });

    const paid = await call('POST', API.billing.collect, { token: tok['accountant'], body });
    expect(paid.status).toBe(201);
    const paymentId = (paid.json as CollectPaymentResponse).paymentId;

    for (const [method, path, payload] of [
      ['GET', API.billing.receipt(paymentId), undefined],
      ['GET', API.billing.account(student), undefined],
      ['POST', API.billing.void(paymentId), { reason: 'إيصال خاطئ' }],
    ] as const) {
      expect((await call(method, path, { token: tok['teacherAccountant'], body: payload })).status, path).toBe(403);
    }
    expect((await call('GET', API.billing.receipt(paymentId), { token: tok['accountant'] })).status).toBe(200);
    expect((await call('GET', API.billing.account(student), { token: tok['accountant'] })).status).toBe(200);
    const state = (await db.execute(sql`select state from payments where id = ${paymentId}`)).rows[0];
    expect(state).toEqual({ state: 'posted' });
  });

  it('a teacher granted student-plan:read only: the account is 403 (it shows the balance)', async (t) => {
    need(t);
    customRole = ((await db.execute(sql`
      insert into roles (key, name_ar, permissions, is_system) values (${`t-plans-${Date.now()}`}, 'مدرس بخطط', array['student-plan:read', 'student:read']::text[], false)
      returning id`)).rows[0] as { id: number }).id;
    const u = await mkUser(db, ['teacher'], { session: true, teacherId: await mkTeacher(db) });
    users['teacherPlans'] = u;
    await db.execute(sql`insert into user_roles (user_id, role_id) values (${u.id}, ${customRole})`);
    const token = await tokens.signAccess(u.id, 0, `t:${TEST_TENANT.id}`);
    expect((await call('GET', API.billing.account(student), { token })).status).toBe(403);
    expect((await call('POST', API.search('student-plan'), { token, body: { limit: 1 } })).status).toBe(403);
  });

  it('plans preview / assign, the money models and «ملخص اليوم»: 403 for the teacher-accountant, 2xx for the accountant', async (t) => {
    need(t);
    const plan = { planId, startDate: cairoToday() };
    expect((await call('POST', API.billing.previewPlan, { token: tok['teacherAccountant'], body: plan })).status).toBe(403);
    expect((await call('POST', API.billing.assignPlan(student), { token: tok['teacherAccountant'], body: plan })).status).toBe(403);
    expect((await call('POST', API.billing.previewPlan, { token: tok['accountant'], body: plan })).status).toBe(200);
    for (const model of ['payment', 'installment', 'student-plan', 'refund']) {
      expect((await call('POST', API.search(model), { token: tok['teacherAccountant'], body: { limit: 1 } })).status, model).toBe(403);
      expect((await call('POST', API.search(model), { token: tok['accountant'], body: { limit: 1 } })).status, model).toBe(200);
    }
    expect((await call('GET', API.pos.summary, { token: tok['teacherAccountant'] })).status).toBe(403);
    expect((await call('GET', API.pos.summary, { token: tok['accountant'] })).status).toBe(200);
  });
});
