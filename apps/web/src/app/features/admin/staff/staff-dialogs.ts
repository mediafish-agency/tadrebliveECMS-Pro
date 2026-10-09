import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { PLATFORM_ROLES, PLATFORM_ROLE_LABELS, normalizeEgMobile, type PlatformRole, type PlatformStaffCreateResponse } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { emailValidator } from '../../../shared/forms/validators';
import { LabelPipe } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { dialogContext } from '../../../core/ui/dialogs';
import { PhoneInput } from '../../../shared/ui/phone-input';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { LabelFor } from '../../../engine/form/label-for';

/** The role radio list with what each role may do (platform-perms.ts), shared by «إضافة عضو» and «تغيير الدور». */
@Component({
  selector: 'ecms-staff-role-picker',
  imports: [ReactiveFormsModule, TranslocoPipe, LabelPipe, TuiRadio],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="roles" role="radiogroup" [attr.aria-label]="'platform.staff.role' | transloco">
      @for (r of roles; track r) {
        <label class="role" [class.on]="control().value === r">
          <input tuiRadio type="radio" [formControl]="control()" [value]="r" [attr.data-testid]="TID.staffRole + '-' + r" />
          <span class="role-text">
            <span class="role-name">{{ labels[r] | l }}</span>
            <span class="role-hint">{{ 'platform.staff.roleHints.' + r | transloco }}</span>
          </span>
        </label>
      }
    </div>
  `,
  styles: `
    .roles { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .role { display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: 10px var(--ecms-space-3); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .role:hover { background: var(--ecms-surface-2); }
    .role.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
    .role input { flex: none; margin-block-start: 2px; }
    .role-text { display: flex; flex-direction: column; gap: 2px; }
    .role-name { font-weight: 600; }
    .role-hint { color: var(--ecms-text-2); font-size: 13px; }
  `,
})
export class StaffRolePicker {
  protected readonly TID = ADMIN_TID;
  protected readonly roles = PLATFORM_ROLES;
  protected readonly labels = PLATFORM_ROLE_LABELS;
  readonly control = input.required<FormControl<PlatformRole | null>>();
}

/** «إضافة عضو إلى فريق المنصة» (owner, staff:manage): name, email (the login), role (always chosen), mobile. */
@Component({
  selector: 'ecms-staff-create-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, LabelFor, TuiTextfield, PhoneInput, StaffRolePicker],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.staff.name' | transloco }}</label>
          <input tuiInput formControlName="name" maxlength="120" autocomplete="off" [attr.data-testid]="TID.staffName" />
        </tui-textfield>
        <tui-error formControlName="name" />
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.at-sign">
          <label tuiLabel>{{ 'platform.staff.email' | transloco }}</label>
          <input tuiInput formControlName="email" type="email" dir="ltr" class="ltr" autocomplete="off" maxlength="200" [attr.data-testid]="TID.staffEmail" />
        </tui-textfield>
        <tui-error formControlName="email" />
        <small class="field-hint">{{ 'platform.staff.emailHint' | transloco }}</small>
      </div>
      <ecms-phone-input formControlName="phone" [label]="('platform.staff.phone' | transloco) + ' (' + ('common.optional' | transloco) + ')'" [testId]="TID.staffPhone" />
      <div class="field">
        <span class="field-label">{{ 'platform.staff.role' | transloco }}</span>
        <ecms-staff-role-picker [control]="form.controls.role" />
        @if (form.controls.role.touched && form.controls.role.invalid) { <tui-error [error]="'errors.required' | transloco" /> }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(null)" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.user-plus" [loading]="busy()" [attr.data-testid]="TID.staffSubmit">
          {{ 'platform.staff.create' | transloco }}
        </button>
      </div>
    </form>
  `,
})
export class StaffCreateDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<void, (PlatformStaffCreateResponse & { email: string }) | null>();
  private api = inject(AdminApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly busy = signal(false);
  readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    email: ['', [Validators.required, emailValidator, Validators.maxLength(200)]],
    phone: [null as string | null],
    role: new FormControl<PlatformRole | null>(null, { validators: [Validators.required] }),
  });

  async submit(): Promise<void> {
    if (this.busy()) return;
    if (this.form.invalid) return this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const email = v.email.trim().toLowerCase();
      const r = await firstValueFrom(this.api.createStaff({ name: v.name.trim(), email, role: v.role!, phone: normalizeEgMobile(v.phone) ?? null }));
      this.ctx.busy(false);
      this.ctx.close({ ...r, email });
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}

/** «تغيير الدور»: the role list; closes with the chosen role. */
@Component({
  selector: 'ecms-staff-role-dialog',
  imports: [TranslocoPipe, TuiButton, StaffRolePicker],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="lead"><bdi>{{ ctx.data.name }}</bdi></p>
    <ecms-staff-role-picker [control]="role" />
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="secondary" (click)="ctx.close(null)">{{ 'common.cancel' | transloco }}</button>
      <button tuiButton type="button" appearance="accent" [disabled]="role.value === ctx.data.role" (click)="ctx.close(role.value)">{{ 'common.save' | transloco }}</button>
    </div>
  `,
  styles: `.lead { margin: 0 0 var(--ecms-space-3); font-weight: 600; }`,
})
export class StaffRoleDialog {
  protected readonly ctx = dialogContext<{ name: string; role: PlatformRole | null }, PlatformRole | null>();
  readonly role = new FormControl<PlatformRole | null>(this.ctx.data.role);
}

/** The one-time password, shown ONCE (create / reset): copy buttons and the warning. */
@Component({
  selector: 'ecms-staff-password-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, CopyButton],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="done"><tui-icon icon="@tui.circle-check-big" /><span>{{ 'platform.staff.shareHint' | transloco }}</span></div>
    <dl class="creds">
      <div class="row">
        <dt>{{ 'platform.staff.login' | transloco }}</dt>
        <dd><bdi dir="ltr" class="mono">{{ ctx.data.login }}</bdi><ecms-copy-button [value]="ctx.data.login" /></dd>
      </div>
      <div class="row">
        <dt>{{ 'platform.staff.password' | transloco }}</dt>
        <dd><bdi dir="ltr" class="mono secret" [attr.data-testid]="TID.staffPassword">{{ ctx.data.password }}</bdi><ecms-copy-button [value]="ctx.data.password" /></dd>
      </div>
    </dl>
    <div class="notice warn"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'platform.staff.passwordOnce' | transloco }}</span></div>
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="accent" (click)="ctx.close()">{{ 'common.close' | transloco }}</button>
    </div>
  `,
  styles: `
    .done { display: flex; align-items: center; gap: 8px; color: var(--ecms-ok); font-weight: 500; margin-block-end: 16px; }
    .done tui-icon { font-size: 22px; }
    .creds { margin: 0 0 16px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); overflow: hidden; }
    .row { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: center; gap: 16px; padding: 10px 14px; }
    .row + .row { border-block-start: 1px solid var(--ecms-border); }
    dt { color: var(--ecms-text-2); font-size: 13px; }
    dd { margin: 0; display: flex; align-items: center; justify-content: space-between; gap: 4px; min-inline-size: 0; font-size: 16px; }
    .secret { font-weight: 600; letter-spacing: 0.04em; }
    .mono { overflow-wrap: anywhere; }
  `,
})
export class StaffPasswordDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<{ login: string; password: string }, void>();
}
