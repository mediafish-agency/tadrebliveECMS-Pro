import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { SETTINGS_SCOPE } from './center/center-section.base';

const sameAsNext = (c: AbstractControl): ValidationErrors | null => {
  const next = c.parent?.get('next')?.value;
  return c.value && next && c.value !== next ? { mismatch: true } : null;
};

/** Change my password (POST /api/auth/change-password). */
@Component({
  selector: 'ecms-change-password-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslocoPipe],
  providers: [SETTINGS_SCOPE],
  template: `
    <h2 mat-dialog-title>{{ 'settings.me.pwd.title' | transloco }}</h2>
    <mat-dialog-content>
      <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" id="pwd-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.me.pwd.current' | transloco }}</mat-label>
          <input matInput formControlName="current" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="current-password" data-testid="pwd-current" />
          @if (form.controls.current.invalid) { <mat-error>{{ 'errors.required' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.me.pwd.next' | transloco }}</mat-label>
          <input matInput formControlName="next" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="new-password" data-testid="pwd-next" />
          <button mat-icon-button matSuffix type="button" (click)="show.set(!show())" [attr.aria-label]="(show() ? 'auth.hidePassword' : 'auth.showPassword') | transloco">
            <mat-icon>{{ show() ? 'visibility_off' : 'visibility' }}</mat-icon>
          </button>
          <mat-hint>{{ 'settings.me.pwd.hint' | transloco }}</mat-hint>
          @if (form.controls.next.invalid) { <mat-error>{{ 'errors.weak_password' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.me.pwd.confirm' | transloco }}</mat-label>
          <input matInput formControlName="confirm" [type]="show() ? 'text' : 'password'" dir="ltr" class="ltr" autocomplete="new-password" data-testid="pwd-confirm" />
          @if (form.controls.confirm.invalid) { <mat-error>{{ 'errors.passwordMismatch' | transloco }}</mat-error> }
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | transloco }}</button>
      <button mat-flat-button type="submit" form="pwd-form" [disabled]="busy()" data-testid="pwd-submit">{{ 'common.save' | transloco }}</button>
    </mat-dialog-actions>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangePasswordDialog {
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private ref = inject<MatDialogRef<ChangePasswordDialog, boolean>>(MatDialogRef);
  readonly show = signal(false);
  readonly busy = signal(false);
  readonly form = inject(NonNullableFormBuilder).group({
    current: ['', [Validators.required]],
    next: ['', [Validators.required, Validators.minLength(8)]],
    confirm: ['', [Validators.required, sameAsNext]],
  });

  constructor() {
    this.form.controls.next.valueChanges.subscribe(() => this.form.controls.confirm.updateValueAndValidity({ emitEvent: false }));
  }

  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { current, next } = this.form.getRawValue();
    this.busy.set(true);
    try {
      await this.auth.changePassword({ current, next });
      this.toast.success(this.i18n.t('settings.me.pwd.done'));
      this.ref.close(true);
    } catch (e) {
      this.toast.error(e, (e as { status?: number }).status === 400 || (e as { status?: number }).status === 401 ? 'errors.wrong_password' : 'errors.generic');
    } finally {
      this.busy.set(false);
    }
  }
}
