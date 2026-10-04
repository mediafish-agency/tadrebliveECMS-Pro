import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { SETTINGS_SCOPE } from './center-section.base';
import type { RoleRow } from './roles.model';

/** New (empty) role; permissions are then edited in the matrix. Closes with the created role. */
@Component({
  selector: 'ecms-role-create-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield, TuiButtonLoading],
  providers: [SETTINGS_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'settings.center.roles.nameAr' | transloco }}</label>
          <input tuiInput formControlName="nameAr" maxlength="60" data-testid="role-name-ar" />
        </tui-textfield>
        <tui-error formControlName="nameAr" />
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'settings.center.roles.nameEn' | transloco }}</label>
          <input tuiInput formControlName="nameEn" dir="ltr" class="ltr" maxlength="60" />
        </tui-textfield>
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.key-round">
          <label tuiLabel>{{ 'settings.center.roles.key' | transloco }}</label>
          <input tuiInput formControlName="key" dir="ltr" class="ltr" maxlength="30" autocapitalize="off" spellcheck="false" data-testid="role-key" />
        </tui-textfield>
        @if (form.controls.key.touched && form.controls.key.invalid) {
          <tui-error [error]="(form.controls.key.hasError('required') ? 'errors.required' : 'errors.slug') | transloco" />
        } @else {
          <small class="field-hint" dir="ltr">sales-team, assistant_2 …</small>
        }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" data-testid="role-create-submit">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `.dialog-actions { margin-block-start: 8px; } small[dir='ltr'] { text-align: start; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoleCreateDialog {
  protected readonly ctx = dialogContext<void, RoleRow>();
  private models = inject(ModelApi);
  private toast = inject(Toast);
  readonly busy = signal(false);
  readonly form = inject(NonNullableFormBuilder).group({
    nameAr: ['', [Validators.required, Validators.maxLength(60)]],
    nameEn: [''],
    key: ['', [Validators.required, Validators.pattern(/^[a-z][a-z0-9_-]{1,29}$/)]],
  });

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
      const created = await firstValueFrom(
        this.models.create<Partial<Omit<RoleRow, 'id'>>>('role', { key: v.key, nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null, permissions: [] }),
      );
      this.ctx.close({ key: v.key, nameAr: v.nameAr, nameEn: v.nameEn || null, permissions: [], isSystem: false, ...created } as RoleRow);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
