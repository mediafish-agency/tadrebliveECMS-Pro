import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AdminApi } from '../admin-api';
import { settingResource } from './setting-resource';

function harness(get: () => unknown, put: (key: string, value: unknown, version: number | null) => unknown = (key, value, version) =>
  of({ key, value, version: (version ?? 0) + 1, updatedAt: '2026-10-09T09:00:00Z' })) {
  const api = { setting: vi.fn(get), saveSetting: vi.fn(put) };
  const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  const injector = Injector.create({
    providers: [{ provide: AdminApi, useValue: api }, { provide: Toast, useValue: toast }, { provide: I18nService, useValue: { t: (k: string) => k } }],
  });
  return { api, toast, res: <K extends 'signup' | 'otp'>(key: K) => runInInjectionContext(injector, () => settingResource(key)) };
}
const settle = () => new Promise((r) => setTimeout(r));

describe('settingResource: one platform_settings row of a settings section', () => {
  it('loads the value and its version; saves it with that version and takes the new one', async () => {
    const { api, toast, res } = harness(() => of({ key: 'signup', value: { mode: 'assisted', hourlyCap: 5, dailyCap: 25 }, version: 4, updatedAt: null }));
    const r = res('signup');
    await settle();
    expect(r.value()).toEqual({ mode: 'assisted', hourlyCap: 5, dailyCap: 25 });
    expect(r.version()).toBe(4);
    expect(await r.save({ mode: 'instant', hourlyCap: 5, dailyCap: 25 })).toBe(true);
    expect(api.saveSetting).toHaveBeenCalledWith('signup', { mode: 'instant', hourlyCap: 5, dailyCap: 25 }, 4);
    expect(r.version()).toBe(5);
    expect(r.value()!.mode).toBe('instant');
    expect(toast.success).toHaveBeenCalled();
  });

  it('a value the shared schema refuses is never sent (an SMS template without {{code}})', async () => {
    const { api, toast, res } = harness(() => of({ key: 'otp', value: DEFAULT_PLATFORM_SETTINGS.otp, version: 1, updatedAt: null }));
    const r = res('otp');
    await settle();
    const bad = { ...DEFAULT_PLATFORM_SETTINGS.otp, smsTemplate: { ar: 'رمز التحقق الخاص بك', en: DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate.en } };
    expect(await r.save(bad)).toBe(false);
    expect(api.saveSetting).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(null, 'platform.settings.invalid');
  });

  it('409 (someone else saved first): says so and reloads the current value and version', async () => {
    let version = 1;
    const { api, toast, res } = harness(
      () => of({ key: 'signup', value: { mode: version > 1 ? 'off' : 'assisted', hourlyCap: 5, dailyCap: 25 }, version, updatedAt: null }),
      () => { version = 2; return throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'setting_stale' } })); },
    );
    const r = res('signup');
    await settle();
    expect(await r.save({ mode: 'instant', hourlyCap: 5, dailyCap: 25 })).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(expect.anything(), 'platform.settings.conflict');
    expect(api.setting).toHaveBeenCalledTimes(2);
    expect(r.version()).toBe(2);
    expect(r.value()!.mode).toBe('off');
  });

  it('the endpoint is not served yet: the defaults, read-only, nothing sent', async () => {
    const { api, toast, res } = harness(() => throwError(() => new HttpErrorResponse({ status: 404 })));
    const r = res('signup');
    await settle();
    expect(r.missing()).toBe(true);
    expect(r.value()).toEqual(DEFAULT_PLATFORM_SETTINGS.signup);
    expect(await r.save({ mode: 'assisted', hourlyCap: 5, dailyCap: 25 })).toBe(false);
    expect(api.saveSetting).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith('platform.notAvailable');
  });

  it('a stored value that no longer matches its schema reads as the default; another error shows the failure state', async () => {
    const odd = harness(() => of({ key: 'signup', value: { mode: 'sometimes' }, version: 2, updatedAt: null }));
    const r1 = odd.res('signup');
    await settle();
    expect(r1.value()).toEqual(DEFAULT_PLATFORM_SETTINGS.signup);
    const down = harness(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    const r2 = down.res('signup');
    await settle();
    expect(r2.failed()).toBe(true);
    expect(r2.missing()).toBe(false);
  });
});
