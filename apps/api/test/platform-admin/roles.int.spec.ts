/**
 * Platform roles «فريق المنصة» over HTTP (docs/SAAS-DESIGN.md §5.6; throw-away platform DB, skipped without the local
 * Postgres): the role → permissions mapping of PlatformAccounts (auth/me, cached principal), the @Can matrix of every
 * console route (/api/platform/*), and the staff guard's audience check (a signup or handoff token never opens the
 * console). The engine's platform models are checked by registry/scope.ts: see ENGINE_CHECKS_PLATFORM_PERMS.
 */
import { startConsole, type ConsoleHarness } from './console-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLATFORM_ROLES, PLATFORM_ROLE_PERMS, SIGNUP_TOKEN_AUDIENCE, handoffAudience, hasPerm, type PlatformRole, type SessionUser } from '@ecms/shared';
import { PlatformAccounts } from '../../src/auth/accounts.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, saasPlans, tenants } from '../../src/db/platform.schema.js';
import { desc, eq } from 'drizzle-orm';

/**
 * Flip to true once registry/scope.ts checks `<model>:<action>` for platform staff on the platform host (the diff in
 * A3's report). Until then the engine only requires a platform admin, and the sentinel below keeps that visible: it
 * fails as soon as the check exists, so the flag cannot be forgotten.
 */
const ENGINE_CHECKS_PLATFORM_PERMS = true;

const h: ConsoleHarness | null = await startConsole();
const ALL = PLATFORM_ROLES;

type Expect = 'ok' | 'forbidden';
interface Case {
  name: string;
  method: string;
  path: string | (() => string);
  body?: unknown;
  allowed: readonly PlatformRole[];
}

let tenantId = 0;
let planId = 0;

/** Each console route with the roles that may call it (everyone else gets 403 forbidden). */
const CASES: Case[] = [
  { name: 'dashboard', method: 'GET', path: '/api/platform/dashboard', allowed: ALL },
  { name: 'badges', method: 'GET', path: '/api/platform/badges', allowed: ALL },
  { name: 'staff create (empty body → 422 when allowed)', method: 'POST', path: '/api/platform/staff', body: {}, allowed: ['owner'] },
  { name: 'staff reset password (unknown id → 404 when allowed)', method: 'POST', path: '/api/platform/staff/999999/reset-password', allowed: ['owner'] },
  { name: 'settings read', method: 'GET', path: '/api/platform/settings/signup', allowed: ['owner'] },
  { name: 'settings write (stale version → 409 when allowed)', method: 'PUT', path: '/api/platform/settings/enforcement', body: { value: 'off', version: 999 }, allowed: ['owner'] },
  { name: 'secrets status', method: 'GET', path: '/api/platform/secrets', allowed: ['owner'] },
  { name: 'secret write (bad body → 422 when allowed)', method: 'PUT', path: '/api/platform/secrets/ga4.api_secret', body: {}, allowed: ['owner'] },
  { name: 'ops alert ack (unknown id → 404 when allowed)', method: 'POST', path: '/api/platform/ops-alerts/999999/ack', allowed: ['owner', 'accounting'] },
  { name: 'health «الحالة»', method: 'GET', path: '/api/platform/health', allowed: ['owner', 'support', 'accounting'] },
  { name: 'centers list', method: 'GET', path: '/api/platform/tenants', allowed: ['owner', 'sales', 'support', 'accounting'] },
  { name: 'center status', method: 'GET', path: () => `/api/platform/tenants/${tenantId}/status`, allowed: ['owner', 'sales', 'support', 'accounting'] },
  { name: 'center create (empty body → 422 when allowed)', method: 'POST', path: '/api/platform/tenants', body: {}, allowed: ['owner', 'support'] },
  { name: 'center suspend (unknown id → 404 when allowed)', method: 'POST', path: '/api/platform/tenants/999999/suspend', allowed: ['owner', 'support'] },
  { name: 'center migrate (unknown id → 404 when allowed)', method: 'POST', path: '/api/platform/tenants/999999/migrate', allowed: ['owner', 'support'] },
  { name: 'center domains', method: 'GET', path: () => `/api/platform/tenants/${tenantId}/domains`, allowed: ['owner', 'sales', 'support', 'accounting'] },
  { name: 'add a domain (bad body → 422 when allowed)', method: 'POST', path: () => `/api/platform/tenants/${tenantId}/domains`, body: {}, allowed: ['owner', 'support'] },
  { name: 'verify a domain (unknown id → 404 when allowed)', method: 'POST', path: '/api/platform/domains/999999/verify', allowed: ['owner', 'support'] },
  { name: 'remove a domain (unknown id → 404 when allowed)', method: 'DELETE', path: '/api/platform/domains/999999', allowed: ['owner', 'support'] },
];

describe.skipIf(!h)('platform roles (integration)', () => {
  beforeAll(async () => {
    const [t] = await platformDb().insert(tenants).values({ slug: `a3roles${Date.now().toString(36)}`, nameAr: 'مركز الأدوار', dbName: `ecms_t_a3roles_${Date.now().toString(36)}`, status: 'active' }).returning();
    tenantId = t!.id;
    const [p] = await platformDb().select({ id: saasPlans.id }).from(saasPlans).where(eq(saasPlans.code, 'standard'));
    planId = p!.id;
  });

  afterAll(async () => {
    await h?.close();
  }, 60_000);

  it('maps each role to its permissions (auth/me); only the owner is isOwner / holds *', async () => {
    for (const role of ALL) {
      const me = await h!.call<SessionUser>('GET', '/api/auth/me', { token: h!.staff[role].token });
      expect(me.status, role).toBe(200);
      expect(me.body.kind).toBe('platform');
      expect(me.body.isOwner, role).toBe(role === 'owner');
      expect(me.body.roles).toEqual([role]);
      expect([...me.body.perms].sort(), role).toEqual([...PLATFORM_ROLE_PERMS[role]].sort());
    }
  });

  it('the principal of an inactive admin is refused; an unknown stored role would hold nothing', async () => {
    const accounts = new PlatformAccounts(platformDb());
    const sales = await accounts.loadAuthUser(h!.staff.sales.id);
    expect(sales?.isOwner).toBe(false);
    expect(hasPerm(sales!.perms, 'lead:update')).toBe(true);
    expect(hasPerm(sales!.perms, 'saas-plan:update')).toBe(false); // sales cannot edit plans
    const support = await accounts.loadAuthUser(h!.staff.support.id);
    expect(hasPerm(support!.perms, 'subscription:extend_trial')).toBe(true);
    expect(hasPerm(support!.perms, 'subscription:override')).toBe(false); // support cannot override
    const content = await accounts.loadAuthUser(h!.staff.content.id);
    expect(hasPerm(content!.perms, 'secrets:manage')).toBe(false); // content cannot see secrets
    expect(hasPerm(content!.perms, 'cms:publish')).toBe(true);
    const gone = await h!.addStaff('sales', 'inactive');
    await platformDb().update(platformAdmins).set({ active: false }).where(eq(platformAdmins.id, gone.id));
    expect(await accounts.loadAuthUser(gone.id)).toBeNull();
    expect((await h!.call('GET', '/api/platform/dashboard', { token: gone.token })).status).toBe(401);
  });

  for (const c of CASES) {
    it(`@Can matrix: ${c.name}`, async () => {
      const path = typeof c.path === 'function' ? c.path() : c.path;
      const got: Record<string, number> = {};
      for (const role of ALL) {
        const r = await h!.call<{ code?: string }>(c.method, path, { token: h!.staff[role].token, body: c.body });
        got[role] = r.status;
        const expected: Expect = c.allowed.includes(role) ? 'ok' : 'forbidden';
        if (expected === 'forbidden') {
          expect(r.status, `${role} ${c.method} ${path}`).toBe(403);
          expect(r.body.code).toBe('forbidden');
        } else {
          expect([401, 403], `${role} ${c.method} ${path} → ${r.status} ${r.raw}`).not.toContain(r.status);
          expect(r.status, `${role} ${c.method} ${path} → ${r.raw}`).toBeLessThan(500);
        }
      }
    });
  }

  it('no token → 401; a center host never serves the console (404)', async () => {
    expect((await h!.call('GET', '/api/platform/dashboard')).status).toBe(401);
    const center = await h!.call('GET', '/api/platform/dashboard', { token: h!.staff.owner.token, host: 'nowhere-a3.ecms.localhost' });
    expect([404, 503]).toContain(center.status);
  });

  it('staff guards reject the signup and handoff:t:<id> audiences', async () => {
    for (const aud of [SIGNUP_TOKEN_AUDIENCE, handoffAudience(tenantId), `t:${tenantId}`]) {
      const token = await h!.tokenFor(h!.staff.owner.id, aud);
      const r = await h!.call<{ code: string }>('GET', '/api/platform/dashboard', { token });
      expect(r.status, aud).toBe(401);
      expect(r.body.code).toBe('token_invalid');
    }
  });

  it.skipIf(ENGINE_CHECKS_PLATFORM_PERMS)('sentinel: the engine does not check platform roles yet (flip ENGINE_CHECKS_PLATFORM_PERMS with the scope.ts diff)', async () => {
    const r = await h!.call('POST', '/api/m/platform-audit/search', { token: h!.staff.content.token, body: {} });
    expect(r.status).toBe(200);
  });

  describe.skipIf(!ENGINE_CHECKS_PLATFORM_PERMS)('engine role matrix (/api/m on the platform host)', () => {
    const search = (model: string) => ({ method: 'POST', path: `/api/m/${model}/search`, body: {} });
    /** each call with the permission it needs: the roles holding it (PLATFORM_ROLE_PERMS) get through, the others 403 */
    const engineCases: { perm: string; req: () => { method: string; path: string; body?: unknown } }[] = [
      { perm: 'lead:read', req: () => search('lead') },
      { perm: 'saas-plan:read', req: () => search('saas-plan') },
      { perm: 'saas-plan:update', req: () => ({ method: 'PATCH', path: `/api/m/saas-plan/${planId}`, body: { sort: 5 } }) },
      { perm: 'saas-subscription:read', req: () => search('saas-subscription') },
      { perm: 'tenant:update', req: () => ({ method: 'PATCH', path: `/api/m/tenant/${tenantId}`, body: { nameAr: 'مركز الأدوار' } }) },
      { perm: 'cms-post:read', req: () => search('cms-post') },
      { perm: 'platform-audit:read', req: () => search('platform-audit') },
      { perm: 'ops-alert:read', req: () => search('ops-alert') },
      { perm: 'platform-admin:read', req: () => ({ method: 'POST', path: '/api/m/platform-admin/name_search', body: { q: '' } }) },
      { perm: 'signup:read', req: () => search('signup') },
      { perm: 'tenant:export', req: () => ({ method: 'POST', path: '/api/m/tenant/export', body: { fields: ['slug'], format: 'csv', lang: 'ar' } }) },
    ];
    for (const c of engineCases) {
      it(`engine: ${c.perm}`, async () => {
        for (const role of ALL) {
          const { method, path, body } = c.req();
          const r = await h!.call(method, path, { token: h!.staff[role].token, body });
          if (hasPerm(PLATFORM_ROLE_PERMS[role], c.perm)) expect(r.status, `${role} ${method} ${path} → ${r.raw}`).toBeLessThan(300);
          else expect(r.status, `${role} ${method} ${path}`).toBe(403);
        }
      });
    }

    it('engine: the §5.6 rules named in the plan (sales cannot edit plans, content cannot read subscriptions or the audit)', async () => {
      const patchPlan = (role: PlatformRole) => h!.call('PATCH', `/api/m/saas-plan/${planId}`, { token: h!.staff[role].token, body: { sort: 7 } });
      expect((await patchPlan('sales')).status).toBe(403);
      expect((await patchPlan('support')).status).toBe(403);
      expect((await patchPlan('accounting')).status).toBe(200);
      const read = (role: PlatformRole, model: string) => h!.call('POST', `/api/m/${model}/search`, { token: h!.staff[role].token, body: {} });
      expect((await read('content', 'saas-subscription')).status).toBe(403);
      expect((await read('content', 'platform-audit')).status).toBe(403);
      expect((await read('sales', 'cms-post')).status).toBe(403);
      expect((await read('content', 'cms-post')).status).toBe(200);
    });

    it('engine: platform writes are audited in platform_audit as <model>.<action> (registry/write/audit.ts diff)', async () => {
      const owner = h!.staff.owner;
      expect((await h!.call('PATCH', `/api/m/saas-plan/${planId}`, { token: owner.token, body: { sort: 9 } })).status).toBe(200);
      const [plan] = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'saas-plan.update')).orderBy(desc(platformAudit.id)).limit(1);
      expect(plan).toMatchObject({ adminId: owner.id, tenantId: null, details: { model: 'saas-plan', recordId: planId, changes: { sort: [expect.any(Number), 9] } } });
      expect((await h!.call('PATCH', `/api/m/tenant/${tenantId}`, { token: owner.token, body: { nameEn: 'Roles center' } })).status).toBe(200);
      const [center] = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'tenant.update')).orderBy(desc(platformAudit.id)).limit(1);
      expect(center).toMatchObject({ adminId: owner.id, tenantId, details: { changes: { nameEn: [null, 'Roles center'] } } });
    });
  });
});
