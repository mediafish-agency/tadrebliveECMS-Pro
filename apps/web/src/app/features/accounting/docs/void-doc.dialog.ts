import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { ACC_LIMITS, TID, type CashDocKind } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { AccountingApi } from '../accounting-api';

export interface VoidDocData {
  /** a cash document, or (ACC-2) a vendor bill / payment */
  kind: CashDocKind | 'vendor-bill' | 'vendor-payment';
  id: number;
  no: string;
  /** a pending expense: its cash left when it was recorded (the recorder's advance «عُهد وسلف»); «عادت النقدية» reverses that */
  pending: boolean;
}

/**
 * «إلغاء المستند» of an expense, other income or a transfer: a reason (3–300 characters). A posted document's reversal is
 * posted on today's date. A pending expense (rejected): its cash left the drawer when it was recorded, so it stays an advance
 * on the recorder («عُهد وسلف») — unless «عادت النقدية إلى الخزينة» (`cashReturned`): then that entry is reversed. Closes with
 * true once voided.
 */
@Component({
  selector: 'ecms-acc-void-doc-dialog',
  imports: [FormsModule, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective],
  providers: [provideTranslocoScope('accounting')],
  template: `
    <ng-container *transloco="let t">
      <div class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.circle-x" /></span>
        <div>
          <h2>{{ t('accounting.doc.voidTitle') }}</h2>
          <p class="sub"><bdi dir="ltr" class="num">{{ data.no }}</bdi></p>
        </div>
      </div>
      <p class="body">{{ data.pending ? t('accounting.doc.voidPendingBody') : data.kind === 'vendor-bill' ? t('accounting.vendorDoc.voidBillBody')
        : data.kind === 'vendor-payment' ? t('accounting.vendorDoc.voidPaymentBody') : t('accounting.doc.voidBody') }}</p>
      <form (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('accounting.common.reason') }}</label>
          <input tuiInput name="reason" autocomplete="off" [maxlength]="reasonMax" [(ngModel)]="reason" [attr.data-testid]="TID.acc.docVoidReason" />
        </tui-textfield>
        <tui-error [error]="tried() && reason.trim().length < reasonMin ? t('accounting.common.reasonHint') : null" />
        @if (data.pending && data.kind === 'expense') {
          <label class="check">
            <input tuiCheckbox type="checkbox" name="cashReturned" [(ngModel)]="cashReturned" [attr.data-testid]="TID.acc.docVoidCashReturned" />
            {{ t('accounting.doc.cashReturned') }}
          </label>
          <p class="hint">{{ cashReturned ? t('accounting.doc.cashReturnedHint') : t('accounting.doc.advanceHint') }}</p>
        }
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('accounting.common.back') }}</button>
          <button tuiButton type="submit" appearance="primary-destructive" size="m" [loading]="busy()" [attr.data-testid]="TID.acc.docVoidSave">{{ t('accounting.doc.void') }}</button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-bad-bg); color: var(--ecms-bad); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub, .hint { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .body { margin: 0 0 16px; color: var(--ecms-text-2); line-height: 1.6; }
    .check { display: flex; align-items: center; gap: 8px; margin-block-start: 12px; cursor: pointer; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 20px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoidDocDialog {
  private readonly ctx = dialogContext<VoidDocData, boolean | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(AccountingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly reasonMax = ACC_LIMITS.reasonMax;
  protected readonly reasonMin = ACC_LIMITS.reasonMin;
  protected reason = '';
  protected cashReturned = false;
  readonly busy = signal(false);
  readonly tried = signal(false);

  submit(): void {
    this.tried.set(true);
    const reason = this.reason.trim();
    if (this.busy() || reason.length < ACC_LIMITS.reasonMin) return;
    this.busy.set(true);
    this.ctx.busy(true);
    const kind = this.data.kind;
    const call = kind === 'vendor-bill' ? this.api.voidVendorBill(this.data.id, reason)
      : kind === 'vendor-payment' ? this.api.voidVendorPayment(this.data.id, reason)
        : this.api.voidDoc(kind, this.data.id, { reason, ...(this.data.pending && this.cashReturned ? { cashReturned: true } : {}) });
    call.subscribe({
      next: () => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('accounting.doc.voided'));
        this.ctx.close(true);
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
