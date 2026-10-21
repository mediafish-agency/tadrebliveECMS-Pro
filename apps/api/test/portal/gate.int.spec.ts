/**
 * The portal's gate and token isolation (p4-0; docs/CONTRACTS.md «Phase 4 (portal) — step 0 p4-0»), over HTTP with the
 * real global guards (AuthModule: RouteKind → throttler → JwtAuthGuard → PortalAuthGuard → SubscriptionAccess →
 * Permissions), the real PortalModule (A6's sign-in and A7's data behind the gate; the access rule is the spec's own
 * stand-in) and configureApp() (the portal's no-store / noindex headers). A test middleware builds the request context (center 1,
 * center 2 on the same database, a billing_only center 1, or the platform host) — no tenant resolution.
 *
 * Both directions of the isolation: a staff token (and a console token, and center 2's portal token) never opens a
 * portal route; a portal token never opens a staff route. And the closed portal: 404 portal_disabled everywhere while
 * the platform has not made it available or the center has not switched it on (the boot flags say so too).
 */
import { ADMIN_DB as _adminDb } from './admin-db.js';
import { OTHER_PHONE, PHONE, openPortalWorld, tenantRecord } from './fixtures.js';
import type { AddressInfo } from 'node:net';
import { Controller, Get, Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { PORTAL_PRIVACY_NOTICE, type BootResponse, type PortalAuthConfig } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { BootController } from '../../src/auth/boot.controller.js';
import { PortalApi } from '../../src/auth/decorators.js';
import { TokenService } from '../../src/auth/token.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { als, ctx, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver } from '../../src/portal/contracts.js';
import { PortalModule } from '../../src/portal/portal.module.js';
import { PortalTokens } from '../../src/portal/portal-token.js';

void _adminDb;
const world = await openPortalWorld();

/** A @PortalApi() route of the spec itself: shows what the gate put in the context. */
@PortalApi()
@Controller('api/portal')
class PortalProbeController {
  @Get('probe')
  probe(): unknown {
    const c = ctx();
    return { portal: c.portal ? { ...c.portal, settings: undefined } : null, user: c.user ?? null };
  }
}

/** What the global TenancyModule provides, without its middleware (the spec builds the context itself). */
@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

/** The access rule for the spec: PHONE sees the student, OTHER_PHONE nothing (A7 writes the real query). */
let linked = true;
const resolver: PortalAccessResolver = {
  studentIdsFor: async (_c, phone) => (phone === PHONE && linked ? [world.studentId] : []),
  linksFor: async (_c, phone) => (phone === PHONE && linked ? [{ studentId: world.studentId, via: 'guardian' }] : []),
};

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };
const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
const staffTokens = new TokenService(jwt);
const portalTokens = new PortalTokens(jwt);
let identityFamily = 'fam-1.v0';

/** A live refresh family (one device) of an identity: the gate refuses an access token whose family is not live. */
const liveFamily = (identityId: number, familyId: string) => world.db.execute(sql`
  insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
  values (${identityId}, ${`gate-${familyId}-${identityId}`}, ${familyId}, now() + interval '60 days')`);

type Host = 'a' | 'b' | 'locked' | 'platform';
async function call(method: string, path: string, o: { host?: Host; token?: string } = {}) {
  const headers: Record<string, string> = { 'x-test-host': o.host ?? 'a' };
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  const res = await fetch(base + path, { method, headers });
  const text = await res.text();
  const json = (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) as Record<string, unknown> : null;
  return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, json, headers: res.headers };
}

const staff = (userId: number, tenantId = 1) => staffTokens.signAccess(userId, 0, `t:${tenantId}`);
const portal = (o: { tenantId?: number; identityId?: number; tokenVersion?: number; familyId?: string } = {}) =>
  portalTokens.sign(o.tenantId ?? 1, { identityId: o.identityId ?? world.identityId, tokenVersion: o.tokenVersion ?? 0, familyId: o.familyId ?? identityFamily });

const setPortal = async (available: boolean, enabled: boolean) => {
  await putSetting('portal', { allCenters: false, tenantIds: available ? [1] : [] }, platformDb());
  await world.db.execute(enabled
    ? sql`update portal_settings set processor_notice_version = 1, enabled = true`
    : sql`update portal_settings set enabled = false`);
};

beforeAll(async () => {
  if (!world.up) return;
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, PortalModule],
    controllers: [PortalProbeController],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).overrideProvider(PORTAL_ACCESS_RESOLVER).useValue(resolver).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
    const c: ReqCtx = h === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost', ip: req.ip }
      : {
        kind: 'tenant', tenant: h === 'b' ? tenantRecord(2) : tenantRecord(1, h === 'locked' ? 'billing_only' : 'full'), db: world.db,
        platformDb: platformDb(), lang: 'ar', host: `p4c${h === 'b' ? 2 : 1}.ecms.localhost`, ip: req.ip,
      };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  if (world.up) await world.end();
}, 120_000);

const boot = (tenantId = 1, access: 'full' | 'billing_only' = 'full', portal?: '1') => {
  const c: ReqCtx = { kind: 'tenant', tenant: tenantRecord(tenantId, access), db: world.db, platformDb: platformDb(), lang: 'ar', host: 'p4c1.ecms.localhost' };
  return als.run(c, () => new BootController().boot(portal)) as Promise<BootResponse>;
};

describe.skipIf(!world.up)('the portal gate: closed by default (zero change for a live center)', () => {
  it('not available: every portal route 404 portal_disabled, the staff\'s too; boot says nothing is on', async (t) => {
    need(t);
    await setPortal(false, false);
    expect(await call('GET', '/api/portal/auth/config')).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('POST', '/api/portal/auth/request')).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('GET', '/api/portal/children', { token: await portal() })).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('GET', '/api/portal-admin/settings', { token: await staff(world.users.admin) })).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect((await boot()).portal).toEqual({ available: false, enabled: false });
    expect('portalConfig' in (await boot(1, 'full', '1'))).toBe(false);
  });

  it('available but not switched on: the guardians\' routes stay 404, the staff\'s exist (with their permissions)', async (t) => {
    need(t);
    await setPortal(true, false);
    expect(await call('GET', '/api/portal/auth/config')).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('GET', '/api/portal/me', { token: await portal() })).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('GET', '/api/portal-admin/settings', { token: await staff(world.users.admin) })).toMatchObject({ status: 200, json: { available: true, enabled: false } });
    expect(await call('GET', '/api/portal-admin/settings', { token: await staff(world.users.secretary) })).toMatchObject({ status: 200 });
    expect(await call('PUT', '/api/portal-admin/settings', { token: await staff(world.users.secretary) })).toMatchObject({ status: 403, code: 'forbidden' });
    expect(await call('GET', '/api/portal-admin/settings', { token: await staff(world.users.teacher) })).toMatchObject({ status: 403, code: 'forbidden' });
    expect(await call('GET', '/api/portal-admin/settings', { token: await staff(world.users.accountant) })).toMatchObject({ status: 403 });
    expect(await call('GET', '/api/portal-admin/settings')).toMatchObject({ status: 401 });
    expect((await boot()).portal).toEqual({ available: true, enabled: false });
    expect('portalConfig' in (await boot(1, 'full', '1'))).toBe(false);
    // another center is not listed
    expect((await boot(2)).portal).toEqual({ available: false, enabled: false });
  });

  it('open: the public config and manifest answer; a locked (billing_only) center\'s portal is closed', async (t) => {
    need(t);
    await setPortal(true, true);
    const cfg = await call('GET', '/api/portal/auth/config');
    expect(cfg.status).toBe(200);
    const body = cfg.json as unknown as PortalAuthConfig;
    expect(body.center).toEqual({ nameAr: 'مركز النور', nameEn: 'Al Nour Center', logoUrl: null });
    expect(body.theme.primary).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(body).toMatchObject({ allowGuardians: true, allowStudents: false, privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version, manifestUrl: '/api/portal/auth/manifest' });
    expect(body.otp).toMatchObject({ smsFallback: false, codeLength: 6, resendAfterSec: 60 });
    const manifest = await call('GET', '/api/portal/auth/manifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toContain('application/manifest+json');
    expect(manifest.json).toMatchObject({ start_url: '/portal', scope: '/portal', display: 'standalone', lang: 'ar', dir: 'rtl' });
    expect(await call('POST', '/api/portal/auth/verify')).toMatchObject({ status: 422, code: 'validation' });
    expect((await boot()).portal).toEqual({ available: true, enabled: true });
    // the portal's startup: /api/boot?portal=1 carries the same config (one call instead of two); never without ?portal=1
    expect((await boot(1, 'full', '1')).portalConfig).toEqual(body);
    expect('portalConfig' in (await boot())).toBe(false);
    expect('portalConfig' in (await boot(1, 'billing_only', '1'))).toBe(false);
    expect((await call('GET', '/api/boot?portal=1')).json).toMatchObject({ portalConfig: { manifestUrl: '/api/portal/auth/manifest' } });
    expect(await call('GET', '/api/portal/auth/config', { host: 'locked' })).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect(await call('GET', '/api/portal/children', { host: 'locked', token: await portal() })).toMatchObject({ status: 404, code: 'portal_disabled' });
  });

  it('every portal answer is no-store + noindex, errors and unknown paths included', async (t) => {
    need(t);
    for (const [method, path, o] of [
      ['GET', '/api/portal/auth/config', {}], ['GET', '/api/portal/children', {}], ['GET', '/api/portal/nope', {}],
      ['GET', '/api/portal-admin/settings', { token: await staff(world.users.admin) }], ['GET', '/api/portal/children', { host: 'platform' }],
    ] as const) {
      const r = await call(method, path, o as { host?: Host; token?: string });
      expect(r.headers.get('cache-control'), path).toBe('no-store');
      expect(r.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
    }
    // and nothing else changes: a staff route keeps its own headers
    expect((await call('GET', '/api/auth/me', { token: await staff(world.users.admin) })).headers.get('x-robots-tag')).toBeNull();
  });
});

describe.skipIf(!world.up)('the portal gate: sessions and the two-way token isolation', () => {
  beforeAll(async () => {
    if (!app) return;
    await setPortal(true, true);
    await liveFamily(world.identityId, 'fam-1.v0');
    await liveFamily(world.identityId, 'fam-2.v0');
  });

  it('no token → 401; a STAFF token on a portal route → 401 token_invalid (and the console\'s, and center 2\'s portal token)', async (t) => {
    need(t);
    expect(await call('GET', '/api/portal/children')).toMatchObject({ status: 401, code: 'unauthenticated' });
    for (const role of ['owner', 'admin', 'secretary'] as const) {
      expect(await call('GET', '/api/portal/probe', { token: await staff(world.users[role]) }), role).toMatchObject({ status: 401, code: 'token_invalid' });
      expect(await call('GET', '/api/portal/me', { token: await staff(world.users[role]) }), role).toMatchObject({ status: 401, code: 'token_invalid' });
    }
    expect(await call('GET', '/api/portal/probe', { token: await staffTokens.signAccess(1, 0, 'platform') })).toMatchObject({ status: 401, code: 'token_invalid' });
    expect(await call('GET', '/api/portal/probe', { token: await portal({ tenantId: 2 }) })).toMatchObject({ status: 401, code: 'token_invalid' });
    // the other way round: center 1's portal token on center 2's host (open there too)
    await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
    expect(await call('GET', '/api/portal/probe', { host: 'b', token: await portal() })).toMatchObject({ status: 401, code: 'token_invalid' });
    // its own token passes the token check there (then the privacy notice, not accepted yet)
    expect(await call('GET', '/api/portal/probe', { host: 'b', token: await portal({ tenantId: 2 }) })).toMatchObject({ status: 403, code: 'portal_notice_required' });
    await putSetting('portal', { allCenters: false, tenantIds: [1] }, platformDb());
  });

  it('a PORTAL token on a staff route → 401 token_invalid (sign-in check and @Can routes alike)', async (t) => {
    need(t);
    const token = await portal();
    expect(await call('GET', '/api/auth/me', { token })).toMatchObject({ status: 401, code: 'token_invalid' });
    expect(await call('GET', '/api/portal-admin/settings', { token })).toMatchObject({ status: 401, code: 'token_invalid' });
    expect(await call('DELETE', '/api/portal-admin/sessions', { token })).toMatchObject({ status: 401, code: 'token_invalid' });
    // and never on the platform host (the route kind answers first)
    expect(await call('GET', '/api/portal/probe', { host: 'platform', token })).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('the identity: unknown → token_invalid, an old token_version → token_revoked, disabled → portal_revoked', async (t) => {
    need(t);
    expect(await call('GET', '/api/portal/probe', { token: await portal({ identityId: 999_999 }) })).toMatchObject({ status: 401, code: 'token_invalid' });
    await world.db.execute(sql`update portal_identities set token_version = 1 where id = ${world.identityId}`);
    expect(await call('GET', '/api/portal/probe', { token: await portal() })).toMatchObject({ status: 401, code: 'token_revoked' });
    await world.db.execute(sql`update portal_identities set token_version = 0, status = 'disabled' where id = ${world.identityId}`);
    expect(await call('GET', '/api/portal/probe', { token: await portal() })).toMatchObject({ status: 401, code: 'portal_revoked' });
    await world.db.execute(sql`update portal_identities set status = 'active' where id = ${world.identityId}`);
  });

  it('the device: a token whose refresh family is not live (unknown, revoked, expired, another identity\'s) → 401 token_revoked', async (t) => {
    need(t);
    expect(await call('GET', '/api/portal/probe', { token: await portal({ familyId: 'fam-unknown.v0' }) })).toMatchObject({ status: 401, code: 'token_revoked' });
    await liveFamily(world.identityId, 'fam-gone.v0');
    // live: past the token checks (the privacy notice is not accepted yet)
    expect(await call('GET', '/api/portal/probe', { token: await portal({ familyId: 'fam-gone.v0' }) })).toMatchObject({ status: 403, code: 'portal_notice_required' });
    await world.db.execute(sql`update portal_sessions set revoked_at = now() where family_id = 'fam-gone.v0'`);
    expect(await call('GET', '/api/portal/probe', { token: await portal({ familyId: 'fam-gone.v0' }) })).toMatchObject({ status: 401, code: 'token_revoked' });
    await liveFamily(world.identityId, 'fam-old.v0');
    await world.db.execute(sql`update portal_sessions set expires_at = now() - interval '1 second' where family_id = 'fam-old.v0'`);
    expect(await call('GET', '/api/portal/probe', { token: await portal({ familyId: 'fam-old.v0' }) })).toMatchObject({ status: 401, code: 'token_revoked' });
    const stranger = ((await world.db.execute(sql`insert into portal_identities (phone_e164) values ('+201212345678') returning id`)).rows[0] as { id: number }).id;
    await liveFamily(stranger, 'fam-stranger.v0');
    expect(await call('GET', '/api/portal/probe', { token: await portal({ familyId: 'fam-stranger.v0' }) })).toMatchObject({ status: 401, code: 'token_revoked' });
    await world.db.execute(sql`delete from portal_identities where id = ${stranger}`);
  });

  it('a phone that no longer sees any student → 401 portal_no_access on its next call', async (t) => {
    need(t);
    linked = false;
    try {
      expect(await call('GET', '/api/portal/me', { token: await portal() })).toMatchObject({ status: 401, code: 'portal_no_access' });
    } finally {
      linked = true;
    }
    const other = ((await world.db.execute(sql`insert into portal_identities (phone_e164) values (${OTHER_PHONE}) returning id`)).rows[0] as { id: number }).id;
    await liveFamily(other, 'fam-other.v0');
    expect(await call('GET', '/api/portal/me', { token: await portal({ identityId: other, familyId: 'fam-other.v0' }) })).toMatchObject({ status: 401, code: 'portal_no_access' });
  });

  it('the privacy notice first: data 403 portal_notice_required, the identity\'s own routes pass; then the principal is set, never a staff user', async (t) => {
    need(t);
    await world.db.execute(sql`update portal_identities set accepted_notice_version = null where id = ${world.identityId}`);
    const token = await portal();
    expect(await call('GET', '/api/portal/children', { token })).toMatchObject({ status: 403, code: 'portal_notice_required' });
    expect(await call('GET', `/api/portal/student/${world.studentId}/overview`, { token })).toMatchObject({ status: 403, code: 'portal_notice_required' });
    expect(await call('GET', '/api/portal/me', { token })).toMatchObject({ status: 200 });
    expect(await call('POST', '/api/portal/me/notice', { token })).toMatchObject({ status: 422, code: 'validation' });
    expect(await call('GET', '/api/portal/sessions', { token })).toMatchObject({ status: 200 });

    await world.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version} where id = ${world.identityId}`);
    expect(await call('GET', '/api/portal/children', { token })).toMatchObject({ status: 200, json: { children: [{ id: world.studentId, via: 'guardian' }] } });
    const probe = await call('GET', '/api/portal/probe', { token });
    expect(probe.status).toBe(200);
    expect(probe.json).toEqual({
      portal: {
        identityId: world.identityId, phoneE164: PHONE, tokenVersion: 0, familyId: identityFamily, acceptedNoticeVersion: PORTAL_PRIVACY_NOTICE.version, studentIds: [world.studentId],
        // Phase 9 (p9-0): the identity's kind, the learning addendum, the study scope (empty until L-A2)
        identityKind: 'phone', learningNoticeVersion: null, learnerIds: [],
      },
      user: null,
    });
    identityFamily = 'fam-2.v0';
    expect((await call('GET', '/api/portal/probe', { token: await portal() })).json).toMatchObject({ portal: { familyId: 'fam-2.v0' } });
  });

  it('switching the portal off ends every session at its next call', async (t) => {
    need(t);
    const token = await portal();
    await world.db.execute(sql`update portal_settings set enabled = false`);
    expect(await call('GET', '/api/portal/probe', { token })).toMatchObject({ status: 404, code: 'portal_disabled' });
    await world.db.execute(sql`update portal_settings set enabled = true`);
    await putSetting('portal', { allCenters: false, tenantIds: [] }, platformDb());
    expect(await call('GET', '/api/portal/probe', { token })).toMatchObject({ status: 404, code: 'portal_disabled' });
    await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
    expect(await call('GET', '/api/portal/probe', { token })).toMatchObject({ status: 200 });
  });
});
