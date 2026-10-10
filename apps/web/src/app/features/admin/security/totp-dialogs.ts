import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { PlatformTotpSetupResponse } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { saveBlob } from '../../../core/api/model-api.service';
import { LabelFor } from '../../../engine/form/label-for';
import { cleanTotpInput, isRecoveryCode, isTotpCode } from '../../auth/totp-input';
import { ADMIN_TID } from '../admin-tid';
import { SECURITY_SCOPE, SecurityApi, recoveryCodesFile } from './security-api';

/** What a proving dialog does once the member proved it is them. */
export type TotpProveMode = 'disable' | 'regenerate' | 'replace';

export type TotpProveResult =
  | { mode: 'disable' }
  | { mode: 'regenerate'; recoveryCodes: string[] }
  | { mode: 'replace'; setup: PlatformTotpSetupResponse };

/**
 * «إيقاف التحقق بخطوتين» (password + a code or a recovery code), «إنشاء رموز استرداد جديدة» (a current TOTP code only)
 * and, for an owner, «تغيير الجهاز» (password + a code or a recovery code: their own reset, allowed while billing is
 * live, then a new setup at once). Errors stay in the dialog: a refusal of a required role while billing is live
 * (403 totp_mandatory) is shown with the server's message.
 */
@Component({
  selector: 'ecms-totp-prove-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield],
  providers: [SECURITY_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">{{ lead() | transloco }}</p>
      @if (error(); as msg) {
        <div class="notice bad" role="alert" data-testid="admin-totp-prove-error"><tui-icon icon="@tui.circle-alert" /><span>{{ msg }}</span></div>
      }
      @if (needsPassword()) {
        <div class="field">
          <tui-textfield iconStart="@tui.lock">
            <label tuiLabel>{{ 'security.password' | transloco }}</label>
            <input tuiInput formControlName="password" type="password" dir="ltr" class="ltr" autocomplete="current-password" data-testid="admin-totp-password" />
          </tui-textfield>
          @if (form.controls.password.touched && form.controls.password.invalid) { <tui-error [error]="'errors.required' | transloco" /> }
        </div>
      }
      <div class="field">
        <tui-textfield iconStart="@tui.smartphone">
          <label tuiLabel>{{ (totpOnly() ? 'security.code' : 'security.codeOrRecovery') | transloco }}</label>
          <input tuiInput formControlName="code" dir="ltr" class="ltr code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false"
                 [attr.inputmode]="totpOnly() ? 'numeric' : null" [attr.maxlength]="totpOnly() ? 6 : 12" data-testid="admin-totp-prove-code" />
        </tui-textfield>
        @if (codeError()) { <tui-error [error]="'security.codeRequired' | transloco" /> }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(null)" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" [appearance]="ctx.data.mode === 'disable' ? 'primary-destructive' : 'accent'" [loading]="busy()" data-testid="admin-totp-prove-submit">
          {{ action() | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .code { letter-spacing: 0.2em; font-variant-numeric: tabular-nums; }
  `,
})
export class TotpProveDialog {
  protected readonly ctx = dialogContext<{ mode: TotpProveMode; adminId: number }, TotpProveResult | null>();
  private api = inject(SecurityApi);
  private toast = inject(Toast);
  readonly form = inject(NonNullableFormBuilder).group({ password: [''], code: [''] });
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly codeError = signal(false);
  readonly needsPassword = computed(() => this.ctx.data.mode !== 'regenerate');
  readonly totpOnly = computed(() => this.ctx.data.mode === 'regenerate');
  readonly lead = computed(() => ({ disable: 'security.disableLead', regenerate: 'security.recovery.regenerateLead', replace: 'security.replaceLead' })[this.ctx.data.mode]);
  readonly action = computed(() => ({ disable: 'security.disable', regenerate: 'security.recovery.regenerate', replace: 'security.replace' })[this.ctx.data.mode]);

  constructor() {
    if (this.needsPassword()) this.form.controls.password.addValidators(Validators.required);
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    this.form.markAllAsTouched();
    const raw = this.form.controls.code.value;
    const code = this.totpOnly() ? cleanTotpInput(raw) : raw.trim();
    const codeOk = this.totpOnly() ? isTotpCode(code) : isTotpCode(cleanTotpInput(code)) || isRecoveryCode(code);
    this.codeError.set(!codeOk);
    if (!codeOk || this.form.invalid) return;
    const password = this.form.controls.password.value;
    this.busy.set(true);
    this.ctx.busy(true);
    this.error.set(null);
    try {
      const mode = this.ctx.data.mode;
      if (mode === 'disable') {
        await this.api.disable({ password, code });
        this.ctx.busy(false);
        this.ctx.close({ mode });
      } else if (mode === 'regenerate') {
        const r = await this.api.recoveryCodes(code);
        this.ctx.busy(false);
        this.ctx.close({ mode, recoveryCodes: r.recoveryCodes });
      } else {
        await this.api.resetStaff(this.ctx.data.adminId, { password, code });
        const setup = await this.api.setup();
        this.ctx.busy(false);
        this.ctx.close({ mode, setup });
      }
    } catch (e) {
      this.error.set(this.toast.message(e));
      this.form.controls.code.setValue('');
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}

/** The recovery codes, shown ONCE (after the setup or a regeneration): copy, download as a text file, «تم حفظ الرموز». */
@Component({
  selector: 'ecms-totp-recovery-codes',
  imports: [TranslocoPipe, TuiButton, TuiIcon],
  providers: [SECURITY_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="done"><tui-icon icon="@tui.life-buoy" /><span>{{ 'security.recovery.title' | transloco }}</span></div>
    <p class="lead">{{ 'security.recovery.lead' | transloco }}</p>
    <ol class="codes" dir="ltr" [attr.data-testid]="TID.totpRecovery">
      @for (c of codes(); track c) { <li><code>{{ c }}</code></li> }
    </ol>
    <div class="notice warn"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'security.recovery.once' | transloco }}</span></div>
    <div class="row-actions">
      <button tuiButton type="button" appearance="secondary" size="s" [iconStart]="copied() ? '@tui.check' : '@tui.copy'" (click)="copy()"
              data-testid="admin-totp-recovery-copy">{{ (copied() ? 'common.copied' : 'security.recovery.copy') | transloco }}</button>
      <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.download" (click)="download()" data-testid="admin-totp-recovery-download">
        {{ 'security.recovery.download' | transloco }}
      </button>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .done { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 16px; }
    .done tui-icon { color: var(--ecms-ok); font-size: 22px; }
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .codes {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px var(--ecms-space-5); margin: 0;
      padding: var(--ecms-space-3) var(--ecms-space-4) var(--ecms-space-3) calc(var(--ecms-space-4) + 1.6em);
      border: 1px dashed var(--ecms-border-strong, var(--ecms-border)); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
    }
    .codes li { color: var(--ecms-text-3); }
    .codes code { color: var(--ecms-text); font-size: 15px; font-weight: 600; letter-spacing: 0.06em; }
    .row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    @media (max-width: 399.98px) { .codes { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class TotpRecoveryCodes {
  protected readonly TID = ADMIN_TID;
  readonly codes = input.required<string[]>();
  /** the account, written at the top of the downloaded file */
  readonly email = input('');
  readonly copied = signal(false);
  private clipboard = inject(Clipboard);

  copy(): void {
    this.copied.set(this.clipboard.copy(this.codes().join('\n')));
    setTimeout(() => this.copied.set(false), 2000);
  }

  download(): void {
    saveBlob({ blob: new Blob([recoveryCodesFile(this.email(), this.codes())], { type: 'text/plain;charset=utf-8' }), filename: 'ecms-recovery-codes.txt' });
  }
}
