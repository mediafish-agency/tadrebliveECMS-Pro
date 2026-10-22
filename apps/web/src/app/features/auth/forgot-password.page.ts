import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit';
import { firstValueFrom, map, merge } from 'rxjs';
import {
  API, OWNER_RESET_LIMITS, TID, e164ToLocal, formatEgPhone, normalizeEgMobile,
  type OwnerResetConfirmRequest, type OwnerResetRequest, type OwnerResetRequestResponse,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { egMobileValidator } from '../../core/forms/eg-validators';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ltrNumber } from '../../core/i18n/pipes';
import { PageTitle } from '../../core/layout/page-title.service';
import { ThemeService } from '../../core/theme/theme.service';
import { BrandMark } from '../../core/ui/brand-mark';
import { LabelFor } from '../../engine/form/label-for';
import { OtpInput, otpDigits, secondsUntil } from '../signup/otp-input';
import { checkPassword } from '../signup/password-strength';
import { BootError } from './boot-error';
import { countdownText, resetFailure } from './forgot-password.helpers';
import { loginPhone } from './login.page.handoff';

type Step = 'request' | 'confirm';

const PERKS = [
  { icon: 'graduation-cap', key: 'auth.hero.students' },
  { icon: 'clipboard-check', key: 'auth.hero.attendance' },
  { icon: 'banknote', key: 'auth.hero.payments' },
] as const;

/**
 * OWNER: the owner password reset WP. «نسيت كلمة المرور؟» of a center OWNER (/forgot-password on a center host;
 * @ecms/shared owner-reset.ts): the login page's layout and branding, two steps on one card —
 *  1. the mobile number → POST API.auth.passwordReset.request. Its answer is the same for every number («إذا كان هذا
 *     الرقم لمالك هذا المركز فسيصلك رمز التحقق خلال دقيقة.»), so step 2 always follows;
 *  2. the six code boxes (one `autocomplete="one-time-code"` field) and the new password twice (the owner's rule:
 *     8–200 characters, never easy to guess — signup's checkPassword) → POST API.auth.passwordReset.confirm, then the
 *     sign-in page with «تم تغيير كلمة المرور…» and the number filled in. «إعادة إرسال الرمز» after the 60 s countdown,
 *     «تغيير الرقم» back to step 1.
 * The number and the code are always left to right. Nothing typed here is kept anywhere but in this page's memory.
 */
@Component({
  selector: 'ecms-forgot-password-page',
  imports: [
    NgTemplateOutlet, ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLink, TuiTextfield,
    TuiButtonLoading, TuiPassword, BrandMark, BootError, OtpInput,
  ],
  templateUrl: './forgot-password.page.html',
  styleUrls: ['./login.page.scss', './forgot-password.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordPage {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  protected readonly perks = PERKS;
  protected readonly limits = OWNER_RESET_LIMITS;
  private http = inject(HttpClient);
  private toast = inject(Toast);
  private router = inject(Router);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private fb = inject(NonNullableFormBuilder);

  readonly siteName = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly step = signal<Step>('request');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly attemptsLeft = signal<number | null>(null);
  /** «تم طلب رمز جديد…» after a resend */
  readonly resent = signal(false);
  /** the number step 2 is about (E.164) */
  readonly e164 = signal<string | null>(null);
  readonly code = signal('');
  private readonly resendAt = signal(0);
  private readonly now = signal(Date.now());
  private readonly otpField = viewChild(OtpInput);

  readonly mobileForm = this.fb.group({ mobile: ['', [Validators.required, egMobileValidator]] });
  readonly passwordForm = this.fb.group({ password: [''], password2: [''] });
  private readonly tick = toSignal(
    merge(this.mobileForm.events, this.mobileForm.controls.mobile.events, this.passwordForm.events, this.passwordForm.controls.password.events,
      this.passwordForm.controls.password2.events).pipe(map((_, i) => i)),
    { initialValue: -1 },
  );

  readonly mobileError = computed(() => {
    this.tick();
    const c = this.mobileForm.controls.mobile;
    if (!c.touched) return null;
    return c.hasError('required') ? 'auth.reset.mobileRequired' : c.hasError('phone_eg') ? 'errors.phone_eg' : null;
  });
  readonly phoneText = computed(() => formatEgPhone(this.e164()));
  private readonly pw = computed(() => {
    this.tick();
    return checkPassword(this.passwordForm.controls.password.value, { phone: this.e164() });
  });
  readonly passwordError = computed(() => {
    this.tick();
    const c = this.passwordForm.controls.password;
    if (!c.touched) return null;
    if (!c.value) return 'auth.reset.errorPasswordShort';
    const p = this.pw().problem;
    return p === 'short' ? 'auth.reset.errorPasswordShort' : p === 'long' ? 'auth.reset.errorPasswordLong' : p === 'guessable' ? 'auth.reset.errorPasswordWeak' : null;
  });
  readonly password2Error = computed(() => {
    this.tick();
    const c = this.passwordForm.controls.password2;
    if (!c.touched) return null;
    return c.value !== this.passwordForm.controls.password.value ? 'auth.reset.errorMismatch' : null;
  });
  readonly codeError = signal(false);
  readonly wait = computed(() => secondsUntil(this.resendAt(), this.now()));
  readonly waitText = computed(() => {
    const t = countdownText(this.wait());
    return this.i18n.lang() === 'ar' ? ltrNumber(t) : t;
  });

  constructor() {
    inject(PageTitle).setKey('auth.reset.title');
    const phone = loginPhone(inject(ActivatedRoute).snapshot.queryParamMap.get('phone'));
    if (phone) this.mobileForm.controls.mobile.setValue(phone);
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  toggleLang(): void {
    this.i18n.toggle();
  }

  /** Step 1 → 2 (the same answer for every number). */
  async send(): Promise<void> {
    if (this.busy()) return;
    if (this.mobileForm.invalid) {
      this.mobileForm.markAllAsTouched();
      return;
    }
    const e164 = normalizeEgMobile(this.mobileForm.controls.mobile.value);
    if (!e164) return;
    const r = await this.request(e164);
    // the same number again within the cooldown («تغيير الرقم» and back): its code is still the one to type
    if (r === 'too_soon' && e164 === this.e164()) this.error.set(null);
    else if (r !== 'sent') return;
    this.e164.set(e164);
    this.step.set('confirm');
    this.focus(() => this.otpField()?.focus());
  }

  /** «إعادة إرسال الرمز»: a new code (the previous one stops working). */
  async resend(): Promise<void> {
    const e164 = this.e164();
    if (!e164 || this.busy() || this.wait() > 0) return;
    this.code.set('');
    if ((await this.request(e164)) === 'sent') {
      this.resent.set(true);
      this.focus(() => this.otpField()?.focus());
    }
  }

  /** «تغيير الرقم»: back to step 1, nothing kept of step 2. */
  changeNumber(): void {
    this.step.set('request');
    this.code.set('');
    this.passwordForm.reset();
    this.error.set(null);
    this.attemptsLeft.set(null);
    this.resent.set(false);
    this.codeError.set(false);
    this.focus(() => this.host.nativeElement.querySelector<HTMLInputElement>('input[autocomplete="tel"]')?.focus());
  }

  /** Step 2: the code and the new password → the sign-in page. */
  async confirm(): Promise<void> {
    const e164 = this.e164();
    if (this.busy() || !e164) return;
    this.passwordForm.markAllAsTouched();
    const code = otpDigits(this.code());
    this.codeError.set(code.length !== OWNER_RESET_LIMITS.codeLength);
    if (this.codeError() || this.passwordError() || this.password2Error()) return;
    this.busy.set(true);
    this.error.set(null);
    this.resent.set(false);
    try {
      const body: OwnerResetConfirmRequest = { mobile: e164, code, password: this.passwordForm.controls.password.value };
      await firstValueFrom(this.http.post(API.auth.passwordReset.confirm, body, { headers: { 'X-ECMS': '1' } }));
      this.passwordForm.reset();
      await this.router.navigate(['/login'], { queryParams: { reset: '1', phone: e164ToLocal(e164) } });
    } catch (e) {
      const f = resetFailure(e);
      this.error.set(this.toast.message(e, f.status === 0 ? 'errors.network' : 'errors.generic'));
      this.attemptsLeft.set(f.code === 'reset_code_invalid' ? f.attemptsLeft : null);
      if (f.code === 'reset_code_invalid' || f.code === 'reset_code_locked') {
        this.code.set('');
        this.codeError.set(true);
        this.focus(() => this.otpField()?.focus());
      }
    } finally {
      this.busy.set(false);
    }
  }

  private async request(e164: string): Promise<'sent' | 'too_soon' | 'failed'> {
    this.busy.set(true);
    this.error.set(null);
    this.attemptsLeft.set(null);
    this.resent.set(false);
    try {
      const body: OwnerResetRequest = { mobile: e164, lang: this.i18n.lang() };
      const r = await firstValueFrom(this.http.post<OwnerResetRequestResponse>(API.auth.passwordReset.request, body, { headers: { 'X-ECMS': '1' } }));
      this.resendAt.set(Date.now() + r.resendAfterSec * 1000);
      this.now.set(Date.now());
      return 'sent';
    } catch (e) {
      const f = resetFailure(e);
      if (f.code === 'reset_too_soon' && f.retryAfterSec) this.resendAt.set(Date.now() + f.retryAfterSec * 1000);
      this.error.set(this.toast.message(e, f.status === 0 ? 'errors.network' : f.status === 429 ? 'errors.too_many_requests' : 'errors.generic'));
      return f.code === 'reset_too_soon' ? 'too_soon' : 'failed';
    } finally {
      this.busy.set(false);
    }
  }

  private focus(fn: () => void): void {
    afterNextRender(fn, { injector: this.injector });
  }
}
