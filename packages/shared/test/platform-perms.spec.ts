/** Platform staff roles → permissions (docs/SAAS-DESIGN.md §5.6). */
import { describe, expect, it } from 'vitest';
import { hasPerm } from '../src/perms.js';
import { PLATFORM_ROLES, PLATFORM_ROLE_PERMS, PLATFORM_SPECIAL_PERMS, isPlatformRole, platformPermsFor } from '../src/platform-perms.js';
import { PLATFORM_MODELS } from '../src/registry/index.js';

/** Phase 2 models, already granted to accounting. */
const FUTURE_MODELS = ['saas-invoice', 'saas-payment'];

describe('platform roles', () => {
  it('owner has everything; an unknown role nothing', () => {
    expect(platformPermsFor('owner')).toEqual(['*']);
    expect(platformPermsFor('intern')).toEqual([]);
    expect(platformPermsFor(null)).toEqual([]);
    expect(isPlatformRole('sales')).toBe(true);
    expect(isPlatformRole('admin')).toBe(false);
  });

  it('every permission names a platform model action or a special permission', () => {
    for (const role of PLATFORM_ROLES) {
      for (const p of PLATFORM_ROLE_PERMS[role]) {
        if (p === '*') continue;
        const [model] = p.split(':');
        const known = p in PLATFORM_SPECIAL_PERMS || model! in PLATFORM_MODELS || FUTURE_MODELS.includes(model!);
        expect(known, `${role}: ${p}`).toBe(true);
      }
    }
  });

  it('follows the §5.6 table', () => {
    const can = (role: string, p: string) => hasPerm(platformPermsFor(role), p);
    // sales: leads, signups, tenant read, subscription and plan read
    expect(can('sales', 'lead:update')).toBe(true);
    expect(can('sales', 'signup:approve')).toBe(true);
    expect(can('sales', 'tenant:read')).toBe(true);
    expect(can('sales', 'tenant:update')).toBe(false);
    expect(can('sales', 'saas-plan:update')).toBe(false);
    expect(can('sales', 'cms:publish')).toBe(false);
    // support: tenant read/update, domains, provisioning, subscription read, extend trial
    expect(can('support', 'tenant:update')).toBe(true);
    expect(can('support', 'tenant-domain:update')).toBe(true);
    expect(can('support', 'tenant:provision')).toBe(true);
    expect(can('support', 'subscription:extend_trial')).toBe(true);
    expect(can('support', 'subscription:override')).toBe(false);
    // accounting: subscriptions, invoices, plans, overrides
    expect(can('accounting', 'saas-plan-price:create')).toBe(true);
    expect(can('accounting', 'subscription:override')).toBe(true);
    expect(can('accounting', 'saas-invoice:read')).toBe(true);
    expect(can('accounting', 'lead:read')).toBe(false);
    // content: CMS, media, lead read
    expect(can('content', 'cms:publish')).toBe(true);
    expect(can('content', 'media:manage')).toBe(true);
    expect(can('content', 'lead:read')).toBe(true);
    expect(can('content', 'lead:update')).toBe(false);
    // owner-only
    for (const role of PLATFORM_ROLES.filter((r) => r !== 'owner')) {
      for (const p of ['settings:platform', 'secrets:manage', 'staff:manage', 'platform-admin:create']) expect(can(role, p), `${role} ${p}`).toBe(false);
    }
  });
});
