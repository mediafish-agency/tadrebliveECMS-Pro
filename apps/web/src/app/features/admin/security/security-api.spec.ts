import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { API } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { SecurityApi, apiCode, recoveryCodesFile, staffResetTotpUrl, staffTotpResetTid, totpRequiredRole } from './security-api';

const httpError = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });

function harness(opts: { refresh?: 'ok' | 'fail' } = {}) {
  const http = { get: vi.fn(() => of({ enabled: false, required: true, recoveryCodesLeft: 0 })), post: vi.fn(() => of({})) };
  const auth = {
    refreshOnce: vi.fn(() => (opts.refresh === 'fail' ? throwError(() => httpError(401)) : of('fresh-token'))),
    expire: vi.fn(),
  };
  const api = runInInjectionContext(
    Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: AuthService, useValue: auth }] }),
    () => new SecurityApi(),
  );
  return { http, auth, api };
}

describe('SecurityApi (A4): API.auth.totp.* and the owner\'s reset', () => {
  it('calls the shared routes with the contract bodies', async () => {
    const { http, api } = harness();
    await api.status();
    expect(http.get).toHaveBeenCalledWith(API.auth.totp.status);
    await api.setup();
    expect(http.post).toHaveBeenLastCalledWith(API.auth.totp.setup, {});
    await api.confirm('123456');
    expect(http.post).toHaveBeenLastCalledWith(API.auth.totp.confirm, { code: '123456' });
    await api.disable({ password: 'pw', code: 'abcd-ef23' });
    expect(http.post).toHaveBeenLastCalledWith(API.auth.totp.disable, { password: 'pw', code: 'abcd-ef23' });
    await api.recoveryCodes('654321');
    expect(http.post).toHaveBeenLastCalledWith(API.auth.totp.recoveryCodes, { code: '654321' });
    await api.resetStaff(7);
    expect(http.post).toHaveBeenLastCalledWith('/api/platform/staff/7/reset-totp', {});
    await api.resetStaff(7, { password: 'pw', code: '123456' });
    expect(http.post).toHaveBeenLastCalledWith(staffResetTotpUrl(7), { password: 'pw', code: '123456' });
    expect(API.auth.totp).toEqual({
      status: '/api/auth/totp', setup: '/api/auth/totp/setup', confirm: '/api/auth/totp/confirm', disable: '/api/auth/totp/disable',
      recoveryCodes: '/api/auth/totp/recovery-codes',
    });
  });

  it('an access token that expired on the open page is refreshed once and the call retried (the interceptor skips /api/auth/*)', async () => {
    const { http, auth, api } = harness();
    http.get.mockReturnValueOnce(throwError(() => httpError(401, { code: 'unauthenticated' })));
    await expect(api.status()).resolves.toMatchObject({ required: true });
    expect(auth.refreshOnce).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(auth.expire).not.toHaveBeenCalled();
  });

  it('a session that cannot be refreshed ends; other errors are the caller\'s', async () => {
    const { http, auth, api } = harness({ refresh: 'fail' });
    http.get.mockReturnValueOnce(throwError(() => httpError(401)));
    await expect(api.status()).rejects.toMatchObject({ status: 401 });
    expect(auth.expire).toHaveBeenCalledTimes(1);

    const h2 = harness();
    h2.http.post.mockReturnValueOnce(throwError(() => httpError(422, { code: 'totp_invalid' })));
    const e = await h2.api.confirm('000000').catch((x: unknown) => x);
    expect(apiCode(e)).toBe('totp_invalid');
    expect(h2.auth.refreshOnce).not.toHaveBeenCalled();
    h2.http.post.mockReturnValueOnce(throwError(() => httpError(403, { code: 'totp_mandatory' })));
    expect(apiCode(await h2.api.disable({ password: 'x', code: '123456' }).catch((x: unknown) => x))).toBe('totp_mandatory');
    expect(apiCode(new Error('x'))).toBeNull();
  });
});

describe('helpers', () => {
  it('owner and accounting must enrol (TOTP_REQUIRED_ROLES); nobody else', () => {
    expect(totpRequiredRole('owner')).toBe(true);
    expect(totpRequiredRole('accounting')).toBe(true);
    for (const r of ['sales', 'support', 'content', 'admin', null, undefined]) expect(totpRequiredRole(r)).toBe(false);
  });

  it('the downloaded recovery codes: account, date, one code per line', () => {
    const text = recoveryCodesFile('owner@ecms.test', ['abcd-ef23', 'ghjk-mn45'], new Date('2026-10-10T12:00:00Z'));
    expect(text.split('\n')).toEqual(['ECMS Pro — recovery codes / رموز الاسترداد', 'owner@ecms.test', '2026-10-10', '', 'abcd-ef23', 'ghjk-mn45', '']);
  });

  it('the staff menu item\'s test id', () => {
    expect(staffTotpResetTid(3)).toBe('admin-staff-totp-reset-3');
  });
});
