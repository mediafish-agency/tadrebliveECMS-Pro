import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type RefundVoidResponse } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { BillingApi } from './billing-api';
import { routeDismissThrough } from './dialog-guard';

export interface VoidRefundData {
  refundId: number;
  refundNo: string;
  amount: number;
}

/**
 * «إلغاء الاسترداد» (payment:refund): a reason (3–300 characters), then POST /api/refunds/:id/void. Says what it does
 * and what it does not: the money goes back to the student's credit only; groups and cancelled months stay as they
 * are. Closes with the void result, or nothing when cancelled.
 */
@Component({
  selector: 'ecms-void-refund-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('payments'), MoneyPipe],
  template: `
    <ng-container *transloco="let t">
      <div class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.undo-2" /></span>
        <div>
          <h2>{{ t('payments.refundVoid.title') }}</h2>
          <p class="no"><bdi dir="ltr" class="num">{{ data.refundNo }}</bdi></p>
        </div>
      </div>
      <p class="body">{{ t('payments.refundVoid.body', { amount: (data.amount | money) }) }}</p>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('payments.refundVoid.reason') }}</label>
          <input tuiInput formControlName="reason" autocomplete="off" maxlength="300" [attr.data-testid]="TID.refund.voidReason" />
        </tui-textfield>
        <tui-error [error]="reason.touched && reason.invalid ? t('payments.refundVoid.reasonHint') : null" />
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="submit" appearance="primary-destructive" size="m" [loading]="busy()" [attr.data-testid]="TID.refund.voidSubmit">
            {{ t('payments.refundVoid.submit') }}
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
    .no { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .body { margin: 0 0 16px; color: var(--ecms-text-2); line-height: 1.6; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 20px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoidRefundDialog {
  private readonly ctx = dialogContext<VoidRefundData, RefundVoidResponse | undefined>();
  protected readonly data = this.ctx.data;
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  readonly busy = signal(false);
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(3), Validators.maxLength(300)] });
  /** the <form> needs a FormGroup: (ngSubmit) then replaces the native submit (no page reload) */
  protected readonly form = new FormGroup({ reason: this.reason });

  constructor() {
    routeDismissThrough(this.ctx, () => this.close());
  }

  submit(): void {
    this.reason.markAsTouched();
    const reason = this.reason.value.trim();
    if (this.busy() || reason.length < 3) return;
    this.busy.set(true);
    this.billing.voidRefund(this.data.refundId, reason).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.success(this.i18n.t('payments.refundVoid.done'));
        this.ctx.close(r);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }

  close(): void {
    if (!this.busy()) this.ctx.close(undefined);
  }
}
