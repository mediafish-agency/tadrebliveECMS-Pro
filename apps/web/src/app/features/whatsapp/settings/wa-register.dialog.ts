import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { toLatinDigits, WA_TID } from '@ecms/shared';
import { dialogContext } from '../../../core/ui/dialogs';
import { PIN_RE } from '../wa-settings.model';
import { WHATSAPP_SCOPE } from '../whatsapp.scope';

export interface WaRegisterDialogData {
  /** registers the saved number with the PIN; throws the API's refusal (shown here) */
  register: (pin: string) => Promise<unknown>;
  /** the refusal's text */
  message: (e: unknown) => string;
}

/**
 * OWNER: W1 (Phase 5). «تسجيل الرقم»: the number's two-step verification PIN (6 digits; Arabic-Indic digits read as
 * Latin), sent once to POST WA_PATHS.register and never kept — not in the form after closing, not in the store.
 */
@Component({
  selector: 'ecms-wa-register-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield],
  providers: [WHATSAPP_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="intro">{{ 'whatsapp.register.needed' | transloco }}</p>
      <div class="field">
        <tui-textfield>
          <label tuiLabel for="wa-pin">{{ 'whatsapp.register.pin' | transloco }}</label>
          <input tuiInput id="wa-pin" formControlName="pin" inputmode="numeric" autocomplete="one-time-code" dir="ltr" class="pin" maxlength="6"
                 (input)="clean()" [attr.data-testid]="TID.field('pin')" />
        </tui-textfield>
        @if (pin.touched && pin.invalid) {
          <tui-error [error]="'whatsapp.register.pinInvalid' | transloco" />
        } @else {
          <small class="field-hint">{{ 'whatsapp.register.pinHint' | transloco }}</small>
        }
      </div>
      @if (error(); as e) {
        <p class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ e }}</span></p>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.badge-check" [loading]="busy()" [attr.data-testid]="TID.register + '-submit'">
          {{ 'whatsapp.register.submit' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .intro { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .pin { font-variant-numeric: tabular-nums; letter-spacing: .3em; text-align: center; }
    .notice { margin: 0; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaRegisterDialog {
  protected readonly TID = WA_TID;
  protected readonly ctx = dialogContext<WaRegisterDialogData, boolean>();
  readonly pin = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(PIN_RE)] });
  readonly form = new FormGroup({ pin: this.pin });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Arabic-Indic digits typed on a phone keyboard count; anything else is dropped. */
  protected clean(): void {
    const v = toLatinDigits(this.pin.value).replace(/\D/g, '').slice(0, 6);
    if (v !== this.pin.value) this.pin.setValue(v);
  }

  async submit(): Promise<void> {
    this.pin.markAsTouched();
    if (this.pin.invalid || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.error.set(null);
    try {
      await this.ctx.data.register(this.pin.value);
      this.pin.reset('');
      this.ctx.close(true);
    } catch (e) {
      this.error.set(this.ctx.data.message(e));
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
