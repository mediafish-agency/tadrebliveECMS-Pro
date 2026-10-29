/**
 * «اشتراك المركز» gate over HTTP (docs/SAAS-DESIGN.md §4.3): a real Nest server with the real global guards (route
 * kind, throttler, JWT, SubscriptionAccessGuard, permissions) and a center host's request context whose TenantRecord
 * `access` each test sets (ECMS_DOMAIN_TEST_DB). Each access mode × route kind × owner / non-owner:
 *  - full: the guard is a no-op — reads, writes, exports, POS collection and kiosk check-in all served;
 *  - read_only: the engine browses (GET, search, read_group, name_search, export) and the user's own state is saved
 *    (settings/me, notifications read-all); create / update / delete / bulk, POS collection and kiosk check-in → 402
 *    subscription_read_only — before the permission check (402, never 403) — and nothing is written;
 *  - billing_only: the owner reaches GET /api/auth/me and the export only; everything else 402
 *    subscription_billing_only; a non-owner gets 402 everywhere with «انتهى اشتراك المركز. تواصل مع مالك المركز.»;
 *  - public pages: boot and the receipt /r/:token in every mode; the results page /s/:token closes in billing_only.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { API, type AccessMode, type CollectPaymentResponse } from '@ecms/shared';
import { AccountingModule } from '../../src/accounting/accounting.module.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb, TenantRecord } from '../../src/db/types.js';
import { BillingModule } from '../../src/modules/billing/billing.module.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { MarksModule } from '../../src/modules/marks/marks.module.js';
import { NotificationsModule } from '../../src/modules/notifications/notifications.module.js';
import { PosModule } from '../../src/modules/pos/pos.module.js';
import { SettingsModule } from '../../src/modules/settings/settings.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

/** The center every request resolves to; each test sets its access mode. */
const tenant = { ...TEST_TENANT, access: 'full' } as TenantRecord;
const setAccess = (a: AccessMode) => {
  tenant.access = a;
};

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

interface Res { status: number; json: unknown; type: string }
async function call(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const type = res.headers.get('content-type') ?? '';
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type, json: type.includes('json') ? JSON.parse(buf.toString('utf8')) : buf.length };
}
const code = (r: Res) => (r.json as { code?: string } | null)?.code;

const users: Record<string, TestUser> = {};
const tok: Record<string, string> = {};
let student = 0;
let resultsToken = '';
let receiptToken = '';
let subjectSeq = 0;

beforeAll(async () => {
  if (!up) return;
  registerDomainHooks();
  for (const [k, roles] of Object.entries({ owner: ['owner'], admin: ['admin'], accountant: ['accountant'], kiosk: ['kiosk'] })) {
    users[k] = await mkUser(db, roles, { session: true });
  }
  for (const [k, u] of Object.entries(users)) tok[k] = await tokens.signAccess(u.id, 0, audience);
  student = await mkStudent(db);
  resultsToken = ((await db.execute(sql`select results_token as t from students where id = ${student}`)).rows[0] as { t: string }).t;

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, RegistryModule, BillingModule, PosModule, SettingsModule, NotificationsModule, MarksModule, AccountingModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.use((req: { ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant, db, lang: 'ar', host: 'test.ecms.localhost', ip: req.ip,
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  // a receipt to open publicly (collected while the center is full)
  const paid = await call('POST', API.billing.collect, { token: tok['owner'], body: { studentId: student, amount: 10, method: 'cash' } });
  expect(paid.status, JSON.stringify(paid.json)).toBe(201);
  const paymentId = (paid.json as CollectPaymentResponse).paymentId;
  receiptToken = ((await db.execute(sql`select public_token as t from payments where id = ${paymentId}`)).rows[0] as { t: string }).t;
});

afterAll(async () => {
  setAccess('full');
  if (up) await db.execute(sql`update users set active = false where id = any(${pgArray(Object.values(users).map((u) => u.id))}::int[])`);
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

/* ------------------------------------------------------------------ the routes, by kind */

const subjectBody = () => ({ nameAr: `مادة البوابة ${Date.now()} ${++subjectSeq}` });
async function newSubject(): Promise<number> {
  const r = await db.execute(sql`insert into subjects (name_ar) values (${subjectBody().nameAr}) returning id`);
  return (r.rows[0] as { id: number }).id;
}

type Kind = 'read' | 'readSafe' | 'export' | 'own' | 'billing' | 'write' | 'pos' | 'kiosk';
interface Probe { kind: Kind; name: string; run: (token: string) => Promise<Res> }

const probes = (): Probe[] => [
  { kind: 'read', name: 'GET a record', run: (t) => call('GET', API.record('student', student), { token: t }) },
  { kind: 'read', name: 'GET notifications', run: (t) => call('GET', '/api/notifications', { token: t }) },
  { kind: 'readSafe', name: 'POST search', run: (t) => call('POST', API.search('student'), { token: t, body: { limit: 5, fields: ['id', 'nameAr'] } }) },
  { kind: 'readSafe', name: 'POST read_group', run: (t) => call('POST', API.readGroup('student'), { token: t, body: { groupBy: ['gradeId'] } }) },
  { kind: 'readSafe', name: 'POST name_search', run: (t) => call('POST', API.nameSearch('student'), { token: t, body: { q: 'طالب', limit: 5 } }) },
  { kind: 'export', name: 'POST export', run: (t) => call('POST', API.export('subject'), { token: t, body: { fields: ['nameAr'], format: 'csv' } }) },
  { kind: 'own', name: 'PATCH settings/me', run: (t) => call('PATCH', API.settings.me, { token: t, body: { pageSize: 40 } }) },
  { kind: 'own', name: 'POST notifications read-all', run: (t) => call('POST', '/api/notifications/read-all', { token: t, body: {} }) },
  { kind: 'billing', name: 'GET auth/me', run: (t) => call('GET', API.auth.me, { token: t }) },
  { kind: 'write', name: 'POST create', run: (t) => call('POST', API.m('subject'), { token: t, body: subjectBody() }) },
  { kind: 'write', name: 'PATCH update', run: async (t) => call('PATCH', API.record('subject', await newSubject()), { token: t, body: { nameAr: `معدّلة ${Date.now()}` } }) },
  { kind: 'write', name: 'DELETE remove', run: async (t) => call('DELETE', API.record('subject', await newSubject()), { token: t }) },
  { kind: 'write', name: 'POST bulk', run: async (t) => call('POST', API.bulk('subject'), { token: t, body: { ids: [await newSubject()], action: 'archive' } }) },
  { kind: 'pos', name: 'POST payments (collection)', run: (t) => call('POST', API.billing.collect, { token: t, body: { studentId: student, amount: 5, method: 'cash' } }) },
  { kind: 'kiosk', name: 'POST kiosk check-in', run: (t) => call('POST', API.kiosk.checkIn, { token: t, body: { code: 'NO-SUCH-CARD' } }) },
];

/** Who may call a probe at all (its permission), so `full` shows the normal answer rather than a 403. */
const caller = (p: Probe, owner: boolean): string => (owner ? 'owner' : p.kind === 'kiosk' ? 'kiosk' : p.kind === 'pos' ? 'accountant' : 'admin');

const isOk = (s: number) => s >= 200 && s < 300;

describe('SubscriptionAccessGuard over HTTP', () => {
  keepActive(db, () => Object.values(users));
  beforeEach(() => setAccess('full'));

  it('full (every production center today): the guard is a no-op — every kind of route answers as before', async (t) => {
    need(t);
    for (const p of probes()) {
      for (const owner of [true, false]) {
        const r = await p.run(tok[caller(p, owner)]!);
        expect(isOk(r.status), `${p.name} owner=${owner}: ${r.status} ${JSON.stringify(r.json)}`).toBe(true);
      }
    }
  });

  it('read_only: reads, read-only-safe POSTs, the export and the user\'s own state pass; writes, POS and kiosk → 402', async (t) => {
    need(t);
    setAccess('read_only');
    const subjects = async () => ((await db.execute(sql`select count(*)::int as n from subjects`)).rows[0] as { n: number }).n;
    const payments = async () => ((await db.execute(sql`select count(*)::int as n from payments where student_id = ${student}`)).rows[0] as { n: number }).n;
    for (const p of probes()) {
      for (const owner of [true, false]) {
        const before = { s: await subjects(), p: await payments() };
        const r = await p.run(tok[caller(p, owner)]!);
        const label = `${p.name} owner=${owner}`;
        if (p.kind === 'write' || p.kind === 'pos' || p.kind === 'kiosk') {
          expect(r.status, label).toBe(402);
          expect(code(r), label).toBe('subscription_read_only');
          expect((r.json as { details: { access: string } }).details.access).toBe('read_only');
          expect((r.json as { message: { ar: string } }).message.ar).toContain('للقراءة فقط');
          // nothing written (the probes that need a row create it beforehand: +1 at most)
          expect(await payments(), label).toBe(before.p);
          if (p.name === 'POST create') expect(await subjects(), label).toBe(before.s);
        } else {
          expect(isOk(r.status), `${label}: ${r.status} ${JSON.stringify(r.json)}`).toBe(true);
        }
      }
    }
  });

  it('read_only, «الحسابات»: closing a shift and running the reconciliation stay open (lead decision); every other accounting write 402', async (t) => {
    need(t);
    setAccess('read_only');
    expect((await call('POST', API.acc.reconcile, { token: tok['accountant'] })).status).toBe(200);
    // past the gate: the shift does not exist (404), never 402
    const close = await call('POST', API.acc.closeShift(2_000_000_000), { token: tok['accountant'], body: { counted: 0 } });
    expect([close.status, code(close)]).toEqual([404, 'acc_shift_not_found']);
    for (const [path, body] of [
      [API.acc.expenses, { categoryId: 1, amount: 1 }], [API.acc.journals, { date: '2026-01-01', memo: 'قيد', lines: [] }], [API.acc.openShift, { openingFloat: 0 }],
      [API.acc.vendorBills, { vendorId: 1, kind: 'expense', lines: [] }], [API.acc.vendorPayments, { vendorId: 1, amount: 1 }], [API.acc.periodLock, { lockDate: null }],
      [API.acc.opening, { date: '2026-01-01' }],
    ] as const) {
      const r = await call('POST', path, { token: tok['accountant'], body });
      expect([r.status, code(r)], path).toEqual([402, 'subscription_read_only']);
    }
  });

  it('read_only answers 402 before the permission check (the kiosk device without payment:collect: 402, not 403)', async (t) => {
    need(t);
    setAccess('full');
    expect((await call('POST', API.billing.collect, { token: tok['kiosk'], body: { studentId: student, amount: 5, method: 'cash' } })).status).toBe(403);
    setAccess('read_only');
    const r = await call('POST', API.billing.collect, { token: tok['kiosk'], body: { studentId: student, amount: 5, method: 'cash' } });
    expect(r.status).toBe(402);
    expect(code(r)).toBe('subscription_read_only');
    // 401 still comes first: no token, no 402
    expect((await call('POST', API.m('subject'), { body: subjectBody() })).status).toBe(401);
  });

  it('billing_only: the owner gets GET /api/auth/me and the export only; anyone else 402 everywhere', async (t) => {
    need(t);
    setAccess('billing_only');
    for (const p of probes()) {
      for (const owner of [true, false]) {
        const r = await p.run(tok[caller(p, owner)]!);
        const label = `${p.name} owner=${owner}`;
        if (owner && (p.kind === 'billing' || p.kind === 'export')) {
          expect(isOk(r.status), `${label}: ${r.status} ${JSON.stringify(r.json)}`).toBe(true);
        } else {
          expect(r.status, label).toBe(402);
          expect(code(r), label).toBe('subscription_billing_only');
          const msg = (r.json as { message: { ar: string } }).message.ar;
          if (owner) expect(msg, label).toContain('جدّد الاشتراك');
          else expect(msg, label).toBe('انتهى اشتراك المركز. تواصل مع مالك المركز.');
        }
      }
    }
  });

  it('the export of a locked center is a real file for the owner', async (t) => {
    need(t);
    setAccess('billing_only');
    const r = await call('POST', API.export('student'), { token: tok['owner'], body: { fields: ['code', 'nameAr'], format: 'csv' } });
    expect(r.status).toBe(200);
    expect(r.type).toContain('csv');
    expect(r.json as number).toBeGreaterThan(10);
  });

  it('public pages: boot and the receipt in every mode; the results page closes in billing_only (as an unknown link)', async (t) => {
    need(t);
    for (const mode of ['full', 'read_only', 'billing_only'] as const) {
      setAccess(mode);
      const boot = await call('GET', API.boot);
      expect(boot.status, mode).toBe(200);
      expect((boot.json as { access: string }).access, mode).toBe(mode);
      expect((await call('GET', API.publicReceipt(receiptToken))).status, `receipt ${mode}`).toBe(200);
      const results = await call('GET', API.publicResults(resultsToken));
      if (mode === 'billing_only') {
        expect(results.status).toBe(404);
        expect(code(results)).toBe('results_link_invalid');
      } else {
        expect(results.status, `results ${mode}`).toBe(200);
      }
    }
  });
});
