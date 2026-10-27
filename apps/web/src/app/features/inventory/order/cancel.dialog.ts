import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, TID, type InvOrderDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { InventoryApi } from '../inventory-api';

export interface CancelData {
  order: InvOrderDto;
}

/**
 * «إلغاء الطلب»: a pre-order not delivered yet (waiting for stock or ready), with a reason (3–300 characters) — a ready
 * order's reserved copies go back to the available stock. POST API.inventory.cancel; closes with the cancelled order.
 */
@Component({
  selector: 'ecms-inv-cancel-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.inv.cancelDialog">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.circle-x" /></span>
        <div>
          <h2>{{ t('inventory.order.cancelTitle') }}</h2>
          <p class="sub"><bdi dir="ltr" class="num">{{ data.order.orderNo }}</bdi></p>
        </div>
      </div>
      <p class="body">{{ t(data.order.status === 'ready' ? 'inventory.order.cancelReady' : 'inventory.order.cancelBody') }}</p>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('inventory.common.reason') }}</label>
          <input tuiInput formControlName="reason" autocomplete="off" [maxlength]="reasonMax" [attr.data-testid]="TID.inv.cancelReason" />
        </tui-textfield>
        <tui-error [error]="reason.touched && reason.invalid ? t('inventory.common.reasonHint') : null" />
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="submit" appearance="primary-destructive" size="m" [loading]="busy()" [attr.data-testid]="TID.inv.cancelSave">
            {{ t('inventory.order.cancel') }}
          </button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-bad-bg); color: var(--ecms-bad); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .body { margin: 0 0 16px; color: var(--ecms-text-2); line-height: 1.6; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 20px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CancelDialog {
  private readonly ctx = dialogContext<CancelData, InvOrderDto | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly reasonMax = INV_LIMITS.reasonMax;
  readonly busy = signal(false);
  readonly reason = new FormControl('', {
    nonNullable: true, validators: [Validators.required, Validators.minLength(INV_LIMITS.reasonMin), Validators.maxLength(INV_LIMITS.reasonMax)],
  });
  protected readonly form = new FormGroup({ reason: this.reason });

  submit(): void {
    this.reason.markAsTouched();
    const reason = this.reason.value.trim();
    if (this.busy() || reason.length < INV_LIMITS.reasonMin) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.cancel(this.data.order.id, reason).subscribe({
      next: (o) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('inventory.order.cancelled'));
        this.ctx.close(o);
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
