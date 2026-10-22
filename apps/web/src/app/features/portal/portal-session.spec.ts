import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { HttpHeaders, HttpRequest, HttpResponse, type HttpHandlerFn } from '@angular/common/http';
import { of } from 'rxjs';
import { API, type PortalAuthResponse, type PortalMe } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { apiInterceptor } from '../../core/api/api.interceptor';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { apiError, flush, noContent, offline, portalHarness } from './portal-harness.testing';
import { NoPortalSession } from '@ecms/client/portal/portal-session.port';
import { PortalSession } from './portal-session';

const me = (accepted: number | null = 1): PortalMe => ({ phoneMasked: '010****5678', lang: 'ar', notice: { required: 1, accepted }, studentCount: 2 });
const auth = (token: string, accepted: number | null = 1): PortalAuthResponse => ({ accessToken: token, expiresIn: 900, me: me(accepted) });

/** The session and the API over a recording backend; `answers` maps `METHOD url` to a reply (a function for state). */
function world(answers: Record<string, unknown | ((n: number) => unknown)>) {
  const seen: Record<string, number> = {};
  const h = portalHarness((req) => {
    const key = `${req.method} ${req.url}`;
    seen[key] = (seen[key] ?? 0) + 1;
    const a = answers[key];
    if (a === undefined) return apiError(404, 'not_found');
    return typeof a === 'function' ? (a as (n: number) => unknown)(seen[key]!) : a;
  }, [PortalSession, PortalApi]);
  return { h, session: h.injector.get(PortalSession), api: h.injector.get(PortalApi) };
}

describe('PortalSession: the portal\'s own session (a token in memory, the refresh cookie)', () => {
  it('restore: 200 → signed in with `me`; the refresh is a POST with X-ECMS: 1 and no Authorization', async () => {
    const { h, session } = world({ [`POST ${API.portal.auth.refresh}`]: auth('t1') });
    expect(session.state()).toBe('unknown');
    expect(await session.restore()).toBe(true);
    expect(session.state()).toBe('in');
    expect(session.me()?.phoneMasked).toBe('010****5678');
    const r = h.requests[0]!;
    expect(r.headers.get('X-ECMS')).toBe('1');
    expect(r.headers.has('Authorization')).toBe(false);
    expect(session.ended()).toBeNull();
  });

  it('restore: 204 (no cookie) or 401 → signed out without a notice; a network failure throws (the shell offers a retry)', async () => {
    const none = world({ [`POST ${API.portal.auth.refresh}`]: noContent() });
    expect(await none.session.restore()).toBe(false);
    expect(none.session.state()).toBe('out');
    expect(none.session.ended()).toBeNull();

    const refused = world({ [`POST ${API.portal.auth.refresh}`]: apiError(401, 'refresh_invalid') });
    expect(await refused.session.restore()).toBe(false);
    expect(refused.session.state()).toBe('out');

    const unlinked = world({ [`POST ${API.portal.auth.refresh}`]: apiError(401, 'portal_no_access') });
    expect(await unlinked.session.restore()).toBe(false);
    expect(unlinked.session.ended()).toBe('portal_no_access');
    // the refused refresh cleared the cookie: a later refresh answers 204 — the login page still says why
    const after = world({ [`POST ${API.portal.auth.refresh}`]: (n: number) => (n === 1 ? apiError(401, 'portal_no_access') : noContent()) });
    expect(await after.session.restore()).toBe(false);
    await expect(after.session.refresh()).rejects.toBeInstanceOf(NoPortalSession);
    expect(after.session.ended()).toBe('portal_no_access');

    const down = world({ [`POST ${API.portal.auth.refresh}`]: offline() });
    await expect(down.session.restore()).rejects.toMatchObject({ status: 0 });
    expect(down.session.state()).toBe('unknown');
  });

  it('one refresh in flight, shared by every caller', async () => {
    let n = 0;
    const { h, session } = world({ [`POST ${API.portal.auth.refresh}`]: () => auth(`t${++n}`) });
    const [a, b, c] = await Promise.all([session.accessToken(), session.accessToken(), session.refresh()]);
    expect([a, b, c]).toEqual(['t1', 't1', 't1']);
    expect(h.requests.filter((r) => r.url === API.portal.auth.refresh)).toHaveLength(1);
  });

  it('the token is used while fresh; within 30 s of its expiry it is refreshed first', async () => {
    let n = 0;
    const { h, session } = world({ [`POST ${API.portal.auth.refresh}`]: () => auth(`t${++n}`) });
    let clock = 1_000_000;
    session.now = () => clock;
    session.signIn(auth('t0'));
    expect(await session.accessToken()).toBe('t0');
    clock += 14 * 60_000 + 31_000; // 29 s left
    expect(await session.accessToken()).toBe('t1');
    expect(h.requests).toHaveLength(1);
  });

  it('a sign-out posts logout (X-ECMS) and ends the session even offline; the epoch starts the caches over', async () => {
    const { h, session } = world({ [`POST ${API.portal.auth.logout}`]: offline(), [`POST ${API.portal.auth.refresh}`]: noContent() });
    session.signIn(auth('t0'));
    const epoch = session.epoch();
    await session.logout();
    expect(h.requests[0]!.headers.get('X-ECMS')).toBe('1');
    expect(session.state()).toBe('out');
    expect(session.me()).toBeNull();
    expect(session.ended()).toBe('logged_out');
    expect(session.epoch()).toBe(epoch + 1);
    await expect(session.accessToken()).rejects.toBeInstanceOf(NoPortalSession);
  });
});

describe('PortalApi: the session\'s calls', () => {
  it('a data call carries the PORTAL Bearer (never a staff token) and Accept-Language from the interceptor only', async () => {
    const { h, session, api } = world({ [`GET ${API.portal.children}`]: { children: [], sections: {}, center: {} } });
    session.signIn(auth('portal-t'));
    await api.children();
    const r = h.requests[0]!;
    expect(r.headers.get('Authorization')).toBe('Bearer portal-t');
    // the app's interceptor on a portal URL: Accept-Language only, the staff session never consulted
    const staff = { accessToken: () => 'STAFF-TOKEN', refreshOnce: () => { throw new Error('the staff refresh must not run'); } };
    const ih = portalHarness(() => ({}), [{ provide: AuthService, useValue: staff }]);
    let passed: HttpRequest<unknown> | null = null;
    const next: HttpHandlerFn = (req) => {
      passed = req;
      return of(new HttpResponse({ status: 200 }));
    };
    ih.run(() => apiInterceptor(new HttpRequest('GET', API.portal.student(1).overview, { headers: new HttpHeaders({ Authorization: 'Bearer portal-t' }) }), next).subscribe());
    expect(passed!.headers.get('Authorization')).toBe('Bearer portal-t');
    expect(passed!.headers.get('Accept-Language')).toBe('ar');
  });

  it('an expired token: one refresh, one retry with the new token', async () => {
    const { h, session, api } = world({
      [`GET ${API.portal.student(7).marks}`]: (n: number) => (n === 1 ? apiError(401, 'token_expired') : { rows: [] }),
      [`POST ${API.portal.auth.refresh}`]: auth('fresh'),
    });
    session.signIn(auth('stale'));
    expect(await api.marks(7)).toEqual({ rows: [] });
    expect(h.requests.map((r) => [r.method, r.url, r.headers.get('Authorization')])).toEqual([
      ['GET', API.portal.student(7).marks, 'Bearer stale'],
      ['POST', API.portal.auth.refresh, null],
      ['GET', API.portal.student(7).marks, 'Bearer fresh'],
    ]);
  });

  it('a number that lost its students / was revoked: the session ends at once, no refresh', async () => {
    for (const code of ['portal_no_access', 'portal_revoked'] as const) {
      const { h, session, api } = world({ [`GET ${API.portal.children}`]: apiError(401, code) });
      session.signIn(auth('t'));
      await expect(api.children()).rejects.toMatchObject({ status: 401 });
      expect(session.state()).toBe('out');
      expect(session.ended()).toBe(code);
      expect(h.requests.some((r) => r.url === API.portal.auth.refresh)).toBe(false);
    }
  });

  it('a refresh that fails after a 401 signs out (the session expired)', async () => {
    const { session, api } = world({
      [`GET ${API.portal.sessions}`]: apiError(401, 'token_revoked'),
      [`POST ${API.portal.auth.refresh}`]: apiError(401, 'refresh_reused'),
    });
    session.signIn(auth('t'));
    await expect(api.sessions()).rejects.toBeInstanceOf(NoPortalSession);
    expect(session.state()).toBe('out');
    expect(session.ended()).toBe('expired');
  });

  it('writes carry X-ECMS; the devices: list, end one, end the others', async () => {
    const { h, session, api } = world({
      [`GET ${API.portal.sessions}`]: [],
      [`DELETE ${API.portal.sessions}`]: noContent(),
      [`DELETE ${API.portal.session(5)}`]: noContent(),
    });
    session.signIn(auth('t'));
    await api.sessions();
    await api.endSession(5);
    await api.endOtherSessions();
    expect(h.requests.map((r) => [r.method, r.url, r.headers.get('X-ECMS')])).toEqual([
      ['GET', API.portal.sessions, null],
      ['DELETE', API.portal.session(5), '1'],
      ['DELETE', API.portal.sessions, '1'],
    ]);
  });
});

describe('the privacy notice gate', () => {
  it('signed in without the current notice → required; «موافق» posts the required version and the gate opens', async () => {
    const { h, session, api } = world({ [`POST ${API.portal.notice}`]: me(1) });
    session.signIn(auth('t', null));
    expect(session.noticeRequired()).toBe(true);
    session.me.set(await api.acceptNotice(session.me()!.notice.required));
    expect(h.requests[0]!.body).toEqual({ version: 1 });
    expect(session.noticeRequired()).toBe(false);
  });

  it('a data call refused for the notice (a new version) brings the notice back with the server\'s version', async () => {
    const { session, api } = world({
      [`GET ${API.portal.children}`]: apiError(403, 'portal_notice_required'),
      [`GET ${API.portal.me}`]: { ...me(1), notice: { required: 2, accepted: 1 } },
    });
    session.signIn(auth('t', 1));
    expect(session.noticeRequired()).toBe(false);
    await expect(api.children()).rejects.toMatchObject({ status: 403 });
    expect(session.noticeRequired()).toBe(true);
    await flush();
    expect(session.me()?.notice).toEqual({ required: 2, accepted: 1 });
    expect(session.state()).toBe('in');
  });
});
