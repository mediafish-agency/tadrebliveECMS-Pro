import { ChangeDetectionStrategy, Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom, map } from 'rxjs';
import {
  API, CENTER_RESET_ERRORS, TID,
  type CenterResetCodeRequest, type CenterResetCodeResponse, type CenterResetConfirmRequest, type CenterResetConfirmResponse, type CenterResetInfo,
} from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { countdownText, resetFailure } from '../../auth/forgot-password.helpers';
import { OtpInput, otpDigits, secondsUntil } from '../../signup/otp-input';
import { SETTINGS_SCOPE } from './center-section.base';
import { RESET_COUNT_KEYS, resetFailureAction, stepReady, type ResetStep } from './center-reset';

export interface ResetDialogData {
  /** GET API.centerReset.info, read when the dialog opened (fresh counts) */
  info: CenterResetInfo;
}

/**
 * «إعادة تهيئة بيانات المركز» (the center owner; center-wipe.ts), three steps on one card:
 *  1. the warnings with the center's real counts (and a published website / a connected WhatsApp), what stays, and two
 *     required checkboxes — «صدّرت ما أحتاجه من البيانات» and «أفهم أن الحذف نهائي»;
 *  2. the center's slug typed in full (left to right), then «إرسال الرمز» → POST API.centerReset.code (the code goes to
 *     the owner's OWN mobile: the server takes it from the owner's account, never from here);
 *  3. the six code boxes (signup's OtpInput), «إعادة إرسال الرمز» after the countdown, the tries left, then «إعادة التهيئة»
 *     → POST API.centerReset.confirm → 202: closes with the answer (the section signs out and waits on /reset-progress).
 * Busy while a request runs (Esc / × do nothing then). A refusal that ends the reset here (not the owner, the feature off,
 * a job already running) leaves only «إغلاق».
 */
@Component({
  selector: 'ecms-center-reset-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, TuiInput, TuiLabel, TuiTextfield, OtpInput, ...I18N_PIPES],
  providers: [SETTINGS_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="primary()" novalidate [attr.data-testid]="TID.centerReset.dialog" [attr.data-step]="step()">
      <ol class="stepper" aria-hidden="true">
        @for (s of steps; track s; let i = $index) { <li [class.on]="s === step()" [class.done]="stepIndex() > i"><span>{{ i + 1 | num }}</span></li> }
      </ol>

      @switch (step()) {
        @case ('warn') {
          <p class="lead">{{ 'settings.center.reset.dialog.warnLead' | transloco }}</p>
          <ul class="counts">
            @for (k of countKeys; track k) {
              <li [attr.data-testid]="TID.centerReset.count(k)" [attr.data-n]="d.info.counts[k]">{{ 'settings.center.reset.counts.' + k | transloco: { n: (d.info.counts[k] | num) } }}</li>
            }
          </ul>
          @if (d.info.sitePublished) { <div class="notice warn"><tui-icon icon="@tui.globe" /><span>{{ 'settings.center.reset.dialog.site' | transloco }}</span></div> }
          @if (d.info.whatsappConnected) { <div class="notice warn"><tui-icon icon="@tui.message-circle-more" /><span>{{ 'settings.center.reset.dialog.whatsapp' | transloco }}</span></div> }
          <div class="notice muted"><tui-icon icon="@tui.shield" /><span>{{ 'settings.center.reset.stays' | transloco }}</span></div>
          <label tuiLabel class="check">
            <input tuiCheckbox type="checkbox" formControlName="ackExport" [attr.data-testid]="TID.centerReset.ackExport" />
            <span>{{ 'settings.center.reset.dialog.ackExport' | transloco }}</span>
          </label>
          <label tuiLabel class="check">
            <input tuiCheckbox type="checkbox" formControlName="ackFinal" [attr.data-testid]="TID.centerReset.ackFinal" />
            <span>{{ 'settings.center.reset.dialog.ackFinal' | transloco }}</span>
          </label>
        }
        @case ('slug') {
          <p class="lead">{{ 'settings.center.reset.dialog.slugLead' | transloco }}</p>
          <tui-textfield>
            <label tuiLabel>{{ 'shell.typeToConfirm' | transloco }} <bdi dir="ltr">{{ d.info.slug }}</bdi></label>
            <input tuiInput formControlName="slug" dir="ltr" class="ltr" autocomplete="off" spellcheck="false" [attr.data-testid]="TID.centerReset.slug" />
          </tui-textfield>
          @if (d.info.otpAvailable) {
            <small class="hint">{{ 'settings.center.reset.dialog.codeTo' | transloco }} <bdi dir="ltr" class="num">{{ d.info.maskedPhone }}</bdi></small>
          } @else {
            <div class="notice bad"><tui-icon icon="@tui.cloud-off" /><span>{{ unavailable() }}</span></div>
          }
        }
        @case ('code') {
          <p class="lead">{{ 'settings.center.reset.dialog.codeSent' | transloco }} <bdi dir="ltr" class="num">{{ phone() }}</bdi></p>
          <div class="field">
            <ecms-otp-input [(value)]="code" [label]="'settings.center.reset.dialog.code' | transloco" [invalid]="codeInvalid()" [disabled]="busy()"
                            [testId]="TID.centerReset.code" describedBy="center-reset-code-hint" />
            <small class="hint" id="center-reset-code-hint">{{ 'settings.center.reset.dialog.codeHint' | transloco }}</small>
          </div>
          <div class="resend">
            @if (wait() > 0) {
              <span class="muted">{{ 'settings.center.reset.dialog.resendIn' | transloco: { time: waitText() } }}</span>
            } @else {
              <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="sendCode(true)" [disabled]="busy() || fatal()"
                      [attr.data-testid]="TID.centerReset.resend">{{ 'settings.center.reset.dialog.resend' | transloco }}</button>
            }
          </div>
          <p class="irreversible">{{ 'settings.center.reset.dialog.last' | transloco }}</p>
        }
      }

      @if (error(); as msg) {
        <div class="notice bad" role="alert" [attr.data-testid]="TID.centerReset.error">
          <tui-icon icon="@tui.circle-alert" />
          <span>{{ msg }}@if (attemptsLeft() !== null) { <br />{{ 'settings.center.reset.dialog.attemptsLeft' | transloco: { n: (attemptsLeft()! | num) } }} }</span>
        </div>
      }

      <div class="dialog-actions">
        @if (step() !== 'warn' && !fatal()) {
          <button tuiButton type="button" appearance="flat" iconStart="@tui.arrow-left" class="back" (click)="back()" [disabled]="busy()">{{ 'common.back' | transloco }}</button>
        }
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ (fatal() ? 'common.close' : 'common.cancel') | transloco }}</button>
        @if (!fatal()) {
          @switch (step()) {
            @case ('warn') {
              <button tuiButton type="submit" appearance="accent" [disabled]="!ready()" [attr.data-testid]="TID.centerReset.next">{{ 'settings.center.reset.dialog.next' | transloco }}</button>
            }
            @case ('slug') {
              <button tuiButton type="submit" appearance="accent" iconStart="@tui.send" [disabled]="!ready() || !d.info.otpAvailable" [loading]="busy()"
                      [attr.data-testid]="TID.centerReset.sendCode">{{ 'settings.center.reset.dialog.send' | transloco }}</button>
            }
            @case ('code') {
              <button tuiButton type="submit" appearance="primary-destructive" iconStart="@tui.rotate-ccw" [disabled]="!ready()" [loading]="busy()"
                      [attr.data-testid]="TID.centerReset.confirm">{{ 'settings.center.reset.dialog.confirm' | transloco }}</button>
            }
          }
        }
      </div>
    </form>
  `,
  styles: `
    .stepper { list-style: none; margin: 0; padding: 0; display: flex; gap: var(--ecms-space-2); }
    .stepper li { flex: 1; display: flex; align-items: center; gap: var(--ecms-space-2); }
    .stepper li span { inline-size: 28px; block-size: 28px; border-radius: 50%; display: grid; place-items: center; flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font-weight: 600; font-variant-numeric: tabular-nums; }
    .stepper li::after { content: ''; flex: 1; block-size: 2px; background: var(--ecms-border); border-radius: 1px; }
    .stepper li:last-child { flex: none; }
    .stepper li:last-child::after { display: none; }
    .stepper li.on span { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .stepper li.done span { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.7; }
    .counts { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--ecms-space-2); }
    .counts li { padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-bad-bg); color: var(--ecms-text);
      font-variant-numeric: tabular-nums; min-inline-size: 0; overflow-wrap: anywhere; }
    .check { display: flex; align-items: flex-start; gap: var(--ecms-space-2); min-block-size: 44px; min-inline-size: 0; cursor: pointer; font-weight: 500; }
    .check input { flex: none; margin-block-start: 2px; }
    .field { display: flex; flex-direction: column; gap: 6px; }
    .hint, .muted { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .num { font-variant-numeric: tabular-nums; }
    .resend { min-block-size: 32px; display: flex; align-items: center; }
    .irreversible { margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); font-weight: 600; }
    .back::before { transform: scaleX(var(--tui-inline, 1)); }
    .dialog-actions .back { margin-inline-end: auto; }
    @media (max-width: 479.98px) {
      .counts { grid-template-columns: minmax(0, 1fr); }
      .dialog-actions > [tuiButton] { flex: 1 1 auto; }
    }
  `,
})
export class CenterResetDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<ResetDialogData, CenterResetConfirmResponse>();
  protected readonly d = this.ctx.data;
  protected readonly countKeys = RESET_COUNT_KEYS;
  protected readonly steps: readonly ResetStep[] = ['warn', 'slug', 'code'];
  private http = inject(HttpClient);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private injector = inject(Injector);
  private readonly otp = viewChild(OtpInput);

  readonly form = new FormGroup({
    ackExport: new FormControl(false, { nonNullable: true }),
    ackFinal: new FormControl(false, { nonNullable: true }),
    slug: new FormControl('', { nonNullable: true }),
  });
  private readonly value = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), { initialValue: this.form.getRawValue() });
  readonly step = signal<ResetStep>('warn');
  readonly code = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly attemptsLeft = signal<number | null>(null);
  readonly codeInvalid = signal(false);
  /** a refusal that ends the reset here: only «إغلاق» is left */
  readonly fatal = signal(false);
  /** the masked number the code went to */
  readonly phone = signal(this.d.info.maskedPhone);
  private readonly resendAt = signal(0);
  private readonly now = signal(Date.now());

  protected readonly stepIndex = computed(() => this.steps.indexOf(this.step()));
  readonly ready = computed(() => stepReady(this.step(), { ...this.value(), code: this.code() }, this.d.info.slug));
  readonly wait = computed(() => secondsUntil(this.resendAt(), this.now()));
  readonly waitText = computed(() => {
    const t = countdownText(this.wait());
    return this.i18n.lang() === 'ar' ? ltrNumber(t) : t;
  });
  protected readonly unavailable = computed(() => this.i18n.l(CENTER_RESET_ERRORS.otp_unavailable.message));

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** The step's own button (Enter submits it too). */
  async primary(): Promise<void> {
    if (this.busy() || this.fatal() || !this.ready()) return;
    switch (this.step()) {
      case 'warn': return this.go('slug');
      case 'slug': return this.sendCode(false);
      case 'code': return this.confirm();
    }
  }

  back(): void {
    const i = this.stepIndex();
    if (i > 0) this.go(this.steps[i - 1]!);
  }

  /** «إرسال الرمز» / «إعادة إرسال الرمز»: a new code to the owner's own mobile (the previous one stops working). */
  async sendCode(resend: boolean): Promise<void> {
    if (this.busy() || (resend && this.wait() > 0)) return;
    this.start();
    try {
      const body: CenterResetCodeRequest = { confirm: this.form.controls.slug.value.trim(), lang: this.i18n.lang() };
      const r = await firstValueFrom(this.http.post<CenterResetCodeResponse>(API.centerReset.code, body, { headers: { 'X-ECMS': '1' } }));
      this.phone.set(r.maskedPhone);
      this.resendAt.set(Date.now() + r.resendAfterSec * 1000);
      this.now.set(Date.now());
      this.code.set('');
      this.go('code');
    } catch (e) {
      const f = resetFailure(e);
      if (f.code === 'reset_too_soon' && f.retryAfterSec) {
        this.resendAt.set(Date.now() + f.retryAfterSec * 1000);
        // the code sent a moment ago is still the one to type
        if (!resend) this.go('code');
      }
      this.fail(e);
    } finally {
      this.finish();
    }
  }

  private async confirm(): Promise<void> {
    this.start();
    try {
      const body: CenterResetConfirmRequest = { confirm: this.form.controls.slug.value.trim(), code: otpDigits(this.code()) };
      const r = await firstValueFrom(this.http.post<CenterResetConfirmResponse>(API.centerReset.confirm, body, { headers: { 'X-ECMS': '1' } }));
      this.ctx.busy(false);
      this.ctx.close(r);
    } catch (e) {
      this.fail(e);
    } finally {
      this.finish();
    }
  }

  private start(): void {
    this.busy.set(true);
    this.ctx.busy(true);
    this.error.set(null);
    this.attemptsLeft.set(null);
    this.codeInvalid.set(false);
  }

  private finish(): void {
    this.busy.set(false);
    this.ctx.busy(false);
  }

  /** The server's message in the dialog; a wrong code clears the boxes, a slug that no longer matches goes back to it. */
  private fail(e: unknown): void {
    const f = resetFailure(e);
    const action = resetFailureAction(f.code);
    this.error.set(this.toast.message(e, f.status === 0 ? 'errors.network' : f.status === 429 ? 'errors.too_many_requests' : 'errors.generic'));
    this.attemptsLeft.set(f.code === 'reset_code_invalid' ? f.attemptsLeft : null);
    if (action.clearCode) {
      this.code.set('');
      this.codeInvalid.set(action.step === 'code');
    }
    if (action.fatal) this.fatal.set(true);
    else if (action.step && action.step !== this.step()) this.go(action.step, { keepError: true });
    else if (this.step() === 'code') this.focusCode();
  }

  private go(step: ResetStep, o: { keepError?: boolean } = {}): void {
    if (!o.keepError) {
      this.error.set(null);
      this.attemptsLeft.set(null);
    }
    this.step.set(step);
    if (step === 'code') this.focusCode();
  }

  private focusCode(): void {
    afterNextRender(() => this.otp()?.focus(), { injector: this.injector });
  }
}
