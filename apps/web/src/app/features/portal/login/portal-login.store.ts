import { Injectable, computed, inject, signal } from '@angular/core';
import { OTP_LIMITS, PORTAL_ERRORS, normalizeEgMobile, type Lang, type PortalAuthConfig } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { errorCode, errorDetails, portalMessage, type PortalMessage } from '@ecms/client/portal/portal-errors';
import { isLinkToken } from '@ecms/client/portal/portal-link';
import { PortalSession } from '../portal-session';

/**
 * The login page's steps:
 *  - `phone`: «رقم المحمول» → «إرسال الرمز»;
 *  - `code`: the six boxes, the resend countdown, «تغيير الرقم»;
 *  - `link`: a staff login link (`#t=`) being redeemed;
 *  - `off`: codes cannot be delivered (OTP off, Odoo not ready): «اطلب رابط الدخول من المركز».
 */
export type PortalLoginStep = 'phone' | 'code' | 'link' | 'off';

/** The codes that mean «codes cannot be delivered now»: the login switches to the login-link guidance. */
const OTP_OFF = new Set(['portal_otp_unavailable', 'otp_not_configured']);

/**
 * OWNER: W6 (Phase 4). The sign-in «الدخول إلى البوابة» as a state machine over PortalApi (the page draws it). The
 * request answers alike for every number (the API delivers a code only to a number linked to a student), so the page
 * says the same for every number too: «تم إرسال رمز التحقق عبر واتساب إلى …», with the hint to ask the center for a
 * login link when no code arrives. Every failure is a friendly MSA message (portal-errors.ts).
 */
@Injectable()
export class PortalLoginStore {
  private api = inject(PortalApi);
  private session = inject(PortalSession);

  readonly config = signal<PortalAuthConfig | null>(null);
  readonly step = signal<PortalLoginStep>('phone');
  /** the number as typed (the field's text) */
  readonly phoneText = signal('');
  /** the E.164 number the code was asked for */
  readonly phone = signal<string | null>(null);
  readonly challengeId = signal<string | null>(null);
  /** epoch ms: «إعادة إرسال الرمز» from then on */
  readonly resendAt = signal(0);
  readonly busy = signal(false);
  readonly error = signal<PortalMessage | null>(null);
  /** a resend went out (the confirmation line) */
  readonly resent = signal(false);
  /** the link that was opened was refused: the form below says so once */
  readonly linkFailed = signal(false);
  /** the clock (tests move it) */
  now = (): number => Date.now();

  readonly codeLength = computed(() => this.config()?.otp.codeLength ?? OTP_LIMITS.codeLength);
  readonly smsFallback = computed(() => this.config()?.otp.smsFallback === true);
  readonly otpAvailable = computed(() => this.config()?.otp.available !== false);

  /** The page's start: the config decides between the phone form and the link guidance; a link is redeemed at once. */
  async init(config: PortalAuthConfig, linkToken: string | null): Promise<boolean> {
    this.config.set(config);
    this.step.set(config.otp.available ? 'phone' : 'off');
    if (linkToken === null) return false;
    return this.redeem(linkToken);
  }

  /** «إرسال الرمز». false when the number is not an Egyptian mobile or the API refused. */
  async requestCode(lang: Lang): Promise<boolean> {
    const phone = normalizeEgMobile(this.phoneText());
    this.error.set(null);
    this.resent.set(false);
    this.linkFailed.set(false);
    if (!phone) {
      this.error.set({ kind: 'key', key: 'portal.errors.invalidPhone', code: 'invalid_phone' });
      return false;
    }
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      const r = await this.api.requestCode({ phone, lang });
      this.phone.set(phone);
      this.challengeId.set(r.challengeId);
      this.resendAt.set(this.now() + r.resendAfterSec * 1000);
      this.step.set('code');
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** «إعادة إرسال الرمز» (after the countdown): the same challenge again; a too-early resend moves the countdown. */
  async resend(lang: Lang): Promise<boolean> {
    const phone = this.phone();
    if (!phone || this.busy()) return false;
    this.error.set(null);
    this.resent.set(false);
    this.busy.set(true);
    try {
      const r = await this.api.requestCode({ phone, lang, resendOf: this.challengeId() });
      this.challengeId.set(r.challengeId);
      this.resendAt.set(this.now() + r.resendAfterSec * 1000);
      this.resent.set(true);
      return true;
    } catch (e) {
      if (errorCode(e) === 'otp_resend_too_soon') {
        const wait = Number(errorDetails(e)['retryAfterSec']);
        if (Number.isFinite(wait) && wait > 0) this.resendAt.set(this.now() + wait * 1000);
      }
      this.fail(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** «تسجيل الدخول» (or the last digit typed): true once signed in. */
  async verify(code: string): Promise<boolean> {
    const phone = this.phone();
    const challengeId = this.challengeId();
    if (!phone || !challengeId || this.busy() || code.length !== this.codeLength()) return false;
    this.error.set(null);
    this.resent.set(false);
    this.busy.set(true);
    try {
      this.session.signIn(await this.api.verify({ challengeId, phone, code }));
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** «تغيير الرقم»: back to the number (the countdown and the challenge are dropped). */
  back(): void {
    this.step.set(this.otpAvailable() ? 'phone' : 'off');
    this.challengeId.set(null);
    this.error.set(null);
    this.resent.set(false);
  }

  /**
   * A staff login link: one request (a token that cannot be one is refused without a request), then signed in. A
   * refused link leaves the page on the number form — or the link guidance when codes are off — with the reason.
   */
  async redeem(token: string): Promise<boolean> {
    this.error.set(null);
    this.linkFailed.set(false);
    if (!isLinkToken(token)) {
      this.afterLink({ kind: 'text', text: PORTAL_ERRORS.portal_link_invalid.message, code: 'portal_link_invalid' });
      return false;
    }
    this.step.set('link');
    this.busy.set(true);
    try {
      this.session.signIn(await this.api.redeemLink(token));
      return true;
    } catch (e) {
      this.afterLink(portalMessage(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private afterLink(message: PortalMessage): void {
    this.error.set(message);
    this.linkFailed.set(true);
    this.step.set(this.otpAvailable() ? 'phone' : 'off');
  }

  private fail(e: unknown): void {
    const m = portalMessage(e);
    if (OTP_OFF.has(m.code)) {
      // codes cannot go out now: the page explains how to sign in with a link instead
      this.config.update((c) => (c ? { ...c, otp: { ...c.otp, available: false } } : c));
      this.step.set('off');
    }
    this.error.set(m);
  }
}

