import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { STAFF_PAYMENT_METHODS, TID, type CheckoutResponse, type InvOrderDto, type SelectionOption } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { BillingApi, newIdempotencyKey } from '../../payments/billing-api';
import { InventoryApi } from '../inventory-api';

export interface DeliverData {
  order: InvOrderDto;
}

/**
 * «تسليم» a ready pre-order: the copies leave the stock, the free copies are granted, the paid lines are charged at the
 * order's prices and paid at once by one receipt (the method: the center's enabled staff methods; a reference for
 * anything but cash) — POST API.inventory.deliver with an Idempotency-Key kept until the answer arrives (a retry never
 * takes the money twice). A free order takes no method. Closes with the result (the receipt to print).
 */
@Component({
  selector: 'ecms-inv-deliver-dialog',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.inv.deliverDialog">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.hand-helping" /></span>
        <div>
          <h2>{{ t('inventory.order.deliverTitle') }}</h2>
          <p class="sub"><bdi dir="ltr" class="num">{{ data.order.orderNo }}</bdi>@if (data.order.student) { · <bdi>{{ data.order.student.name }}</bdi> }</p>
        </div>
      </div>
      <ul class="lines">
        @for (l of data.order.lines; track l.id) {
          <li><bdi>{{ l.name }}</bdi> × <span class="num">{{ l.qty | num }}</span><span class="amt">{{ l.free ? t('inventory.common.free') : (l.amount | money) }}</span></li>
        }
      </ul>
      <p class="total">{{ t('inventory.order.total') }}: <strong>{{ data.order.total | money }}</strong></p>
      @if (paid()) {
        <div class="methods" role="radiogroup" [attr.aria-label]="t('inventory.order.method')">
          @for (m of methods(); track m.value) {
            <button tuiButton type="button" size="s" role="radio" [appearance]="method() === m.value ? 'primary' : 'secondary'"
                    [attr.aria-checked]="method() === m.value" (click)="method.set(m.value)" [attr.data-testid]="TID.inv.deliverMethod(m.value)">
              {{ i18n.l(m.label) }}
            </button>
          }
        </div>
        @if (method() !== 'cash') {
          <tui-textfield>
            <label tuiLabel>{{ t('inventory.order.reference') }}</label>
            <input tuiInput dir="ltr" autocomplete="off" maxlength="100" [value]="reference()" (input)="reference.set($any($event.target).value)"
                   [attr.data-testid]="TID.inv.deliverReference" />
          </tui-textfield>
        }
      } @else {
        <p class="note">{{ t('inventory.order.deliverFree') }}</p>
      }
      <div class="actions">
        <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
        <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.printer" [loading]="busy()" (click)="submit()"
                [attr.data-testid]="TID.inv.deliverSave">{{ t(paid() ? 'inventory.order.deliverPaid' : 'inventory.order.deliver') }}</button>
      </div>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-ok-bg); color: var(--ecms-ok); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .lines { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 4px; font-size: 14px; }
    .lines li { display: flex; gap: 6px; }
    .amt { margin-inline-start: auto; font-weight: 600; }
    .total { margin: 0 0 12px; font-size: 15px; }
    .methods { display: flex; flex-wrap: wrap; gap: 6px; margin-block-end: 8px; }
    .note { margin: 0; color: var(--ecms-text-2); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 16px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeliverDialog {
  private readonly ctx = dialogContext<DeliverData, CheckoutResponse | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(InventoryApi);
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  protected readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  readonly busy = signal(false);
  readonly method = signal('cash');
  readonly reference = signal('');
  /** one key for this delivery: kept after a failure (the retry is the same request), never reused for another */
  private readonly key = newIdempotencyKey();

  protected readonly paid = computed(() => this.data.order.total > 0);
  private readonly center = toSignal(this.billing.centerSettings(), { initialValue: null });
  /** the center's enabled methods among those staff record (D4: never a system method) */
  readonly methods = computed<SelectionOption[]>(() => {
    const enabled = this.center()?.paymentMethods;
    const list = enabled?.length ? STAFF_PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
  });

  submit(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    const o = this.data.order;
    const method = this.paid() ? this.method() : null;
    this.api.deliver(o.id, {
      method, reference: method && method !== 'cash' ? this.reference().trim() || null : null, expectedTotal: o.total,
    }, this.key).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('inventory.order.delivered', { no: r.receiptNo ?? r.orderNo }));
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
