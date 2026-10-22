import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MaskitoDirective } from '@maskito/angular';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LEARN_TID, PORTAL_ERRORS, TID, formatEgPhone, type PortalAuthConfig } from '@ecms/shared';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearnCodeLogin } from '../learn/learn-code-login';
import { portalNext } from '../learn/learn-next';
import { PortalConfig } from '@ecms/client/portal/portal-config';
import { PortalSession } from '../portal-session';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { PortalOtpInput, secondsUntil } from '../ui/portal-otp-input';
import { PORTAL_MOBILE_MASK } from '../ui/portal-phone-mask';
import { PortalLoginStore } from './portal-login.store';

/**
 * OWNER: W6 (Phase 4). /portal/login «الدخول إلى البوابة» (PortalLoginStore is the logic):
 *  - «رقم المحمول» → «إرسال الرمز» → «رمز التحقق» (one box per digit, the last digit signs in), the resend countdown,
 *    «تغيير الرقم». Every number gets the same answer and the same page («تم إرسال رمز التحقق عبر واتساب إلى …», and
 *    what to do when nothing arrives): the page never tells whether a number is registered;
 *  - codes off (`config.otp.available` false or a 503 `portal_otp_unavailable`): «اطلب رابط الدخول من المركز»;
 *  - a staff login link (`#t=`, taken out of the address bar by the shell): «جارٍ الدخول…», then in — or why not;
 *  - a session that ended says why (the number unlinked / revoked, the session expired, signed out).
 * Signed in, the shell takes the visitor on (to /portal, or where they were going).
 * Phase 9 (L-W3): «الدخول بكود الطالب» (code + PIN; learn/learn-code-login.ts) while PortalAuthConfig.learning.code —
 * opened by its button, or at once by the slip's QR (`?code=`). `?next=` (the center website's «ابدأ التعلّم»:
 * `?next=/portal/learn`) is where the sign-in continues — a path inside /portal only (learn/learn-next.ts).
 */
@Component({
  selector: 'ecms-portal-login',
  imports: [
    MaskitoDirective, TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiLoader, TuiTextfield,
    PortalMessagePipe, PortalOtpInput, LearnCodeLogin, ...I18N_PIPES,
  ],
  providers: [PortalLoginStore],
  template: `
    <section class="login" *transloco="let t">
      <div class="card">
        <header class="head">
          @if (config()?.center?.logoUrl; as logo) {
            <img class="logo" [src]="logo" alt="" width="64" height="64" />
          }
          <h1>{{ studentCode() ? t('portal.learn.code.title') : store.step() === 'code' ? t('portal.login.codeTitle') : t('portal.login.title') }}</h1>
        </header>

        @if (endedText(); as ended) {
          <p class="note info" role="status"><tui-icon icon="@tui.info" />{{ ended }}</p>
        }

        @if (studentCode()) {
          <ecms-learn-code-login [prefill]="codePrefill()" (back)="studentCode.set(false)" />
        } @else {
        @switch (store.step()) {
          @case ('link') {
            <div class="linking" [attr.data-testid]="TID.portal.linkLogin" aria-busy="true">
              <tui-loader size="m" />
              <p>{{ t('portal.login.linking') }}</p>
            </div>
          }

          @case ('off') {
            <div class="off" [attr.data-testid]="TID.portal.noOtp">
              @if (store.error(); as err) {
                <p class="note bad" role="alert" [attr.data-testid]="TID.portal.loginError" [attr.data-code]="err.code">
                  <tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
              }
              <span class="off-ico" aria-hidden="true"><tui-icon icon="@tui.link-2" /></span>
              <h2>{{ t('portal.login.offTitle') }}</h2>
              <p>{{ t('portal.login.offText') }}</p>
              <ol class="steps">
                <li>{{ t('portal.login.offStep1') }}</li>
                <li>{{ t('portal.login.offStep2') }}</li>
                <li>{{ t('portal.login.offStep3') }}</li>
              </ol>
            </div>
          }

          @case ('code') {
            <p class="sent" [attr.data-channel]="store.smsFallback() ? 'whatsapp_sms' : 'whatsapp'">
              <tui-icon [icon]="store.smsFallback() ? '@tui.message-square-text' : '@tui.message-circle'" />
              <span>{{ t(store.smsFallback() ? 'portal.login.sentWhatsappSms' : 'portal.login.sentWhatsapp', { phone: phoneShown() }) }}</span>
            </p>
            @if (store.resent()) {
              <p class="note ok" role="status"><tui-icon icon="@tui.circle-check" />{{ t('portal.login.resent') }}</p>
            }
            <form class="form" (submit)="$event.preventDefault(); verify()" novalidate>
              <ecms-portal-otp-input [(value)]="code" (completed)="verify()" [length]="store.codeLength()" [label]="t('portal.login.codeLabel')"
                                     [invalid]="!!store.error()" [disabled]="store.busy()" [testId]="TID.portal.code" describedBy="portal-code-hint" />
              <small class="hint center" id="portal-code-hint">{{ t('portal.login.codeHint', { n: (store.codeLength() | num) }) }}</small>
              @if (store.error(); as err) {
                <p class="note bad" role="alert" [attr.data-testid]="TID.portal.loginError" [attr.data-code]="err.code">
                  <tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
              }
              <button tuiButton type="submit" appearance="accent" size="l" class="primary" [disabled]="code().length !== store.codeLength()"
                      [loading]="store.busy()" [attr.data-testid]="TID.portal.verify">{{ t('portal.login.signIn') }}</button>
            </form>
            <div class="links">
              @if (wait() > 0) {
                <span class="countdown" [attr.data-testid]="TID.portal.resend" data-resend="wait">{{ t('portal.login.resendIn', { s: waitText() }) }}</span>
              } @else {
                <button tuiLink type="button" (click)="resend()" [disabled]="store.busy()" [attr.data-testid]="TID.portal.resend" data-resend="ready">
                  {{ t('portal.login.resend') }}</button>
              }
              <button tuiLink type="button" (click)="changePhone()">{{ t('portal.login.changePhone') }}</button>
            </div>
            <p class="hint help">{{ t('portal.login.noCode') }}</p>
          }

          @default {
            @if (store.linkFailed()) {
              <p class="sub">{{ t('portal.login.linkFailedHint') }}</p>
            } @else {
              <p class="sub">{{ t(audienceKey()) }}</p>
            }
            <form class="form" (submit)="$event.preventDefault(); request()" novalidate>
              <tui-textfield iconStart="@tui.smartphone" [invalid]="!!store.error() && !store.linkFailed()">
                <label tuiLabel for="portal-phone">{{ t('portal.login.phone') }}</label>
                <input tuiInput id="portal-phone" dir="ltr" inputmode="tel" autocomplete="tel-national" [maskito]="mask" placeholder="01X XXXX XXXX"
                       [value]="store.phoneText()" (input)="store.phoneText.set($any($event.target).value)" [attr.data-testid]="TID.portal.phone"
                       aria-describedby="portal-phone-hint" />
              </tui-textfield>
              <small class="hint" id="portal-phone-hint">{{ t(store.smsFallback() ? 'portal.login.phoneHintSms' : 'portal.login.phoneHint') }}</small>
              @if (store.error(); as err) {
                <p class="note bad" role="alert" [attr.data-testid]="TID.portal.loginError" [attr.data-code]="err.code">
                  <tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
              }
              <button tuiButton type="submit" appearance="accent" size="l" class="primary" [loading]="store.busy()"
                      [attr.data-testid]="TID.portal.requestCode">{{ t('portal.login.send') }}</button>
            </form>
            <p class="hint help">{{ t('portal.login.linkHelp') }}</p>
          }
        }
        @if (codeLogin() && (store.step() === 'phone' || store.step() === 'off')) {
          <div class="or"><span>{{ t('portal.learn.code.or') }}</span></div>
          <button tuiButton type="button" appearance="secondary" size="m" class="primary" iconStart="@tui.id-card" (click)="studentCode.set(true)"
                  [attr.data-testid]="LEARN_TID.codeLogin.open">{{ t('portal.learn.code.open') }}</button>
        }
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .login { display: flex; justify-content: center; }
    .card {
      inline-size: 100%; max-inline-size: 440px; box-sizing: border-box; padding: 28px 20px; background: var(--ecms-surface);
      border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1));
    }
    .head { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; margin-block-end: 8px; }
    .logo { block-size: 64px; inline-size: auto; max-inline-size: 180px; object-fit: contain; }
    h1 { margin: 0; font: var(--ecms-font-title); }
    h2 { margin: 8px 0 0; font: var(--ecms-font-heading); }
    .sub { margin: 0 0 20px; text-align: center; color: var(--ecms-text-2); }
    .form { display: flex; flex-direction: column; gap: 10px; }
    .form input { font-size: 16px; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    :host-context([dir='rtl']) .form [tuiInput][dir='ltr'] { text-align: end; }
    .primary { inline-size: 100%; margin-block-start: 6px; border-radius: var(--portal-btn-radius, var(--ecms-radius-m)); }
    .hint { display: block; color: var(--ecms-text-3); font-size: 12px; line-height: 1.6; }
    .hint.center { text-align: center; }
    .help { margin: 16px 0 0; text-align: center; font-size: 13px; }
    .note { display: flex; align-items: flex-start; gap: 8px; margin: 4px 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); font-size: 13px; line-height: 1.6;
      tui-icon { flex: none; font-size: 18px; margin-block-start: 1px; } }
    .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .note.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .note.info { background: var(--ecms-info-bg); color: var(--ecms-info); margin-block-end: 12px; }
    .sent { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 16px; padding: 12px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); line-height: 1.7;
      tui-icon { flex: none; font-size: 20px; color: var(--portal-primary-text, var(--ecms-text)); margin-block-start: 2px; } }
    .links { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 16px; margin-block-start: 16px; font-size: 14px; }
    .countdown { color: var(--ecms-text-2); }
    .linking { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 24px 0; color: var(--ecms-text-2); }
    .off { display: flex; flex-direction: column; align-items: center; text-align: center; }
    .off .note { align-self: stretch; text-align: start; }
    .off p { margin: 8px 0 0; color: var(--ecms-text-2); line-height: 1.7; }
    .off-ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; margin-block-start: 8px; border-radius: 18px;
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 26px; } }
    .steps { margin: 16px 0 0; padding-inline-start: 1.25em; text-align: start; line-height: 1.8; align-self: stretch; }
    .or { display: flex; align-items: center; gap: 12px; margin-block: 20px 4px; color: var(--ecms-text-3); font-size: 13px; }
    .or::before, .or::after { content: ''; flex: 1 1 auto; border-block-start: 1px solid var(--ecms-border); }
    @media (min-width: 600px) { .card { padding: 36px 32px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLoginPage {
  protected readonly TID = TID;
  protected readonly LEARN_TID = LEARN_TID;
  protected readonly store = inject(PortalLoginStore);
  private readonly session = inject(PortalSession);
  private readonly i18n = inject(I18nService);
  protected readonly config = inject(PortalConfig).config;
  protected readonly mask = PORTAL_MOBILE_MASK;

  protected readonly code = signal('');
  /** «الدخول بكود الطالب» is on screen; `?code=` (the slip's QR) opens it with the code filled */
  protected readonly studentCode = signal(false);
  protected readonly codePrefill = signal<string | null>(null);
  protected readonly codeLogin = computed(() => this.config()?.learning?.code === true);
  private readonly now = signal(Date.now());
  private readonly otp = viewChild(PortalOtpInput);

  /** the number as the page shows it: «010 1234 5678», left to right */
  protected readonly phoneShown = computed(() => {
    // no-break spaces: the number never wraps in the middle («010 1234 / 5678»)
    const s = formatEgPhone(this.store.phone()).replaceAll(' ', '\u00a0');
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  });
  protected readonly wait = computed(() => secondsUntil(this.store.resendAt(), this.now()));
  /** the countdown as «0:45», left to right */
  protected readonly waitText = computed(() => {
    const n = this.wait();
    const s = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  });
  /** who signs in here: guardians and / or students (the center's settings) */
  protected readonly audienceKey = computed(() => {
    const c = this.config();
    // Phase 9: students may sign in with their own number too
    if (c?.learning?.studentPhone) return 'portal.login.subStudentPhone';
    if (c && c.allowGuardians && !c.allowStudents) return 'portal.login.subGuardians';
    if (c && !c.allowGuardians && c.allowStudents) return 'portal.login.subStudents';
    return 'portal.login.sub';
  });
  /** why the last session ended (shown once, above the form) */
  protected readonly endedText = computed(() => {
    const r = this.session.ended();
    if (r === 'portal_no_access' || r === 'portal_revoked') return this.i18n.l(PORTAL_ERRORS[r].message);
    if (r === 'expired') return this.i18n.t('portal.login.expired');
    if (r === 'logged_out') return this.i18n.t('portal.login.loggedOut');
    return null;
  });

  constructor() {
    const query = inject(ActivatedRoute).snapshot.queryParamMap;
    // where the sign-in continues (the shell follows returnTo once signed in); signed in already: there at once
    const next = portalNext(query.get('next'));
    if (next && this.session.state() === 'in') void inject(Router).navigateByUrl(next, { replaceUrl: true });
    else if (next) this.session.returnTo.set(next);
    const slipCode = query.get('code');
    effect(() => {
      if (slipCode && this.codeLogin()) untracked(() => {
        this.codePrefill.set(slipCode.slice(0, 40));
        this.studentCode.set(true);
      });
    });
    const timer = setInterval(() => this.now.set(this.store.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    // the page's start, and a login link opened while it is on screen (the shell takes it from the address bar)
    let started = false;
    effect(() => {
      const link = this.session.pendingLink();
      const config = this.config();
      if (!config || (started && link === null)) return;
      started = true;
      untracked(() => {
        this.session.pendingLink.set(null);
        void this.start(config, link);
      });
    });
  }

  /** The config's sign-in, or the link; a refused link falls back to this browser's own session when it has one. */
  private async start(config: PortalAuthConfig, link: string | null): Promise<void> {
    const ok = await this.store.init(config, link);
    if (link !== null && !ok) {
      try {
        await this.session.restore(); // signed in → the shell takes the visitor to /portal
      } catch {
        /* offline: the form stays with the link's message */
      }
    }
  }

  protected async request(): Promise<void> {
    if (await this.store.requestCode(this.i18n.lang())) {
      this.code.set('');
      this.now.set(this.store.now());
      setTimeout(() => this.otp()?.focus());
    }
  }

  protected async verify(): Promise<void> {
    if (this.code().length !== this.store.codeLength()) return;
    if (!(await this.store.verify(this.code()))) {
      this.code.set('');
      this.otp()?.focus();
    }
  }

  protected async resend(): Promise<void> {
    this.code.set('');
    await this.store.resend(this.i18n.lang());
    this.now.set(this.store.now());
  }

  protected changePhone(): void {
    this.code.set('');
    this.store.back();
  }
}
