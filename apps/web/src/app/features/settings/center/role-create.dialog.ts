import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { SETTINGS_SCOPE } from './center-section.base';
import type { RoleRow } from './roles.model';

/** New (empty) role; permissions are then edited in the matrix. Closes with the created role. */
@Component({
  selector: 'ecms-role-create-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, TranslocoPipe],
  providers: [SETTINGS_SCOPE],
  template: `
    <h2 mat-dialog-title>{{ 'settings.center.roles.add' | transloco }}</h2>
    <mat-dialog-content>
      <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" id="role-create-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.roles.nameAr' | transloco }}</mat-label>
          <input matInput formControlName="nameAr" maxlength="60" data-testid="role-name-ar" />
          @if (form.controls.nameAr.invalid) { <mat-error>{{ 'errors.required' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.roles.nameEn' | transloco }}</mat-label>
          <input matInput formControlName="nameEn" dir="ltr" class="ltr" maxlength="60" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.roles.key' | transloco }}</mat-label>
          <input matInput formControlName="key" dir="ltr" class="ltr" maxlength="30" autocapitalize="off" data-testid="role-key" />
          @if (form.controls.key.invalid) { <mat-error>{{ 'errors.slug' | transloco }}</mat-error> }
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | transloco }}</button>
      <button mat-flat-button type="submit" form="role-create-form" [disabled]="busy()">{{ 'common.save' | transloco }}</button>
    </mat-dialog-actions>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoleCreateDialog {
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private ref = inject<MatDialogRef<RoleCreateDialog, RoleRow>>(MatDialogRef);
  readonly busy = signal(false);
  readonly form = inject(NonNullableFormBuilder).group({
    nameAr: ['', [Validators.required, Validators.maxLength(60)]],
    nameEn: [''],
    key: ['', [Validators.required, Validators.pattern(/^[a-z][a-z0-9_-]{1,29}$/)]],
  });

  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.busy.set(true);
    try {
      const created = await firstValueFrom(
        this.models.create<Partial<Omit<RoleRow, 'id'>>>('role', { key: v.key, nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null, permissions: [] }),
      );
      this.ref.close({ key: v.key, nameAr: v.nameAr, nameEn: v.nameEn || null, permissions: [], isSystem: false, ...created });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
