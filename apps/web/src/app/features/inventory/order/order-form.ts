import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import {
  INV_CHANNEL_OPTIONS, INV_ORDER_STATUS_OPTIONS, INV_PAY_MODE_OPTIONS, PAYMENT_METHODS, TID, canRefund, whatsappLink,
  type CheckoutResponse, type InvOrderDto, type ReturnResponse, type SelectionOption,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { I18N_PIPES, MoneyPipe } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ModelApi } from '../../../core/api/model-api.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { FormShell } from '../../../engine/form/form-shell';
import { FormStore } from '../../../engine/form/form-store';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { PaymentDialogs } from '../../payments/payment-dialogs';
import { InventoryApi } from '../inventory-api';
import { CancelDialog, type CancelData } from './cancel.dialog';
import { DeliverDialog, type DeliverData } from './deliver.dialog';
import { orderActions, readyMessage } from './order-actions';
import { ReturnDialog, type ReturnData } from './return.dialog';

/** What the last action left to show (a receipt or slip to print, the credit «استرداد» can pay out). */
type Outcome =
  | { kind: 'delivered'; result: CheckoutResponse }
  | { kind: 'returned'; result: ReturnResponse };

/**
 * A book order «طلب كتب» (FORM_OVERRIDES['inv-order'], `/m/inv-order/:id`): the engine shell (breadcrumbs, pager,
 * status bar) around the order as API.inventory.order tells it — the buyer (a student, or a walk-in's optional name /
 * phone), the lines (paid, free, returned), the receipt RC-… or the walk-in sale WS-… and its returns, the returns —
 * and the actions its status and the user allow (order-actions.ts): «تسليم» a ready pre-order (the money is taken now),
 * «إلغاء الطلب», «إرجاع» (the money becomes the student's credit: «استرداد» is offered right after; a walk-in gets the
 * cash back and its receipt), «إعادة الطباعة» and «إبلاغ بجاهزية الطلب» (wa.me to the guardian, else the student).
 * Never for a teacher-limited user (the API answers 403; the model is a money model).
 */
@Component({
  selector: 'ecms-inv-order-form',
  imports: [RouterLink, TranslocoDirective, TranslocoPipe, TuiButton, TuiNotification, TuiSkeleton, FormShell, StatusBadge, ...I18N_PIPES],
  providers: [FormStore, MoneyPipe, provideTranslocoScope('inventory')],
  template: `
    <ecms-form-shell class="sectioned" model="inv-order" [recordId]="recordId()">
      @if (order(); as o) {
        <div formHeader class="actions" role="group" [attr.aria-label]="'inventory.order.actions' | transloco">
          @if (acts().deliver) {
            <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.hand-helping" (click)="deliver(o)"
                    [attr.data-testid]="TID.inv.orderDeliver">{{ 'inventory.order.deliver' | transloco }}</button>
          }
          @if (acts().notify && notifyHref(); as href) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer"
               [attr.data-testid]="TID.inv.orderNotify">{{ 'inventory.order.notify' | transloco }}</a>
          }
          @if (acts().return) {
            <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.undo-2" (click)="giveBack(o)"
                    [attr.data-testid]="TID.inv.orderReturn">{{ 'inventory.order.return' | transloco }}</button>
          }
          @if (acts().reprint) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.printer" [href]="printHref(o)" target="_blank" rel="noopener"
               [attr.data-testid]="TID.inv.orderReprint">{{ 'inventory.order.reprint' | transloco }}</a>
          }
          @if (acts().cancel) {
            <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.circle-x" (click)="cancel(o)"
                    [attr.data-testid]="TID.inv.orderCancel">{{ 'inventory.order.cancel' | transloco }}</button>
          }
        </div>
      }

      <div class="body" *transloco="let t" [attr.data-testid]="TID.inv.order">
        @if (outcome(); as out) {
          @if (out.kind === 'delivered') {
            <div tuiNotification appearance="positive" size="m" icon="@tui.circle-check">
              <span>{{ t('inventory.order.delivered', { no: out.result.receiptNo ?? out.result.orderNo }) }}</span>
              @if (out.result.paymentId) {
                <a tuiButton appearance="secondary" size="xs" iconStart="@tui.printer" [href]="'/print/receipt/' + out.result.paymentId" target="_blank" rel="noopener">
                  {{ t('inventory.order.printReceipt') }}</a>
              } @else {
                <a tuiButton appearance="secondary" size="xs" iconStart="@tui.printer" [href]="'/print/book-slip/' + out.result.orderId" target="_blank" rel="noopener">
                  {{ t('inventory.order.printSlip') }}</a>
              }
            </div>
          } @else {
            <div tuiNotification appearance="positive" size="m" icon="@tui.circle-check">
              @if (out.result.cashSaleId) {
                <span>{{ t('inventory.order.returnedCash', { amount: (out.result.refunded | money) }) }}</span>
                <a tuiButton appearance="secondary" size="xs" iconStart="@tui.printer" target="_blank" rel="noopener" [attr.data-testid]="TID.inv.returnSlip"
                   [href]="'/print/book-slip/' + out.result.orderId + '?cashSaleId=' + out.result.cashSaleId">{{ t('inventory.order.printSlip') }}</a>
              } @else if (out.result.released > 0) {
                <span>{{ t('inventory.order.returnedCredit', { amount: (out.result.released | money), credit: ((out.result.balance?.credit ?? 0) | money) }) }}</span>
                @if (mayRefund() && (out.result.balance?.credit ?? 0) > 0) {
                  <button tuiButton type="button" appearance="secondary" size="xs" iconStart="@tui.banknote-arrow-down" (click)="refund()"
                          [attr.data-testid]="TID.inv.returnRefund">{{ t('inventory.order.refund') }}</button>
                }
              } @else {
                <span>{{ t('inventory.order.returned') }}</span>
              }
            </div>
          }
        }

        @if (res.isLoading() && !order()) {
          <section class="section"><span class="sk" [tuiSkeleton]="true">—</span></section>
        } @else if (res.error() && !order()) {
          <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('inventory.common.loadFailed') }}</div>
        } @else if (order(); as o) {
          <section class="section">
            <h2 class="section-title">{{ t('inventory.order.summary') }}</h2>
            <dl class="facts">
              <div><dt>{{ t('inventory.order.no') }}</dt><dd><bdi dir="ltr" class="num">{{ o.orderNo }}</bdi></dd></div>
              <div><dt>{{ t('inventory.order.status') }}</dt>
                <dd><ecms-status-badge [value]="o.status" [options]="statusOptions" [attr.data-testid]="TID.inv.orderStatus" /></dd></div>
              <div><dt>{{ t('inventory.order.buyer') }}</dt>
                <dd>
                  @if (o.student; as s) {
                    <a [routerLink]="['/m/student', s.id]" [attr.data-testid]="TID.inv.orderStudent"><bdi>{{ s.name }}</bdi></a> · <bdi dir="ltr" class="num">{{ s.code }}</bdi>
                  } @else {
                    {{ t('inventory.order.walkIn') }}@if (o.walkIn?.name) { · <bdi>{{ o.walkIn?.name }}</bdi> }@if (o.walkIn?.phone) { · <bdi dir="ltr">{{ o.walkIn?.phone }}</bdi> }
                  }
                </dd></div>
              <div><dt>{{ t('inventory.order.channel') }}</dt><dd>{{ optLabel(channels, o.channel) }} · {{ optLabel(payModes, o.payMode) }}</dd></div>
              <div><dt>{{ t('inventory.order.total') }}</dt><dd class="strong">{{ o.total | money }}</dd></div>
              @if (o.receiptNo) {
                <div><dt>{{ t('inventory.order.receipt') }}</dt>
                  <dd><a [href]="'/print/receipt/' + o.paymentId" target="_blank" rel="noopener" [attr.data-testid]="TID.inv.orderReceipt"><bdi dir="ltr" class="num">{{ o.receiptNo }}</bdi></a>
                    @if (o.paymentState === 'void') { <span class="void">{{ t('inventory.order.receiptVoid') }}</span> }</dd></div>
              }
              <div><dt>{{ t('inventory.order.createdAt') }}</dt><dd>{{ o.createdAt | appDate: 'datetime' }}@if (o.createdBy) { · <bdi>{{ o.createdBy }}</bdi> }</dd></div>
              @if (o.readyAt) { <div><dt>{{ t('inventory.order.readyAt') }}</dt><dd>{{ o.readyAt | appDate: 'datetime' }}</dd></div> }
              @if (o.deliveredAt) { <div><dt>{{ t('inventory.order.deliveredAt') }}</dt><dd>{{ o.deliveredAt | appDate: 'datetime' }}</dd></div> }
              @if (o.cancelledAt) {
                <div><dt>{{ t('inventory.order.cancelledAt') }}</dt><dd>{{ o.cancelledAt | appDate: 'datetime' }}@if (o.cancelReason) { · <bdi>{{ o.cancelReason }}</bdi> }</dd></div>
              }
              @if (o.note) { <div class="wide"><dt>{{ t('inventory.order.note') }}</dt><dd><bdi>{{ o.note }}</bdi></dd></div> }
            </dl>
            @if (o.status === 'ready' && acts().notify && !notifyHref() && !phoneRes.isLoading()) {
              <p class="muted">{{ t('inventory.order.noPhone') }}</p>
            }
          </section>

          <section class="section">
            <h2 class="section-title">{{ t('inventory.order.lines') }}</h2>
            <div class="table-wrap">
              <table class="lines">
                <thead><tr>
                  <th>{{ t('inventory.common.item') }}</th><th class="n">{{ t('inventory.order.qty') }}</th><th class="n">{{ t('inventory.order.price') }}</th>
                  <th class="n">{{ t('inventory.order.amount') }}</th><th class="n">{{ t('inventory.order.returnedQty') }}</th>
                </tr></thead>
                <tbody>
                  @for (l of o.lines; track l.id) {
                    <tr [attr.data-testid]="TID.inv.orderLine(l.id)">
                      <td><a [routerLink]="['/m/inv-item', l.itemId]"><bdi>{{ l.name }}</bdi></a><br /><small><bdi dir="ltr" class="num">{{ l.barcode }}</bdi></small></td>
                      <td class="n num">{{ l.qty | num }}</td>
                      <td class="n">@if (l.free) { <span class="free">{{ t('inventory.common.free') }}</span> } @else { {{ l.unitPrice | money }} }</td>
                      <td class="n">{{ l.amount | money }}</td>
                      <td class="n num">{{ l.returnedQty ? (l.returnedQty | num) : '—' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>

          @if (o.cashSales.length) {
            <section class="section">
              <h2 class="section-title">{{ t('inventory.order.cashSales') }}</h2>
              <ul class="rows">
                @for (c of o.cashSales; track c.id) {
                  <li>
                    <a [href]="'/print/book-slip/' + o.id + (c.kind === 'return' ? '?cashSaleId=' + c.id : '')" target="_blank" rel="noopener"><bdi dir="ltr" class="num">{{ c.saleNo }}</bdi></a>
                    <span>{{ t('inventory.order.cashKind.' + c.kind) }}</span>
                    <span class="strong" [class.out]="c.amount < 0">{{ c.amount | money }}</span>
                    <span>{{ methodLabel(c.method) }}</span>
                    <span class="muted">{{ c.createdAt | appDate: 'datetime' }}</span>
                  </li>
                }
              </ul>
            </section>
          }

          @if (o.returns.length) {
            <section class="section">
              <h2 class="section-title">{{ t('inventory.order.returns') }}</h2>
              <ul class="rows">
                @for (r of o.returns; track r.id) {
                  <li>
                    <span>{{ r.createdAt | appDate: 'datetime' }}</span>
                    <span>{{ t(r.restock ? 'inventory.order.restock' : 'inventory.order.damaged') }}</span>
                    <span>{{ t('inventory.order.copies', { n: (copies(r.lines) | num) }) }}</span>
                    @if (r.released > 0) { <span class="strong">{{ t('inventory.order.toCredit', { amount: (r.released | money) }) }}</span> }
                    <bdi class="muted">{{ r.reason }}</bdi>
                    @if (r.by) { <bdi class="muted">{{ r.by }}</bdi> }
                  </li>
                }
              </ul>
            </section>
          }
        }
      </div>
    </ecms-form-shell>
  `,
  styles: `
    :host { display: block; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .body { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .section {
      padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-5); margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .facts .wide { grid-column: 1 / -1; }
    .facts dt { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .facts dd { margin: 0; overflow-wrap: anywhere; }
    .strong { font-weight: 700; }
    .void { margin-inline-start: 6px; color: var(--ecms-bad); font-weight: 600; }
    .free { color: var(--ecms-ok); font-weight: 600; }
    .out { color: var(--ecms-bad); }
    .muted { color: var(--ecms-text-2); }
    .table-wrap { overflow-x: auto; }
    .lines { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    .lines th, .lines td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: top; }
    .lines th { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .lines .n { text-align: end; white-space: nowrap; }
    .lines small { color: var(--ecms-text-3); }
    .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .rows li { display: flex; flex-wrap: wrap; gap: 6px var(--ecms-space-3); align-items: baseline; padding-block: 6px; border-block-end: 1px dashed var(--ecms-border); }
    .sk { display: block; block-size: 160px; border-radius: var(--ecms-radius-l); }
    @media (max-width: 599.98px) { .section { padding: var(--ecms-space-4); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvOrderForm {
  private api = inject(InventoryApi);
  private models = inject(ModelApi);
  private auth = inject(AuthService);
  private app = inject(AppContext);
  private dialogs = inject(EcmsDialogs);
  private paymentDialogs = inject(PaymentDialogs);
  private confirm = inject(ConfirmService);
  private store = inject(FormStore);
  private destroyRef = inject(DestroyRef);
  private money = inject(MoneyPipe);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly statusOptions = INV_ORDER_STATUS_OPTIONS;
  protected readonly channels = INV_CHANNEL_OPTIONS;
  protected readonly payModes = INV_PAY_MODE_OPTIONS;

  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();
  protected readonly orderId = computed(() => {
    const n = Number(this.recordId());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
  private readonly version = signal(0);
  readonly outcome = signal<Outcome | null>(null);

  protected readonly res = rxResource({
    params: () => (this.orderId() ? { id: this.orderId()!, v: this.version(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.order(params.id),
  });
  readonly order = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly acts = computed(() => {
    const o = this.order();
    return o ? orderActions(o, this.auth.user()) : { deliver: false, cancel: false, return: false, notify: false, reprint: false };
  });
  readonly mayRefund = computed(() => canRefund(this.auth.user()));

  /** the guardian's number (else the student's) for «إبلاغ بجاهزية الطلب»: read only when it can be sent (student:read) */
  protected readonly phoneRes = rxResource({
    params: () => {
      const o = this.order();
      return o?.student && this.acts().notify && this.auth.can('student:read') ? { studentId: o.student.id } : undefined;
    },
    stream: ({ params }) => this.models.get<{ guardianPhone?: string | null; phone?: string | null }>('student', params.studentId),
  });
  readonly notifyHref = computed(() => {
    const o = this.order();
    const s = this.phoneRes.hasValue() ? this.phoneRes.value() : null;
    if (!o || !s) return null;
    return whatsappLink(s.guardianPhone || s.phone || null, readyMessage(o, this.app.displayName().ar));
  });

  private readonly methods = new Map(PAYMENT_METHODS.map((m) => [m.value, m.label]));

  protected optLabel(options: readonly SelectionOption[], value: string): string {
    const o = options.find((x) => x.value === value);
    return o ? this.i18n.l(o.label) : value;
  }

  protected methodLabel(method: string): string {
    const l = this.methods.get(method);
    return l ? this.i18n.l(l) : method;
  }

  protected copies(lines: readonly { qty: number }[]): number {
    return lines.reduce((s, l) => s + l.qty, 0);
  }

  /** the student's receipt, else the slip (hand-over / walk-in sale) */
  protected printHref(o: InvOrderDto): string {
    return o.paymentId ? `/print/receipt/${o.paymentId}` : `/print/book-slip/${o.id}`;
  }

  private reload() {
    this.version.update((v) => v + 1);
    void this.store.reload().catch(() => undefined);
  }

  async deliver(o: InvOrderDto) {
    const r = await this.dialogs.open<CheckoutResponse | undefined, DeliverData>(DeliverDialog, {
      data: { order: o }, size: 'm', closable: false, destroyRef: this.destroyRef,
    });
    if (!r) return;
    this.outcome.set({ kind: 'delivered', result: r });
    this.reload();
  }

  async cancel(o: InvOrderDto) {
    const r = await this.dialogs.open<InvOrderDto | undefined, CancelData>(CancelDialog, {
      data: { order: o }, size: 's', closable: false, destroyRef: this.destroyRef,
    });
    if (!r) return;
    this.outcome.set(null);
    this.reload();
  }

  async giveBack(o: InvOrderDto) {
    const r = await this.dialogs.open<ReturnResponse | undefined, ReturnData>(ReturnDialog, {
      data: { order: o }, size: 'm', closable: false, destroyRef: this.destroyRef,
    });
    if (!r) return;
    this.outcome.set({ kind: 'returned', result: r });
    this.reload();
    // the money became the student's credit: «استرداد» pays it out (it may also have paid the student's open dues)
    if (o.student && r.released > 0 && this.mayRefund() && (r.balance?.credit ?? 0) > 0) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('inventory.order.refundTitle'),
        message: this.i18n.t('inventory.order.refundBody', { amount: this.money.transform(r.balance!.credit) }),
        confirmText: this.i18n.t('inventory.order.refund'), icon: 'banknote-arrow-down',
      });
      if (ok) await this.refund();
    }
  }

  async refund() {
    const o = this.order();
    if (!o?.student) return;
    const done = await this.paymentDialogs.refund({ studentId: o.student.id, studentName: o.student.name });
    if (done) this.outcome.set(null);
  }
}
