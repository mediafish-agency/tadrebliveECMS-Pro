import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { map } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { SETTINGS_SCOPE } from './center/center-section.base';

const sameAsNext = (c: AbstractControl): ValidationErrors | null => {
  const next = c.parent?.get('next')?.value;
  return c.value && next && c.value !== next ? { mismatch: true } : null;
};

/** Change my password (POST /api/auth/change-password). Closes with true when changed. */
@Component({
  selector: 'ecms-change-password-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield, TuiButtonLoading],
  providers: [SETTINGS_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield iconStart="@font.lock">
          <label tuiLabel>{{ 'settings.me.pwd.current' | transloco }}</label>
          <input tuiInput formControlName="current" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="current-password" data-testid="pwd-current" />
        </tui-textfield>
        <tui-error formControlName="current" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@font.key">
          <label tuiLabel>{{ 'settings.me.pwd.next' | transloco }}</label>
          <input tuiInput formControlName="next" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="new-password" data-testid="pwd-next" />
          <button tuiIconButton type="button" appearance="icon" size="xs" [iconStart]="show() ? '@font.visibility_off' : '@font.visibility'"
                  (click)="show.set(!show())" [attr.aria-pressed]="show()">{{ (show() ? 'auth.hidePassword' : 'auth.showPassword') | transloco }}</button>
        </tui-textfield>
        @if (nextError(); as key) { <tui-error [error]="key | transloco" /> }
        @else { <small class="field-hint">{{ 'settings.me.pwd.hint' | transloco }}</small> }
      </div>
      <div class="field">
        <tui-textfield iconStart="@font.key">
          <label tuiLabel>{{ 'settings.me.pwd.confirm' | transloco }}</label>
          <input tuiInput formControlName="confirm" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="new-password" data-testid="pwd-confirm" />
        </tui-textfield>
        <tui-error formControlName="confirm" />
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" data-testid="pwd-submit">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `.dialog-actions { margin-block-start: 8px; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangePasswordDialog {
  protected readonly ctx = dialogContext<void, boolean>();
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  readonly show = signal(false);
  readonly busy = signal(false);
  readonly form = inject(NonNullableFormBuilder).group({
    current: ['', [Validators.required]],
    next: ['', [Validators.required, Validators.minLength(8)]],
    confirm: ['', [Validators.required, sameAsNext]],
  });
  private readonly tick = toSignal(this.form.events.pipe(map((_, i) => i)), { initialValue: -1 });
  /** a too-short new password reads as "weak" (the server rule), not the generic min-length text */
  readonly nextError = computed(() => {
    this.tick();
    const c = this.form.controls.next;
    if (!c.touched || c.valid) return null;
    return c.hasError('required') ? 'errors.required' : 'errors.weak_password';
  });

  constructor() {
    this.form.controls.next.valueChanges.subscribe(() => this.form.controls.confirm.updateValueAndValidity({ emitEvent: false }));
  }

  async submit() {
    if (this.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { current, next } = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      await this.auth.changePassword({ current, next });
      this.toast.success(this.i18n.t('settings.me.pwd.done'));
      this.ctx.close(true);
    } catch (e) {
      this.toast.error(e, (e as { status?: number }).status === 400 || (e as { status?: number }).status === 401 ? 'errors.wrong_password' : 'errors.generic');
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
