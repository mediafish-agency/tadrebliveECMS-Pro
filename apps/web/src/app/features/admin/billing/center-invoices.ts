import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import {
  SAAS_INVOICE_STATE_OPTIONS, SAAS_ORDER_STATE_OPTIONS, SAAS_PAYMENT_METHOD_OPTIONS, isOrderIssueResponse,
  type SaasAdminIssueResponse, type SaasInvoiceState, type SaasOrderState, type SaasPeriod,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { SaasMoneyPipe } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { IssueInvoiceDialog, type IssueInvoiceData } from './issue-invoice.dialog';

/** A `saas-invoice` engine row (registry/platform.ts) as the panel reads it. */
interface InvoiceRow {
  id: number;
  number: string;
  state: SaasInvoiceState;
  period: SaasPeriod;
  periodStart: string;
  periodEnd: string;
  expectedGross: number;
  dueDate: string;
  paidAt: string | null;
  environment: string;
  /** cart payments: the order a mirror invoice was written for */
  orderId: { id: number; display: string } | number | null;
}

/** A `saas-order` engine row (cart payments, W2). */
interface OrderRow {
  id: number;
  number: string;
  state: SaasOrderState;
  periodStart: string;
  periodEnd: string;
  expectedGross: number;
  dueDate: string;
}

/** A `saas-payment` engine row. */
interface PaymentRow {
  id: number;
  invoiceId: { id: number; display: string } | number | null;
  amount: number;
  method: string;
  paymentDate: string;
  odooPaymentRef: string;
}

const SHOWN = 12;

/**
 * The invoices and payments of one center on its «اشتراك المركز» panel (center detail; docs/SAAS-DESIGN.md §5.6): the
 * newest invoices of `saas-invoice` (number → the invoice detail, period, amount VAT included, state, paid / due date)
 * and the payments of `saas-payment` for them; «إصدار فاتورة» for `saas-invoice:manage`. Support reads them too (payment
 * questions), without actions. Nothing shows for a member without `saas-invoice:read`. OWNER: W4.
 * Cart payments (W2): the center's ORDERS of `saas-order` (number → the order's detail) when it has any, and a mirror
 * invoice tagged «من طلب»; in cart mode «إصدار فاتورة» answers an order.
 */
@Component({
  selector: 'ecms-center-invoices',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiLoader, StatusBadge, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (canRead()) {
      <div class="block" [attr.data-testid]="TID.centerInvoices">
        <div class="head">
          <h3>{{ 'platform.billing.center.title' | transloco }}</h3>
          <a class="more" [routerLink]="['/billing/invoices']">{{ 'platform.billing.center.all' | transloco }}</a>
          @if (canManage()) {
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.receipt-text" (click)="issue()"
                    [attr.data-testid]="TID.issueInvoice">{{ 'platform.billing.issue.button' | transloco }}</button>
          }
        </div>
        @switch (state()) {
          @case ('loading') { <div class="loading"><tui-loader size="s" /></div> }
          @case ('error') { <p class="muted">{{ 'errors.generic' | transloco }}</p> }
          @default {
            @if (!invoices().length && !orders().length) {
              <p class="muted">{{ 'platform.billing.center.none' | transloco }}</p>
            } @else {
              <ul class="rows">
                @for (i of invoices(); track i.id) {
                  <li class="row" [attr.data-state]="i.state">
                    <a class="no" [routerLink]="['/m/saas-invoice', i.id]"><bdi dir="ltr">{{ i.number }}</bdi>@if (i.orderId) { <span class="tag">{{ 'platform.billing.orders.mirrorTag' | transloco }}</span> }</a>
                    <span class="period"><bdi>{{ 'platform.billing.range' | transloco: { from: (i.periodStart | appDate), to: (i.periodEnd | appDate) } }}</bdi></span>
                    <span class="amt">{{ i.expectedGross | saasMoney }}</span>
                    <ecms-status-badge [value]="i.state" [options]="stateOptions" />
                    <span class="when">@if (i.paidAt) { {{ 'platform.billing.center.paidOn' | transloco: { date: (i.paidAt | appDate) } }} }
                      @else if (i.state === 'open' || i.state === 'pending') { {{ 'platform.billing.center.dueOn' | transloco: { date: (i.dueDate | appDate) } }} }</span>
                  </li>
                }
              </ul>
              @if (orders().length) {
                <h4>{{ 'platform.billing.center.orders' | transloco }}</h4>
                <ul class="rows" [attr.data-testid]="TID.centerOrders">
                  @for (o of orders(); track o.id) {
                    <li class="row" [attr.data-state]="o.state">
                      <a class="no" [routerLink]="['/m/saas-order', o.id]"><bdi dir="ltr">{{ o.number }}</bdi></a>
                      <span class="period"><bdi>{{ 'platform.billing.range' | transloco: { from: (o.periodStart | appDate), to: (o.periodEnd | appDate) } }}</bdi></span>
                      <span class="amt">{{ o.expectedGross | saasMoney }}</span>
                      <ecms-status-badge [value]="o.state" [options]="orderStateOptions" />
                      <span class="when">@if (o.state === 'draft' || o.state === 'awaiting_payment' || o.state === 'pending') { {{ 'platform.billing.center.dueOn' | transloco: { date: (o.dueDate | appDate) } }} }</span>
                    </li>
                  }
                </ul>
              }
              @if (payments().length) {
                <h4>{{ 'platform.billing.center.payments' | transloco }}</h4>
                <ul class="rows pay">
                  @for (p of payments(); track p.id) {
                    <li class="row">
                      <span class="when">{{ p.paymentDate | appDate }}</span>
                      <span class="amt">{{ p.amount | saasMoney }}</span>
                      <span>{{ methodLabel(p.method) }}</span>
                      <bdi dir="ltr" class="mono">{{ p.odooPaymentRef }}</bdi>
                    </li>
                  }
                </ul>
              }
            }
          }
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .block { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding-block: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); }
    h3 { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; flex: 1; }
    h4 { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .more { color: var(--ecms-link); text-decoration: none; font: var(--ecms-font-caption); } .more:hover { text-decoration: underline; }
    .loading { display: grid; place-items: center; min-block-size: 48px; }
    .muted { margin: 0; color: var(--ecms-text-3); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .row { display: grid; grid-template-columns: minmax(8rem, auto) minmax(0, 1fr) auto auto minmax(6rem, auto); align-items: center; gap: var(--ecms-space-3);
      padding: 8px 0; border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .pay .row { grid-template-columns: minmax(6rem, auto) auto minmax(0, 1fr) auto; }
    .no { color: var(--ecms-link); text-decoration: none; font-weight: 500; font-variant-numeric: tabular-nums; } .no:hover { text-decoration: underline; }
    .period, .when { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .amt { font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 500; }
    .mono { font-family: ui-monospace, monospace; font-size: 12px; color: var(--ecms-text-3); }
    .tag { margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-s); font: var(--ecms-font-caption); font-weight: 400; color: var(--ecms-info);
      border: 1px solid currentColor; }
    @media (max-width: 719.98px) {
      .row, .pay .row { grid-template-columns: minmax(0, 1fr) auto; }
      .period, .when { grid-column: 1 / -1; }
    }
  `,
})
export class CenterInvoices {
  readonly tenantId = input.required<number>();
  readonly centerName = input('');
  /** a deleted center (center-wipe.ts): its invoices are listed without «إصدار فاتورة» */
  readonly readOnly = input(false);
  /** an invoice was issued here (the panel reloads the subscription and its timeline) */
  readonly issued = output<void>();

  protected readonly TID = ADMIN_TID;
  protected readonly stateOptions = SAAS_INVOICE_STATE_OPTIONS;
  protected readonly orderStateOptions = SAAS_ORDER_STATE_OPTIONS;
  private models = inject(ModelApi);
  private access = inject(PlatformAccess);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);

  protected readonly canRead = computed(() => this.access.can('saas-invoice:read'));
  protected readonly canManage = computed(() => this.access.can('saas-invoice:manage') && !this.readOnly());
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly invoices = signal<InvoiceRow[]>([]);
  readonly orders = signal<OrderRow[]>([]);
  readonly payments = signal<PaymentRow[]>([]);

  constructor() {
    effect(() => {
      const id = this.tenantId();
      if (!this.canRead()) return;
      untracked(() => void this.load(id));
    });
  }

  async load(tenantId = this.tenantId()): Promise<void> {
    try {
      const r = await firstValueFrom(this.models.search<Omit<InvoiceRow, 'id'>>('saas-invoice', {
        domain: ['tenantId', '=', tenantId],
        fields: ['number', 'state', 'period', 'periodStart', 'periodEnd', 'expectedGross', 'dueDate', 'paidAt', 'environment', 'orderId'], order: 'id desc', limit: SHOWN,
      }));
      this.invoices.set(r.records as InvoiceRow[]);
      if (this.access.can('saas-order:read')) {
        const or = await firstValueFrom(this.models.search<Omit<OrderRow, 'id'>>('saas-order', {
          domain: ['tenantId', '=', tenantId], fields: ['number', 'state', 'periodStart', 'periodEnd', 'expectedGross', 'dueDate'], order: 'id desc', limit: SHOWN,
        }));
        this.orders.set(or.records as OrderRow[]);
      } else this.orders.set([]);
      const ids = r.records.map((x) => x.id);
      if (ids.length && this.access.can('saas-payment:read')) {
        const p = await firstValueFrom(this.models.search<Omit<PaymentRow, 'id'>>('saas-payment', {
          domain: ['invoiceId', 'in', ids], fields: ['invoiceId', 'amount', 'method', 'paymentDate', 'odooPaymentRef'], order: 'id desc', limit: SHOWN,
        }));
        this.payments.set(p.records as PaymentRow[]);
      } else this.payments.set([]);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  protected methodLabel(m: string): string {
    return this.i18n.l(SAAS_PAYMENT_METHOD_OPTIONS.find((o) => o.value === m)?.label) || m;
  }

  protected async issue(): Promise<void> {
    const r = await this.dialogs.open<SaasAdminIssueResponse, IssueInvoiceData>(IssueInvoiceDialog, {
      label: this.i18n.t('platform.billing.issue.button'), size: 's', destroyRef: this.destroyRef,
      data: { tenantId: this.tenantId(), centerName: this.centerName() },
    });
    if (!r) return;
    this.toast.success(this.i18n.t(isOrderIssueResponse(r) ? 'platform.billing.issue.doneOrder' : 'platform.billing.issue.done'));
    this.issued.emit();
    await this.load();
  }
}
