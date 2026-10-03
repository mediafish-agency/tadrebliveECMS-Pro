import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { egMobileValidator, toE164 } from '../../../core/forms/eg-validators';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { type IssuedCredentials, SettingsApi } from '../settings-api';
import { SETTINGS_SCOPE } from './center-section.base';
import { type RoleRow, isOwnerRole, roleLabel } from './roles.model';

/** New center user: name, mobile (= login), optional password, roles. Closes with the issued credentials. */
@Component({
  selector: 'ecms-user-create-dialog',
  imports: [
    ReactiveFormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, TranslocoPipe,
  ],
  providers: [SETTINGS_SCOPE],
  template: `
    <h2 mat-dialog-title>{{ 'settings.center.users.createTitle' | transloco }}</h2>
    <mat-dialog-content>
      <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" id="user-create-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.users.name' | transloco }}</mat-label>
          <input matInput formControlName="name" maxlength="120" data-testid="user-name" />
          @if (form.controls.name.invalid) { <mat-error>{{ 'errors.required' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.users.phone' | transloco }}</mat-label>
          <input matInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" placeholder="010 1234 5678" data-testid="user-phone" />
          @if (form.controls.phone.invalid) {
            <mat-error>{{ (form.controls.phone.hasError('required') ? 'errors.required' : 'errors.phone_eg') | transloco }}</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.users.password' | transloco }} ({{ 'common.optional' | transloco }})</mat-label>
          <input matInput formControlName="password" dir="ltr" class="ltr" autocomplete="new-password" data-testid="user-password" />
          <mat-hint>{{ 'settings.center.users.passwordHint' | transloco }}</mat-hint>
          @if (form.controls.password.invalid) { <mat-error>{{ 'errors.weak_password' | transloco }}</mat-error> }
        </mat-form-field>
        <span class="field-label roles-label">{{ 'settings.center.users.roles' | transloco }}</span>
        <div class="roles">
          @for (r of roles; track r.id) {
            <mat-checkbox [checked]="selected().has(r.id)" (change)="toggle(r.id, $event.checked)" [attr.data-testid]="'user-role-' + r.key">
              {{ i18n.l(roleLabel(r)) }}
            </mat-checkbox>
          }
        </div>
        @if (rolesError()) { <div class="text-bad small">{{ 'settings.center.users.rolesRequired' | transloco }}</div> }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | transloco }}</button>
      <button mat-flat-button type="submit" form="user-create-form" [disabled]="busy()" data-testid="user-create-submit">
        @if (busy()) { <mat-spinner diameter="16" /> }
        {{ 'common.save' | transloco }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .roles-label { margin-block-start: 8px; }
    .roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 8px; }
    mat-spinner { display: inline-block; margin-inline-end: 6px; vertical-align: middle; --mat-progress-spinner-active-indicator-color: currentColor; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserCreateDialog {
  readonly roles = inject<RoleRow[]>(MAT_DIALOG_DATA).filter((r) => !isOwnerRole(r));
  protected readonly i18n = inject(I18nService);
  protected readonly roleLabel = roleLabel;
  private api = inject(SettingsApi);
  private toast = inject(Toast);
  private ref = inject<MatDialogRef<UserCreateDialog, IssuedCredentials>>(MatDialogRef);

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
    this.rolesError.set(this.selected().size === 0);
    if (this.form.invalid || this.rolesError()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.busy.set(true);
    try {
      const phone = toE164(v.phone)!;
      const creds = await firstValueFrom(
        this.api.createUser({ name: v.name.trim(), phone, roleIds: [...this.selected()], ...(v.password ? { password: v.password } : {}) }),
      );
      this.ref.close({ ...creds, login: creds.login || phone, password: creds.password ?? (v.password || null) });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
