/**
 * Phase 7 (docs/PHASE7-PLAN.md §A.1–A.2): the console on its own host — the host / surface classification, the
 * route-kind matrix, the env's CONSOLE_HOST rules and the invariant, the origins, tls-ask, custom domains, the moved
 * paths' redirects, the JWT guard on the marketing host and `revoke-sessions --before`'s argument.
 */
import 'reflect-metadata';
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { CONSOLE_MOVED_PATHS, LEGACY_CONSOLE_PATHS, consoleMovedRedirect } from '@ecms/shared';
import { parseEnv } from '../../src/config/env.js';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard.js';
import { consoleIsolated, consoleOrigin, platformHosts, siteOrigin } from '../../src/core/tenancy/console-host.js';
import { classifyRequest, platformSurface, routeAnswers, type RouteKind, type Surface } from '../../src/core/tenancy/host.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { TlsAskAnswers } from '../../src/platform/tls-ask.controller.js';
import { parseRevokeBefore } from '../../src/platform/revoke-sessions.js';
import { customDomainProblem } from '../../src/platform/validation.js';
import { previewShareUrl } from '../../src/site-preview/preview.service.js';

const P = 'ecms.tadreb.live';
const C = 'admin.ecms.tadreb.live';

describe('classifyRequest: host → {kind, surface}', () => {
  const moved = { platformHost: P, consoleHost: C };
  it('CONSOLE_HOST → platform / console; PLATFORM_HOST → site once moved; centers → tenant; public paths → public', () => {
    expect(classifyRequest('/api/boot', C, moved)).toEqual({ kind: 'platform', surface: 'console' });
    expect(classifyRequest('/api/boot', P, moved)).toEqual({ kind: 'platform', surface: 'site' });
    expect(classifyRequest('/api/boot', 'demo.ecms.tadreb.live', moved)).toEqual({ kind: 'tenant', surface: null });
    expect(classifyRequest('/api/boot', 'school.example.com', moved)).toEqual({ kind: 'tenant', surface: null });
    expect(classifyRequest('/api/boot', null, moved)).toEqual({ kind: 'tenant', surface: null });
    for (const host of [C, P, 'demo.ecms.tadreb.live']) {
      expect(classifyRequest('/api/public/health', host, moved)).toEqual({ kind: 'public', surface: null });
      expect(classifyRequest('/internal/tls-ask', host, moved)).toEqual({ kind: 'public', surface: null });
    }
  });

  it('CONSOLE_HOST unset or the transition flag on: the platform host is `both` (today); the console host a center until set', () => {
    expect(classifyRequest('/api/boot', P, { platformHost: P })).toEqual({ kind: 'platform', surface: 'both' });
    expect(classifyRequest('/api/boot', P, { platformHost: P, consoleHost: null })).toEqual({ kind: 'platform', surface: 'both' });
    expect(classifyRequest('/api/boot', P, { platformHost: P, consoleHost: '' })).toEqual({ kind: 'platform', surface: 'both' });
    expect(classifyRequest('/api/boot', P, { ...moved, consoleAlsoOnPlatform: true })).toEqual({ kind: 'platform', surface: 'both' });
    expect(classifyRequest('/api/boot', C, { ...moved, consoleAlsoOnPlatform: true })).toEqual({ kind: 'platform', surface: 'console' });
    // without CONSOLE_HOST, admin.<base> is any other name: the tenant lookup (and its 404: never a center, reserved)
    expect(classifyRequest('/api/boot', C, { platformHost: P })).toEqual({ kind: 'tenant', surface: null });
    expect(platformSurface({ platformHost: P })).toBe('both');
    expect(platformSurface(moved)).toBe('site');
  });

  it('compares hosts in lowercase', () => {
    expect(classifyRequest('/api/boot', C, { platformHost: 'ECMS.tadreb.live', consoleHost: 'Admin.ECMS.tadreb.live' }).surface).toBe('console');
    expect(classifyRequest('/api/boot', P, { platformHost: 'ECMS.tadreb.live', consoleHost: 'Admin.ECMS.tadreb.live' }).surface).toBe('site');
  });
});

describe('routeAnswers: the route-kind matrix (a mismatch is a plain 404)', () => {
  const where: [string, 'tenant' | 'platform' | 'public', Surface | null][] = [
    ['tenant', 'tenant', null], ['console', 'platform', 'console'], ['site', 'platform', 'site'], ['both', 'platform', 'both'], ['public', 'public', null],
  ];
  // §A.2's table, row by row (and the public paths' column)
  const table: Record<RouteKind, string[]> = {
    tenant: ['tenant'],
    platform: ['console', 'both'],
    site: ['site', 'both'],
    any: ['tenant', 'console', 'both', 'public'],
  };
  it('matches the plan\'s table cell by cell', () => {
    for (const [route, yes] of Object.entries(table) as [RouteKind, string[]][]) {
      for (const [name, kind, surface] of where) {
        expect(routeAnswers(route, false, kind, surface), `${route} on ${name}`).toBe(yes.includes(name));
      }
    }
  });

  it('@SiteSafe opens an @AnyHost route on the site surface, and nothing else anywhere', () => {
    for (const [name, kind, surface] of where) {
      for (const route of ['tenant', 'platform', 'site', 'any'] as const) {
        const extra = route === 'any' && name === 'site';
        expect(routeAnswers(route, true, kind, surface), `${route}+SiteSafe on ${name}`).toBe(table[route].includes(name) || extra);
      }
    }
  });

  it('a platform context without a surface (built by hand, never by the middleware) is `both`; an unknown kind answers nothing', () => {
    expect(routeAnswers('platform', false, 'platform', undefined)).toBe(true);
    expect(routeAnswers('site', false, 'platform', null)).toBe(true);
    expect(routeAnswers('any', false, undefined, undefined)).toBe(false);
    expect(routeAnswers('tenant', false, undefined, undefined)).toBe(false);
  });
});

describe('env: CONSOLE_HOST, CONSOLE_ALSO_ON_PLATFORM', () => {
  const BASE = { JWT_SECRET: 'x'.repeat(40), PLATFORM_HOST: P, TENANT_BASE_DOMAIN: P };
  const issues = (src: Record<string, string>): string[] => {
    try {
      parseEnv({ ...BASE, ...src });
      return [];
    } catch (e) {
      return ((e as { issues?: { path: (string | number)[] }[] }).issues ?? []).map((i) => i.path.join('.'));
    }
  };

  it('both optional: unset = today\'s behaviour', () => {
    const e = parseEnv(BASE);
    expect(e.CONSOLE_HOST).toBeUndefined();
    expect(e.CONSOLE_ALSO_ON_PLATFORM).toBe(false);
    expect(parseEnv({ ...BASE, CONSOLE_HOST: '' }).CONSOLE_HOST).toBeUndefined();
    expect(platformHosts(e)).toEqual({ platformHost: P, consoleHost: null, consoleAlsoOnPlatform: false });
  });

  it('a host name under the base domain whose label is a reserved slug; never the platform host or the base itself', () => {
    expect(parseEnv({ ...BASE, CONSOLE_HOST: C }).CONSOLE_HOST).toBe(C);
    expect(parseEnv({ ...BASE, CONSOLE_HOST: 'Admin.ECMS.tadreb.live' }).CONSOLE_HOST).toBe(C);
    expect(parseEnv({ ...BASE, CONSOLE_HOST: 'console.ecms.tadreb.live' }).CONSOLE_HOST).toBe('console.ecms.tadreb.live');
    expect(issues({ CONSOLE_HOST: P })).toEqual(['CONSOLE_HOST']);
    expect(issues({ CONSOLE_HOST: 'demo.ecms.tadreb.live' })).toEqual(['CONSOLE_HOST']); // a center's possible slug
    expect(issues({ CONSOLE_HOST: 'x.admin.ecms.tadreb.live' })).toEqual(['CONSOLE_HOST']);
    for (const bad of ['https://admin.ecms.tadreb.live', 'admin.ecms.tadreb.live:443', 'admin.ecms.tadreb.live/x', 'admin ecms']) {
      expect(issues({ CONSOLE_HOST: bad }), bad).toContain('CONSOLE_HOST');
    }
    // outside the base domain: no center can ever be there (custom domains refuse it, the console is matched first)
    expect(parseEnv({ ...BASE, CONSOLE_HOST: 'console.example.com' }).CONSOLE_HOST).toBe('console.example.com');
    // the local door
    expect(parseEnv({ JWT_SECRET: 'x'.repeat(40), CONSOLE_HOST: 'admin.ecms.localhost' }).CONSOLE_HOST).toBe('admin.ecms.localhost');
  });

  it('DEV_ALLOW_RESERVED_SLUGS never lists the console host\'s label', () => {
    expect(issues({ CONSOLE_HOST: C, DEV_ALLOW_RESERVED_SLUGS: 'alnour,admin' })).toEqual(['DEV_ALLOW_RESERVED_SLUGS']);
    expect(issues({ CONSOLE_HOST: C, DEV_ALLOW_RESERVED_SLUGS: 'alnour' })).toEqual([]);
  });

  it('the flag parses as a flag, and without CONSOLE_HOST is accepted and changes nothing (unsetting CONSOLE_HOST alone rolls back)', () => {
    expect(parseEnv({ ...BASE, CONSOLE_HOST: C, CONSOLE_ALSO_ON_PLATFORM: 'true' }).CONSOLE_ALSO_ON_PLATFORM).toBe(true);
    expect(issues({ CONSOLE_ALSO_ON_PLATFORM: 'maybe' })).toEqual(['CONSOLE_ALSO_ON_PLATFORM']);
    const e = parseEnv({ ...BASE, CONSOLE_ALSO_ON_PLATFORM: 'true' });
    expect(classifyRequest('/api/boot', P, platformHosts(e)).surface).toBe('both');
  });

  it('THE INVARIANT: browser tags only when the console has its own host AND the platform host no longer serves it', () => {
    expect(consoleIsolated(parseEnv(BASE))).toBe(false);
    expect(consoleIsolated(parseEnv({ ...BASE, CONSOLE_HOST: C }))).toBe(true);
    expect(consoleIsolated(parseEnv({ ...BASE, CONSOLE_HOST: C, CONSOLE_ALSO_ON_PLATFORM: 'true' }))).toBe(false);
    expect(consoleIsolated(parseEnv({ ...BASE, CONSOLE_ALSO_ON_PLATFORM: 'true' }))).toBe(false);
  });

  it('the origins: production https, development with the dev server\'s port; the console\'s null while it has no host', () => {
    const prod = parseEnv({ ...BASE, NODE_ENV: 'production', CONSOLE_HOST: C, ECMS_SECRET_KEY: Buffer.alloc(32, 1).toString('base64') });
    expect(siteOrigin(prod)).toBe('https://ecms.tadreb.live');
    expect(consoleOrigin(prod)).toBe('https://admin.ecms.tadreb.live');
    const dev = parseEnv({ JWT_SECRET: 'x'.repeat(40), CONSOLE_HOST: 'admin.ecms.localhost', DEV_WEB_PORT: '4481' });
    expect(siteOrigin(dev)).toBe('http://ecms.localhost:4481');
    expect(consoleOrigin(dev)).toBe('http://admin.ecms.localhost:4481');
    expect(consoleOrigin(parseEnv(BASE))).toBeNull();
  });
});

describe('the moved paths (@ecms/shared CONSOLE_MOVED_PATHS)', () => {
  const O = 'https://admin.ecms.tadreb.live';
  it('/admin and /admin/* lose their prefix, the legacy paths keep theirs, the query is kept', () => {
    expect(consoleMovedRedirect('/admin', O)).toBe(`${O}/`);
    expect(consoleMovedRedirect('/admin?x=1', O)).toBe(`${O}/?x=1`);
    expect(consoleMovedRedirect('/admin/', O)).toBe(`${O}/`);
    expect(consoleMovedRedirect('/admin/login', O)).toBe(`${O}/login`);
    expect(consoleMovedRedirect('/admin/m/tenant/5?tab=x', O)).toBe(`${O}/m/tenant/5?tab=x`);
    expect(consoleMovedRedirect('/m/tenant?q=1', O)).toBe(`${O}/m/tenant?q=1`);
    expect(consoleMovedRedirect('/login', O)).toBe(`${O}/login`);
    for (const p of ['/', '/administrator', '/adminx', '/signup', '/pricing', '/download', '/subscription', '/api/auth/login']) {
      expect(consoleMovedRedirect(p, O), p).toBeNull();
    }
    expect(CONSOLE_MOVED_PATHS).toEqual(['/admin', '/admin/*', ...LEGACY_CONSOLE_PATHS]);
  });
});

describe('tls-ask and custom domains', () => {
  const opts = { platformHost: P, baseDomain: P, denyTtlMs: 60_000, centerDenyTtlMs: 60_000, maxCached: 100, concurrency: 1, queueMax: 5 };
  it('tls-ask says yes for CONSOLE_HOST without a lookup; without it, admin.<base> is looked up like any center name', async () => {
    let lookups = 0;
    const lookup = async () => { lookups++; return false; };
    expect(await new TlsAskAnswers(lookup, { ...opts, consoleHost: C }).decide(C)).toBe('yes');
    expect(lookups).toBe(0);
    expect(await new TlsAskAnswers(lookup, opts).decide(C)).toBe('no');
    expect(lookups).toBe(1);
    expect(await new TlsAskAnswers(lookup, { ...opts, consoleHost: C }).decide('admin2.ecms.tadreb.live')).toBe('no');
  });

  it('a center can never register the console\'s host as its own domain', () => {
    const o = { baseDomain: P, platformHost: P, allowLocalhost: false };
    expect(customDomainProblem('console.example.com', o)).toBeNull();
    expect(customDomainProblem('console.example.com', { ...o, consoleHost: 'console.example.com' })).toBe('domain_reserved');
    expect(customDomainProblem('Console.Example.com', { ...o, consoleHost: 'console.example.com' })).toBe('domain_reserved'); // any case
    expect(customDomainProblem(C, { ...o, consoleHost: C })).toBe('domain_reserved');
  });
});

describe('JwtAuthGuard on the marketing host after the move', () => {
  const guard = new JwtAuthGuard(new Reflector(), { verifyAccess: async () => { throw new Error('never reached'); } } as never);
  const context = (authorization?: string): ExecutionContext => {
    const handler = function handler() { /* a non-public route */ };
    class Controller {}
    return {
      getType: () => 'http', getHandler: () => handler, getClass: () => Controller,
      switchToHttp: () => ({ getRequest: () => ({ header: (n: string) => (n.toLowerCase() === 'authorization' ? authorization : undefined) }) }),
    } as unknown as ExecutionContext;
  };
  const ctxOf = (surface: Surface | null): ReqCtx => ({ kind: 'platform', surface, tenant: null, db: null, platformDb: null as never, lang: 'ar', host: P });

  it('a platform request on the site surface is 401 whatever it carries — the token is never even read', async () => {
    for (const auth of [undefined, 'Bearer abc.def.ghi']) {
      await expect(als.run(ctxOf('site'), () => guard.canActivate(context(auth)))).rejects.toBeInstanceOf(UnauthorizedException);
    }
    // on the console the token is verified as before (here: the stand-in throws)
    await expect(als.run(ctxOf('console'), () => guard.canActivate(context('Bearer abc.def.ghi')))).rejects.toThrow('never reached');
    await expect(als.run(ctxOf('both'), () => guard.canActivate(context()))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('preview share links (24 h) on the console origin', () => {
  it('absolute on the console origin once it has one; the same-origin path without (as before)', () => {
    expect(previewShareUrl('tok.en-1', 'https://admin.ecms.tadreb.live')).toBe('https://admin.ecms.tadreb.live/__preview/tok.en-1');
    expect(previewShareUrl('a/b', 'http://admin.ecms.localhost:4481')).toBe('http://admin.ecms.localhost:4481/__preview/a%2Fb');
    expect(previewShareUrl('tok', null)).toBe('/__preview/tok');
  });
});

describe('revoke-sessions --before', () => {
  const now = new Date('2026-10-20T10:00:00Z');
  it('takes an ISO 8601 instant with its zone, at most 5 minutes ahead', () => {
    expect(parseRevokeBefore('2026-10-20T09:30:00Z', now)?.toISOString()).toBe('2026-10-20T09:30:00.000Z');
    expect(parseRevokeBefore('2026-10-20T12:30:00+03:00', now)?.toISOString()).toBe('2026-10-20T09:30:00.000Z');
    expect(parseRevokeBefore('2026-10-20T10:04:00Z', now)).not.toBeNull();
    for (const bad of ['2026-10-20T09:30:00', '2026-10-20', 'yesterday', '2026-10-20T10:06:00Z', '2026-13-01T00:00:00Z', '']) {
      expect(parseRevokeBefore(bad, now), bad).toBeNull();
    }
  });
});
