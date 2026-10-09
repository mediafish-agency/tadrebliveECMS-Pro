import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { API, DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { AdminApi, isMissingEndpoint } from './admin-api';
import { PLATFORM_BADGES_POLL_MS, PlatformBadgesStore } from './platform-badges';

const httpError = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });

describe('isMissingEndpoint: the API package that serves a route has not landed on this server', () => {
  it('a router 404 (no code or `not_found`), 405 and 501 are «missing»', () => {
    expect(isMissingEndpoint(httpError(404))).toBe(true);
    expect(isMissingEndpoint(httpError(404, { code: 'not_found', message: 'Cannot GET' }))).toBe(true);
    expect(isMissingEndpoint(httpError(405))).toBe(true);
    expect(isMissingEndpoint(httpError(501))).toBe(true);
  });

  it('a domain 404 and every other status are real answers', () => {
    expect(isMissingEndpoint(httpError(404, { code: 'subscription_not_found' }))).toBe(false);
    expect(isMissingEndpoint(httpError(403, { code: 'forbidden' }))).toBe(false);
    expect(isMissingEndpoint(httpError(500))).toBe(false);
    expect(isMissingEndpoint(httpError(0))).toBe(false);
    expect(isMissingEndpoint(null)).toBe(false);
  });
});

describe('AdminApi requests', () => {
  const harness = () => {
    const http = { get: vi.fn(() => of({})), post: vi.fn(() => of({})), put: vi.fn(() => of({})) };
    const api = runInInjectionContext(Injector.create({ providers: [{ provide: HttpClient, useValue: http }] }), () => new AdminApi());
    return { http, api };
  };

  it('a setting is saved as `{value, version}` (A3\'s strict body); a never-saved key sends version 0', async () => {
    const { http, api } = harness();
    await firstValueFrom(api.saveSetting('enforcement', 'shadow', 3));
    expect(http.put).toHaveBeenCalledWith(API.platform.settings('enforcement'), { value: 'shadow', version: 3 });
    await firstValueFrom(api.saveSetting('otp', DEFAULT_PLATFORM_SETTINGS.otp, null));
    expect(http.put).toHaveBeenLastCalledWith(API.platform.settings('otp'), { value: DEFAULT_PLATFORM_SETTINGS.otp, version: 0 });
  });

  it('alerts are acknowledged and the health read on A3\'s shared routes; overrides, signups and Odoo checks on A1\'s', async () => {
    const { http, api } = harness();
    await firstValueFrom(api.ackAlert(12));
    expect(http.post).toHaveBeenLastCalledWith(API.platform.opsAlertAck(12), {});
    expect(API.platform.opsAlertAck(12)).toBe('/api/platform/ops-alerts/12/ack');
    await firstValueFrom(api.health());
    expect(http.get).toHaveBeenLastCalledWith(API.platform.health);
    await firstValueFrom(api.override(9, 'extend-trial', { reason: 'طلب المالك', days: 7 }));
    expect(http.post).toHaveBeenLastCalledWith(API.platform.subscriptions.action(9, 'extend-trial'), { reason: 'طلب المالك', days: 7 });
    await firstValueFrom(api.decideSignup(4, 'reject', { reason: 'بيانات غير صحيحة' }));
    expect(http.post).toHaveBeenLastCalledWith(API.platform.signups.action(4, 'reject'), { reason: 'بيانات غير صحيحة' });
    await firstValueFrom(api.odooTestOtp({ phone: '+201001234567', lang: 'ar', prefer: 'sms_first' }));
    expect(http.post).toHaveBeenLastCalledWith(API.platform.integrations.odooTestOtp, { phone: '+201001234567', lang: 'ar', prefer: 'sms_first' });
  });
});

describe('PlatformBadgesStore: the console menu counters', () => {
  const store = (badges: () => unknown) => {
    const api = { badges: vi.fn(badges) };
    const s = runInInjectionContext(Injector.create({ providers: [{ provide: AdminApi, useValue: api }] }), () => new PlatformBadgesStore());
    return { s, api };
  };
  const settle = () => new Promise((r) => setTimeout(r));

  it('reads the counts on start, polls every minute while visible, and stops with the last holder', async () => {
    vi.useFakeTimers();
    try {
      const { s, api } = store(() => of({ leadsNew: 2, signupsAwaiting: 1, alertsOpen: 3 }));
      s.start();
      s.start(); // a second holder (the menu re-rendered)
      await vi.advanceTimersByTimeAsync(0);
      expect(s.count('leadsNew')).toBe(2);
      expect(api.badges).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(PLATFORM_BADGES_POLL_MS);
      expect(api.badges).toHaveBeenCalledTimes(2);
      s.stop();
      await vi.advanceTimersByTimeAsync(PLATFORM_BADGES_POLL_MS);
      expect(api.badges).toHaveBeenCalledTimes(3);
      s.stop();
      await vi.advanceTimersByTimeAsync(3 * PLATFORM_BADGES_POLL_MS);
      expect(api.badges).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a missing endpoint stops it for good (no request a minute to an older API); a network blip keeps the last counts', async () => {
    let fail: unknown = httpError(0);
    const { s, api } = store(() => (fail ? throwError(() => fail) : of({ leadsNew: 5, signupsAwaiting: 0, alertsOpen: 0 })));
    fail = null;
    await s.refresh();
    expect(s.count('leadsNew')).toBe(5);
    fail = httpError(0);
    await s.refresh();
    expect(s.count('leadsNew')).toBe(5);
    fail = httpError(404);
    await s.refresh();
    expect(s.counts()).toBeNull();
    await s.refresh();
    s.start();
    await settle();
    expect(api.badges).toHaveBeenCalledTimes(3);
    s.stop();
  });
});

describe('plainParam: typed text as a transloco parameter', () => {
  it('breaks «{{» and «}}» apart, keeps everything else', async () => {
    const { plainParam } = await import('./i18n-params');
    expect(plainParam('سنتر {{name}}')).toBe('سنتر {​{name}​}');
    expect(plainParam('أحمد')).toBe('أحمد');
    expect(plainParam(null)).toBe('');
  });
});
