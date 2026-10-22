/**
 * Q4-B3 (Phase 4 final follow-up): a login link's token leaves the address bar BEFORE the app starts — main.ts calls
 * preloadPortal() before bootstrapApplication(), whose app initializer sends /api/boot?portal=1 — and waits in memory for
 * the portal shell (takeHeldLinkToken), never in a URL any request is made from.
 */
import '@angular/compiler'; // public-link.ts (PORTAL_PATH) brings @angular/platform-browser
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// the portal's chunks (dynamic imports of the preload): nothing to load here
vi.mock('./features/portal/portal.routes', () => ({}));
vi.mock('./features/portal/portal-shell', () => ({}));
vi.mock('./features/portal/home/portal-home.page', () => ({}));
vi.mock('./features/portal/login/portal-login.page', () => ({}));
vi.mock('./features/portal/student/portal-student.page', () => ({}));
vi.mock('./features/portal/devices/portal-devices.page', () => ({}));

const { preloadPortal } = await import('./portal-preload');
const { takeHeldLinkToken } = await import('@ecms/client/portal/portal-link-early');

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';
const history = () => {
  const calls: [unknown, string, string][] = [];
  return { calls, hist: { state: null, replaceState: (s: unknown, t: string, u: string) => calls.push([s, t, u]) } };
};

describe('the startup takes a login link\'s token out of the address bar first (Q4-B3)', () => {
  beforeEach(() => {
    takeHeldLinkToken();
  });

  it('/portal/login#t=<token>: the fragment goes at once (path and query kept), the token is held for the shell — once', () => {
    const { calls, hist } = history();
    preloadPortal({ pathname: '/portal/login', search: '?utm=wa', hash: `#t=${TOKEN}` }, hist);
    expect(calls).toEqual([[null, '', '/portal/login?utm=wa']]);
    expect(takeHeldLinkToken()).toBe(TOKEN);
    expect(takeHeldLinkToken()).toBeNull();
  });

  it('a fragment without `t=` and any page outside /portal are left alone', () => {
    for (const loc of [
      { pathname: '/portal', search: '', hash: '#section' },
      { pathname: '/portal/login', search: '', hash: '' },
      { pathname: '/admin/students', search: '', hash: `#t=${TOKEN}` },
      { pathname: '/r/abc', search: '', hash: `#t=${TOKEN}` },
    ]) {
      const { calls, hist } = history();
      preloadPortal(loc, hist);
      expect(calls, loc.pathname).toEqual([]);
      expect(takeHeldLinkToken(), loc.pathname).toBeNull();
    }
  });

  it('the fragment parameter is the shared one; the early module imports nothing (the initial bundle stays lean)', async () => {
    const { PORTAL_LINK_FRAGMENT_PARAM } = await import('@ecms/shared');
    const { LINK_FRAGMENT_PARAM } = await import('@ecms/client/portal/portal-link-early');
    expect(LINK_FRAGMENT_PARAM).toBe(PORTAL_LINK_FRAGMENT_PARAM);
    const src = readFileSync(fileURLToPath(new URL('../../../../packages/client/src/portal/portal-link-early.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/^import /m);
  });

  it('main.ts runs the preload (with the address bar) before bootstrapApplication', () => {
    const main = readFileSync(fileURLToPath(new URL('../main.ts', import.meta.url)), 'utf8');
    const preload = main.indexOf('preloadPortal(location, history)');
    expect(preload).toBeGreaterThan(0);
    expect(preload).toBeLessThan(main.indexOf('bootstrapApplication(App'));
  });
});
