import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import type {
  SaasPlansResponse, SignupCompleteRequest, SignupStartRequest, SignupStartResponse, SignupStatusResponse, SignupVerifyResponse,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { type FormTokenResponse, SignupApi, type SignupConfig } from './signup-api';
import { type SignupDetails, SignupStore, pollDelayMs } from './signup.store';

const PLANS: SaasPlansResponse = {
  vatRate: 0.14,
  currency: 'EGP',
  plans: [
    { code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional' }, tagline: { ar: '', en: '' }, features: [], highlight: true, trialDays: 14, prices: [{ period: 'month', amountGross: 1140, currency: 'EGP' }] },
    { code: 'lite', name: { ar: 'خفيفة', en: 'Lite' }, tagline: { ar: '', en: '' }, features: [], highlight: false, trialDays: 7, prices: [] },
  ],
};
const DETAILS: SignupDetails = { ownerName: '  محمد صديق ', phone: '+201012345678', terms: true, privacy: true, marketing: false, website: '' };
const CENTER: SignupCompleteRequest = { centerNameAr: 'مركز النور', slug: 'nour-center', governorate: 'giza', studentsRange: '50_150', password: 'Kdmw-pq92zrT' };
const apiError = (status: number, code?: string, details?: Record<string, unknown>) =>
  new HttpErrorResponse({ status, error: code ? { statusCode: status, code, details } : null });

/** The store over a fake SignupApi (the HTTP layer itself: signup-api.spec.ts). */
function harness(config: Partial<SignupConfig> | null = { mode: 'instant', texts: null, legalVersions: { terms: '1.0', privacy: '1.0' } }) {
  const ui = { lang: 'ar' as 'ar' | 'en' };
  const api = {
    config: vi.fn(async () => {
      if (!config) throw apiError(404);
      return config as SignupConfig;
    }),
    // minSec 0: the tests do not wait for the time trap (its own test below does)
    formToken: vi.fn(async (): Promise<FormTokenResponse> => ({ token: 'ft-1', minSec: 0, maxAgeSec: 7200 })),
    plans: vi.fn(async () => PLANS),
    start: vi.fn(async (_b: SignupStartRequest): Promise<SignupStartResponse> => ({ signupId: 'pub-1', mode: 'instant', otp: { channel: 'sms', resendAfterSec: 60, expiresInSec: 300 } })),
    resend: vi.fn(async () => ({ channel: 'whatsapp' as const, resendAfterSec: 60, expiresInSec: 300 })),
    verify: vi.fn(async (): Promise<SignupVerifyResponse> => ({ token: 'signup-jwt', existingCenters: [] })),
    complete: vi.fn(async (): Promise<SignupStatusResponse> => ({ signupId: 'pub-1', status: 'provisioning', provision: null, handoffUrl: null, centerUrl: null })),
    status: vi.fn(async (): Promise<SignupStatusResponse> => ({
      signupId: 'pub-1', status: 'done', provision: null, handoffUrl: 'https://nour-center.ecms.tadreb.live/admin/login#handoff=a.b.c', centerUrl: 'https://nour-center.ecms.tadreb.live',
    })),
    slug: vi.fn(),
  };
  const injector = Injector.create({
    providers: [
      { provide: SignupApi, useValue: api },
      { provide: I18nService, useValue: { lang: () => ui.lang } },
    ],
  });
  const store = runInInjectionContext(injector, () => new SignupStore());
  let clock = 1_000_000;
  store.now = () => clock;
  store.pollMs = 0;
  return { api, store, ui, tick: (ms: number) => (clock += ms), destroy: () => (injector as unknown as { destroy(): void }).destroy() };
}

const URL_Q = (s: string) => new URLSearchParams(s);
const CONSENTED = 'ecms_consent=v1.10.1760000000; _ecms_cid=cid-1234567890';

describe('SignupStore: the wizard over the signup API', () => {
  it('init reads the arrival and the config; the plan of the CTA wins, else the highlighted one', async () => {
    const { store, api } = harness({ mode: 'assisted', texts: null });
    await store.init(URL_Q('plan=lite&period=year&utm_source=fb'), CONSENTED);
    expect(api.config).toHaveBeenCalledTimes(1);
    expect(store.ready()).toBe(true);
    expect(store.state()).toMatchObject({ step: 'details', flow: 'assisted' });
    expect(store.plan()?.code).toBe('lite');
    expect(store.period()).toBe('year');

    const other = harness();
    await other.store.init(URL_Q('plan=unknown'), '');
    expect(other.store.plan()?.code).toBe('standard');
    expect(other.store.period()).toBe('month');
  });

  it('mode off → the closed step; no config endpoint → instant until step 1 says otherwise', async () => {
    const off = harness({ mode: 'off', texts: null });
    await off.store.init(URL_Q(''), '');
    expect(off.store.state().step).toBe('closed');

    const none = harness(null);
    await none.store.init(URL_Q(''), '');
    expect(none.store.ready()).toBe(true);
    expect(none.store.state()).toMatchObject({ step: 'details', flow: 'instant' });
    expect(none.store.modeKnown()).toBe(false);
    expect(off.store.modeKnown()).toBe(true);
  });

  it('start sends the consents with their versions, the plan, utm, cid, lang, honeypot and time trap', async () => {
    const { store, api } = harness();
    await store.init(URL_Q('plan=standard&period=month&utm_source=fb&utm_campaign=launch'), CONSENTED);
    expect(await store.start(DETAILS)).toBe(true);
    expect(api.start).toHaveBeenCalledWith({
      ownerName: 'محمد صديق',
      phone: '+201012345678',
      consents: { terms: true, privacy: true, marketing: false, versions: { terms: '1.0', privacy: '1.0' } },
      planCode: 'standard',
      period: 'month',
      utm: { source: 'fb', campaign: 'launch' },
      cid: 'cid-1234567890',
      lang: 'ar',
      website: '',
      formToken: 'ft-1',
    });
    expect(store.state()).toMatchObject({ step: 'otp', signupId: 'pub-1' });
    expect(store.otp()?.channel).toBe('sms');
    expect(store.resendAt()).toBe(1_000_000 + 60_000);
  });

  it('no analytics consent → no cid', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '_ecms_cid=cid-1234567890');
    await store.start(DETAILS);
    expect(api.start.mock.calls[0]![0].cid).toBeNull();
  });

  it('the caps switch to assisted: straight to the center step with the notice', async () => {
    const { store, api } = harness();
    api.start.mockResolvedValueOnce({ signupId: 'pub-2', mode: 'assisted', otp: null });
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    expect(store.state()).toMatchObject({ step: 'center', flow: 'assisted' });
    expect(store.capsSwitched()).toBe(true);

    // without the config the mode was never known: assisted is what the platform runs, not a switch
    const unknown = harness(null);
    unknown.api.start.mockResolvedValueOnce({ signupId: 'pub-2', mode: 'assisted', otp: null });
    await unknown.store.init(URL_Q(''), '');
    await unknown.store.start(DETAILS);
    expect(unknown.store.state()).toMatchObject({ step: 'center', flow: 'assisted' });
    expect(unknown.store.capsSwitched()).toBe(false);
  });

  it('the time trap: sent once old enough, dropped once too old, absent when it could not be fetched', async () => {
    const { store, api, tick } = harness();
    api.formToken.mockResolvedValueOnce({ token: 'ft-2', minSec: 3, maxAgeSec: 7200 });
    await store.init(URL_Q(''), '');
    tick(4_000);
    await store.start(DETAILS);
    expect(api.start.mock.calls[0]![0].formToken).toBe('ft-2');

    const stale = harness();
    await stale.store.init(URL_Q(''), '');
    stale.tick(7200_000);
    await stale.store.start(DETAILS);
    expect(stale.api.start.mock.calls[0]![0]).not.toHaveProperty('formToken');

    const none = harness();
    none.api.formToken.mockRejectedValueOnce(apiError(404));
    await none.store.init(URL_Q(''), '');
    expect(none.store.ready()).toBe(true);
    await none.store.start(DETAILS);
    expect(none.api.start.mock.calls[0]![0]).not.toHaveProperty('formToken');

    // filled faster than minSec (autofill): the rest of the wait, then sent
    const fast = harness();
    fast.api.formToken.mockResolvedValueOnce({ token: 'ft-3', minSec: 0.05, maxAgeSec: 7200 });
    await fast.store.init(URL_Q(''), '');
    const t0 = Date.now();
    await fast.store.start(DETAILS);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(fast.api.start.mock.calls[0]![0].formToken).toBe('ft-3');
  });

  it('resend waits for the countdown, then goes by WhatsApp and restarts it', async () => {
    const { store, api, tick } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    expect(await store.resend()).toBe(false);
    expect(api.resend).not.toHaveBeenCalled();
    tick(60_000);
    expect(await store.resend()).toBe(true);
    expect(api.resend).toHaveBeenCalledWith('pub-1');
    expect(store.resent()).toBe(true);
    expect(store.otp()?.channel).toBe('whatsapp');
    expect(store.resendAt()).toBe(1_060_000 + 60_000);
  });

  it('verify keeps the token in memory only and moves on; a wrong code stays with the attempts left', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    api.verify.mockRejectedValueOnce(apiError(422, 'otp_invalid', { attemptsLeft: 3 }));
    expect(await store.verify('111111')).toBe(false);
    expect(store.error()).toMatchObject({ key: 'signup.errors.otp_invalid_left', params: { n: 3 } });
    expect(store.state().step).toBe('otp');

    expect(await store.verify('123456')).toBe(true);
    expect(api.verify).toHaveBeenLastCalledWith('pub-1', { code: '123456' });
    expect(store.state()).toMatchObject({ step: 'center', token: 'signup-jwt' });
    expect(store.error()).toBeNull();
  });

  it('a phone that owns a center ends on the exists step', async () => {
    const { store, api } = harness();
    api.verify.mockResolvedValueOnce({ token: 't', existingCenters: [{ slug: 'nour', nameAr: 'مركز النور', nameEn: null, url: 'https://nour.ecms.tadreb.live/admin/login' }] });
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    expect(store.state().step).toBe('exists');
    expect(store.existing()).toHaveLength(1);
  });

  it('complete sends the token, then polls the status until the handoff link arrives', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    expect(await store.complete(CENTER)).toBe(true);
    expect(api.complete).toHaveBeenCalledWith('pub-1', { ...CENTER, lang: 'ar' }, 'signup-jwt');
    expect(store.state().step).toBe('provision');
    await vi.waitFor(() => expect(store.result()?.status).toBe('done'));
    expect(api.status).toHaveBeenCalledWith('pub-1', 'signup-jwt');
    expect(store.result()?.handoffUrl).toContain('#handoff=');
  });

  it('«الدخول إلى مركزك» after the 120 s link lapsed: a fresh handoff first; a fresh one is not asked for', async () => {
    const { store, api, tick } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    await store.complete(CENTER);
    await vi.waitFor(() => expect(store.result()?.handoffUrl).toContain('#handoff=a.b.c'));
    const polls = api.status.mock.calls.length;

    tick(30_000);
    await store.refreshHandoff();
    expect(api.status).toHaveBeenCalledTimes(polls); // still fresh

    api.status.mockResolvedValueOnce({
      signupId: 'pub-1', status: 'done', provision: null, handoffUrl: 'https://nour-center.ecms.tadreb.live/admin/login#handoff=d.e.f', centerUrl: 'https://nour-center.ecms.tadreb.live',
    });
    tick(90_000);
    await store.refreshHandoff();
    expect(api.status).toHaveBeenCalledTimes(polls + 1);
    expect(api.status).toHaveBeenLastCalledWith('pub-1', 'signup-jwt');
    expect(store.result()?.handoffUrl).toContain('#handoff=d.e.f');

    // past the API's window: no link any more (the page falls back to the sign-in page)
    api.status.mockResolvedValueOnce({ signupId: 'pub-1', status: 'done', provision: null, handoffUrl: null, centerUrl: 'https://nour-center.ecms.tadreb.live' });
    tick(200_000);
    await store.refreshHandoff();
    expect(store.result()?.handoffUrl).toBeNull();
  });

  it('polling gives up after maxPollMs (the slow card) and stops when the page goes away', async () => {
    const { store, api, destroy, tick } = harness();
    // every poll takes 70 s of the (fake) clock: polls at 0, 70, 140, 210 and 280 s, then the five minutes are over
    api.status.mockImplementation(async () => {
      tick(70_000);
      return { signupId: 'pub-1', status: 'provisioning', provision: null, handoffUrl: null, centerUrl: null };
    });
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    await store.complete(CENTER);
    await vi.waitFor(() => expect(store.pollTimedOut()).toBe(true));
    expect(api.status).toHaveBeenCalledTimes(5);

    const second = harness();
    second.api.status.mockResolvedValue({ signupId: 'pub-1', status: 'provisioning', provision: null, handoffUrl: null, centerUrl: null });
    second.store.pollMs = 5;
    await second.store.init(URL_Q(''), '');
    await second.store.start(DETAILS);
    await second.store.verify('123456');
    await second.store.complete(CENTER);
    second.destroy();
    const calls = second.api.status.mock.calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(second.api.status.mock.calls.length).toBe(calls);
    destroy();
  });

  it('assisted: complete without a token ends on «تم استلام طلبك», nothing polled', async () => {
    const { store, api } = harness({ mode: 'assisted', texts: null });
    api.start.mockResolvedValueOnce({ signupId: 'pub-3', mode: 'assisted', otp: null });
    api.complete.mockResolvedValueOnce({ signupId: 'pub-3', status: 'awaiting_approval', provision: null, handoffUrl: null, centerUrl: null });
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.complete(CENTER);
    expect(api.complete).toHaveBeenCalledWith('pub-3', { ...CENTER, lang: 'ar' }, null);
    expect(store.state().step).toBe('received');
    expect(api.status).not.toHaveBeenCalled();
  });

  it('the wizard\'s language is the owner\'s: start sends it, complete sends the language shown then (switched or not)', async () => {
    const { store, api, ui } = harness({ mode: 'assisted', texts: null });
    api.start.mockResolvedValueOnce({ signupId: 'pub-4', mode: 'assisted', otp: null });
    ui.lang = 'en';
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    expect(api.start.mock.calls[0]![0]).toMatchObject({ lang: 'en' });
    api.complete.mockRejectedValueOnce(apiError(409, 'slug_taken'));
    expect(await store.complete(CENTER)).toBe(false);
    expect(api.complete).toHaveBeenLastCalledWith('pub-4', { ...CENTER, lang: 'en' }, null);
    // the visitor switched to Arabic on «بيانات مركزك» before sending again: the language of the moment wins
    ui.lang = 'ar';
    api.complete.mockResolvedValueOnce({ signupId: 'pub-4', status: 'awaiting_approval', provision: null, handoffUrl: null, centerUrl: null });
    expect(await store.complete(CENTER)).toBe(true);
    expect(api.complete).toHaveBeenLastCalledWith('pub-4', { ...CENTER, lang: 'ar' }, null);
    expect(store.state().step).toBe('received');
  });

  it('assisted «السابق» then step 1 unchanged: the same signup goes on; changed details start a new one', async () => {
    const { store, api } = harness({ mode: 'assisted', texts: null });
    api.start.mockResolvedValue({ signupId: 'pub-3', mode: 'assisted', otp: null });
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    store.back();
    expect(store.state()).toMatchObject({ step: 'details', signupId: 'pub-3' });
    expect(await store.start({ ...DETAILS, ownerName: 'محمد صديق' })).toBe(true);
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(store.state()).toMatchObject({ step: 'center', signupId: 'pub-3' });

    store.back();
    api.start.mockResolvedValueOnce({ signupId: 'pub-4', mode: 'assisted', otp: null });
    await store.start({ ...DETAILS, phone: '+201112345678' });
    expect(api.start).toHaveBeenCalledTimes(2);
    expect(store.state()).toMatchObject({ step: 'center', signupId: 'pub-4' });
  });

  it('an expired signup token goes back to step 1 (session notice), keeping what was typed', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    api.complete.mockRejectedValueOnce(apiError(401, 'signup_token_invalid'));
    expect(await store.complete(CENTER)).toBe(false);
    expect(store.state()).toMatchObject({ step: 'details', token: null, notice: 'session' });
    expect(store.details()?.phone).toBe('+201012345678');
    expect(store.error()).toBeNull();
  });

  it('signup_closed from any call ends on the off notice', async () => {
    const { store, api } = harness();
    api.start.mockRejectedValueOnce(apiError(403, 'signup_closed'));
    await store.init(URL_Q(''), '');
    expect(await store.start(DETAILS)).toBe(false);
    expect(store.state().step).toBe('closed');
  });

  it('a slug lost at the last moment stays on the center step with slug_taken', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    await store.verify('123456');
    api.complete.mockRejectedValueOnce(apiError(409, 'slug_taken'));
    await store.complete(CENTER);
    expect(store.state().step).toBe('center');
    expect(store.error()?.code).toBe('slug_taken');
  });

  it('the poll backs off: every pollMs for 30 s, then 2×, then 4× after two minutes', () => {
    expect([0, 29_999, 30_000, 119_999, 120_000, 290_000].map((t) => pollDelayMs(1500, t))).toEqual([1500, 1500, 3000, 3000, 6000, 6000]);
  });

  it('502 otp_delivery_failed on step 1: the same signup goes on to the code step, which offers the WhatsApp resend', async () => {
    const { store, api, tick } = harness();
    api.start.mockRejectedValueOnce(apiError(502, 'otp_delivery_failed', { signupId: 'pub-9', resendAfterSec: 45 }));
    await store.init(URL_Q(''), '');
    expect(await store.start(DETAILS)).toBe(true);
    expect(store.state()).toMatchObject({ step: 'otp', signupId: 'pub-9', flow: 'instant' });
    expect(store.sendFailed()).toBe(true);
    expect(store.error()).toBeNull();
    expect(store.otp()?.channel).toBeNull();
    expect(store.resendAt()).toBe(1_000_000 + 45_000);
    expect(store.details()?.phone).toBe('+201012345678');

    tick(45_000);
    expect(await store.resend()).toBe(true);
    expect(api.resend).toHaveBeenCalledWith('pub-9');
    expect(store.sendFailed()).toBe(false);
    expect(api.start).toHaveBeenCalledTimes(1); // never a second signup

    // without the signup's id in the details: an ordinary error on step 1
    const other = harness();
    other.api.start.mockRejectedValueOnce(apiError(502, 'otp_delivery_failed'));
    await other.store.init(URL_Q(''), '');
    expect(await other.store.start(DETAILS)).toBe(false);
    expect(other.store.state().step).toBe('details');
    expect(other.store.error()?.key).toBe('signup.errors.otp_delivery_failed');
  });

  it('a resend the API refuses for good (challenge too old / used, signup moved on) starts over at step 1', async () => {
    for (const code of ['otp_expired', 'otp_invalid', 'signup_bad_state']) {
      const { store, api, tick } = harness();
      await store.init(URL_Q(''), '');
      await store.start(DETAILS);
      tick(60_000);
      api.resend.mockRejectedValueOnce(apiError(code === 'otp_invalid' ? 422 : 410, code));
      expect(await store.resend(), code).toBe(false);
      expect(store.state(), code).toMatchObject({ step: 'details', signupId: null, notice: 'session' });
      expect(store.error(), code).toBeNull();
    }
  });

  it('«انتظر قليلًا»: the API\'s own countdown (retryAfterSec) replaces the wizard\'s', async () => {
    const { store, api, tick } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    tick(60_000);
    api.resend.mockRejectedValueOnce(apiError(429, 'otp_resend_too_soon', { retryAfterSec: 20 }));
    expect(await store.resend()).toBe(false);
    expect(store.state().step).toBe('otp');
    expect(store.error()?.code).toBe('otp_resend_too_soon');
    expect(store.resendAt()).toBe(1_060_000 + 20_000);
  });

  it('verify on a signup that left `otp_sent` (expired meanwhile) starts over; a code error stays on the step', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    await store.start(DETAILS);
    api.verify.mockRejectedValueOnce(apiError(429, 'otp_attempts_exceeded'));
    expect(await store.verify('111111')).toBe(false);
    expect(store.state().step).toBe('otp');
    expect(store.error()?.key).toBe('signup.errors.otp_attempts_exceeded');
    api.verify.mockRejectedValueOnce(apiError(409, 'signup_bad_state'));
    expect(await store.verify('123456')).toBe(false);
    expect(store.state()).toMatchObject({ step: 'details', notice: 'session' });
  });

  it('form_rejected: a fresh time trap is fetched, so the next try can pass', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    api.start.mockRejectedValueOnce(apiError(422, 'form_rejected', { reason: 'invalid' }));
    api.formToken.mockResolvedValueOnce({ token: 'ft-new', minSec: 0, maxAgeSec: 7200 });
    expect(await store.start(DETAILS)).toBe(false);
    expect(store.error()?.key).toBe('signup.errors.form_rejected');
    expect(api.formToken).toHaveBeenCalledTimes(2);
    expect(await store.start(DETAILS)).toBe(true);
    expect(api.start.mock.calls[1]![0].formToken).toBe('ft-new');
  });

  it('one call at a time (a double click sends once)', async () => {
    const { store, api } = harness();
    await store.init(URL_Q(''), '');
    const [a, b] = await Promise.all([store.start(DETAILS), store.start(DETAILS)]);
    expect([a, b].sort()).toEqual([false, true]);
    expect(api.start).toHaveBeenCalledTimes(1);
  });
});
