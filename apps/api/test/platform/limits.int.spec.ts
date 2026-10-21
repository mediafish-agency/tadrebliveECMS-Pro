/**
 * L-C1 — a center's limits and the plans' limits in the console (docs/PHASE9-LMS-PLAN.md §2.4, §4.7, §9.4), over real
 * HTTP on a throw-away platform database (skipped without the local Postgres):
 *  - GET LEARNING_PLATFORM_PATHS.tenantLimits(id): the center's own values (null = inherit) and every key's effective
 *    value with its source — the center's override, else the active plan's, else the default;
 *  - PUT: whitelisted keys, positive integers or null, a reason; 422 learn_limit_invalid otherwise; merged into
 *    `tenants.limits` (keys outside the whitelist kept), one platform_audit row `tenant.limits.updated` {changes,
 *    reason} — none when nothing changes; 404 for an unknown center;
 *  - who: reading is `tenant:read`, writing `subscription:override` (owner, accounting) — support, sales, content refused;
 *  - the plans' `limits` (the engine's saas-plan update): the same whitelist (422 `limits`: limit_invalid), nulls dropped;
 *  - the resolver (core/limits): a center's write is seen at once (its cached values and TenantResolver record dropped),
 *    a plan's limits change too, after the commit (every center's cached values dropped).
 */
import { createTestPlatformDb, dropTestPlatformDb } from './platform-test-db.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEARNING_PLATFORM_PATHS, LIMIT_DEFAULTS, LIMIT_KEYS, PLATFORM_ROLES, type PlatformRole, type TenantLimitsDto } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { TokenService } from '../../src/auth/token.service.js';
import { registerPlanHooks } from '../../src/commerce/plans/plans.hooks.js';
import { resolveTenantLimit } from '../../src/core/limits/limits.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, saasPlans, tenants } from '../../src/db/platform.schema.js';
import { PlatformConsoleModule } from '../../src/platform/console.module.js';
import { LearningPlatformModule } from '../../src/platform/limits/learning-platform.module.js';
import { PlatformModule } from '../../src/platform/platform.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';

const GiB = 1024 ** 3;
const up = await createTestPlatformDb();
let app: NestExpressApplication | null = null;
let port = 0;
const token: Partial<Record<PlatformRole, string>> = {};
let ipSeq = 0;

interface Res<T> { status: number; body: T }
function call<T = unknown>(method: string, path: string, role: PlatformRole, body?: unknown): Promise<Res<T>> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = {
    host: 'ecms.localhost', 'accept-language': 'ar', 'x-ecms': '1', 'x-forwarded-for': `10.91.${Math.floor(++ipSeq / 250) % 250}.${(ipSeq % 250) + 1}`,
    authorization: `Bearer ${token[role]}`,
  };
  if (payload) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (raw += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: (raw ? JSON.parse(raw) : null) as T }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let tid = 0;
let plan = 0;
const suffix = Date.now().toString(36);

if (up) {
  registerPlanHooks();
  const ref = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, RegistryModule, PlatformModule, PlatformConsoleModule, LearningPlatformModule] }).compile();
  app = configureApp(ref.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
  const tokens = app.get(TokenService);
  for (const role of PLATFORM_ROLES) {
    const [a] = await platformDb().insert(platformAdmins).values({ name: `C1 ${role}`, email: `c1-${role}-${suffix}@test.local`, role, passwordHash: await hashPassword(`Pw-${role}-${suffix}`) })
      .returning({ id: platformAdmins.id, v: platformAdmins.tokenVersion });
    token[role] = await tokens.signAccess(a!.id, a!.v, 'platform');
  }
  const [t] = await platformDb().insert(tenants).values({ slug: `c1lim${suffix}`, nameAr: 'مركز النور', dbName: `ecms_t_c1lim${suffix}`, status: 'active' }).returning({ id: tenants.id });
  tid = t!.id;
  const [p] = await platformDb().insert(saasPlans).values({ code: `c1lim${suffix}`.slice(0, 31), name: { ar: 'باقة الحدود', en: 'Limits plan' } }).returning({ id: saasPlans.id });
  plan = p!.id;
}

afterAll(async () => {
  await app?.close();
  if (up) await dropTestPlatformDb();
}, 60_000);

const limitsPath = () => LEARNING_PLATFORM_PATHS.tenantLimits(tid);
const lastAudit = async () => (await platformDb().select().from(platformAudit).orderBy(desc(platformAudit.id)).limit(1))[0];
const auditCount = async () => Number(((await platformDb().execute(sql`select count(*)::int as n from platform_audit where action = 'tenant.limits.updated'`)).rows[0] as { n: number }).n);

beforeEach(async () => {
  if (!up) return;
  await platformDb().execute(sql`delete from subscriptions where tenant_id = ${tid}`);
  await platformDb().update(tenants).set({ limits: {} }).where(eq(tenants.id, tid));
  await platformDb().update(saasPlans).set({ limits: {} }).where(eq(saasPlans.id, plan));
});
const subscribe = () => platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (${tid}, ${plan}, 'free', 'active')`);

describe.skipIf(!up)('GET / PUT a center\'s limits (the console\'s «الحدود»)', () => {
  it('no override, no plan: every key null, its default the effective value', async () => {
    const r = await call<TenantLimitsDto>('GET', limitsPath(), 'owner');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.values).sort()).toEqual([...LIMIT_KEYS].sort());
    for (const k of LIMIT_KEYS) {
      expect(r.body.values[k], k).toBeNull();
      expect(r.body.effective[k], k).toEqual({ value: LIMIT_DEFAULTS[k], source: 'default' });
    }
    expect((await call('GET', LEARNING_PLATFORM_PATHS.tenantLimits(999_999), 'owner')).status).toBe(404);
  });

  it('a center\'s override wins over its plan\'s value; null inherits again; keys outside the whitelist stay stored', async () => {
    await subscribe();
    await platformDb().update(saasPlans).set({ limits: { learningStorageBytes: 20 * GiB, siteMediaCount: 500 } }).where(eq(saasPlans.id, plan));
    await platformDb().update(tenants).set({ limits: { legacyKey: 7 } as Record<string, number> }).where(eq(tenants.id, tid));
    const put = await call<TenantLimitsDto>('PUT', limitsPath(), 'owner', { values: { learningStorageBytes: 50 * GiB, learningMaxVideoMinutes: 240 }, reason: 'باقة موسّعة بطلب المركز' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.values).toMatchObject({ learningStorageBytes: 50 * GiB, learningMaxVideoMinutes: 240, siteMediaCount: null });
    expect(put.body.effective.learningStorageBytes).toEqual({ value: 50 * GiB, source: 'center' });
    expect(put.body.effective.siteMediaCount).toEqual({ value: 500, source: 'plan' });
    expect(put.body.effective.learningBandwidthBytes).toEqual({ value: LIMIT_DEFAULTS.learningBandwidthBytes, source: 'default' });
    const [row] = await platformDb().select({ limits: tenants.limits }).from(tenants).where(eq(tenants.id, tid));
    expect(row!.limits).toEqual({ legacyKey: 7, learningStorageBytes: 50 * GiB, learningMaxVideoMinutes: 240 });
    // null: back to the plan's value
    const back = await call<TenantLimitsDto>('PUT', limitsPath(), 'owner', { values: { learningStorageBytes: null }, reason: 'العودة إلى حد الباقة' });
    expect(back.status).toBe(200);
    expect(back.body.effective.learningStorageBytes).toEqual({ value: 20 * GiB, source: 'plan' });
    expect((await call<TenantLimitsDto>('GET', limitsPath(), 'support')).body).toEqual(back.body);
  });

  it('audited: one row with {changes: {key: [old, new]}, reason} and the center; nothing when nothing changes', async () => {
    const before = await auditCount();
    expect((await call('PUT', limitsPath(), 'accounting', { values: { siteMediaBytes: 512 * 1024 ** 2 }, reason: 'صور موقع إضافية' })).status).toBe(200);
    expect(await lastAudit()).toMatchObject({
      action: 'tenant.limits.updated', tenantId: tid, details: { changes: { siteMediaBytes: [null, 512 * 1024 ** 2] }, reason: 'صور موقع إضافية' },
    });
    expect(await auditCount()).toBe(before + 1);
    // the same value again, or a null for a key never set: no row
    expect((await call('PUT', limitsPath(), 'owner', { values: { siteMediaBytes: 512 * 1024 ** 2, learningTranscodeMinutes: null }, reason: 'لا تغيير' })).status).toBe(200);
    expect(await auditCount()).toBe(before + 1);
  });

  it('refused: an unknown key, a value that is not a positive integer, no reason or a long one (422); an unknown center (404)', async () => {
    for (const values of [{ bogus: 1 }, { learningStorageBytes: 0 }, { learningStorageBytes: -1 }, { learningStorageBytes: 1.5 }, { learningStorageBytes: '10' }, { siteMediaCount: Number.MAX_SAFE_INTEGER + 2 }]) {
      const r = await call<{ code: string; details?: { issues?: { path: string }[] } }>('PUT', limitsPath(), 'owner', { values, reason: 'تجربة' });
      expect(r.status, JSON.stringify(values)).toBe(422);
      expect(r.body.code).toBe('learn_limit_invalid');
    }
    for (const body of [{ values: { siteMediaCount: 10 } }, { values: { siteMediaCount: 10 }, reason: '' }, { values: { siteMediaCount: 10 }, reason: 'س'.repeat(201) }, { values: { siteMediaCount: 10 }, reason: 'x', extra: 1 }, {}]) {
      const r = await call<{ code: string }>('PUT', limitsPath(), 'owner', body);
      expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(422);
    }
    expect((await call('PUT', LEARNING_PLATFORM_PATHS.tenantLimits(999_999), 'owner', { values: { siteMediaCount: 10 }, reason: 'تجربة' })).status).toBe(404);
    const [row] = await platformDb().select({ limits: tenants.limits }).from(tenants).where(eq(tenants.id, tid));
    expect(row!.limits).toEqual({});
  });

  it('who: every role that reads centers reads them; only the owner and accounting change them', async () => {
    for (const role of ['owner', 'sales', 'support', 'accounting'] as const) expect((await call('GET', limitsPath(), role)).status, role).toBe(200);
    expect((await call('GET', limitsPath(), 'content')).status).toBe(403);
    for (const role of ['sales', 'support', 'content'] as const) {
      expect((await call('PUT', limitsPath(), role, { values: { siteMediaCount: 900 }, reason: 'تجربة' })).status, role).toBe(403);
    }
    for (const role of ['owner', 'accounting'] as const) expect((await call('PUT', limitsPath(), role, { values: { siteMediaCount: 900 }, reason: 'تجربة' })).status, role).toBe(200);
  });
});

describe.skipIf(!up)('the plans\' limits (saas-plan update)', () => {
  it('the whitelist and positive integers (422 `limits`: limit_invalid); nulls dropped; stored as given', async () => {
    for (const limits of [{ bogus: 1 }, { learningStorageBytes: -5 }, { siteMediaCount: 2.5 }, { learningStorageBytes: 'x' }, ['learningStorageBytes']]) {
      const r = await call<{ issues?: { path: string; code: string }[] }>('PATCH', `/api/m/saas-plan/${plan}`, 'owner', { limits });
      expect(r.status, JSON.stringify(limits)).toBe(422);
      expect(r.body.issues).toEqual([{ path: 'limits', code: 'limit_invalid' }]);
    }
    const ok = await call('PATCH', `/api/m/saas-plan/${plan}`, 'accounting', { limits: { learningStorageBytes: 25 * GiB, learningBandwidthBytes: null } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const [p] = await platformDb().select({ limits: saasPlans.limits }).from(saasPlans).where(eq(saasPlans.id, plan));
    expect(p!.limits).toEqual({ learningStorageBytes: 25 * GiB });
  });
});

describe.skipIf(!up)('the resolver sees every write at once', () => {
  it('a center\'s write: its cached values and its TenantResolver record are dropped', async () => {
    const resolver = app!.get(TenantResolver);
    const invalidate = vi.spyOn(resolver, 'invalidateTenant');
    expect(await resolveTenantLimit(tid, 'learningStorageBytes')).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' }); // cached now
    expect((await call('PUT', limitsPath(), 'owner', { values: { learningStorageBytes: 9 * GiB }, reason: 'تجربة' })).status).toBe(200);
    expect(await resolveTenantLimit(tid, 'learningStorageBytes')).toEqual({ value: 9 * GiB, source: 'center' });
    expect(invalidate).toHaveBeenCalledWith(tid);
    invalidate.mockRestore();
  });

  it('a plan\'s limits change: every center on it sees it at once, after the commit; a refused change drops nothing', async () => {
    await subscribe();
    await call('PATCH', `/api/m/saas-plan/${plan}`, 'owner', { limits: { learningMaxVideoMinutes: 200 } });
    expect(await resolveTenantLimit(tid, 'learningMaxVideoMinutes')).toEqual({ value: 200, source: 'plan' }); // cached now
    expect((await call('PATCH', `/api/m/saas-plan/${plan}`, 'owner', { limits: { learningMaxVideoMinutes: 300 } })).status).toBe(200);
    expect(await resolveTenantLimit(tid, 'learningMaxVideoMinutes')).toEqual({ value: 300, source: 'plan' });
    // another field of the plan: the cache is not dropped (the stored value changed behind it stays unseen until the TTL)
    await platformDb().update(saasPlans).set({ limits: { learningMaxVideoMinutes: 400 } }).where(eq(saasPlans.id, plan));
    expect((await call('PATCH', `/api/m/saas-plan/${plan}`, 'owner', { sort: 3 })).status).toBe(200);
    expect(await resolveTenantLimit(tid, 'learningMaxVideoMinutes')).toEqual({ value: 300, source: 'plan' });
    expect((await call('PATCH', `/api/m/saas-plan/${plan}`, 'owner', { limits: { bogus: 1 } })).status).toBe(422);
    expect(await resolveTenantLimit(tid, 'learningMaxVideoMinutes')).toEqual({ value: 300, source: 'plan' });
  });
});
