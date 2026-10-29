import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, TID, type InvOrderDto, type InvOrderLineDto, type ReturnResponse } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { newIdempotencyKey } from '../../payments/billing-api';
import { InventoryApi } from '../inventory-api';
import { returnAmount, returnRequestLines, returnable } from './order-actions';

export interface ReturnData {
  order: InvOrderDto;
}

/**
 * «إرجاع» delivered lines (book:return): how many of each line come back (up to what is left), whether they go back on
 * the shelf («إعادة للمخزن») or are damaged («تالف»: recorded back and written off), and a reason. A student's paid
 * lines: their money becomes the student's credit (the page then offers «استرداد»); a free copy can be given again. A
 * walk-in gets the cash back at once (a negative WS receipt). POST API.inventory.returnOrder with an Idempotency-Key kept
 * until the answer arrives; closes with the result.
 */
@Component({
  selector: 'ecms-inv-return-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSegmented, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.inv.returnDialog">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.undo-2" /></span>
        <div>
          <h2>{{ t('inventory.order.returnTitle') }}</h2>
          <p class="sub"><bdi dir="ltr" class="num">{{ data.order.orderNo }}</bdi></p>
        </div>
      </div>
      <table class="lines">
        <thead><tr><th>{{ t('inventory.common.item') }}</th><th class="n">{{ t('inventory.order.left') }}</th><th class="n">{{ t('inventory.order.returnQty') }}</th></tr></thead>
        <tbody>
          @for (l of open(); track l.id) {
            <tr>
              <td><bdi>{{ l.name }}</bdi>@if (l.free) { <small class="free">{{ t('inventory.common.free') }}</small> }</td>
              <td class="n num">{{ left(l) | num }}</td>
              <td class="n">
                <input class="cell" inputmode="numeric" dir="ltr" maxlength="4" [value]="draft()[l.id] ?? ''" [attr.aria-label]="t('inventory.order.returnQty')"
                       (input)="setQty(l, $any($event.target).value)" [attr.data-testid]="TID.inv.returnQty(l.id)" />
              </td>
            </tr>
          }
        </tbody>
      </table>
      <tui-error [error]="touched() && !lines() ? t('inventory.order.returnQtyHint') : null" />
      <tui-segmented size="m" class="restock" [activeItemIndex]="restock() ? 0 : 1" (activeItemIndexChange)="restock.set($event === 0)"
                     [attr.data-testid]="TID.inv.returnRestock">
        <button type="button">{{ t('inventory.order.restock') }}</button>
        <button type="button">{{ t('inventory.order.damaged') }}</button>
      </tui-segmented>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('inventory.common.reason') }}</label>
          <input tuiInput formControlName="reason" autocomplete="off" [maxlength]="reasonMax" [attr.data-testid]="TID.inv.returnReason" />
        </tui-textfield>
        <tui-error [error]="reason.touched && reason.invalid ? t('inventory.common.reasonHint') : null" />
        <p class="money">
          @if (data.order.student) {
            {{ t('inventory.order.returnCredit') }}
          } @else if (lines(); as ls) {
            {{ t('inventory.order.returnCash', { amount: (cash(ls) | money) }) }}
          }
        </p>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="submit" appearance="primary" size="m" [loading]="busy()" [attr.data-testid]="TID.inv.returnSave">
            {{ t('inventory.order.returnSave') }}
          </button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .lines { inline-size: 100%; border-collapse: collapse; font-size: 14px; margin-block-end: 8px; }
    .lines th, .lines td { padding: 6px 4px; border-block-end: 1px solid var(--ecms-border); text-align: start; }
    .lines th { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .lines .n { text-align: end; }
    .free { margin-inline-start: 6px; color: var(--ecms-ok); font-weight: 600; }
    .cell { inline-size: 5rem; block-size: 34px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; text-align: end; }
    .restock { inline-size: 100%; margin-block: 8px; }
    .money { margin: 8px 0 0; color: var(--ecms-text-2); line-height: 1.6; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 16px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReturnDialog {
  private readonly ctx = dialogContext<ReturnData, ReturnResponse | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly reasonMax = INV_LIMITS.reasonMax;
  protected readonly left = returnable;
  readonly busy = signal(false);
  readonly touched = signal(false);
  readonly restock = signal(true);
  readonly draft = signal<Readonly<Record<number, string>>>({});
  readonly reason = new FormControl('', {
    nonNullable: true, validators: [Validators.required, Validators.minLength(INV_LIMITS.reasonMin), Validators.maxLength(INV_LIMITS.reasonMax)],
  });
  protected readonly form = new FormGroup({ reason: this.reason });
  /** one key for this return: kept after a failure, never reused for another */
  private readonly key = newIdempotencyKey();

  /** the lines with something left to return */
  readonly open = computed(() => this.data.order.lines.filter((l) => returnable(l) > 0));
  readonly lines = computed(() => returnRequestLines(this.data.order.lines, this.draft()));

  protected cash(lines: NonNullable<ReturnType<typeof returnRequestLines>>): number {
    return returnAmount(this.data.order.lines, lines);
  }

  setQty(l: InvOrderLineDto, value: string) {
    this.draft.update((d) => ({ ...d, [l.id]: value }));
  }

  submit(): void {
    this.touched.set(true);
    this.reason.markAsTouched();
    const lines = this.lines();
    const reason = this.reason.value.trim();
    if (this.busy() || !lines || reason.length < INV_LIMITS.reasonMin) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.returnLines(this.data.order.id, { lines, restock: this.restock(), reason }, this.key).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('inventory.order.returned'));
        this.ctx.close(r);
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
