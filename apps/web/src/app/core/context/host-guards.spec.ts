import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import type { ActivatedRouteSnapshot, Route, RouterStateSnapshot, UrlSegment } from '@angular/router';
import type { AccessMode, BootSurface } from '@ecms/shared';
import { routes } from '../../app.routes';
import { authGuard, guestGuard } from '../auth/auth.guard';
import { AppContext } from './app-context';
import { billingOnlyAccess, centerHostOnly, consoleOnly, platformHostOnly, signupHostGuard } from './host-guards';

/** Runs a canMatch guard against a fake AppContext. */
function match(guard: typeof billingOnlyAccess, platform: boolean, access: AccessMode): unknown {
  const injector = Injector.create({ providers: [{ provide: AppContext, useValue: { isPlatform: () => platform, isConsole: () => platform, access: () => access } }] });
  return runInInjectionContext(injector, () => guard({} as Route, [] as UrlSegment[], {} as Parameters<typeof guard>[2]));
}

/** A fake AppContext of a host: a center (surface null) or the platform's console / site / both. */
function hostCtx(surface: BootSurface | null) {
  const platform = surface !== null;
  return {
    isPlatform: () => platform, surface: () => surface, isConsole: () => platform && surface !== 'site',
    siteOrigin: () => (platform ? 'https://ecms.tadreb.live' : 'https://demo.ecms.tadreb.live'),
    consoleOrigin: () => (surface === 'both' ? null : 'https://admin.ecms.tadreb.live'), platformHost: () => 'ecms.tadreb.live',
  };
}

/** Runs a canActivate guard on a host with `location` stubbed; what it answered and where it sent the page. */
function activate(guard: typeof consoleOnly, surface: BootSurface | null, url: string): { result: unknown; assigned: string[] } {
  const assigned: string[] = [];
  vi.stubGlobal('location', { assign: (u: string) => assigned.push(u), search: url.includes('?') ? url.slice(url.indexOf('?')) : '', protocol: 'https:', port: '' });
  const injector = Injector.create({ providers: [{ provide: AppContext, useValue: hostCtx(surface) }] });
  const result = runInInjectionContext(injector, () => guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot));
  return { result, assigned };
}

afterEach(() => vi.unstubAllGlobals());

describe('Phase 7: the console on its own host', () => {
  it('platformHostOnly is the console: the platform before the move and the console host, never the marketing host after it', () => {
    for (const [surface, yes] of [['console', true], ['both', true], ['site', false], [null, false]] as const) {
      const injector = Injector.create({ providers: [{ provide: AppContext, useValue: hostCtx(surface) }] });
      expect(runInInjectionContext(injector, () => platformHostOnly({} as Route, [] as UrlSegment[], {} as Parameters<typeof platformHostOnly>[2])), String(surface)).toBe(yes);
    }
  });

  it('consoleOnly: on the marketing host after the move a full page load to the same path on the console origin; elsewhere on', () => {
    expect(activate(consoleOnly, 'site', '/m/tenant?x=1')).toEqual({ result: false, assigned: ['https://admin.ecms.tadreb.live/m/tenant?x=1'] });
    expect(activate(consoleOnly, 'site', '/login')).toEqual({ result: false, assigned: ['https://admin.ecms.tadreb.live/login'] });
    for (const surface of ['console', 'both', null] as const) expect(activate(consoleOnly, surface, '/m/tenant')).toEqual({ result: true, assigned: [] });
  });

  it('signupHostGuard: the marketing host (and the platform before the move) keeps /signup; the console host and centers go to the marketing origin', () => {
    expect(activate(signupHostGuard, 'site', '/signup').result).toBe(true);
    expect(activate(signupHostGuard, 'both', '/signup').result).toBe(true);
    expect(activate(signupHostGuard, 'console', '/signup?plan=standard')).toEqual({ result: false, assigned: ['https://ecms.tadreb.live/signup?plan=standard'] });
    expect(activate(signupHostGuard, null, '/signup')).toEqual({ result: false, assigned: ['https://ecms.tadreb.live/signup'] });
  });

  it('consoleOnly guards login and every signed-in route, first (before authGuard can send the page to /login)', () => {
    const guarded: string[] = [];
    for (const r of routes) {
      const can = r.canActivate ?? [];
      if (!can.includes(authGuard) && !can.includes(guestGuard)) continue;
      expect(can[0], `${r.path}: consoleOnly first`).toBe(consoleOnly);
      guarded.push(r.path ?? '');
    }
    expect(guarded).toEqual(['login', 'forgot-password', '', 'print/receipt/:id', 'print/cards', 'print/refund/:id', 'print/book-slip/:orderId', 'print/labels', 'print/acc-voucher/:kind/:id', 'print/learning', 'pos', 'kiosk', '']);
    // the marketing host's own SPA pages stay free of it
    for (const p of ['signup', 'download', 'downloads']) expect(routes.find((r) => r.path === p)?.canActivate ?? []).not.toContain(consoleOnly);
  });
});

describe('host and access guards', () => {
  it('billing_only matches only a center whose access is billing_only (the Phase 2 paywall seam)', () => {
    expect(match(billingOnlyAccess, false, 'billing_only')).toBe(true);
    expect(match(billingOnlyAccess, false, 'read_only')).toBe(false);
    expect(match(billingOnlyAccess, false, 'full')).toBe(false);
    expect(match(billingOnlyAccess, true, 'billing_only')).toBe(false);
    expect(match(platformHostOnly, true, 'full')).toBe(true);
    expect(match(centerHostOnly, true, 'full')).toBe(false);
  });

  it('the paywall block comes before every signed-in page, after the public ones, and only holds the subscription page', () => {
    const i = routes.findIndex((r) => r.canMatch?.includes(billingOnlyAccess));
    expect(i).toBeGreaterThan(0);
    const before = routes.slice(0, i).map((r) => r.path);
    // the public pages stay reachable in billing_only (the receipt is the proof of payment)
    for (const p of ['login', 'download', 'signup', 'r/:token', 's/:token']) expect(before).toContain(p);
    const after = routes.slice(i + 1).map((r) => r.path);
    for (const p of ['print/receipt/:id', 'pos', 'kiosk', '']) expect(after).toContain(p);
    const paywall = routes[i]!;
    expect(paywall.children?.map((c) => c.path)).toEqual(['subscription', '**']);
    expect(paywall.children?.[1]?.redirectTo).toBe('subscription');
    // the full shell keeps its own `subscription` route for full / read_only centers
    const shell = routes.find((r) => r.path === '' && r.children?.some((c) => c.path === 'm/:model'));
    expect(shell?.children?.some((c) => c.path === 'subscription')).toBe(true);
  });

  it('the website builder (Phase 3) is a lazy center-only seam inside the shell; the root pages are untouched', () => {
    const shell = routes.find((r) => r.path === '' && r.children?.some((c) => c.path === 'm/:model'))!;
    const website = shell.children!.find((c) => c.path === 'settings/website')!;
    expect(website.canMatch).toEqual([centerHostOnly]);
    expect(typeof website.loadChildren).toBe('function');
    expect(website.component ?? website.loadComponent).toBeUndefined();
    // the staff app's root pages a center keeps whatever its website does (CENTER_SPA_ROOT_PATHS)
    const top = routes.map((r) => r.path);
    for (const p of ['login', 'download', 'downloads', 'r/:token', 's/:token', 'print/receipt/:id', 'print/cards', 'print/refund/:id', 'pos', 'kiosk']) expect(top).toContain(p);
  });
});
