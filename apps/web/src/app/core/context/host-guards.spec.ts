import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import type { Route, UrlSegment } from '@angular/router';
import type { AccessMode } from '@ecms/shared';
import { routes } from '../../app.routes';
import { AppContext } from './app-context';
import { billingOnlyAccess, centerHostOnly, platformHostOnly } from './host-guards';

/** Runs a canMatch guard against a fake AppContext. */
function match(guard: typeof billingOnlyAccess, platform: boolean, access: AccessMode): unknown {
  const injector = Injector.create({ providers: [{ provide: AppContext, useValue: { isPlatform: () => platform, access: () => access } }] });
  return runInInjectionContext(injector, () => guard({} as Route, [] as UrlSegment[], {} as Parameters<typeof guard>[2]));
}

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
