/**
 * Refunds through a real Nest HTTP server on an ephemeral port, with the real global guards (route kind, throttler,
 * JWT, permissions) and the request context of a center host (as receipt-http.int.spec.ts; ECMS_DOMAIN_TEST_DB):
 *  - the secretary and the teacher get 403 on preview, refund, void and the voucher; the accountant gets 2xx;
 *  - POST /api/refunds without an Idempotency-Key is 400 idempotency_key_required (nothing is recorded);
 *  - the list /api/m/refund needs refund:read (accountant yes, secretary no);
 *  - a refund notifies the money audience (payment.refunded), and «إلغاء الاسترداد» too (payment.refund_voided).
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
import {
  API, type CollectPaymentResponse, type RefundPreview, type RefundResponse, type RefundVoidResponse, type RefundVoucherData, type SearchResponse,
  type StudentAccount,
} from '@ecms/shared';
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
import { RegistryModule } from '../../src/registry/registry.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkTeacher, mkUser, openNotifDb, receivers, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

interface Res {
  status: number;
  json: unknown;
}

async function call(method: string, path: string, o: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text };
}

let accountant: TestUser;
let secretary: TestUser;
let teacher: TestUser;
let admin: TestUser;
let teacherAccountant: TestUser;
const tok: Record<string, string> = {};
const key = () => `rf-http-${Date.now()}-${Math.random().toString(36).slice(2)}`;

beforeAll(async () => {
  if (!up) return;
  registerDomainHooks();
  accountant = await mkUser(db, ['accountant'], { session: true });
  secretary = await mkUser(db, ['secretary'], { session: true });
  admin = await mkUser(db, ['admin'], { session: true });
  teacher = await mkUser(db, ['teacher'], { session: true, teacherId: await mkTeacher(db) });
  teacherAccountant = await mkUser(db, ['teacher', 'accountant'], { session: true, teacherId: await mkTeacher(db) });
  for (const [k, u] of Object.entries({ accountant, secretary, admin, teacher, teacherAccountant })) tok[k] = await tokens.signAccess(u.id, 0, audience);

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, BillingModule, RegistryModule],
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
    const ids = [accountant, secretary, admin, teacher, teacherAccountant].map((u) => u?.id ?? 0);
    await db.execute(sql`update users set active = false where id = any(${pgArray(ids)}::int[])`);
  }
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

/** A student with 300 credit (collected by the accountant). */
async function studentWithCredit(): Promise<{ studentId: number; paymentId: number }> {
  const studentId = await mkStudent(db);
  const paid = await call('POST', API.billing.collect, { token: tok['accountant'], body: { studentId, amount: 300, method: 'cash' } });
  expect(paid.status).toBe(201);
  return { studentId, paymentId: (paid.json as CollectPaymentResponse).paymentId };
}

describe('refunds over HTTP', () => {
  keepActive(db, () => [accountant, secretary, admin, teacher, teacherAccountant]);

  it('the accountant: preview 200, refund 201 (with an Idempotency-Key), voucher 200, «إلغاء الاسترداد» 200; the money audience is told', async (t) => {
    need(t);
    const { studentId } = await studentWithCredit();
    const p = await call('POST', API.refunds.preview, { token: tok['accountant'], body: { studentId } });
    expect(p.status).toBe(200);
    expect(p.json as RefundPreview).toMatchObject({ studentId, creditBefore: 300, refundable: 300, candidates: [] });

    const body = { studentId, amount: 120, method: 'cash', reason: 'سبب الاسترداد' };
    const r = await call('POST', API.refunds.create, { token: tok['accountant'], body, headers: { 'Idempotency-Key': key() } });
    expect(r.status).toBe(201);
    const refund = r.json as RefundResponse;
    expect(refund).toMatchObject({ amount: 120, keptAsCredit: 180, balance: { credit: 180 } });

    const v = await call('GET', API.refunds.voucher(refund.refundId), { token: tok['accountant'] });
    expect(v.status).toBe(200);
    expect(v.json as RefundVoucherData).toMatchObject({ refund: { refundNo: refund.refundNo, amount: 120, state: 'posted' }, student: { id: studentId } });
    expect((v.json as RefundVoucherData).lines.reduce((s, l) => s + l.sign * l.amount, 0)).toBe(120);

    // the admin may read it too; payment.refunded reached the money audience (admin), not the secretary or the teacher
    expect((await call('GET', API.refunds.voucher(refund.refundId), { token: tok['admin'] })).status).toBe(200);
    const among = [admin.id, secretary.id, teacher.id];
    expect(await receivers(db, among, sql`n.kind = 'payment.refunded' and n.ref ->> 'refundId' = ${String(refund.refundId)}`)).toEqual([admin.id]);

    const vd = await call('POST', API.refunds.void(refund.refundId), { token: tok['accountant'], body: { reason: 'خطأ في المبلغ' } });
    expect(vd.status).toBe(200);
    expect(vd.json as RefundVoidResponse).toMatchObject({ state: 'void', balance: { credit: 300 } });
    expect(await receivers(db, among, sql`n.kind = 'payment.refund_voided' and n.ref ->> 'refundId' = ${String(refund.refundId)}`)).toEqual([admin.id]);
    // the actor is not told about their own action
    expect(await receivers(db, [accountant.id], sql`n.kind like 'payment.refund%' and n.ref ->> 'refundId' = ${String(refund.refundId)}`)).toEqual([]);
  });

  it('403 for the secretary and the teacher on every refund endpoint; 401 without a sign-in', async (t) => {
    need(t);
    const { studentId } = await studentWithCredit();
    const made = await call('POST', API.refunds.create, {
      token: tok['accountant'], body: { studentId, amount: 50, method: 'cash', reason: 'سبب الاسترداد' }, headers: { 'Idempotency-Key': key() },
    });
    const refundId = (made.json as RefundResponse).refundId;
    for (const who of ['secretary', 'teacher']) {
      const token = tok[who]!;
      expect((await call('POST', API.refunds.preview, { token, body: { studentId } })).status, `${who} preview`).toBe(403);
      expect((await call('POST', API.refunds.create, {
        token, body: { studentId, amount: 10, method: 'cash', reason: 'سبب الاسترداد' }, headers: { 'Idempotency-Key': key() },
      })).status, `${who} refund`).toBe(403);
      expect((await call('POST', API.refunds.void(refundId), { token, body: { reason: 'سبب الإلغاء' } })).status, `${who} void`).toBe(403);
      expect((await call('GET', API.refunds.voucher(refundId), { token })).status, `${who} voucher`).toBe(403);
    }
    expect((await call('POST', API.refunds.preview, { body: { studentId } })).status).toBe(401);
    // the account: refund rows only for refund readers (the secretary reads payments, not refunds)
    const accOf = async (who: string) => (await call('GET', API.billing.account(studentId), { token: tok[who] })).json as StudentAccount;
    expect((await accOf('secretary')).refunds).toEqual([]);
    expect((await accOf('accountant')).refunds.map((x) => x.id)).toEqual([refundId]);
    // teachers never see money: a teacher who is also an accountant still may not refund (canRefund)
    expect((await call('POST', API.refunds.preview, { token: tok['teacherAccountant'], body: { studentId } })).status).toBe(403);
    expect((await call('GET', API.refunds.voucher(refundId), { token: tok['teacherAccountant'] })).status).toBe(403);
    const left = await db.execute(sql`select count(*)::int as n from refunds where student_id = ${studentId}`);
    expect(left.rows[0]).toEqual({ n: 1 });
  });

  it('POST /api/refunds without an Idempotency-Key: 400 idempotency_key_required, nothing recorded', async (t) => {
    need(t);
    const { studentId } = await studentWithCredit();
    const r = await call('POST', API.refunds.create, { token: tok['accountant'], body: { studentId, amount: 10, method: 'cash', reason: 'سبب الاسترداد' } });
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ code: 'idempotency_key_required', message: { ar: expect.any(String), en: expect.any(String) } });
    const short = await call('POST', API.refunds.create, {
      token: tok['accountant'], body: { studentId, amount: 10, method: 'cash', reason: 'سبب الاسترداد' }, headers: { 'Idempotency-Key': 'abc' },
    });
    expect(short.status).toBe(400);
    const n = await db.execute(sql`select count(*)::int as n from refunds where student_id = ${studentId}`);
    expect(n.rows[0]).toEqual({ n: 0 });
  });

  it('the list /api/m/refund needs refund:read (accountant yes, secretary no); it cannot be created or edited there', async (t) => {
    need(t);
    const ok = await call('POST', API.search('refund'), { token: tok['accountant'], body: { limit: 5 } });
    expect(ok.status).toBe(200);
    expect(Array.isArray((ok.json as SearchResponse).records)).toBe(true);
    expect((await call('POST', API.search('refund'), { token: tok['secretary'], body: { limit: 5 } })).status).toBe(403);
    expect((await call('POST', API.m('refund'), { token: tok['admin'], body: { amount: 5 } })).status).toBe(403);
  });
});
