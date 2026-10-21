/**
 * «التعلّم» OFF by default, and the p9-0 gates over HTTP (docs/CONTRACTS.md «Phase 9 — step 0»), with the real global
 * guards (AuthModule: RouteKind → throttler → JwtAuthGuard → PortalAuthGuard → WaGateGuard → LearningGateGuard →
 * WorkerAuthGuard → SubscriptionAccess → Permissions), the real PortalModule and configureApp(). The world is the portal
 * specs' (../portal/fixtures.ts: a throw-away platform + center DB at the latest migrations, every seeded role, a
 * guardian identity). The spec's own probe controllers carry the learning decorators (step 0 ships no learning route).
 *
 * The invariant first — the release changes NOTHING while the platform setting `learning` lists no center: the boot
 * (with and without `?portal=1`) and the portal's PortalAuthConfig are byte for byte the same whether the setting row is
 * missing, holds the default, or lists another center, and carry no `learning`; every gated probe answers 404
 * learn_disabled. Then the gates' steps: available → staff routes exist (with @Can); the learner routes only once
 * lrn_settings.enabled (which needs the owner's addendum: a DB check) AND the portal is open, then the learning privacy
 * addendum (403 learn_notice_required) except @LearningLearner({notice:false}); the boot flags; @PortalPlay without
 * L-V1's verifier → 404 learn_not_found; the worker guard without a token configured → 401. And a code identity (D4) on
 * this release: it follows nobody, so the portal answers 401 portal_no_access (L-A2 gives it its study scope).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { PHONE, openPortalWorld, tenantRecord } from '../portal/fixtures.js';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { Controller, Get, Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, LEARNING_PRIVACY_NOTICE, PORTAL_PRIVACY_NOTICE, type BootResponse } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { BootController } from '../../src/auth/boot.controller.js';
import { Can, LearningLearner, LearningStaff, PlatformApi, PortalApi, PortalPlay, Public, WorkerApi } from '../../src/auth/decorators.js';
import { TokenService } from '../../src/auth/token.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { als, ctx, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import { workerTokenMatches } from '../../src/learning/worker-auth.guard.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver } from '../../src/portal/contracts.js';
import { PortalModule } from '../../src/portal/portal.module.js';
import { PortalTokens } from '../../src/portal/portal-token.js';

void _adminDb;
const world = await openPortalWorld();

@LearningStaff()
@Controller('api/learning/probe')
class StaffProbe {
  @Get()
  @Can('learning:teach')
  get() {
    return { ok: true, available: ctx().learning?.available === true };
  }
}

@Controller('api/portal/learn/probe')
class LearnerProbe {
  @Get('me')
  @PortalApi()
  @LearningLearner({ notice: false })
  me() {
    return { ok: true, learnerIds: ctx().portal?.learnerIds ?? null };
  }

  @Get('data')
  @PortalApi()
  @LearningLearner()
  data() {
    return { ok: true };
  }
}

@Controller('api/portal/learn/play')
class PlayProbe {
  @Get(':sid/master.m3u8')
  @PortalPlay()
  master() {
    return 'never';
  }
}

@PlatformApi()
@Public()
@WorkerApi()
@Controller('api/worker/v1')
class WorkerProbe {
  @Get('config')
  config() {
    return { ok: true };
  }
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

const resolver: PortalAccessResolver = {
  studentIdsFor: async (_c, phone) => (phone === PHONE ? [world.studentId] : []),
  linksFor: async (_c, phone) => (phone === PHONE ? [{ studentId: world.studentId, via: 'guardian' }] : []),
};

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };
const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
const staffTokens = new TokenService(jwt);
const portalTokens = new PortalTokens(jwt);
const FAMILY = 'lrn-fam-1.v0';

type Host = 'a' | 'b' | 'platform';
async function call(method: string, path: string, o: { host?: Host; token?: string | Promise<string> } = {}) {
  const headers: Record<string, string> = { 'x-test-host': o.host ?? 'a' };
  if (o.token) headers['authorization'] = `Bearer ${await o.token}`;
  const res = await fetch(base + path, { method, headers });
  const text = await res.text();
  const json = (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) as Record<string, unknown> : null;
  return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, json, text, toString: () => `${res.status} ${text}` };
}
const staff = (userId: number) => staffTokens.signAccess(userId, 0, 't:1');
const portal = (identityId = world.identityId, familyId = FAMILY) => portalTokens.sign(1, { identityId, tokenVersion: 0, familyId });

const boot = (tenantId = 1, withPortal?: '1') => {
  const c: ReqCtx = { kind: 'tenant', tenant: tenantRecord(tenantId), db: world.db, platformDb: platformDb(), lang: 'ar', host: 'p4c1.ecms.localhost' };
  return als.run(c, () => new BootController().boot(withPortal)) as Promise<BootResponse>;
};

const setPortal = async (open: boolean) => {
  await putSetting('portal', { allCenters: false, tenantIds: open ? [1] : [] }, platformDb());
  await world.db.execute(open ? sql`update portal_settings set processor_notice_version = 1, enabled = true` : sql`update portal_settings set enabled = false`);
};
const setLearning = async (s: { listed?: boolean; video?: boolean; enabled?: boolean }) => {
  await putSetting('learning', {
    ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: s.listed ? [1] : [], video: { allCenters: false, tenantIds: s.video ? [1] : [] },
  }, platformDb());
  await world.db.execute(s.enabled
    ? sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true`
    : sql`update lrn_settings set enabled = false`);
};
const dropLearningRow = () => platformDb().execute(sql`delete from platform_settings where key = 'learning'`);

beforeAll(async () => {
  if (!world.up) return;
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, PortalModule],
    controllers: [StaffProbe, LearnerProbe, PlayProbe, WorkerProbe],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).overrideProvider(PORTAL_ACCESS_RESOLVER).useValue(resolver).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
    const c: ReqCtx = h === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost', ip: req.ip }
      : { kind: 'tenant', tenant: tenantRecord(h === 'b' ? 2 : 1), db: world.db, platformDb: platformDb(), lang: 'ar', host: `p4c${h === 'b' ? 2 : 1}.ecms.localhost`, ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await world.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version} where id = ${world.identityId}`);
  await world.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
    values (${world.identityId}, 'lrn-gate-1', ${FAMILY}, now() + interval '60 days')`);
});

afterAll(async () => {
  await app?.close();
  if (world.up) await world.end();
}, 120_000);

describe.skipIf(!world.up)('«التعلّم» OFF: the release changes nothing', () => {
  it('the boot is byte for byte the same with the setting missing, at its default, or listing another center — no `learning`', async (t) => {
    need(t);
    for (const portalOpen of [false, true]) {
      await setPortal(portalOpen);
      await dropLearningRow();
      const missing = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      await putSetting('learning', DEFAULT_PLATFORM_SETTINGS.learning, platformDb());
      const empty = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [2], video: { allCenters: false, tenantIds: [2] } }, platformDb());
      const other = [JSON.stringify(await boot()), JSON.stringify(await boot(1, '1'))];
      expect(empty).toEqual(missing);
      expect(other).toEqual(missing);
      for (const b of missing) {
        expect(b).not.toContain('learning');
        expect(Object.keys(JSON.parse(b) as object).sort()).toEqual(
          ['access', 'kind', 'platformHost', 'portal', 'siteEnabled', 'tenant', 'version', ...(portalOpen && b === missing[1] ? ['portalConfig'] : [])].sort(),
        );
      }
    }
  });

  it('the portal\'s PortalAuthConfig is the same bytes whatever the learning setting says while learning is closed — no `learning`', async (t) => {
    need(t);
    await setPortal(true);
    await dropLearningRow();
    const missing = (await call('GET', '/api/portal/auth/config')).text;
    await setLearning({ listed: false });
    const empty = (await call('GET', '/api/portal/auth/config')).text;
    await setLearning({ listed: true, enabled: false });
    const listed = (await call('GET', '/api/portal/auth/config')).text;
    expect(JSON.parse(missing)).toHaveProperty('manifestUrl');
    expect(empty).toBe(missing);
    expect(listed).toBe(missing);
    expect(missing).not.toContain('learning');
  });

  it('every learning route answers 404 learn_disabled, whoever asks; the boot of a listed center says so', async (t) => {
    need(t);
    await setPortal(true);
    await setLearning({ listed: false });
    expect(await call('GET', '/api/learning/probe', { token: staff(world.users.owner) })).toMatchObject({ status: 404, code: 'learn_disabled' });
    expect(await call('GET', '/api/learning/probe', { token: staff(world.users.admin) })).toMatchObject({ status: 404, code: 'learn_disabled' });
    expect(await call('GET', '/api/portal/learn/probe/me', { token: portal() })).toMatchObject({ status: 404, code: 'learn_disabled' });
    expect(await call('GET', '/api/portal/learn/probe/data', { token: portal() })).toMatchObject({ status: 404, code: 'learn_disabled' });
    // a staff token never opens a learner route (the portal's gate first)
    expect((await call('GET', '/api/portal/learn/probe/me', { token: staff(world.users.admin) })).status).toBe(401);
  });
});

describe.skipIf(!world.up)('«التعلّم»: the gates step by step', () => {
  it('available: staff routes exist (with @Can: never the front desk); learner routes still closed; boot.learning', async (t) => {
    need(t);
    await setPortal(true);
    await setLearning({ listed: true });
    expect((await boot()).learning).toEqual({ available: true, video: false, app: false });
    expect((await boot(2)).learning).toBeUndefined();
    expect(await call('GET', '/api/learning/probe', { token: staff(world.users.admin) })).toMatchObject({ status: 200, json: { ok: true, available: true } });
    expect(await call('GET', '/api/learning/probe', { token: staff(world.users.teacher) })).toMatchObject({ status: 200 });
    expect(await call('GET', '/api/learning/probe', { token: staff(world.users.secretary) })).toMatchObject({ status: 403 });
    expect(await call('GET', '/api/learning/probe')).toMatchObject({ status: 401 });
    expect(await call('GET', '/api/learning/probe', { host: 'b', token: staffTokens.signAccess(world.users.admin, 0, 't:2') })).toMatchObject({ status: 404, code: 'learn_disabled' });
    expect(await call('GET', '/api/portal/learn/probe/me', { token: portal() })).toMatchObject({ status: 404, code: 'learn_disabled' });
    await setLearning({ listed: true, video: true });
    expect((await boot()).learning).toEqual({ available: true, video: true, app: false });
  });

  it('`enabled` needs the owner\'s processor addendum (the DB refuses it otherwise)', async (t) => {
    need(t);
    await world.db.execute(sql`update lrn_settings set enabled = false, processor_notice_version = null`);
    await expect(world.db.execute(sql`update lrn_settings set enabled = true`)).rejects.toMatchObject({ cause: { code: '23514' } });
  });

  it('open (enabled + the portal open): the learner routes, after the learning privacy addendum', async (t) => {
    need(t);
    await setPortal(true);
    await setLearning({ listed: true, enabled: true });
    expect((await boot()).learning).toEqual({ available: true, video: false, app: true });
    expect(await call('GET', '/api/portal/learn/probe/me', { token: portal() })).toMatchObject({ status: 200, json: { ok: true, learnerIds: [] } });
    expect(await call('GET', '/api/portal/learn/probe/data', { token: portal() })).toMatchObject({ status: 403, code: 'learn_notice_required' });
    await world.db.execute(sql`update portal_identities set learning_notice_version = ${LEARNING_PRIVACY_NOTICE.version}, learning_notice_at = now() where id = ${world.identityId}`);
    expect(await call('GET', '/api/portal/learn/probe/data', { token: portal() })).toMatchObject({ status: 200 });
    // the portal closed: the portal's own gate answers first
    await setPortal(false);
    expect(await call('GET', '/api/portal/learn/probe/data', { token: portal() })).toMatchObject({ status: 404, code: 'portal_disabled' });
    expect((await boot()).learning).toEqual({ available: true, video: false, app: false });
    await setPortal(true);
    // learning switched off by the center: closed again at once
    await world.db.execute(sql`update lrn_settings set enabled = false`);
    expect(await call('GET', '/api/portal/learn/probe/data', { token: portal() })).toMatchObject({ status: 404, code: 'learn_disabled' });
  });

  it('@PortalPlay without L-V1\'s verifier serves nothing (404 learn_not_found; portal closed → portal_disabled)', async (t) => {
    need(t);
    await setPortal(true);
    expect(await call('GET', '/api/portal/learn/play/abc/master.m3u8?t=x')).toMatchObject({ status: 404, code: 'learn_not_found' });
    await setPortal(false);
    expect(await call('GET', '/api/portal/learn/play/abc/master.m3u8?t=x')).toMatchObject({ status: 404, code: 'portal_disabled' });
  });

  it('the worker gate: no LEARN_WORKER_TOKEN_SHA256 → every call 401 (a bearer or not); the digest check', async (t) => {
    need(t);
    expect(await call('GET', '/api/worker/v1/config', { host: 'platform' })).toMatchObject({ status: 401, code: 'worker_unauthorized' });
    expect(await call('GET', '/api/worker/v1/config', { host: 'platform', token: 'x'.repeat(43) })).toMatchObject({ status: 401, code: 'worker_unauthorized' });
    const token = 'k'.repeat(43);
    const digest = createHash('sha256').update(token).digest('hex');
    expect(workerTokenMatches(token, `${'0'.repeat(64)}, ${digest}`)).toBe(true);
    expect(workerTokenMatches(token, '0'.repeat(64))).toBe(false);
    expect(workerTokenMatches(token, undefined)).toBe(false);
  });

  it('a code identity (D4) on this release follows nobody: 401 portal_no_access (the rollback rule)', async (t) => {
    need(t);
    await setPortal(true);
    const code = ((await world.db.execute(sql`insert into portal_identities (kind, student_id, accepted_notice_version)
      values ('code', ${world.studentId}, ${PORTAL_PRIVACY_NOTICE.version}) returning id`)).rows[0] as { id: number }).id;
    await world.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
      values (${code}, 'lrn-gate-code', 'lrn-fam-code.v0', now() + interval '60 days')`);
    expect(await call('GET', '/api/portal/children', { token: portal(code, 'lrn-fam-code.v0') })).toMatchObject({ status: 401, code: 'portal_no_access' });
    // the checks: a code row has no phone and a student; a phone row a phone and no student; one code per student
    await expect(world.db.execute(sql`insert into portal_identities (kind, student_id, phone_e164) values ('code', ${world.studentId}, '+201000000001')`))
      .rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(world.db.execute(sql`insert into portal_identities (kind) values ('code')`)).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(world.db.execute(sql`insert into portal_identities (kind, student_id) values ('code', ${world.studentId})`)).rejects.toMatchObject({ cause: { code: '23505' } });
    await world.db.execute(sql`delete from portal_identities where id = ${code}`);
  });
});
