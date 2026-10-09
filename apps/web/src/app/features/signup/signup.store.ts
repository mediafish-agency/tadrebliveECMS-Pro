import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  HANDOFF_TTL_SEC, OTP_LIMITS,
  type FoundCenter, type OtpChallengeInfo, type SaasPeriod, type SaasPlansResponse, type SaasPublicPlan, type SaasUtm, type SignupCompleteRequest,
  type SignupStatusResponse, type StudentsRange,
} from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { type FormTokenResponse, SignupApi, type SignupConfig } from './signup-api';
import { type QueryLike, readAnalyticsCid, readPlanChoice, readUtm } from './signup-context';
import { SESSION_LOST_CODES, signupError, type SignupError } from './signup-errors';
import { type SignupEvent, type SignupState, initialSignupState, signupReduce } from './signup.machine';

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

  /** the provisioning poll; tests shorten it */
  pollMs = 1500;
  /** about five minutes of polling, then the failure card (the team is alerted by the API anyway) */
  maxPolls = 200;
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
  /** the server switched an instant signup to assisted (hourly / daily caps) */
  readonly capsSwitched = signal(false);
  /** step 4: the latest status; `pollTimedOut` when it never finished */
  readonly result = signal<SignupStatusResponse | null>(null);
  readonly pollTimedOut = signal(false);
  /** when the current `result().handoffUrl` arrived (this.now()): the link lives HANDOFF_TTL_SEC */
  private handoffAt = 0;

  private choice: { planCode?: string; period?: SaasPeriod } = {};
  private utm: SaasUtm | undefined;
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

  /** Read the arrival (`?plan=&period=`, `utm_*`, the analytics id) and load the config and the plans. */
  async init(query: QueryLike, cookies: string): Promise<void> {
    this.choice = readPlanChoice(query);
    this.utm = readUtm(query);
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
      const res = await this.api.start({
        ownerName: d.ownerName.trim(),
        phone: d.phone,
        consents: { terms: d.terms, privacy: d.privacy, marketing: d.marketing, ...(cfg?.legalVersions ? { versions: { ...cfg.legalVersions } } : {}) },
        ...this.choice,
        ...(this.utm ? { utm: this.utm } : {}),
        cid: this.cid,
        lang: this.i18n.lang(),
        website: d.website,
        ...(formToken ? { formToken } : {}),
      });
      this.details.set({ ...d, ownerName: d.ownerName.trim() });
      // only when instant was the configured mode: an unknown mode that turns out assisted is no switch
      this.capsSwitched.set(cfg?.mode === 'instant' && res.mode === 'assisted');
      this.otp.set(res.otp);
      this.resent.set(false);
      this.resendAt.set(this.now() + (res.otp?.resendAfterSec ?? OTP_LIMITS.resendCooldownSec) * 1000);
      this.dispatch({ type: 'started', signupId: res.signupId, mode: res.mode });
    });
  }

  /** «إعادة إرسال الرمز عبر واتساب» */
  async resend(): Promise<boolean> {
    const id = this.state().signupId;
    if (!id || this.now() < this.resendAt()) return false;
    return this.run(async () => {
      const otp = await this.api.resend(id);
      this.otp.set(otp);
      this.resent.set(true);
      this.resendAt.set(this.now() + (otp.resendAfterSec || OTP_LIMITS.resendCooldownSec) * 1000);
    });
  }

  /** Step 2 «تأكيد الرقم». */
  async verify(code: string): Promise<boolean> {
    const id = this.state().signupId;
    if (!id) return false;
    return this.run(async () => {
      const res = await this.api.verify(id, { code });
      this.dispatch({ type: 'verified', token: res.token, existing: res.existingCenters ?? [] });
    });
  }

  /** Step 3 «بيانات مركزك» → provisioning (instant) or «تم استلام طلبك» (assisted). */
  async complete(body: SignupCompleteRequest): Promise<boolean> {
    const s = this.state();
    if (!s.signupId) return false;
    const ok = await this.run(async () => {
      const res = await this.api.complete(s.signupId!, body, s.token);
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

  /** Step 4: follow provisioning until the center is ready (handoffUrl) or failed. */
  private async poll(): Promise<void> {
    this.pollTimedOut.set(false);
    for (let i = 0; i < this.maxPolls && !this.destroyed; i++) {
      const current = this.result();
      if (current && FINAL_STATUSES.has(current.status) && (current.status !== 'done' || current.handoffUrl || current.centerUrl)) return;
      await new Promise((r) => setTimeout(r, this.pollMs));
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

  /** One call: busy flag, error mapping and the moves some errors make. */
  private async run(fn: () => Promise<void>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
      return true;
    } catch (e) {
      const err = signupError(e);
      if (err.code === 'signup_closed') this.dispatch({ type: 'closed' });
      else if (err.code && SESSION_LOST_CODES.includes(err.code)) this.dispatch({ type: 'expired' });
      else this.error.set(err);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
