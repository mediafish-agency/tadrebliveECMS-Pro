/**
 * The «ECMS Pro» app ships OFF, and the p8-0 gate over HTTP (docs/CONTRACTS.md «Phase 8 — step 0»), with the real
 * global guards (AuthModule: RouteKind → throttler → MobileGateGuard → JwtAuthGuard → PortalAuthGuard → WaGateGuard →
 * LearningGateGuard → WorkerAuthGuard → SubscriptionAccess → Permissions), the real PortalModule and configureApp().
 * The world is the portal specs' (../portal/fixtures.ts: a throw-away platform + center DB at the latest migrations).
 * The spec's own probe controllers carry @MobileApi (step 0 ships no app route).
 *
 * The invariant first — the release changes NOTHING while the platform setting `apps` lists no center: the boot (with
 * and without `?portal=1`, the portal closed or open) and the portal's PortalAuthConfig are byte for byte the same
 * whether the setting row is missing, holds the default, or lists another center (with push and the directory on), and
 * carry neither `app` nor `primaryHost`; every @MobileApi probe answers 404 mobile_disabled. Then the gate's step 1: a
 * listed center's probes pass (and only its), the marketing host's open once ANY center is listed, the boot flags and
 * the primary host, the cache invalidation. P8-A1 extends this file with steps 2–4 (client header, Origin, version).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openPortalWorld, tenantRecord } from '../portal/fixtures.js';
import type { AddressInfo } from 'node:net';
import { Controller, Global, Module, Post } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type AppsPlatformSetting, type BootResponse } from '@ecms/shared';
import { invalidateAppsSetting } from '../../src/auth/apps-state.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { BootController } from '../../src/auth/boot.controller.js';
import { MobileApi, PortalPublic, Public, SiteApi } from '../../src/auth/decorators.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver } from '../../src/portal/contracts.js';
import { PortalModule } from '../../src/portal/portal.module.js';

void _adminDb;
const world = await openPortalWorld();

@Controller('api/auth/mobile/probe')
class StaffProbe {
  @Post()
  @Public()
  @MobileApi()
  probe() {
    return { ok: true };
  }

  @Post('login')
  @Public()
  @MobileApi({ versionGate: true })
  login() {
    return { ok: true };
  }
}

@Controller('api/portal/auth/mobile/probe')
class PortalProbe {
  @Post()
  @PortalPublic()
  @MobileApi()
  probe() {
    return { ok: true };
  }
}

@SiteApi()
@Public()
@MobileApi()
@Controller('api/public/app/probe')
class SiteProbe {
  @Post()
  probe() {
    return { ok: true };
  }
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

const resolver: PortalAccessResolver = { studentIdsFor: async () => [world.studentId], linksFor: async () => [{ studentId: world.studentId, via: 'guardian' }] };

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

type Host = 'a' | 'b' | 'platform';
async function call(method: string, path: string, host: Host = 'a') {
  // the app's client header (P8-A1's step 2 answers 400 mobile_client_required without it; staff-gate.int.spec.ts)
  const res = await fetch(base + path, { method, headers: { 'x-test-host': host, 'x-ecms-client': 'ECMS-App/1.0.0 (android 14; 1)' } });
  const text = await res.text();
  const json = (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) as Record<string, unknown> : null;
  return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, text, toString: () => `${res.status} ${text}` };
}

const boot = (tenantId = 1, withPortal?: '1') => {
  const c: ReqCtx = { kind: 'tenant', tenant: tenantRecord(tenantId), db: world.db, platformDb: platformDb(), lang: 'ar', host: `p4c${tenantId}.ecms.localhost` };
  return als.run(c, () => new BootController().boot(withPortal)) as Promise<BootResponse>;
};
const setPortal = async (open: boolean) => {
  await putSetting('portal', { allCenters: false, tenantIds: open ? [1, 2] : [] }, platformDb());
  await world.db.execute(open ? sql`update portal_settings set processor_notice_version = 1, enabled = true` : sql`update portal_settings set enabled = false`);
};
const setApps = async (s: AppsPlatformSetting | null) => {
  if (s) await putSetting('apps', s, platformDb());
  else await platformDb().execute(sql`delete from platform_settings where key = 'apps'`);
  invalidateAppsSetting();
};
const OFF = DEFAULT_PLATFORM_SETTINGS.apps;
const listing = (ids: number[] | 'all', extra: Partial<AppsPlatformSetting> = {}): AppsPlatformSetting =>
  ({ mobile: ids === 'all' ? { allCenters: true, tenantIds: [] } : { allCenters: false, tenantIds: ids }, push: false, directory: false, ...extra });
/** The keys a center's boot had before Phase 8 (the portal's config with `?portal=1` while open). */
const BEFORE_KEYS = ['access', 'kind', 'platformHost', 'portal', 'siteEnabled', 'tenant', 'version'];

beforeAll(async () => {
  if (!world.up) return;
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, PortalModule],
    controllers: [StaffProbe, PortalProbe, SiteProbe],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).overrideProvider(PORTAL_ACCESS_RESOLVER).useValue(resolver).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
    const c: ReqCtx = h === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost', ip: req.ip, surface: 'site' }
      : { kind: 'tenant', tenant: tenantRecord(h === 'b' ? 2 : 1), db: world.db, platformDb: platformDb(), lang: 'ar', host: `p4c${h === 'b' ? 2 : 1}.ecms.localhost`, ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  invalidateAppsSetting();
  if (world.up) await world.end();
}, 120_000);

describe.skipIf(!world.up)('the app OFF: the release changes nothing', () => {
  it('the boot is byte for byte the same with `apps` missing, at its default, or listing another center (push and directory on) — no `app`, no `primaryHost`', async (t) => {
    need(t);
    for (const portalOpen of [false, true]) {
      await setPortal(portalOpen);
      await setApps(null);
      const missing = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      await setApps(OFF);
      const empty = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      await setApps(listing([2], { push: true, directory: true }));
      const other = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      expect(empty).toEqual(missing);
      expect(other).toEqual(missing);
      for (const b of missing) {
        expect(b).not.toMatch(/"app"|primaryHost/);
        expect(Object.keys(JSON.parse(b) as object).sort()).toEqual([...BEFORE_KEYS, ...(portalOpen && b === missing[1] ? ['portalConfig'] : [])].sort());
      }
    }
  });

  it('the portal\'s PortalAuthConfig is the same bytes whatever `apps` says while the center is not listed', async (t) => {
    need(t);
    await setPortal(true);
    await setApps(null);
    const missing = (await call('GET', '/api/portal/auth/config')).text;
    await setApps(OFF);
    const empty = (await call('GET', '/api/portal/auth/config')).text;
    await setApps(listing([2], { push: true }));
    const other = (await call('GET', '/api/portal/auth/config')).text;
    expect(JSON.parse(missing)).toHaveProperty('manifestUrl');
    expect(empty).toBe(missing);
    expect(other).toBe(missing);
  });

  it('every @MobileApi route answers 404 mobile_disabled, on every host — the portal open or not', async (t) => {
    need(t);
    for (const s of [null, OFF, listing([2])]) {
      await setApps(s);
      for (const open of [false, true]) {
        await setPortal(open);
        expect(await call('POST', '/api/auth/mobile/probe')).toMatchObject({ status: 404, code: 'mobile_disabled' });
        expect(await call('POST', '/api/auth/mobile/probe/login')).toMatchObject({ status: 404, code: 'mobile_disabled' });
        expect(await call('POST', '/api/portal/auth/mobile/probe')).toMatchObject({ status: 404, code: 'mobile_disabled' });
      }
    }
    for (const s of [null, OFF]) {
      await setApps(s);
      expect(await call('POST', '/api/public/app/probe', 'platform')).toMatchObject({ status: 404, code: 'mobile_disabled' });
    }
  });
});

describe.skipIf(!world.up)('the gate\'s step 1 (p8-0) and the boot', () => {
  it('a listed center: its @MobileApi routes pass the gate (the next guards as before), another center\'s stay closed', async (t) => {
    need(t);
    await setApps(listing([1]));
    await setPortal(true);
    expect(await call('POST', '/api/auth/mobile/probe')).toMatchObject({ status: 201 });
    expect(await call('POST', '/api/auth/mobile/probe/login')).toMatchObject({ status: 201 });
    expect(await call('POST', '/api/portal/auth/mobile/probe')).toMatchObject({ status: 201 });
    expect(await call('POST', '/api/auth/mobile/probe', 'b')).toMatchObject({ status: 404, code: 'mobile_disabled' });
    // the portal's own gate after it: closed → 404 portal_disabled
    await setPortal(false);
    expect(await call('POST', '/api/portal/auth/mobile/probe')).toMatchObject({ status: 404, code: 'portal_disabled' });
    await setApps(listing('all'));
    expect(await call('POST', '/api/auth/mobile/probe', 'b')).toMatchObject({ status: 201 });
  });

  it('the marketing host\'s @MobileApi routes open once ANY center is listed', async (t) => {
    need(t);
    await setApps(listing([2]));
    expect(await call('POST', '/api/public/app/probe', 'platform')).toMatchObject({ status: 201 });
    await setApps(OFF);
    expect(await call('POST', '/api/public/app/probe', 'platform')).toMatchObject({ status: 404, code: 'mobile_disabled' });
  });

  it('a listed center\'s boot: `app` {mobile, push} and its own subdomain as `primaryHost`; another center\'s boot unchanged', async (t) => {
    need(t);
    await setPortal(false);
    await setApps(OFF);
    const before2 = JSON.stringify(await boot(2));
    await setApps(listing([1]));
    const b = await boot();
    expect(b.app).toEqual({ mobile: true, push: false });
    expect(b.primaryHost).toBe('p4c1.ecms.localhost');
    expect(JSON.stringify(await boot(2))).toBe(before2);
    await setApps(listing([1], { push: true }));
    expect((await boot()).app).toEqual({ mobile: true, push: true });
    await setApps(listing('all'));
    expect((await boot(2)).primaryHost).toBe('p4c2.ecms.localhost');
  });

  it('the setting is cached per process; a save from the console invalidates it (invalidateAppsSetting)', async (t) => {
    need(t);
    await setApps(listing([1]));
    expect((await boot()).app).toBeDefined();
    // a write that does not invalidate (another process) is seen only after the cache's minute
    await putSetting('apps', OFF, platformDb());
    expect((await boot()).app).toBeDefined();
    invalidateAppsSetting();
    expect((await boot()).app).toBeUndefined();
  });
});
