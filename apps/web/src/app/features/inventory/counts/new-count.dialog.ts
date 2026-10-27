import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, TID, type InvCountDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { InventoryApi } from '../inventory-api';

/**
 * «جرد جديد» (stock:manage): opens a stock count of every active item with what is on hand now (the expected quantity of
 * each line), an optional note → POST API.inventory.counts. Closes with the new count (the page opens it).
 */
@Component({
  selector: 'ecms-inv-new-count-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.inv.countNewDialog">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.clipboard-list" /></span>
        <h2>{{ t('inventory.counts.newTitle') }}</h2>
      </div>
      <p class="body">{{ t('inventory.counts.newBody') }}</p>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('inventory.counts.note') }}</label>
          <input tuiInput formControlName="note" autocomplete="off" [maxlength]="noteMax" [attr.data-testid]="TID.inv.countNewNote" />
        </tui-textfield>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="submit" appearance="primary" size="m" [loading]="busy()" [attr.data-testid]="TID.inv.countNewSave">
            {{ t('inventory.counts.open') }}
          </button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 8px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .body { margin: 0 0 12px; color: var(--ecms-text-2); line-height: 1.6; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 16px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewCountDialog {
  private readonly ctx = dialogContext<void, InvCountDto | undefined>();
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  protected readonly TID = TID;
  protected readonly noteMax = INV_LIMITS.noteMax;
  readonly busy = signal(false);
  protected readonly form = new FormGroup({ note: new FormControl('', { nonNullable: true }) });

  submit(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.createCount({ note: this.form.getRawValue().note.trim() || null }).subscribe({
      next: (c) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.ctx.close(c);
      },
      error: (e) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.error(e);
      },
    });
  }

  close(): void {
    if (!this.busy()) this.ctx.close(undefined);
  }
}
