import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  HANDOFF_TTL_SEC, OTP_LIMITS,
  type FoundCenter, type OtpChallengeInfo, type SaasErrorCode, type SaasPeriod, type SaasPlansResponse, type SaasPublicPlan, type SaasUtm, type SaasFirstTouch,
  type SignupCompleteRequest, type SignupStartResponse, type SignupStatusResponse, type StudentsRange,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { type FormTokenResponse, SignupApi, type SignupConfig } from './signup-api';
import { type QueryLike, type StorageLike, readAnalyticsCid, readFirstTouch, readPlanChoice, readSessionUtm, readUtm } from './signup-context';
import { SESSION_LOST_CODES, deliveryFailure, retryAfterSec, signupError, type SignupError } from './signup-errors';
import { type SignupEvent, type SignupState, initialSignupState, signupReduce } from './signup.machine';

/** The tab's storages (site.js's `ecms_utm` / `ecms_ft`); null where storage is off (never throws). */
function browserStorage(): { session: StorageLike | null; local: StorageLike | null } {
  const of = (get: () => Storage): StorageLike | null => {
    try {
      return get() ?? null;
    } catch {
      return null;
    }
  };
  return { session: of(() => globalThis.sessionStorage), local: of(() => globalThis.localStorage) };
}

/** Step 1 as the visitor filled it. */
export interface SignupDetails {
  ownerName: string;
  /** E.164 (normalizeEgMobile) */
  phone: string;
  terms: boolean;
  privacy: boolean;
  marketing: boolean;
  /** the honeypot: must stay empty */
  website: string;
}

/** What step 3 keeps when the visitor goes back a step or the signup session expires (never the password). */
export interface CenterDraft {
  centerNameAr: string;
  centerNameEn: string;
  slug: string;
  /** the visitor typed their own slug (it stops following the name) */
  slugEdited: boolean;
  governorate: string | null;
  studentsRange: StudentsRange | null;
}

/** Step 1 as sent and as now typed say the same (the honeypot aside). */
function sameDetails(a: SignupDetails, b: SignupDetails): boolean {
  return a.ownerName.trim() === b.ownerName.trim() && a.phone === b.phone && a.terms === b.terms && a.privacy === b.privacy && a.marketing === b.marketing;
}

/** Signup statuses after which «تجهيز مركزك» stops polling. */
const FINAL_STATUSES = new Set(['done', 'failed', 'rejected', 'expired']);

/**
 * The code challenge itself is gone (older than the API's 15-minute resend window, used, or the signup left `otp_sent`):
 * «إعادة الإرسال» / «تأكيد» can never work again, so the wizard starts over at step 1 (a new code is sent).
 */
const RESEND_LOST_CODES: readonly SaasErrorCode[] = ['otp_expired', 'otp_invalid', 'signup_bad_state'];
const VERIFY_LOST_CODES: readonly SaasErrorCode[] = ['signup_bad_state'];

/**
 * «تجهيز مركزك» polls GET …/status every `pollMs` for the first 30 s (provisioning usually ends within them), then
 * every 2×, then 4× (a slow provisioning does not cost a request a second and a half for five minutes).
 */
export function pollDelayMs(base: number, elapsedMs: number): number {
  return elapsedMs < 30_000 ? base : elapsedMs < 120_000 ? base * 2 : base * 4;
}

/**
 * The /signup wizard's state and its calls (provided by SignupPage; signup.store.spec.ts drives it over a fake API).
 * Holds only what the steps need, in memory: the `signup` token lives in `state().token` and nowhere else (never
 * storage, never the URL). The steps render from these signals and call the methods; the methods never throw (a
 * failure lands in `error()`, or moves the wizard: `signup_closed` → the off notice, an expired signup → step 1).
 */
@Injectable()
export class SignupStore {
  private api = inject(SignupApi);
  private i18n = inject(I18nService);
  private destroyed = false;

  /** the provisioning poll's first interval (pollDelayMs backs off from it); tests shorten it */
  pollMs = 1500;
  /** five minutes of polling, then the «يستغرق التجهيز وقتًا أطول» card (the team is alerted by the API anyway) */
  maxPollMs = 5 * 60_000;
  /** the clock (tests replace it) */
  now: () => number = () => Date.now();

  readonly state = signal<SignupState>(initialSignupState('instant'));
  /** false until the config call answered (or failed): the page shows a skeleton until then */
  readonly ready = signal(false);
  readonly config = signal<SignupConfig | null>(null);
  /**
   * the configured mode is known (the config call answered); until then the wizard shows the instant flow with
   * wording that fits both (SignupStartResponse.mode decides)
   */
  readonly modeKnown = computed(() => !!this.config()?.mode);
  readonly plans = signal<SaasPlansResponse | null>(null);
  readonly busy = signal(false);
  readonly error = signal<SignupError | null>(null);

  /** what step 1 sent (kept for «تغيير الرقم», the code step's text and the failure card) */
  readonly details = signal<SignupDetails | null>(null);
  /** the flow is known: from the config, or from step 1's answer (a session that expired goes back to step 1) */
  readonly flowKnown = computed(() => this.modeKnown() || this.details() !== null);
  /** step 3 as typed so far (CenterStep) */
  readonly centerDraft = signal<CenterDraft | null>(null);
  readonly otp = signal<OtpChallengeInfo | null>(null);
  /** epoch ms from which «إعادة الإرسال» is allowed */
  readonly resendAt = signal(0);
  /** a new code went out by WhatsApp */
  readonly resent = signal(false);
  /**
   * step 1 was accepted but its code could not be delivered (502 otp_delivery_failed with the signup's id): the code
   * step says so and offers «إعادة الإرسال» by WhatsApp after the countdown, or «تغيير الرقم»
   */
  readonly sendFailed = signal(false);
  /** the server switched an instant signup to assisted (hourly / daily caps) */
  readonly capsSwitched = signal(false);
  /** step 4: the latest status; `pollTimedOut` when it never finished */
  readonly result = signal<SignupStatusResponse | null>(null);
  readonly pollTimedOut = signal(false);
  /** when the current `result().handoffUrl` arrived (this.now()): the link lives HANDOFF_TTL_SEC */
  private handoffAt = 0;

  private choice: { planCode?: string; period?: SaasPeriod } = {};
  private utm: SaasUtm | undefined;
  private utmFirst: SaasFirstTouch | undefined;
  private cid: string | null = null;
  /** the time trap of step 1 and when it arrived (this.now()) */
  private formToken: (FormTokenResponse & { at: number }) | null = null;

  /** the plan of the pricing CTA (or the highlighted public plan, else the first) for the summary card */
  readonly plan = computed<SaasPublicPlan | null>(() => {
    const plans = this.plans()?.plans ?? [];
    return plans.find((p) => p.code === this.choice.planCode) ?? plans.find((p) => p.highlight) ?? plans[0] ?? null;
  });
  readonly period = computed<SaasPeriod>(() => this.choice.period ?? 'month');
  readonly existing = computed<FoundCenter[]>(() => this.state().existing);

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  /**
   * Read the arrival (`?plan=&period=`, `utm_*` — the URL's, else the tab session's — the analytics id and the first
   * touch, both with analytics consent only) and load the config and the plans.
   */
  async init(query: QueryLike, cookies: string, storage: { session: StorageLike | null; local: StorageLike | null } = browserStorage()): Promise<void> {
    this.choice = readPlanChoice(query);
    this.utm = readUtm(query) ?? readSessionUtm(storage.session);
    this.utmFirst = readFirstTouch(cookies, storage.local);
    this.cid = readAnalyticsCid(cookies);
    const [config] = await Promise.all([
      this.api.config().catch(() => null),
      this.api.plans().then((p) => this.plans.set(p), () => undefined),
      this.api.formToken().then((t) => (this.formToken = t?.token ? { ...t, at: this.now() } : null), () => undefined),
    ]);
    if (config?.mode) {
      this.config.set(config);
      this.state.set(initialSignupState(config.mode));
    }
    this.ready.set(true);
  }

  dispatch(e: SignupEvent): void {
    this.state.update((s) => signupReduce(s, e));
  }

  clearError(): void {
    this.error.set(null);
  }

  /**
   * Step 1 «بياناتك» → the code (instant) or the center step (assisted). Back on step 1 of an assisted signup
   * («السابق») with nothing changed, the same signup goes on (no second signup: the slug it holds stays its own).
   */
  async start(d: SignupDetails): Promise<boolean> {
    const s = this.state();
    const prev = this.details();
    if (s.signupId && s.flow === 'assisted' && prev && sameDetails(prev, d)) {
      this.error.set(null);
      this.dispatch({ type: 'started', signupId: s.signupId, mode: 'assisted' });
      return true;
    }
    return this.run(async () => {
      const cfg = this.config();
      const formToken = await this.usableFormToken();
      let res: SignupStartResponse;
      let sendFailed = false;
      try {
        res = await this.api.start({
          ownerName: d.ownerName.trim(),
          phone: d.phone,
          consents: { terms: d.terms, privacy: d.privacy, marketing: d.marketing, ...(cfg?.legalVersions ? { versions: { ...cfg.legalVersions } } : {}) },
          ...this.choice,
          ...(this.utm ? { utm: this.utm } : {}),
          ...(this.utmFirst ? { utmFirst: this.utmFirst } : {}),
          cid: this.cid,
          lang: this.i18n.lang(),
          website: d.website,
          ...(formToken ? { formToken } : {}),
        });
      } catch (e) {
        // the signup exists and its challenge too, only the first send failed: go on with it (a new start would be a
        // second signup and another send against the phone's limits)
        const failed = deliveryFailure(e);
        if (!failed) throw e;
        sendFailed = true;
        res = { signupId: failed.signupId, mode: 'instant', otp: { channel: null, resendAfterSec: failed.resendAfterSec, expiresInSec: OTP_LIMITS.ttlSec } };
      }
      this.details.set({ ...d, ownerName: d.ownerName.trim() });
      // only when instant was the configured mode: an unknown mode that turns out assisted is no switch
      this.capsSwitched.set(cfg?.mode === 'instant' && res.mode === 'assisted');
      this.otp.set(res.otp);
      this.resent.set(false);
      this.sendFailed.set(sendFailed);
      this.resendAt.set(this.now() + (res.otp?.resendAfterSec ?? OTP_LIMITS.resendCooldownSec) * 1000);
      this.dispatch({ type: 'started', signupId: res.signupId, mode: res.mode });
    });
  }

  /** «إعادة إرسال الرمز عبر واتساب» */
  async resend(): Promise<boolean> {
    const id = this.state().signupId;
    if (!id || this.now() < this.resendAt()) return false;
    return this.run(async () => {
      let otp: OtpChallengeInfo;
      try {
        otp = await this.api.resend(id);
      } catch (e) {
        // «انتظر قليلًا»: the API's own countdown wins (another tab, a clock that runs ahead)
        const wait = retryAfterSec(e);
        if (wait !== null) this.resendAt.set(this.now() + wait * 1000);
        throw e;
      }
      this.otp.set(otp);
      this.resent.set(true);
      this.sendFailed.set(false);
      this.resendAt.set(this.now() + (otp.resendAfterSec || OTP_LIMITS.resendCooldownSec) * 1000);
    }, RESEND_LOST_CODES);
  }

  /** Step 2 «تأكيد الرقم». */
  async verify(code: string): Promise<boolean> {
    const id = this.state().signupId;
    if (!id) return false;
    return this.run(async () => {
      const res = await this.api.verify(id, { code });
      this.dispatch({ type: 'verified', token: res.token, existing: res.existingCenters ?? [] });
    }, VERIFY_LOST_CODES);
  }

  /**
   * Step 3 «بيانات مركزك» → provisioning (instant) or «تم استلام طلبك» (assisted). The wizard's language goes with it:
   * the new owner's language in the center (signups.lang), the visitor may have switched it since step 1.
   */
  async complete(body: SignupCompleteRequest): Promise<boolean> {
    const s = this.state();
    if (!s.signupId) return false;
    const ok = await this.run(async () => {
      const res = await this.api.complete(s.signupId!, { ...body, lang: this.i18n.lang() }, s.token);
      this.setResult(res);
      this.dispatch({ type: 'completed', status: res.status });
    });
    if (ok && this.state().step === 'provision') void this.poll();
    return ok;
  }

  /** «تغيير الرقم» / «السابق» */
  back(): void {
    this.error.set(null);
    this.dispatch({ type: 'back' });
  }

  /** Start again from step 1 (another number). */
  restart(): void {
    this.error.set(null);
    this.result.set(null);
    this.dispatch({ type: 'restart' });
  }

  /**
   * «الدخول إلى مركزك» was pressed: the handoff link lives 120 s (HANDOFF_TTL_SEC), so when it is about to lapse
   * (the owner read the success card for a while) ask for a fresh one — the status call mints it with the signup token,
   * which lives 30 minutes. No link any more (the API's 10-minute window or cap) → the result says so, and the page
   * falls back to the sign-in page with the mobile prefilled. A failed call keeps the old link (the login page falls
   * back too).
   */
  async refreshHandoff(): Promise<void> {
    const r = this.result();
    const s = this.state();
    if (!r?.handoffUrl || !s.signupId || !s.token) return;
    if (this.now() - this.handoffAt < (HANDOFF_TTL_SEC - 20) * 1000) return;
    try {
      this.setResult(await this.api.status(s.signupId, s.token));
    } catch {
      /* keep it */
    }
  }

  private setResult(r: SignupStatusResponse): void {
    if (r.handoffUrl && r.handoffUrl !== this.result()?.handoffUrl) this.handoffAt = this.now();
    this.result.set(r);
  }

  /**
   * The time trap to send with step 1: the token fetched with the page, after its minimum age (a form filled by the
   * browser's autofill in under `minSec` waits the rest), or none once it is too old to pass (a page left open for
   * hours; the API accepts a missing token, the honeypot and its DB-counted limits stay).
   */
  private async usableFormToken(): Promise<string | null> {
    const t = this.formToken;
    if (!t) return null;
    const ageMs = this.now() - t.at;
    if (ageMs > (t.maxAgeSec - 30) * 1000) return null;
    const waitMs = t.minSec * 1000 + 250 - ageMs;
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    return t.token;
  }

  /** A fresh time trap after the API refused the form (form_rejected): the next try sends a token it can accept. */
  private async renewFormToken(): Promise<void> {
    try {
      const t = await this.api.formToken();
      this.formToken = t?.token ? { ...t, at: this.now() } : null;
    } catch {
      this.formToken = null;
    }
  }

  /** Step 4: follow provisioning until the center is ready (handoffUrl) or failed; backs off, gives up after maxPollMs. */
  private async poll(): Promise<void> {
    this.pollTimedOut.set(false);
    const started = this.now();
    while (!this.destroyed && this.now() - started < this.maxPollMs) {
      const current = this.result();
      if (current && FINAL_STATUSES.has(current.status) && (current.status !== 'done' || current.handoffUrl || current.centerUrl)) return;
      await new Promise((r) => setTimeout(r, pollDelayMs(this.pollMs, this.now() - started)));
      if (this.destroyed) return;
      const s = this.state();
      if (!s.signupId) return;
      try {
        this.setResult(await this.api.status(s.signupId, s.token));
      } catch {
        // a dropped poll is retried on the next tick
      }
    }
    if (!this.destroyed) this.pollTimedOut.set(true);
  }

  /**
   * One call: busy flag, error mapping and the moves some errors make. `lost` = more codes that end the signup
   * session for this call (back to step 1).
   */
  private async run(fn: () => Promise<void>, lost: readonly SaasErrorCode[] = []): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
      return true;
    } catch (e) {
      const err = signupError(e);
      if (err.code === 'signup_closed') this.dispatch({ type: 'closed' });
      else if (err.code && (SESSION_LOST_CODES.includes(err.code) || lost.includes(err.code))) this.dispatch({ type: 'expired' });
      else this.error.set(err);
      if (err.code === 'form_rejected') await this.renewFormToken();
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
