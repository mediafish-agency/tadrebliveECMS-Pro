import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpRequest, HttpResponse, type HttpEvent } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, Subject, firstValueFrom, of, throwError } from 'rxjs';
import type { AuthResponse } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { AppContext } from '../context/app-context';
import { markOwnReset } from '../context/center-resetting';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { apiInterceptor } from './api.interceptor';

const AUTH: AuthResponse = {
  accessToken: 'fresh-token',
  expiresIn: 900,
  user: { id: 7, name: 'Owner', kind: 'tenant', isOwner: true, perms: ['*'] } as unknown as AuthResponse['user'],
};

const err = (status: number, url = '/api/m/student') => new HttpErrorResponse({ status, url });

/**
 * The interceptor over the real AuthService. `refresh` answers POST /api/auth/refresh by hand;
 * `backend` answers the intercepted requests in order (each entry sees the request it answers).
 */
function harness() {
  const refreshes: Subject<unknown>[] = [];
  const http = {
    post: vi.fn(() => {
      const s = new Subject<unknown>();
      refreshes.push(s);
      return s;
    }),
  };
  const router = { url: '/students', navigate: vi.fn(async () => true), navigateByUrl: vi.fn(async () => true) };
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: Router, useValue: router },
      { provide: I18nService, useValue: { lang: () => 'ar' } },
    ],
  });
  const auth = runInInjectionContext(injector, () => new AuthService());
  const ctx = { error: signal<string | null>(null) };
  const authInjector = Injector.create({ providers: [{ provide: AuthService, useValue: auth }, { provide: AppContext, useValue: ctx }], parent: injector });

  const sent: HttpRequest<unknown>[] = [];
  const backend: ((req: HttpRequest<unknown>) => Observable<HttpEvent<unknown>>)[] = [];
  const next = (req: HttpRequest<unknown>) => {
    sent.push(req);
    const answer = backend.shift();
    if (!answer) throw new Error(`unexpected request ${req.url}`);
    return answer(req);
  };
  const run = (url: string) =>
    firstValueFrom(runInInjectionContext(authInjector, () => apiInterceptor(new HttpRequest('GET', url), next)));
  const settleRefresh = (i: number, outcome: 200 | 204 | 401) => {
    const s = refreshes[i]!;
    if (outcome === 401) s.error(err(401, '/api/auth/refresh'));
    else {
      s.next(new HttpResponse({ status: outcome, body: outcome === 200 ? AUTH : null }));
      s.complete();
    }
  };
  return { auth, ctx, http, router, sent, backend, refreshes, run, settleRefresh };
}

const ok = (body: unknown = { ok: true }) => () => of(new HttpResponse({ status: 200, body }));
const fails = (status: number) => (req: HttpRequest<unknown>) => throwError(() => err(status, req.url));
const tick = () => new Promise((r) => setTimeout(r));

describe('apiInterceptor: 401 → refresh → retry', () => {
  it('an expired access token is refreshed (200) and the request retried with the new token', async () => {
    const h = harness();
    h.auth.accessToken.set('old-token');
    h.backend.push(fails(401), ok({ rows: 3 }));
    const res = h.run('/api/m/student');
    await tick();
    expect(h.refreshes).toHaveLength(1);
    h.settleRefresh(0, 200);
    await expect(res).resolves.toMatchObject({ status: 200, body: { rows: 3 } });
    expect(h.sent.map((r) => r.headers.get('Authorization'))).toEqual(['Bearer old-token', 'Bearer fresh-token']);
    expect(h.sent[1]!.headers.get('Accept-Language')).toBe('ar');
    expect(h.router.navigate).not.toHaveBeenCalled();
  });

  it('no session (refresh 204) → back to login, the caller gets the request’s own 401, nothing is retried', async () => {
    const h = harness();
    h.auth.accessToken.set('old-token');
    h.backend.push(fails(401));
    const res = h.run('/api/m/student');
    await tick();
    h.settleRefresh(0, 204);
    const e = await res.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(HttpErrorResponse);
    expect((e as HttpErrorResponse).status).toBe(401);
    expect((e as HttpErrorResponse).url).toBe('/api/m/student');
    expect(h.sent).toHaveLength(1);
    expect(h.auth.accessToken()).toBeNull();
    expect(h.router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/students' } });
    expect(h.http.post).toHaveBeenCalledTimes(1); // one refresh, no logout call, no loop
  });

  it('an ended session (refresh 401) → back to login with the refresh error', async () => {
    const h = harness();
    h.backend.push(fails(401));
    const res = h.run('/api/m/student');
    await tick();
    h.settleRefresh(0, 401);
    const e = (await res.then(() => null, (x: unknown) => x)) as HttpErrorResponse;
    expect(e.status).toBe(401);
    expect(e.url).toBe('/api/auth/refresh');
    expect(h.router.navigate).toHaveBeenCalledTimes(1);
    expect(h.sent).toHaveLength(1);
  });

  it('a refreshed retry that fails for another reason (422) is the caller’s error, not a logout', async () => {
    const h = harness();
    h.backend.push(fails(401), fails(422));
    const res = h.run('/api/m/student');
    await tick();
    h.settleRefresh(0, 200);
    const e = (await res.then(() => null, (x: unknown) => x)) as HttpErrorResponse;
    expect(e.status).toBe(422);
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(h.auth.isLoggedIn()).toBe(true);
  });

  it('a refreshed retry that is rejected again (401, e.g. revoked token) ends the session', async () => {
    const h = harness();
    h.auth.accessToken.set('old-token');
    h.backend.push(fails(401), fails(401));
    const res = h.run('/api/m/student');
    await tick();
    h.settleRefresh(0, 200);
    const e = (await res.then(() => null, (x: unknown) => x)) as HttpErrorResponse;
    expect(e.status).toBe(401);
    expect(h.sent).toHaveLength(2); // retried once, no loop
    expect(h.http.post).toHaveBeenCalledTimes(1);
    expect(h.auth.accessToken()).toBeNull();
    expect(h.router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/students' } });
  });

  it('parallel 401s share one refresh', async () => {
    const h = harness();
    h.backend.push(fails(401), fails(401), ok({ n: 1 }), ok({ n: 2 }));
    const a = h.run('/api/m/student');
    const b = h.run('/api/m/group');
    await tick();
    expect(h.refreshes).toHaveLength(1);
    h.settleRefresh(0, 200);
    await expect(a).resolves.toMatchObject({ body: { n: 1 } });
    await expect(b).resolves.toMatchObject({ body: { n: 2 } });
  });

  it('does not refresh for auth endpoints, /api/boot or non-401 errors', async () => {
    for (const [url, status] of [['/api/auth/login', 401], ['/api/boot', 401], ['/api/m/student', 403], ['/api/m/student', 500]] as const) {
      const h = harness();
      h.backend.push(fails(status));
      const e = (await h.run(url).then(() => null, (x: unknown) => x)) as HttpErrorResponse;
      expect(e.status, url).toBe(status);
      expect(h.http.post, url).not.toHaveBeenCalled();
      expect(h.router.navigate, url).not.toHaveBeenCalled();
    }
  });
});

describe('apiInterceptor: the portal\'s API is not the staff\'s (Phase 4)', () => {
  it('a guardian call carries no staff token and a 401 never runs the staff refresh', async () => {
    const h = harness();
    h.auth.accessToken.set('staff-token');
    h.backend.push(fails(401));
    const res = h.run('/api/portal/children');
    await expect(res).rejects.toMatchObject({ status: 401 });
    expect(h.refreshes).toHaveLength(0);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.headers.get('Authorization')).toBeNull();
    expect(h.sent[0]!.headers.get('Accept-Language')).toBe('ar');
  });

  it('the staff\'s portal management (/api/portal-admin) is a staff call like any other', async () => {
    const h = harness();
    h.auth.accessToken.set('staff-token');
    h.backend.push(ok());
    await h.run('/api/portal-admin/settings');
    expect(h.sent[0]!.headers.get('Authorization')).toBe('Bearer staff-token');
  });

  it('isPortalApiUrl: /api/portal and below only', async () => {
    const { isPortalApiUrl } = await import('./api.interceptor');
    for (const u of ['/api/portal', '/api/portal/me', '/api/portal/auth/config', '/api/portal?x=1']) expect(isPortalApiUrl(u), u).toBe(true);
    for (const u of ['/api/portal-admin/settings', '/api/portals', '/api/auth/me', '/portal']) expect(isPortalApiUrl(u), u).toBe(false);
  });
});

describe('apiInterceptor: a center whose data is being reset (center-wipe.ts)', () => {
  const gate = (code: string) => (req: HttpRequest<unknown>) => throwError(() => new HttpErrorResponse({ status: 503, url: req.url, error: { code } }));

  it('a 503 tenant_resetting / tenant_reset_failed signs this tab out locally and shows the boot error on the sign-in page', async () => {
    for (const code of ['tenant_resetting', 'tenant_reset_failed']) {
      const h = harness();
      h.auth.accessToken.set('staff-token');
      h.backend.push(gate(code));
      await expect(h.run('/api/m/student')).rejects.toMatchObject({ status: 503 });
      expect(h.auth.accessToken()).toBeNull();
      expect(h.ctx.error()).toBe(code);
      expect(h.router.navigateByUrl).toHaveBeenCalledWith('/login');
      expect(h.http.post).not.toHaveBeenCalled(); // no logout / refresh call: the center answers 503 to everything
    }
  });

  it('not for the boot itself, another 503, nor in the tab that started the owner\'s own reset', async () => {
    const boot = harness();
    boot.auth.accessToken.set('t');
    boot.backend.push(gate('tenant_resetting'));
    await expect(boot.run('/api/boot')).rejects.toMatchObject({ status: 503 });
    expect(boot.auth.accessToken()).toBe('t');
    expect(boot.router.navigateByUrl).not.toHaveBeenCalled();

    const busy = harness();
    busy.auth.accessToken.set('t');
    busy.backend.push(gate('tenant_upgrading'));
    await expect(busy.run('/api/m/student')).rejects.toMatchObject({ status: 503 });
    expect(busy.auth.accessToken()).toBe('t');

    markOwnReset();
    try {
      const own = harness();
      own.auth.accessToken.set('t');
      own.backend.push(gate('tenant_resetting'));
      await expect(own.run('/api/notifications/badges')).rejects.toMatchObject({ status: 503 });
      expect(own.router.navigateByUrl).not.toHaveBeenCalled();
      expect(own.ctx.error()).toBeNull();
    } finally {
      markOwnReset(false);
    }
  });
});
