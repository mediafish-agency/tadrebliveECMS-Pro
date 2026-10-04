import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { egMobileValidator, toE164 } from '../../../core/forms/eg-validators';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { type CheckChipOption, CheckChips } from '../../../core/ui/check-chips';
import { dialogContext } from '../../../core/ui/dialogs';
import { type IssuedCredentials, SettingsApi } from '../settings-api';
import { SETTINGS_SCOPE } from './center-section.base';
import { type RoleRow, isOwnerRole, roleLabel } from './roles.model';

/** New center user: name, mobile (= login), optional password, roles. Closes with the issued credentials. Data: the roles. */
@Component({
  selector: 'ecms-user-create-dialog',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield, TuiButtonLoading, CheckChips,
  ],
  providers: [SETTINGS_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield iconStart="@font.person">
          <label tuiLabel>{{ 'settings.center.users.name' | transloco }}</label>
          <input tuiInput formControlName="name" maxlength="120" data-testid="user-name" />
        </tui-textfield>
        <tui-error formControlName="name" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@font.smartphone">
          <label tuiLabel>{{ 'settings.center.users.phone' | transloco }}</label>
          <input tuiInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" placeholder="010 1234 5678" data-testid="user-phone" />
        </tui-textfield>
        <tui-error formControlName="phone" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@font.key">
          <label tuiLabel>{{ 'settings.center.users.password' | transloco }} ({{ 'common.optional' | transloco }})</label>
          <input tuiInput formControlName="password" dir="ltr" class="ltr" autocomplete="new-password" data-testid="user-password" />
        </tui-textfield>
        @if (form.controls.password.touched && form.controls.password.invalid) {
          <tui-error [error]="'errors.weak_password' | transloco" />
        } @else {
          <small class="field-hint">{{ 'settings.center.users.passwordHint' | transloco }}</small>
        }
      </div>

      <div class="field">
        <span class="field-label">{{ 'settings.center.users.roles' | transloco }}</span>
        <!-- check chips over native inputs: a bare [checked] tuiCheckbox (no NgControl) is rendered disabled by Taiga -->
        <ecms-check-chips formControlName="roleIds" [options]="roleOptions()" [label]="'settings.center.users.roles' | transloco" />
        @if (form.controls.roleIds.touched && form.controls.roleIds.invalid) {
          <tui-error [error]="'settings.center.users.rolesRequired' | transloco" />
        }
      </div>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@font.person_add" [loading]="busy()" data-testid="user-create-submit">
          {{ 'common.save' | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .dialog-actions { margin-block-start: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserCreateDialog {
  protected readonly ctx = dialogContext<RoleRow[], IssuedCredentials>();
  readonly roles = (this.ctx.data ?? []).filter((r) => !isOwnerRole(r));
  private i18n = inject(I18nService);
  private api = inject(SettingsApi);
  private toast = inject(Toast);

  readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    phone: ['', [Validators.required, egMobileValidator]],
    password: ['', [Validators.minLength(8)]],
    /** at least one role: the API accepts none, but a staff account without a role can't open anything */
    roleIds: [[] as number[], [Validators.required]],
  });
  /** role checkbox test ids stay `user-role-<key>` */
  readonly roleOptions = computed<CheckChipOption<number>[]>(() =>
    this.roles.map((r) => ({ value: r.id, label: this.i18n.l(roleLabel(r)), testId: `user-role-${r.key}` })),
  );
  readonly busy = signal(false);

  async submit() {
    if (this.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const phone = toE164(v.phone)!;
      const creds = await firstValueFrom(
        this.api.createUser({ name: v.name.trim(), phone, roleIds: v.roleIds, ...(v.password ? { password: v.password } : {}) }),
      );
      this.ctx.close({ ...creds, login: creds.login || phone, password: creds.password ?? (v.password || null) });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
