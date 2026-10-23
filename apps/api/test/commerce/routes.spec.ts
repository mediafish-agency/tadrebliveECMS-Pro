/**
 * The commerce routes' guards as declared (no DB): host kind (@PlatformApi / @AnyHost / the default center host),
 * @Public, and the @Can permission of every console route (CONTRACTS p1-0b Stage 2: A1 decorates its own controllers;
 * A3's route inventory lists them). Plus the roles that hold those permissions (platform-perms.ts, §4.6: overrides are
 * for accounting and the owner).
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { PLATFORM_ROLES, platformPermsFor } from '@ecms/shared';
import { IS_PUBLIC, PERMISSION, ROUTE_KIND } from '../../src/auth/decorators.js';
import { PublicIntakeController } from '../../src/commerce/analytics/intake.controller.js';
import { HandoffController } from '../../src/commerce/handoff/handoff.js';
import { PublicLeadsController } from '../../src/commerce/leads/leads.controller.js';
import { OdooIntegrationController } from '../../src/commerce/odoo/odoo.controller.js';
import { PublicPlansController } from '../../src/commerce/plans/plans.controller.js';
import { FindCenterController } from '../../src/commerce/signup/find-center.js';
import { FormTokenController, SignupController } from '../../src/commerce/signup/signup.controller.js';
import { SignupsAdminController } from '../../src/commerce/signup/signups-admin.controller.js';
import { CenterSubscriptionController, PlatformSubscriptionsController } from '../../src/commerce/subscriptions/subscriptions.controller.js';

type Ctor = { prototype: object; name: string };

function meta(c: Ctor, method: string) {
  const h = (c.prototype as Record<string, unknown>)[method] as object;
  const get = <T>(key: string): T | undefined => (Reflect.getMetadata(key, h) as T | undefined) ?? (Reflect.getMetadata(key, c) as T | undefined);
  return { kind: get<string>(ROUTE_KIND) ?? 'tenant', isPublic: get<boolean>(IS_PUBLIC) === true, perm: get<string>(PERMISSION) ?? null };
}

const methods = (c: Ctor) => Object.getOwnPropertyNames(c.prototype).filter((m) => m !== 'constructor' && Reflect.getMetadata('path', (c.prototype as Record<string, object>)[m]!) !== undefined);

describe('commerce route guards', () => {
  it('console routes: platform host, signed in, one permission each', () => {
    const expected: [Ctor, string, string][] = [
      [PlatformSubscriptionsController, 'detail', 'saas-subscription:read'],
      [PlatformSubscriptionsController, 'extendTrial', 'subscription:extend_trial'],
      ...(['exempt', 'setFounding', 'setPlan', 'forceState', 'note', 'learningGrace'] as const).map((m): [Ctor, string, string] => [PlatformSubscriptionsController, m, 'subscription:override']),
      [SignupsAdminController, 'approve', 'signup:approve'],
      [SignupsAdminController, 'reject', 'signup:approve'],
      [OdooIntegrationController, 'ping', 'integrations:test'],
      [OdooIntegrationController, 'testOtp', 'integrations:test'],
    ];
    for (const [c, m, perm] of expected) expect(meta(c, m), `${c.name}.${m}`).toEqual({ kind: 'platform', isPublic: false, perm });
    // nothing undeclared on those controllers
    for (const c of [PlatformSubscriptionsController, SignupsAdminController, OdooIntegrationController]) {
      expect(methods(c).sort(), c.name).toEqual(expected.filter(([x]) => x === c).map(([, m]) => m).sort());
    }
  });

  it('public routes: the marketing host for signup, find-center, leads and plans; any host for collect, rum and the form token', () => {
    // Phase 7 (§A.2): @SiteApi() — the marketing host (the platform host), never the console's own host
    for (const c of [SignupController, FindCenterController, PublicLeadsController, PublicPlansController]) {
      for (const m of methods(c)) expect(meta(c, m), `${c.name}.${m}`).toEqual({ kind: 'site', isPublic: true, perm: null });
    }
    for (const c of [PublicIntakeController, FormTokenController]) {
      for (const m of methods(c)) expect(meta(c, m), `${c.name}.${m}`).toEqual({ kind: 'any', isPublic: true, perm: null });
    }
  });

  it('center-host routes: the subscription (signed in, the owner check is in the handler) and the handoff (public)', () => {
    expect(meta(CenterSubscriptionController, 'view')).toEqual({ kind: 'tenant', isPublic: false, perm: null });
    expect(meta(HandoffController, 'redeem')).toEqual({ kind: 'tenant', isPublic: true, perm: null });
  });

  it('the roles: overrides for accounting and the owner; trial extensions also for support; signups for sales', () => {
    const holds = (role: string, perm: string) => platformPermsFor(role).some((p) => p === '*' || p === perm || p === `${perm.split(':')[0]}:*`);
    const who = (perm: string) => PLATFORM_ROLES.filter((r) => holds(r, perm));
    expect(who('subscription:override')).toEqual(['owner', 'accounting']);
    expect(who('subscription:extend_trial')).toEqual(['owner', 'support', 'accounting']);
    expect(who('signup:approve')).toEqual(['owner', 'sales']);
    expect(who('integrations:test')).toEqual(['owner', 'accounting']);
  });
});
