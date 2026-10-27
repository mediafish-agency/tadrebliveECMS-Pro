import { describe, expect, it } from 'vitest';
import { classifyRequest, isLoopback, isPublicPath, langFromHeader, normalizeHost, primaryDomainFor } from '../../src/core/tenancy/host.js';
import { gateTenant } from '../../src/core/tenancy/tenant-gate.js';
import { customDomainProblem, slugProblem, tenantDbName } from '../../src/platform/validation.js';
import { cnameMatches } from '../../src/platform/dns-check.js';

describe('normalizeHost', () => {
  it('lowercases, strips port and trailing dots', () => {
    expect(normalizeHost('Demo.ECMS.Tadreb.Live')).toBe('demo.ecms.tadreb.live');
    expect(normalizeHost('demo.ecms.localhost:4300')).toBe('demo.ecms.localhost');
    expect(normalizeHost('ecms.tadreb.live.')).toBe('ecms.tadreb.live');
    expect(normalizeHost('  center.example.com  ')).toBe('center.example.com');
  });
  it('rejects junk', () => {
    for (const bad of ['', null, undefined, '[::1]:3000', 'a b.com', 'evil.com:abc', 'x..y.com', '.lead.com', '-a.com', 'ü.com', 'a'.repeat(254)]) {
      expect(normalizeHost(bad as string), String(bad)).toBeNull();
    }
  });
});

describe('route kind classification', () => {
  const P = { platformHost: 'ecms.tadreb.live' };
  const kindOf = (path: string, host: string | null) => classifyRequest(path, host, P).kind;
  it('public paths skip resolution', () => {
    expect(isPublicPath('/api/public/health')).toBe(true);
    expect(isPublicPath('/api/public/health/')).toBe(true);
    expect(isPublicPath('/internal/tls-ask')).toBe(true);
    expect(isPublicPath('/api/public/healthz')).toBe(false);
    // the public sites' beacons (analytics relay, Core Web Vitals) never resolve a center
    expect(isPublicPath('/api/public/collect')).toBe(true);
    expect(isPublicPath('/api/public/rum/')).toBe(true);
    expect(isPublicPath('/api/public/rumx')).toBe(false);
    expect(isPublicPath('/api/public/leads')).toBe(false); // leads are platform-host requests
    expect(kindOf('/api/public/rum', 'demo.ecms.tadreb.live')).toBe('public');
    expect(isPublicPath('/internalx')).toBe(false);
    expect(kindOf('/internal/tls-ask', '127.0.0.1')).toBe('public');
    expect(kindOf('/api/public/health', 'demo.ecms.tadreb.live')).toBe('public');
    // Phase 2: Odoo's signed billing doorbell, on whatever host the Odoo client's Callback URL names
    expect(isPublicPath('/api/public/billing/odoo-events')).toBe(true);
    expect(kindOf('/api/public/billing/odoo-events', '127.0.0.1')).toBe('public');
    expect(kindOf('/api/public/billing/odoo-events', 'demo.ecms.tadreb.live')).toBe('public');
    expect(isPublicPath('/api/public/billing')).toBe(false);
    expect(isPublicPath('/api/public/billing/odoo-events/x')).toBe(false);
  });
  it('platform host vs center hosts', () => {
    expect(kindOf('/api/boot', 'ecms.tadreb.live')).toBe('platform');
    expect(kindOf('/api/boot', 'demo.ecms.tadreb.live')).toBe('tenant');
    expect(kindOf('/api/boot', 'center.example.com')).toBe('tenant');
    expect(kindOf('/api/boot', null)).toBe('tenant');
  });
  it('language and loopback', () => {
    expect(langFromHeader('en')).toBe('en');
    expect(langFromHeader('en-US,en;q=0.9')).toBe('en');
    expect(langFromHeader('ar-EG,en;q=0.8')).toBe('ar');
    expect(langFromHeader(undefined)).toBe('ar');
    expect(langFromHeader('fr')).toBe('ar');
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('10.0.0.5')).toBe(false);
    expect(primaryDomainFor('demo', 'ECMS.tadreb.live')).toBe('demo.ecms.tadreb.live');
  });
});

describe('tenant gate', () => {
  const latest = 100;
  it('maps statuses to HTTP rejections', () => {
    expect(gateTenant({ status: 'active', schemaVersion: 100 }, latest)).toBeNull();
    expect(gateTenant({ status: 'active', schemaVersion: 99 }, latest)).toMatchObject({ status: 503, code: 'tenant_upgrading' });
    expect(gateTenant({ status: 'provisioning', schemaVersion: 0 }, latest)).toMatchObject({ status: 503, code: 'tenant_provisioning' });
    expect(gateTenant({ status: 'suspended', schemaVersion: 100 }, latest)).toMatchObject({ status: 423, code: 'tenant_suspended' });
    expect(gateTenant({ status: 'failed', schemaVersion: 0 }, latest)).toMatchObject({ status: 404, code: 'tenant_not_found' });
    expect(gateTenant({ status: 'archived', schemaVersion: 100 }, latest)).toMatchObject({ status: 404 });
    // a wipe job (center-wipe.ts): 503 while it runs; after a failure once something was destroyed, its own code
    expect(gateTenant({ status: 'resetting', schemaVersion: 100, migrationError: null }, latest)).toMatchObject({ status: 503, code: 'tenant_resetting' });
    expect(gateTenant({ status: 'resetting', schemaVersion: 0, migrationError: 'reset_failed' }, latest)).toMatchObject({ status: 503, code: 'tenant_reset_failed' });
    expect(gateTenant(null, latest)).toMatchObject({ status: 404, code: 'tenant_not_found' });
  });
});

describe('slugs, database names, custom domains', () => {
  it('validates slugs', () => {
    expect(slugProblem('demo')).toBeNull();
    expect(slugProblem('al-nour-2')).toBeNull();
    expect(slugProblem('admin')).toBe('slug_reserved');
    expect(slugProblem('ab')).toBe('slug_invalid');
    expect(slugProblem('2center')).toBe('slug_invalid');
    expect(slugProblem('Center')).toBe('slug_invalid');
    expect(slugProblem('nour-')).toBe('slug_invalid');
    expect(slugProblem('a--b')).toBe('slug_invalid');
  });
  it('derives database names', () => {
    expect(tenantDbName('al-nour', 'ecms_t_')).toBe('ecms_t_al_nour');
    expect(() => tenantDbName('x"; drop', 'ecms_t_')).toThrow();
  });
  it('accepts only foreign, well-formed custom domains', () => {
    const o = { baseDomain: 'ecms.tadreb.live', platformHost: 'ecms.tadreb.live', allowLocalhost: false };
    expect(customDomainProblem('center.example.com', o)).toBeNull();
    expect(customDomainProblem('nour-center.com.eg', o)).toBeNull();
    expect(customDomainProblem('ecms.tadreb.live', o)).toBe('domain_reserved');
    expect(customDomainProblem('demo.ecms.tadreb.live', o)).toBe('domain_reserved');
    expect(customDomainProblem('localhost', o)).toBe('domain_invalid');
    expect(customDomainProblem('a.localhost', o)).toBe('domain_invalid');
    expect(customDomainProblem('a.localhost', { ...o, allowLocalhost: true })).toBeNull();
    expect(customDomainProblem('-bad.com', o)).toBe('domain_invalid');
    expect(customDomainProblem('no_underscore.com', o)).toBe('domain_invalid');
    expect(customDomainProblem('1.2.3.4', o)).toBe('domain_invalid');
  });
  it('matches CNAME targets', () => {
    const t = { baseDomain: 'ecms.tadreb.live', platformHost: 'ecms.tadreb.live' };
    expect(cnameMatches('ecms.tadreb.live.', t)).toBe(true);
    expect(cnameMatches('demo.ecms.tadreb.live', t)).toBe(true);
    expect(cnameMatches('evilecms.tadreb.live', t)).toBe(false);
    expect(cnameMatches('example.com', t)).toBe(false);
  });
});
