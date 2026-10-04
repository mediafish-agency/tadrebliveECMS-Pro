import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { egMobileValidator, toE164 } from '../../../core/forms/eg-validators';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { type IssuedCredentials, SettingsApi } from '../settings-api';
import { SETTINGS_SCOPE } from './center-section.base';
import { type RoleRow, isOwnerRole, roleLabel } from './roles.model';

/** New center user: name, mobile (= login), optional password, roles. Closes with the issued credentials. Data: the roles. */
@Component({
  selector: 'ecms-user-create-dialog',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TuiButtonLoading,
  ],
  providers: [SETTINGS_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield iconStart="@tui.user">
          <label tuiLabel>{{ 'settings.center.users.name' | transloco }}</label>
          <input tuiInput formControlName="name" maxlength="120" data-testid="user-name" />
        </tui-textfield>
        <tui-error formControlName="name" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.smartphone">
          <label tuiLabel>{{ 'settings.center.users.phone' | transloco }}</label>
          <input tuiInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" placeholder="010 1234 5678" data-testid="user-phone" />
        </tui-textfield>
        <tui-error formControlName="phone" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.key-round">
          <label tuiLabel>{{ 'settings.center.users.password' | transloco }} ({{ 'common.optional' | transloco }})</label>
          <input tuiInput formControlName="password" dir="ltr" class="ltr" autocomplete="new-password" data-testid="user-password" />
        </tui-textfield>
        @if (form.controls.password.touched && form.controls.password.invalid) {
          <tui-error [error]="'errors.weak_password' | transloco" />
        } @else {
          <small class="field-hint">{{ 'settings.center.users.passwordHint' | transloco }}</small>
        }
      </div>

      <fieldset class="roles-box">
        <legend class="field-label">{{ 'settings.center.users.roles' | transloco }}</legend>
        <div class="roles">
          @for (r of roles; track r.id) {
            <label tuiLabel class="role">
              <input tuiCheckbox type="checkbox" [checked]="selected().has(r.id)" (change)="toggle(r.id, $any($event.target).checked)"
                     [attr.data-testid]="'user-role-' + r.key" />
              {{ i18n.l(roleLabel(r)) }}
            </label>
          }
        </div>
        @if (rolesError()) {
          <div class="roles-error" role="alert"><tui-icon icon="@tui.circle-alert" />{{ 'settings.center.users.rolesRequired' | transloco }}</div>
        }
      </fieldset>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.user-plus" [loading]="busy()" data-testid="user-create-submit">
          {{ 'common.save' | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .roles-box { border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); padding: 12px 14px 14px; margin: 0; }
    .roles-box legend { padding-inline: 6px; margin: 0; }
    .roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
    .role { display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .roles-error { display: flex; align-items: center; gap: 6px; margin-block-start: 10px; color: var(--ecms-bad); font-size: 13px; }
    .roles-error tui-icon { font-size: 18px; }
    .dialog-actions { margin-block-start: 8px; }
    @media (max-width: 479.98px) { .roles { grid-template-columns: minmax(0, 1fr); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserCreateDialog {
  protected readonly ctx = dialogContext<RoleRow[], IssuedCredentials>();
  readonly roles = (this.ctx.data ?? []).filter((r) => !isOwnerRole(r));
  protected readonly i18n = inject(I18nService);
  protected readonly roleLabel = roleLabel;
  private api = inject(SettingsApi);
  private toast = inject(Toast);

  readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    phone: ['', [Validators.required, egMobileValidator]],
    password: ['', [Validators.minLength(8)]],
  });
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly rolesError = signal(false);
  readonly busy = signal(false);

  toggle(id: number, on: boolean) {
    this.selected.update((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    this.rolesError.set(false);
  }

  async submit() {
    if (this.busy()) return;
    this.rolesError.set(this.selected().size === 0);
    if (this.form.invalid || this.rolesError()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const phone = toE164(v.phone)!;
      const creds = await firstValueFrom(
        this.api.createUser({ name: v.name.trim(), phone, roleIds: [...this.selected()], ...(v.password ? { password: v.password } : {}) }),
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
