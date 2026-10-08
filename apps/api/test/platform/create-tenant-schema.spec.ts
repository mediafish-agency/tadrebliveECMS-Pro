/** POST /api/platform/tenants body: the legacy `plan` is accepted and ignored; the SaaS plan comes as subscription.planCode. */
import { describe, expect, it } from 'vitest';
import { CreateTenantSchema } from '../../src/platform/validation.js';

const body = { slug: 'al-nour', nameAr: 'مركز النور', ownerName: 'أحمد', ownerPhone: '01012345678' };

describe('CreateTenantSchema', () => {
  it('accepts and drops the legacy plan (any old value)', () => {
    for (const plan of ['trial', 'basic', 'pro', 'gold', undefined]) {
      const r = CreateTenantSchema.safeParse({ ...body, plan });
      expect(r.success, String(plan)).toBe(true);
      expect(r.data?.plan).toBeUndefined();
    }
  });

  it('takes an optional subscription plan code', () => {
    expect(CreateTenantSchema.parse({ ...body, subscription: { planCode: 'founding' } }).subscription).toEqual({ planCode: 'founding' });
    expect(CreateTenantSchema.parse(body).subscription).toBeUndefined();
    expect(CreateTenantSchema.safeParse({ ...body, subscription: { planCode: 'Gold Plan' } }).success).toBe(false);
    expect(CreateTenantSchema.safeParse({ ...body, subscription: {} }).success).toBe(false);
  });

  it('refuses the new reserved slugs', () => {
    for (const slug of ['pricing', 'signup', 'portal', 'subscription']) {
      expect(CreateTenantSchema.safeParse({ ...body, slug }).success, slug).toBe(false);
    }
    expect(CreateTenantSchema.safeParse({ ...body, slug: 'demo' }).success).toBe(true); // a live center
  });
});
