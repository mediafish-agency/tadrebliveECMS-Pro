import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';

export interface FavoriteDialogData {
  canShare: boolean;
  /** saves the current search (ListStore.saveFavorite); the dialog stays open on errors */
  save: (name: string, isDefault: boolean, shared: boolean) => Promise<void>;
}

/** «حفظ البحث الحالي»: name + "open by default" + "share with the center". Resolves true once saved. */
@Component({
  selector: 'ecms-favorite-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .lead { margin: 0; color: var(--ecms-text-2); }
    .checks { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding-block: 4px; }
    .check { display: flex; align-items: center; gap: 10px; cursor: pointer; }
    .actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
  `,
  template: `
    <form *transloco="let t" [formGroup]="form" (submit.prevent)="submit()">
      <p class="lead">{{ t('engine.cp.favHint') }}</p>
      <div>
        <tui-textfield>
          <label tuiLabel>{{ t('engine.cp.favName') }}</label>
          <input tuiInput formControlName="name" maxlength="80" autocomplete="off" [attr.data-testid]="tid.cp.favoriteName" />
        </tui-textfield>
        <tui-error formControlName="name" />
      </div>
      <div class="checks">
        <label tuiLabel class="check"><input tuiCheckbox type="checkbox" size="s" formControlName="isDefault" /> {{ t('engine.cp.favDefault') }}</label>
        @if (ctx.data.canShare) {
          <label tuiLabel class="check"><input tuiCheckbox type="checkbox" size="s" formControlName="shared" /> {{ t('engine.cp.favShare') }}</label>
        }
      </div>
      <div class="actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="saving()" (click)="ctx.dismiss()">{{ t('common.cancel') }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.bookmark-plus" [loading]="saving()" [attr.data-testid]="tid.cp.favoriteSubmit">
          {{ t('engine.cp.favSave') }}
        </button>
      </div>
    </form>
  `,
})
export class FavoriteDialog {
  protected readonly ctx = dialogContext<FavoriteDialogData, boolean>();
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly tid = TID;
  protected readonly saving = signal(false);
  protected readonly form = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(80)] }),
    isDefault: new FormControl(false, { nonNullable: true }),
    shared: new FormControl(false, { nonNullable: true }),
  });

  protected async submit(): Promise<void> {
    if (this.saving()) return;
    this.form.markAllAsTouched();
    const { name, isDefault, shared } = this.form.getRawValue();
    if (this.form.invalid || !name.trim()) return;
    this.saving.set(true);
    try {
      await this.ctx.data.save(name.trim(), isDefault, shared && this.ctx.data.canShare);
      this.toast.success(this.i18n.t('engine.cp.favSaved'));
      this.ctx.close(true);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.saving.set(false);
    }
  }
}
