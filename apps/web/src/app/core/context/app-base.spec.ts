import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { APP_BASE_HREF, Location, LocationStrategy, PathLocationStrategy, PlatformLocation } from '@angular/common';
import { MockPlatformLocation } from '@angular/common/testing';
import { DOCUMENT, Injector } from '@angular/core';
import { isSessionFreePath } from '../http/public-link';
import { ADMIN_BASE, appBaseHref, appPath, provideAppBaseHref } from './app-base';

/** The app's Location as the browser would build it for a page entered at `url` (index.html: `<base href="/">`). */
function enteredAt(url: string) {
  const u = new URL(url, 'http://demo.ecms.localhost');
  // no DOM base for the mock (it would strip it from the start URL): APP_BASE_HREF wins over the DOM's anyway
  const browser = new MockPlatformLocation({ startUrl: u.href, appBaseHref: '' });
  const injector = Injector.create({
    providers: [
      provideAppBaseHref(),
      { provide: DOCUMENT, useValue: { location: { pathname: u.pathname } } },
      { provide: PlatformLocation, useValue: browser },
      { provide: LocationStrategy, useClass: PathLocationStrategy },
      { provide: Location, useClass: Location },
    ],
  });
  return { base: injector.get(APP_BASE_HREF), location: injector.get(Location), browser };
}

describe('appBaseHref: the base of the page the app was entered at', () => {
  it('/admin and everything under it → /admin', () => {
    for (const p of ['/admin', '/admin/', '/admin/login', '/admin/m/student/5', '/admin/settings/center/identity']) {
      expect(appBaseHref(p), p).toBe(ADMIN_BASE);
    }
  });

  it('every other path → / (today\'s links, the print pages, the public links)', () => {
    for (const p of ['/', '/login', '/m/student', '/print/receipt/9', '/print/cards', '/r/abc', '/s/abc', '/pos', '/kiosk', '/download']) {
      expect(appBaseHref(p), p).toBe('/');
    }
  });

  it('only the /admin segment itself: /administrator, /admins, /Admin stay at the root', () => {
    for (const p of ['/administrator', '/admins/x', '/Admin', '/m/admin', '/adminx']) expect(appBaseHref(p), p).toBe('/');
  });
});

describe('appPath: the router-level path of a browser path', () => {
  it('drops the /admin base', () => {
    expect(appPath('/admin')).toBe('/');
    expect(appPath('/admin/')).toBe('/');
    expect(appPath('/admin/m/student')).toBe('/m/student');
    expect(appPath('/admin/r/abc')).toBe('/r/abc');
  });

  it('leaves root paths as they are', () => {
    for (const p of ['/', '/m/student', '/r/abc', '/administrator']) expect(appPath(p), p).toBe(p);
  });
});

describe('the app under /admin (Location with the factory\'s APP_BASE_HREF)', () => {
  it('reads /admin/… as the root-level route', () => {
    const { base, location } = enteredAt('/admin/m/student?q=abc');
    expect(base).toBe('/admin');
    expect(location.path()).toBe('/m/student?q=abc');
    expect(enteredAt('/admin').location.path()).toBe('');
    expect(enteredAt('/admin/').location.path()).toBe('');
  });

  it('writes every in-app URL under /admin', () => {
    const { location, browser } = enteredAt('/admin/login');
    expect(location.prepareExternalUrl('/m/student/5')).toBe('/admin/m/student/5');
    expect(location.prepareExternalUrl('/')).toBe('/admin/');
    location.go('/m/student', 'q=abc');
    expect(browser.pathname).toBe('/admin/m/student');
    expect(browser.search).toBe('?q=abc');
    location.replaceState('/login', 'returnUrl=%2Fm%2Fstudent');
    expect(browser.pathname).toBe('/admin/login');
  });
});

describe('the app at the root (unchanged)', () => {
  it('reads and writes exactly the URLs of today', () => {
    const { base, location, browser } = enteredAt('/m/student?q=abc');
    expect(base).toBe('/');
    expect(location.path()).toBe('/m/student?q=abc');
    expect(location.prepareExternalUrl('/m/student/5')).toBe('/m/student/5');
    expect(location.prepareExternalUrl('/')).toBe('/');
    location.go('/attendance/7');
    expect(browser.pathname).toBe('/attendance/7');
  });

  it('a print page opened from /admin (window.open(\'/print/…\')) runs at the root', () => {
    const { base, location } = enteredAt('/print/receipt/9');
    expect(base).toBe('/');
    expect(location.path()).toBe('/print/receipt/9');
  });
});

describe('isSessionFreePath: public links restore no session', () => {
  it('the public receipt and results links, at the root and under /admin', () => {
    for (const p of ['/r/abc', '/s/abc', '/admin/r/abc', '/admin/s/abc']) expect(isSessionFreePath(p), p).toBe(true);
  });

  it('every other page restores the session', () => {
    for (const p of ['/', '/admin', '/m/student', '/admin/m/student', '/print/receipt/9', '/rx/abc', '/administrator/r/abc']) {
      expect(isSessionFreePath(p), p).toBe(false);
    }
  });
});
