/**
 * DEV_ALLOW_RESERVED_SLUGS (docs/PHASE7-PLAN.md §0.1): the showcase provisions «مركز النور التعليمي» as `alnour`, a
 * reserved slug. The allowance is honoured ONLY under NODE_ENV=development, only by the console's provisioning
 * (CreateTenantSchema), and the env refuses the key in production.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../src/config/env.js';
import { CreateTenantSchema, devAllowedReservedSlugs, slugProblem } from '../../src/platform/validation.js';

const BASE = { JWT_SECRET: 'x'.repeat(40) };
const body = { slug: 'alnour', nameAr: 'مركز النور التعليمي', ownerName: 'أحمد', ownerPhone: '01000000001' };
const issues = (src: Record<string, string>): string[] => {
  try {
    parseEnv({ ...BASE, ...src });
    return [];
  } catch (e) {
    return ((e as { issues?: { path: (string | number)[] }[] }).issues ?? []).map((i) => i.path.join('.'));
  }
};

afterEach(() => vi.unstubAllEnvs());

describe('DEV_ALLOW_RESERVED_SLUGS', () => {
  it('is a comma list of slugs, optional, and refused in production', () => {
    expect(parseEnv(BASE).DEV_ALLOW_RESERVED_SLUGS).toBeUndefined();
    expect(parseEnv({ ...BASE, DEV_ALLOW_RESERVED_SLUGS: '' }).DEV_ALLOW_RESERVED_SLUGS).toBeUndefined();
    expect(parseEnv({ ...BASE, DEV_ALLOW_RESERVED_SLUGS: 'alnour, demo-admin' }).DEV_ALLOW_RESERVED_SLUGS).toBe('alnour, demo-admin');
    expect(issues({ DEV_ALLOW_RESERVED_SLUGS: 'Al Nour' })).toEqual(['DEV_ALLOW_RESERVED_SLUGS']);
    expect(issues({ DEV_ALLOW_RESERVED_SLUGS: 'alnour,x' })).toEqual(['DEV_ALLOW_RESERVED_SLUGS']);
    expect(issues({ NODE_ENV: 'production', DEV_ALLOW_RESERVED_SLUGS: 'alnour' })).toEqual(['DEV_ALLOW_RESERVED_SLUGS']);
    expect(issues({ NODE_ENV: 'production' })).toEqual([]);
  });

  it('is honoured only under NODE_ENV=development', () => {
    const list = 'alnour, demo-admin,';
    expect(devAllowedReservedSlugs({ NODE_ENV: 'development', DEV_ALLOW_RESERVED_SLUGS: list })).toEqual(['alnour', 'demo-admin']);
    expect(devAllowedReservedSlugs({ NODE_ENV: 'test', DEV_ALLOW_RESERVED_SLUGS: list })).toEqual([]);
    expect(devAllowedReservedSlugs({ NODE_ENV: 'production', DEV_ALLOW_RESERVED_SLUGS: list })).toEqual([]);
    expect(devAllowedReservedSlugs({ NODE_ENV: 'development', DEV_ALLOW_RESERVED_SLUGS: undefined })).toEqual([]);
  });

  it('lifts only the reserved-word rule, never the shape rules', () => {
    expect(slugProblem('alnour')).toBe('slug_reserved');
    expect(slugProblem('alnour', ['alnour'])).toBeNull();
    expect(slugProblem('admin', ['alnour'])).toBe('slug_reserved');
    expect(slugProblem('al--nour', ['al--nour'])).toBe('slug_invalid');
    expect(slugProblem('Alnour', ['Alnour'])).toBe('slug_invalid');
  });

  it('the console provisioning refuses alnour under test (whatever the key says)', () => {
    vi.stubEnv('DEV_ALLOW_RESERVED_SLUGS', 'alnour');
    expect(process.env['NODE_ENV']).toBe('test');
    expect(CreateTenantSchema.safeParse(body).success).toBe(false);
  });

  it('the console provisioning takes alnour under development with the key, and nothing else reserved', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(40));
    vi.stubEnv('DEV_ALLOW_RESERVED_SLUGS', 'alnour');
    expect(CreateTenantSchema.parse(body).slug).toBe('alnour');
    expect(CreateTenantSchema.parse({ ...body, slug: ' AlNour ' }).slug).toBe('alnour');
    const admin = CreateTenantSchema.safeParse({ ...body, slug: 'admin' });
    expect(admin.success).toBe(false);
    expect(admin.error?.issues[0]?.message).toBe('slug_reserved');
  });
});
