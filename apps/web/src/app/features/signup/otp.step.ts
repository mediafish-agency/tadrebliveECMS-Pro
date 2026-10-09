import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLink } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { OTP_LIMITS, TID } from '@ecms/shared';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { countForm } from '../subscription/subscription.view';
import { OtpInput, secondsUntil } from './otp-input';
import { SignupStore } from './signup.store';

/**
 * Step 2 «تأكيد الرقم»: where the code went («تم إرسال الرمز في رسالة نصية / عبر واتساب إلى …»), the six boxes
 * (one `autocomplete="one-time-code"` field; the last digit submits), the 60-second resend countdown (a resend goes
 * by WhatsApp) and «تغيير الرقم» back to step 1.
 */
@Component({
  selector: 'ecms-signup-otp',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLink, OtpInput, ...I18N_PIPES],
  template: `
    <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.otp.title' | transloco }}</h2>
    <p class="sent" [attr.data-testid]="TID.signup.channel" [attr.data-channel]="channel() ?? 'none'">
      <tui-icon [icon]="channel() === 'whatsapp' ? '@tui.message-circle' : '@tui.message-square-text'" />
      <span>{{ sentKey() | transloco: { phone: (store.details()?.phone | phone) } }}</span>
    </p>
    @if (store.resent()) {
      <div class="notice ok" role="status"><tui-icon icon="@tui.circle-check" /><span>{{ 'signup.otp.resent' | transloco }}</span></div>
    }
    <form class="form" (ngSubmit)="verify()" novalidate>
      <div class="field">
        <ecms-otp-input [(value)]="code" (completed)="verify()" [label]="'signup.otp.codeLabel' | transloco" [invalid]="!!store.error()"
                        [disabled]="store.busy()" [testId]="TID.signup.otp" describedBy="signup-otp-hint" />
        <small class="field-hint" id="signup-otp-hint">{{ 'signup.otp.instruction' | transloco }}</small>
      </div>

      @if (store.error(); as err) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ err.key | transloco: err.params }}</span></div>
      }

      <div class="actions">
        <button tuiButton type="submit" appearance="accent" size="l" class="primary" [disabled]="code().length !== length" [loading]="store.busy()"
                [attr.data-testid]="TID.signup.verify">{{ 'signup.otp.verify' | transloco }}</button>
      </div>
      <div class="links">
        @if (wait() > 0) {
          <span class="countdown" [attr.data-testid]="TID.signup.resend" data-state="wait">{{ 'signup.otp.resendIn' | transloco: { time: waitText() } }}</span>
        } @else {
          <button tuiLink type="button" (click)="resend()" [disabled]="store.busy()" [attr.data-testid]="TID.signup.resend" data-state="ready">
            {{ 'signup.otp.resend' | transloco }}
          </button>
        }
        <button tuiLink type="button" (click)="store.back()" data-testid="signup-change-phone">{{ 'signup.otp.changePhone' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OtpStep {
  protected readonly TID = TID;
  protected readonly store = inject(SignupStore);
  private i18n = inject(I18nService);
  protected readonly length = OTP_LIMITS.codeLength;

  readonly code = signal('');
  private readonly now = signal(this.store.now());
  readonly channel = computed(() => this.store.otp()?.channel ?? null);
  readonly sentKey = computed(() => {
    const c = this.channel();
    return c === 'sms' ? 'signup.otp.sentSms' : c === 'whatsapp' ? 'signup.otp.sentWhatsapp' : 'signup.otp.sent';
  });
  readonly wait = computed(() => secondsUntil(this.store.resendAt(), this.now()));
  /** «45 ثانية» / «ثانيتين» / «5 ثوانٍ» (rule 10 counted noun), the number left to right */
  readonly waitText = computed(() => {
    const n = this.wait();
    const lang = this.i18n.lang();
    const shown = lang === 'ar' ? ltrNumber(String(n)) : String(n);
    return this.i18n.t(`signup.seconds.${countForm(n, lang)}`, { n: shown });
  });

  constructor() {
    const timer = setInterval(() => this.now.set(this.store.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  async verify(): Promise<void> {
    if (this.code().length !== this.length || this.store.busy()) return;
    const ok = await this.store.verify(this.code());
    if (!ok) this.code.set('');
  }

  async resend(): Promise<void> {
    this.code.set('');
    this.store.clearError();
    await this.store.resend();
    this.now.set(this.store.now());
  }
}
