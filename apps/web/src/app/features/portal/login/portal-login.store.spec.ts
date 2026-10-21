import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { API, PORTAL_ERRORS, type PortalAuthConfig, type PortalAuthResponse } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { apiError, portalHarness, type Reply } from '../portal-harness.testing';
import { PortalSession } from '../portal-session';
import { PortalLoginStore } from './portal-login.store';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';
const config = (otp = true): PortalAuthConfig => ({
  center: { nameAr: 'مركز النور', nameEn: null, logoUrl: null },
  theme: { primary: '#DC0022', accent: '#444444', radius: 'm', fontPair: 'rubik', surface: '#FFFFFF', surface2: '#F5F5F4', ink: '#2B2B2B', muted: '#6B6B6B', onPrimary: '#FFFFFF', onAccent: '#FFFFFF', headerStyle: 'solid', buttonShape: 'rounded', shadow: 'soft' },
  otp: { available: otp, smsFallback: false, codeLength: 6, resendAfterSec: 60, expiresInSec: 300 },
  allowStudents: true, allowGuardians: true, privacyNoticeVersion: 1, manifestUrl: API.portal.auth.manifest,
});
const signedIn: PortalAuthResponse = { accessToken: 'portal-t', expiresIn: 900, me: { phoneMasked: '010****5678', lang: 'ar', notice: { required: 1, accepted: null }, studentCount: 2 } };

function harness(answer: (url: string, body: Record<string, unknown>) => Reply) {
  const h = portalHarness((req) => answer(req.url, (req.body ?? {}) as Record<string, unknown>), [PortalSession, PortalApi, PortalLoginStore]);
  const store = h.injector.get(PortalLoginStore);
  const session = h.injector.get(PortalSession);
  let clock = 1_000_000;
  store.now = () => clock;
  return { h, store, session, tick: (ms: number) => (clock += ms), now: () => clock };
}

describe('PortalLoginStore: «الدخول إلى البوابة»', () => {
  it('codes on → the number form; codes off → «اطلب رابط الدخول من المركز» (no request)', async () => {
    const on = harness(() => ({}));
    await on.store.init(config(true), null);
    expect(on.store.step()).toBe('phone');
    const off = harness(() => ({}));
    await off.store.init(config(false), null);
    expect(off.store.step()).toBe('off');
    expect(off.h.requests).toHaveLength(0);
  });

  it('a number that is not an Egyptian mobile is refused here, without a request', async () => {
    const { h, store } = harness(() => ({}));
    await store.init(config(), null);
    store.phoneText.set('02 2345 6789');
    expect(await store.requestCode('ar')).toBe(false);
    expect(store.error()).toMatchObject({ key: 'portal.errors.invalidPhone' });
    expect(h.requests).toHaveLength(0);
  });

  it('«إرسال الرمز»: any written form → E.164, X-ECMS, the code step with the countdown — the same for every number', async () => {
    const { h, store, now } = harness(() => ({ challengeId: 'c-1', resendAfterSec: 60, expiresInSec: 300 }));
    await store.init(config(), null);
    store.phoneText.set('٠١٠ ١٢٣٤ ٥٦٧٨');
    expect(await store.requestCode('en')).toBe(true);
    expect(h.requests[0]!.url).toBe(API.portal.auth.request);
    expect(h.requests[0]!.body).toEqual({ phone: '+201012345678', lang: 'en' });
    expect(h.requests[0]!.headers.get('X-ECMS')).toBe('1');
    expect(store.step()).toBe('code');
    expect(store.phone()).toBe('+201012345678');
    expect(store.resendAt()).toBe(now() + 60_000);
  });

  it('a wrong code: the attempts left; the right one signs in (the session holds the token, the notice still to accept)', async () => {
    let n = 0;
    const { store, session, h } = harness((url) => {
      if (url === API.portal.auth.request) return { challengeId: 'c-1', resendAfterSec: 60, expiresInSec: 300 };
      return ++n === 1 ? apiError(400, 'otp_invalid', { attemptsLeft: 4 }) : signedIn;
    });
    await store.init(config(), null);
    store.phoneText.set('01012345678');
    await store.requestCode('ar');
    expect(await store.verify('12345')).toBe(false); // not 6 digits: nothing sent
    expect(await store.verify('111111')).toBe(false);
    expect(store.error()).toEqual({ kind: 'key', key: 'portal.errors.otpInvalidLeft', params: { n: 4 }, code: 'otp_invalid' });
    expect(await store.verify('246810')).toBe(true);
    expect(h.requests.at(-1)!.body).toEqual({ challengeId: 'c-1', phone: '+201012345678', code: '246810' });
    expect(session.state()).toBe('in');
    expect(session.noticeRequired()).toBe(true);
  });

  it('locked after repeated failures: the friendly MSA text, the form stays', async () => {
    const { store } = harness(() => apiError(429, 'portal_locked'));
    await store.init(config(), null);
    store.phoneText.set('01012345678');
    expect(await store.requestCode('ar')).toBe(false);
    expect(store.step()).toBe('phone');
    expect(store.error()).toEqual({ kind: 'text', text: PORTAL_ERRORS.portal_locked.message, code: 'portal_locked' });
  });

  it('codes went off since the page opened (503 portal_otp_unavailable) → the login-link guidance', async () => {
    const { store } = harness(() => apiError(503, 'portal_otp_unavailable'));
    await store.init(config(), null);
    store.phoneText.set('01012345678');
    await store.requestCode('ar');
    expect(store.step()).toBe('off');
    expect(store.otpAvailable()).toBe(false);
    expect(store.error()?.code).toBe('portal_otp_unavailable');
  });

  it('«إعادة إرسال الرمز» resends the challenge; too early moves the countdown to the API\'s', async () => {
    let n = 0;
    const { h, store, now } = harness((_url, body) => {
      if (!body['resendOf']) return { challengeId: 'c-1', resendAfterSec: 60, expiresInSec: 300 };
      return ++n === 1 ? apiError(429, 'otp_resend_too_soon', { retryAfterSec: 12 }) : { challengeId: 'c-1', resendAfterSec: 60, expiresInSec: 300 };
    });
    await store.init(config(), null);
    store.phoneText.set('01012345678');
    await store.requestCode('ar');
    expect(await store.resend('ar')).toBe(false);
    expect(store.resendAt()).toBe(now() + 12_000);
    expect(await store.resend('ar')).toBe(true);
    expect(store.resent()).toBe(true);
    expect(h.requests.at(-1)!.body).toEqual({ phone: '+201012345678', lang: 'ar', resendOf: 'c-1' });
  });

  it('«تغيير الرقم» goes back to the number', async () => {
    const { store } = harness(() => ({ challengeId: 'c-1', resendAfterSec: 60, expiresInSec: 300 }));
    await store.init(config(), null);
    store.phoneText.set('01012345678');
    await store.requestCode('ar');
    store.back();
    expect(store.step()).toBe('phone');
    expect(store.challengeId()).toBeNull();
  });
});

describe('PortalLoginStore: a staff login link (#t=)', () => {
  it('a valid link is posted once (X-ECMS) and signs in', async () => {
    const { h, store, session } = harness(() => signedIn);
    expect(await store.init(config(), TOKEN)).toBe(true);
    expect(h.requests.map((r) => [r.url, r.body, r.headers.get('X-ECMS')])).toEqual([[API.portal.auth.link, { token: TOKEN }, '1']]);
    expect(session.state()).toBe('in');
  });

  it('a token that cannot be one: «رابط الدخول غير صالح…» without a request, then the number form', async () => {
    const { h, store } = harness(() => signedIn);
    expect(await store.init(config(), 'short')).toBe(false);
    expect(h.requests).toHaveLength(0);
    expect(store.error()).toMatchObject({ kind: 'text', text: PORTAL_ERRORS.portal_link_invalid.message });
    expect(store.linkFailed()).toBe(true);
    expect(store.step()).toBe('phone');
  });

  it('a used / expired link (400 portal_link_invalid): the reason, then the form — or the guidance while codes are off', async () => {
    const on = harness(() => apiError(400, 'portal_link_invalid'));
    expect(await on.store.init(config(true), TOKEN)).toBe(false);
    expect(on.store.step()).toBe('phone');
    expect(on.store.error()?.code).toBe('portal_link_invalid');
    const off = harness(() => apiError(400, 'portal_link_invalid'));
    expect(await off.store.init(config(false), TOKEN)).toBe(false);
    expect(off.store.step()).toBe('off');
    const locked = harness(() => apiError(429, 'portal_locked'));
    await locked.store.init(config(true), TOKEN);
    expect(locked.store.error()?.code).toBe('portal_locked');
  });
});
