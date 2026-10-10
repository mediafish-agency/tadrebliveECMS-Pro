import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, output, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { LabelFor } from '../../engine/form/label-for';
import { cleanTotpInput, isRecoveryCode, isTotpCode } from './totp-input';

/**
 * OWNER: A4. The second step of a platform sign-in «التحقق بخطوتين» (after 401 `totp_required`): the six-digit code of
 * the authenticator app (`autocomplete="one-time-code"`, numeric keyboard, Arabic-Indic digits accepted, sent as soon
 * as six digits are there) or, with «استخدام رمز استرداد», one of the recovery codes. The login page keeps the email
 * and password and sends them again with `totp` (LoginRequest.totp). Texts: the `security` scope, loaded only here.
 */
@Component({
  selector: 'ecms-login-totp-step',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLink, TuiTextfield],
  providers: [provideTranslocoScope('security')],
  template: `
    <form [formGroup]="form" (ngSubmit)="send()" novalidate class="step">
      <div class="head">
        <span class="badge" aria-hidden="true"><tui-icon icon="@tui.shield-check" /></span>
        <div>
          <h2 class="step-title">{{ 'security.login.title' | transloco }}</h2>
          <p class="step-lead">{{ (recovery() ? 'security.login.recoveryLead' : 'security.login.lead') | transloco }}</p>
        </div>
      </div>

      @if (error(); as msg) {
        <div class="notice bad" role="alert" [attr.data-testid]="TID.login.error"><tui-icon icon="@tui.circle-alert" /><span>{{ msg }}</span></div>
      }

      <div class="field">
        <tui-textfield [iconStart]="recovery() ? '@tui.life-buoy' : '@tui.smartphone'">
          <label tuiLabel>{{ (recovery() ? 'security.login.recoveryCode' : 'security.login.code') | transloco }}</label>
          @if (recovery()) {
            <input tuiInput [formControl]="code" dir="ltr" class="ltr code recovery" autocomplete="off" autocapitalize="off" spellcheck="false"
                   maxlength="12" placeholder="xxxx-xxxx" [attr.data-testid]="TID.login.totp" />
          } @else {
            <input tuiInput [formControl]="code" dir="ltr" class="ltr code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
                   placeholder="000000" [attr.data-testid]="TID.login.totp" />
          }
        </tui-textfield>
        @if (missing()) { <tui-error [error]="'security.login.required' | transloco" /> }
      </div>

      <button tuiButton type="submit" appearance="accent" size="l" class="submit" [loading]="busy()" [attr.data-testid]="TID.login.totpSubmit">
        {{ 'security.login.submit' | transloco }}
      </button>

      <div class="links">
        <button tuiLink type="button" (click)="toggle()" data-testid="login-totp-mode">
          {{ (recovery() ? 'security.login.useApp' : 'security.login.useRecovery') | transloco }}
        </button>
        <button tuiLink type="button" (click)="back.emit()" [disabled]="busy()" data-testid="login-totp-back">
          {{ 'security.login.back' | transloco }}
        </button>
      </div>
      @if (recovery()) { <p class="lost"><tui-icon icon="@tui.circle-help" /><span>{{ 'security.login.lost' | transloco }}</span></p> }
    </form>
  `,
  styles: `
    :host { display: block; }
    .step { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .head { display: flex; gap: var(--ecms-space-3); align-items: flex-start; }
    .badge { flex: none; display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: 50%;
      background: var(--ecms-ok-bg); color: var(--ecms-ok); font-size: 20px; }
    .step-title { margin: 0; font: var(--ecms-font-title); }
    .step-lead { margin: 4px 0 0; color: var(--ecms-text-2); line-height: 1.6; }
    .code { font-size: 20px; letter-spacing: 0.3em; font-variant-numeric: tabular-nums; }
    .code.recovery { letter-spacing: 0.12em; }
    .submit { inline-size: 100%; margin-block-start: var(--ecms-space-1); font-size: 16px; }
    .links { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--ecms-space-2) var(--ecms-space-4); }
    .lost { display: flex; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.6; }
    .lost tui-icon { flex: none; font-size: 18px; color: var(--ecms-text-3); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginTotpStep {
  protected readonly TID = TID;
  readonly busy = input(false);
  /** the last attempt's message (already translated) */
  readonly error = input<string | null>(null);
  /** the code (or recovery code) to send with the email and password */
  readonly submitCode = output<string>();
  readonly back = output<void>();

  readonly code = new FormControl('', { nonNullable: true });
  /** the group makes (ngSubmit) work (a bare <form> would submit natively and reload the page) */
  protected readonly form = new FormGroup({ code: this.code });
  readonly recovery = signal(false);
  readonly missing = signal(false);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** the last value sent by itself (six digits typed or filled): the same code is not sent twice */
  private autoSent = '';

  constructor() {
    afterNextRender(() => this.focus());
    this.code.valueChanges.pipe(takeUntilDestroyed()).subscribe((raw) => {
      this.missing.set(false);
      if (this.recovery()) return;
      const clean = cleanTotpInput(raw);
      if (clean !== raw) this.code.setValue(clean, { emitEvent: false });
      if (isTotpCode(clean) && clean !== this.autoSent && !this.busy()) {
        this.autoSent = clean;
        this.submitCode.emit(clean);
      }
    });
  }

  send(): void {
    if (this.busy()) return;
    const v = this.recovery() ? this.code.value.trim() : cleanTotpInput(this.code.value);
    if (this.recovery() ? !isRecoveryCode(v) : !isTotpCode(v)) {
      this.missing.set(true);
      return;
    }
    this.autoSent = v;
    this.submitCode.emit(v);
  }

  /** After a refused code: empty field, focus back (the next code can be typed at once). */
  reset(): void {
    this.code.setValue('', { emitEvent: false });
    this.autoSent = '';
    this.focus();
  }

  toggle(): void {
    this.recovery.update((r) => !r);
    this.reset();
    this.missing.set(false);
    afterNextRenderFocus(this.host);
  }

  private focus(): void {
    this.host.nativeElement.querySelector<HTMLInputElement>('input')?.focus();
  }
}

/** The input is re-created by the mode switch: focus it on the next frame. */
function afterNextRenderFocus(host: ElementRef<HTMLElement>): void {
  requestAnimationFrame(() => host.nativeElement.querySelector<HTMLInputElement>('input')?.focus());
}
