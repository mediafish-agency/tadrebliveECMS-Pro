import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  ODOO_ENVIRONMENT_OPTIONS, SAAS_INVOICE_CANCEL_REASON_OPTIONS, SAAS_INVOICE_KIND_OPTIONS, SAAS_INVOICE_STATE_OPTIONS, SAAS_PAYMENT_METHOD_OPTIONS,
  type ApiError, type SaasAdminInvoiceActionResponse, type SaasInvoiceAdminDetail,
} from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { SAAS_VAT_PCT, SaasMoneyPipe } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { BillingApi } from './billing-api';
import { KIND_OPTIONS_P10, eventOutcomeText, invoiceActions, withOptions, type InvoiceActionOption } from './billing-view';
import { BillingLines } from './billing-lines';
import { InvoiceActionDialog, type InvoiceActionData } from './invoice-action.dialog';

type Load = 'loading' | 'ready' | 'missing' | 'error';

/** `billing_ops.state` → a status chip appearance. */
const OP_TONE: Record<string, string> = { pending: 'info', in_flight: 'info', in_doubt: 'warning', done: 'positive', failed: 'negative', dead: 'negative' };

/**
 * /admin/m/saas-invoice/:id — one subscription invoice in the console (FORM_OVERRIDES['saas-invoice']; GET
 * API.platform.billing.invoice, `saas-invoice:read`): the invoice and its Odoo mirror (VAT split), «فتح في mediafish» (the
 * back-office move; never a pay or PDF link), the payments Odoo reported, the billing events (doorbells, pulls, admin
 * actions) and the outbox ops, and — for `saas-invoice:manage` — the actions «مزامنة»، «تحديث رابط الدفع»، «إلغاء الرقم
 * المرجعي»، «إلغاء الفاتورة»، «إشعار دائن» and, on a live invoice, «إغلاق محليًا» (closed in ECMS only when mediafish no
 * longer has it), each with a required reason (InvoiceActionDialog). OWNER: W4.
 * Cart payments (W2): a MIRROR invoice (written paid for an order) links to its order and offers no refresh-link /
 * cancel-reference (billing-view.ts invoiceActions).
 * Phase 10 (W2): the invoice's lines (BillingLines; a mirror invoice reads its order's) and the kind «ترقية أو إضافة مساحة».
 */
@Component({
  selector: 'ecms-invoice-detail-page',
  imports: [
    RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiStatus, PageHeader, EmptyState, StatusBadge, SaasMoneyPipe, BillingLines,
    ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter" [attr.data-testid]="TID.invoiceDetail">
      @switch (state()) {
        @case ('loading') { <div class="loading"><tui-loader size="l" /></div> }
        @case ('missing') {
          <div class="card"><ecms-empty-state icon="file-question" [title]="'platform.billing.errors.invoice_not_found' | transloco" message="">
            <a tuiButton appearance="secondary" size="m" routerLink="/billing/invoices">{{ 'platform.billing.nav.invoices' | transloco }}</a>
          </ecms-empty-state></div>
        }
        @case ('error') {
          <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
            <button tuiButton type="button" appearance="secondary" size="m" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state></div>
        }
        @default {
          @let det = detail()!;
          @let inv = det.invoice;
          <ecms-page-header [title]="inv.number" [subtitle]="inv.tenantName">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.list" routerLink="/billing/invoices">{{ 'platform.billing.nav.invoices' | transloco }}</a>
            @if (inv.odooUrl) {
              <a tuiButton appearance="secondary" size="s" iconStart="@tui.external-link" [href]="inv.odooUrl" target="_blank" rel="noopener noreferrer"
                 [attr.data-testid]="TID.invoiceOdoo">{{ 'platform.billing.openInOdoo' | transloco }}</a>
            }
          </ecms-page-header>

          <div class="chips" [attr.data-invoice-state]="inv.state">
            <ecms-status-badge [value]="inv.state" [options]="stateOptions" />
            <ecms-status-badge [value]="inv.environment" [options]="envOptions" />
            <ecms-status-badge [value]="inv.kind" [options]="kindOptions" />
            @if (inv.reconcileStatus === 'mismatch') { <span tuiBadge tuiStatus appearance="negative" size="m">{{ 'platform.billing.reconcileMismatch' | transloco }}</span> }
            @if (inv.pendingReference) { <span tuiBadge tuiStatus appearance="warning" size="m">{{ 'platform.billing.pendingPayment' | transloco }}</span> }
            @if (inv.orderId) {
              <a class="order-chip" [routerLink]="['/m/saas-order', inv.orderId]" data-testid="admin-invoice-order">
                <tui-icon icon="@tui.shopping-cart" />{{ 'platform.billing.orders.fromOrder' | transloco }} <bdi dir="ltr">{{ inv.orderNumber }}</bdi></a>
            }
          </div>

          <div class="grid">
            <div class="col">
              <section class="card">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.receipt-text" /></span>
                  <h2>{{ 'platform.billing.detail.invoice' | transloco }}</h2>
                </header>
                <div class="amounts">
                  <div class="big"><span class="b-label">{{ 'platform.billing.detail.gross' | transloco }}</span><span class="b-value">{{ inv.amountGross | saasMoney }}</span>
                    <span class="b-note">{{ 'platform.billing.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span></div>
                  @if (inv.amountResidual !== null) {
                    <div class="big"><span class="b-label">{{ 'platform.billing.detail.residual' | transloco }}</span><span class="b-value" [class.due]="inv.amountResidual > 0">{{ inv.amountResidual | saasMoney }}</span></div>
                  }
                </div>
                <!-- Phase 10: the invoice's lines (a mirror invoice: its order's) -->
                <ecms-billing-lines [lines]="inv.lines" [amountGross]="inv.amountGross" />
                <dl class="kv">
                  <dt>{{ 'platform.billing.detail.center' | transloco }}</dt>
                  <dd><a class="link" [routerLink]="['/m/tenant', inv.tenantId]"><bdi>{{ inv.tenantName }}</bdi></a> · <bdi dir="ltr" class="mono">{{ inv.tenantSlug }}</bdi></dd>
                  <dt>{{ 'platform.billing.detail.period' | transloco }}</dt>
                  <dd><bdi>{{ 'platform.billing.range' | transloco: { from: (inv.periodStart | appDate), to: (inv.periodEnd | appDate) } }}</bdi> · {{ 'platform.subscription.period.' + inv.period | transloco }}</dd>
                  <dt>{{ 'platform.billing.detail.invoiceDate' | transloco }}</dt><dd>{{ inv.invoiceDate | appDate }}</dd>
                  <dt>{{ 'platform.billing.detail.dueDate' | transloco }}</dt><dd>{{ inv.dueDate | appDate }}</dd>
                  @if (inv.paidAt) { <dt>{{ 'platform.billing.detail.paidAt' | transloco }}</dt><dd>{{ inv.paidAt | appDate: 'datetime' }}</dd> }
                  @if (inv.cancelReason) { <dt>{{ 'platform.billing.detail.cancelReason' | transloco }}</dt><dd><ecms-status-badge [value]="inv.cancelReason" [options]="cancelOptions" /></dd> }
                  @if (inv.pendingReference; as pr) {
                    <dt>{{ 'platform.billing.detail.pending' | transloco }}</dt>
                    <dd>{{ methodLabel(pr.method) }}@if (pr.reference) { · <bdi dir="ltr" class="mono">{{ pr.reference }}</bdi> }
                      @if (pr.expiresAt) { · {{ 'platform.billing.detail.until' | transloco: { at: (pr.expiresAt | appDate: 'datetime') } }} }</dd>
                  }
                  @if (inv.offeredAt) { <dt>{{ 'platform.billing.detail.offeredAt' | transloco }}</dt><dd>{{ inv.offeredAt | appDate: 'datetime' }}</dd> }
                  <dt>{{ 'platform.billing.detail.createdBy' | transloco }}</dt><dd>{{ actorText(inv.createdBy) }}</dd>
                  <dt>{{ 'platform.billing.detail.createdAt' | transloco }}</dt><dd>{{ inv.createdAt | appDate: 'datetime' }}</dd>
                </dl>
              </section>

              <section class="card">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.landmark" /></span>
                  <div><h2>{{ 'platform.billing.detail.odoo' | transloco }}</h2><div class="hint">{{ 'platform.billing.detail.odooHint' | transloco }}</div></div>
                </header>
                @if (inv.odooMoveId) {
                  <dl class="kv">
                    <dt>{{ 'platform.billing.detail.odooName' | transloco }}</dt><dd><bdi dir="ltr" class="mono">{{ inv.odooName ?? '—' }}</bdi></dd>
                    <dt>{{ 'platform.billing.detail.odooState' | transloco }}</dt>
                    <dd><bdi dir="ltr" class="mono">{{ inv.odooState ?? '—' }}</bdi> · <bdi dir="ltr" class="mono">{{ inv.odooPaymentState ?? '—' }}</bdi></dd>
                    <dt>{{ 'platform.billing.detail.untaxed' | transloco }}</dt><dd>{{ inv.amountUntaxed | saasMoney }}</dd>
                    <dt>{{ 'platform.billing.detail.tax' | transloco }}</dt><dd>{{ inv.amountTax | saasMoney }}</dd>
                    <dt>{{ 'platform.billing.detail.total' | transloco }}</dt><dd>{{ inv.amountTotal | saasMoney }}</dd>
                    @if (inv.overpaidAmount) { <dt>{{ 'platform.billing.detail.overpaid' | transloco }}</dt><dd class="bad">{{ inv.overpaidAmount | saasMoney }}</dd> }
                    @if (inv.lastPulledAt) { <dt>{{ 'platform.billing.detail.lastPulled' | transloco }}</dt><dd>{{ inv.lastPulledAt | appDate: 'datetime' }}</dd> }
                  </dl>
                } @else {
                  <p class="muted">{{ 'platform.billing.detail.notPosted' | transloco }}</p>
                }
              </section>

              <section class="card flush">
                <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.banknote" /></span><h2>{{ 'platform.billing.detail.payments' | transloco }}</h2></header>
                @if (det.payments.length) {
                  <div class="table-wrap">
                    <table class="simple">
                      <thead><tr>
                        <th scope="col">{{ 'platform.billing.cols.date' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.amount' | transloco }}</th>
                        <th scope="col">{{ 'platform.billing.cols.method' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.ref' | transloco }}</th>
                      </tr></thead>
                      <tbody>
                        @for (p of det.payments; track p.id) {
                          <tr><td>{{ p.paymentDate | appDate }}</td><td class="num">{{ p.amount | saasMoney }}</td><td>{{ methodLabel(p.method) }}</td>
                            <td><bdi dir="ltr" class="mono">{{ p.odooPaymentRef }}</bdi>@if (p.providerReference) { <span class="sub"><bdi dir="ltr" class="mono">{{ p.providerReference }}</bdi></span> }</td></tr>
                        }
                      </tbody>
                    </table>
                  </div>
                } @else { <p class="muted pad-b">{{ 'platform.billing.detail.noPayments' | transloco }}</p> }
              </section>

              <section class="card">
                <header class="section-header"><span class="section-icon"><tui-icon icon="@tui.activity" /></span><h2>{{ 'platform.billing.detail.events' | transloco }}</h2></header>
                @if (det.events.length) {
                  <ol class="events">
                    @for (e of det.events; track e.id) {
                      <li [attr.data-source]="e.source">
                        <span class="ev-src">{{ 'platform.billing.sources.' + e.source | transloco }}</span>
                        <bdi dir="ltr" class="mono ev-type">{{ e.type }}</bdi>
                        @if (e.outcome) {
                          @if (outcomeText(e.outcome); as o) {
                            <span class="ev-out">{{ o.key | transloco }}@if (o.fixed) { · {{ 'platform.billing.reconcile.fixed' | transloco }} }</span>
                          } @else { <bdi dir="ltr" class="mono ev-out">{{ e.outcome }}</bdi> }
                        }
                        @if (e.signatureOk === false) { <span tuiBadge tuiStatus appearance="negative" size="s">{{ 'platform.billing.detail.badSignature' | transloco }}</span> }
                        <span class="ev-at">{{ e.receivedAt | appDate: 'datetime' }}</span>
                      </li>
                    }
                  </ol>
                } @else { <p class="muted">{{ 'platform.billing.detail.noEvents' | transloco }}</p> }
              </section>

              <section class="card flush">
                <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.server-cog" /></span>
                  <div><h2>{{ 'platform.billing.detail.ops' | transloco }}</h2><div class="hint">{{ 'platform.billing.detail.opsHint' | transloco }}</div></div></header>
                @if (det.ops.length) {
                  <div class="table-wrap">
                    <table class="simple">
                      <thead><tr>
                        <th scope="col">{{ 'platform.billing.cols.op' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.state' | transloco }}</th>
                        <th scope="col">{{ 'platform.billing.cols.attempts' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.updated' | transloco }}</th>
                      </tr></thead>
                      <tbody>
                        @for (o of det.ops; track o.id) {
                          <tr>
                            <td><bdi dir="ltr" class="mono">{{ o.kind }}</bdi>@if (o.lastError) { <span class="sub err"><bdi dir="ltr" class="mono">{{ o.lastError }}</bdi></span> }</td>
                            <td><span tuiBadge tuiStatus size="s" [appearance]="opTone(o.state)">{{ 'platform.billing.opStates.' + o.state | transloco }}</span></td>
                            <td class="num">{{ o.attempts | num }}</td>
                            <td>{{ o.updatedAt | appDate: 'datetime' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                } @else { <p class="muted pad-b">{{ 'platform.billing.detail.noOps' | transloco }}</p> }
              </section>
            </div>

            @if (actions().length) {
              <aside class="col side">
                <section class="card actions-card">
                  <header class="section-header"><span class="section-icon"><tui-icon icon="@tui.shield-user" /></span><h2>{{ 'platform.billing.detail.actions' | transloco }}</h2></header>
                  @for (a of actions(); track a.action) {
                    <div class="act">
                      <button tuiButton type="button" size="s" [appearance]="a.danger ? 'secondary-destructive' : 'secondary'" [iconStart]="'@tui.' + a.icon"
                              [disabled]="!!a.disabledWhy" [tuiHint]="a.disabledWhy ? ('platform.billing.why.' + a.disabledWhy | transloco) : null"
                              (click)="open(a)" [attr.data-testid]="TID.invoiceAction(a.action)">{{ 'platform.billing.actions.' + a.action | transloco }}</button>
                      <span class="act-hint">{{ (a.disabledWhy ? 'platform.billing.why.' + a.disabledWhy : 'platform.billing.actions.' + a.action + 'Short') | transloco }}</span>
                    </div>
                  }
                  <p class="muted small"><tui-icon icon="@tui.scroll-text" />{{ 'platform.billing.detail.audited' | transloco }}</p>
                </section>
              </aside>
            }
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .loading { display: grid; place-items: center; min-block-size: 240px; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; }
    .order-chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--ecms-border);
      color: var(--ecms-link); text-decoration: none; font: var(--ecms-font-caption); min-block-size: 28px; tui-icon { font-size: 14px; } }
    .order-chip:hover { text-decoration: underline; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: var(--ecms-space-5); align-items: start; }
    .col { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .side { position: sticky; inset-block-start: var(--ecms-space-4); }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .card.flush { gap: 0; }
    .pad { padding: var(--ecms-space-5) var(--ecms-space-5) var(--ecms-space-4); margin: 0; }
    .pad-b { padding: 0 var(--ecms-space-5) var(--ecms-space-5); }
    .amounts { display: flex; flex-wrap: wrap; gap: var(--ecms-space-4) var(--ecms-space-6); }
    .big { display: flex; flex-direction: column; gap: 2px; }
    .b-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .b-value { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; }
    .b-value.due { color: var(--ecms-signal); }
    .b-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .mono { font-family: ui-monospace, monospace; font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bad { color: var(--ecms-bad); }
    .muted { margin: 0; color: var(--ecms-text-3); }
    .small { display: flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); tui-icon { font-size: 14px; } }
    .link { color: var(--ecms-link); text-decoration: none; } .link:hover { text-decoration: underline; }
    .sub { display: block; color: var(--ecms-text-3); }
    .sub.err { color: var(--ecms-bad); }
    .events { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; max-block-size: 360px; overflow: auto; }
    .events li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px var(--ecms-space-3); padding: 8px 0; border-block-end: 1px solid var(--ecms-border); }
    .events li:last-child { border-block-end: 0; }
    .ev-src { font-weight: 500; min-inline-size: 5rem; }
    .ev-type { color: var(--ecms-text); }
    .ev-out { color: var(--ecms-text-2); }
    .ev-at { margin-inline-start: auto; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .actions-card { gap: var(--ecms-space-3); }
    .act { display: flex; flex-direction: column; gap: 4px; padding-block-end: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    .act button { align-self: stretch; }
    .act-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); line-height: 1.5; }
    @media (max-width: 1099.98px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .side { position: static; order: -1; }
      /* the actions in a row of buttons above the invoice; the reasons stay in their hints */
      .actions-card { flex-direction: row; flex-wrap: wrap; align-items: center; }
      .actions-card > .section-header, .actions-card > .small { flex-basis: 100%; }
      .act { padding: 0; border: 0; }
      .act-hint { display: none; }
    }
    /* Taiga's negative red on the secondary fill is 4.1:1: the theme's «bad» text colour keeps 4.5:1 (axe color-contrast) */
    [tuiButton][data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
})
export class InvoiceDetailPage {
  /** 'new' or the engine id (the /m/:model/:id host passes it) */
  readonly recordId = input.required<string>();
  protected readonly TID = ADMIN_TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly stateOptions = SAAS_INVOICE_STATE_OPTIONS;
  protected readonly envOptions = ODOO_ENVIRONMENT_OPTIONS;
  protected readonly kindOptions = withOptions(SAAS_INVOICE_KIND_OPTIONS, KIND_OPTIONS_P10);
  protected readonly cancelOptions = SAAS_INVOICE_CANCEL_REASON_OPTIONS;
  private api = inject(BillingApi);
  private access = inject(PlatformAccess);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);

  readonly state = signal<Load>('loading');
  readonly detail = signal<SaasInvoiceAdminDetail | null>(null);
  protected readonly actions = computed(() => {
    const inv = this.detail()?.invoice;
    return inv ? invoiceActions(inv, (p) => this.access.can(p)) : [];
  });

  constructor() {
    effect(() => {
      this.recordId();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    const id = Number(this.recordId());
    if (!Number.isInteger(id) || id <= 0) {
      this.state.set('missing');
      return;
    }
    if (!this.detail()) this.state.set('loading');
    try {
      this.detail.set(await firstValueFrom(this.api.invoice(id)));
      this.state.set('ready');
    } catch (e) {
      const status = (e as { status?: number }).status;
      const code = (e as { error?: Partial<ApiError> }).error?.code;
      this.state.set(status === 404 || code === 'invoice_not_found' ? 'missing' : 'error');
    }
  }

  protected methodLabel(m: string): string {
    return this.i18n.l(SAAS_PAYMENT_METHOD_OPTIONS.find((o) => o.value === m)?.label) || m;
  }

  /** `system` | `owner:<id>` | `admin:<id>` in words */
  protected actorText(a: string): string {
    const kind = /^(owner|admin):/.exec(a)?.[1] ?? (a === 'system' ? 'system' : null);
    return kind ? this.i18n.t(`platform.billing.actors.${kind}`) : a;
  }

  /** an event outcome that names a reconciliation finding, in words (billing-view.ts eventOutcomeText) */
  protected outcomeText(outcome: string): { key: string; fixed: boolean } | null {
    return eventOutcomeText(outcome, 'invoice');
  }

  protected opTone(s: string): string {
    return OP_TONE[s] ?? 'neutral';
  }

  protected async open(a: InvoiceActionOption): Promise<void> {
    const det = this.detail();
    if (!det || a.disabledWhy) return;
    const r = await this.dialogs.open<SaasAdminInvoiceActionResponse, InvoiceActionData>(InvoiceActionDialog, {
      label: this.i18n.t(`platform.billing.actions.${a.action}`), size: 's', destroyRef: this.destroyRef,
      data: { action: a.action, invoice: det.invoice, received: det.payments.reduce((sum, p) => sum + p.amount, 0) },
    });
    if (!r) return;
    this.detail.set({ invoice: r.invoice, payments: r.payments, events: r.events, ops: r.ops });
    const done = a.action === 'close-missing' ? 'platform.billing.actions.closedLocally' : 'platform.billing.actions.done';
    this.toast.success(this.i18n.t(r.queued ? 'platform.billing.actions.queued' : done));
  }
}
