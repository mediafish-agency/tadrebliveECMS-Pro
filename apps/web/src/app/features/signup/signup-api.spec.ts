import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpBackend, HttpErrorResponse, type HttpRequest, HttpResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { API } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { FORM_TOKEN_URL, SIGNUP_CONFIG_URL, SignupApi } from './signup-api';

/** The API over a recording HTTP backend: every request is answered with `reply(req)`. */
function harness(reply: (req: HttpRequest<unknown>) => unknown = () => ({})) {
  const requests: HttpRequest<unknown>[] = [];
  const backend: HttpBackend = {
    handle: (req) => {
      requests.push(req);
      const body = reply(req);
      return body instanceof HttpErrorResponse ? throwError(() => body) : of(new HttpResponse({ status: 200, body, url: req.url }));
    },
  };
  const injector = Injector.create({
    providers: [
      { provide: HttpBackend, useValue: backend },
      { provide: I18nService, useValue: { lang: () => 'en' } },
      // a signed-in console session must never leak into the public calls
      { provide: AuthService, useValue: { accessToken: () => 'console-session-token' } },
    ],
  });
  const api = runInInjectionContext(injector, () => new SignupApi());
  return { api, requests };
}

describe('SignupApi: the public signup endpoints at the HTTP layer', () => {
  it('GETs: config, the time trap, plans, status (with the signup token), slug (?s=, and &id= to hold it)', async () => {
    const { api, requests } = harness();
    await api.config();
    await api.formToken();
    await api.plans();
    await api.status('pub/1', 'signup-jwt');
    await firstValueFrom(api.slug('al-nour'));
    await firstValueFrom(api.slug('al-nour', 'pub-1'));
    expect(requests.map((r) => [r.method, r.urlWithParams])).toEqual([
      ['GET', SIGNUP_CONFIG_URL],
      ['GET', FORM_TOKEN_URL],
      ['GET', API.saas.plans],
      ['GET', API.saas.signup.status('pub%2F1')],
      ['GET', `${API.saas.signup.slug}?s=al-nour`],
      ['GET', `${API.saas.signup.slug}?s=al-nour&id=pub-1`],
    ]);
    expect(requests[3]!.headers.get('Authorization')).toBe('Bearer signup-jwt');
    for (const r of requests) expect(r.headers.get('Accept-Language')).toBe('en');
  });

  it('POSTs carry X-ECMS: 1, the body as given, and the signup token only on complete', async () => {
    const { api, requests } = harness((req) => (req.url.endsWith('/verify') ? { token: 't', existingCenters: [] } : {}));
    await api.start({ ownerName: 'A', phone: '+201012345678', consents: { terms: true, privacy: true, marketing: false }, lang: 'en' });
    await api.resend('pub-1');
    await api.verify('pub-1', { code: '123456' });
    await api.complete('pub-1', { centerNameAr: 'م', slug: 'abc', governorate: 'giza', studentsRange: 'lt_50', password: 'x'.repeat(8) }, 'signup-jwt');
    await api.complete('pub-1', { centerNameAr: 'م', slug: 'abc', governorate: 'giza', studentsRange: 'lt_50', password: 'x'.repeat(8) }, null);
    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['POST', API.saas.signup.start],
      ['POST', API.saas.signup.resend('pub-1')],
      ['POST', API.saas.signup.verify('pub-1')],
      ['POST', API.saas.signup.complete('pub-1')],
      ['POST', API.saas.signup.complete('pub-1')],
    ]);
    for (const r of requests) expect(r.headers.get('X-ECMS')).toBe('1');
    expect(requests[2]!.body).toEqual({ code: '123456' });
    expect(requests[3]!.headers.get('Authorization')).toBe('Bearer signup-jwt');
    expect(requests[4]!.headers.has('Authorization')).toBe(false);
  });

  it('bypasses the app interceptor: no console session token on a public call, and a 401 reaches the caller as is', async () => {
    const { api, requests } = harness((req) =>
      req.url.endsWith('/complete') ? new HttpErrorResponse({ status: 401, error: { statusCode: 401, code: 'signup_token_invalid' } }) : {},
    );
    await api.start({ ownerName: 'A', phone: '+201012345678', consents: { terms: true, privacy: true, marketing: false }, lang: 'ar' });
    expect(requests[0]!.headers.has('Authorization')).toBe(false);
    await expect(api.complete('pub-1', { centerNameAr: 'م', slug: 'abc', governorate: 'giza', studentsRange: 'lt_50', password: 'x'.repeat(8) }, 'old')).rejects.toMatchObject({
      status: 401, error: { code: 'signup_token_invalid' },
    });
    // nothing tried to refresh a session
    expect(requests.some((r) => r.url === API.auth.refresh)).toBe(false);
  });
});
