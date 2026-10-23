import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  ODOO_ENVIRONMENT_OPTIONS, SAAS_CART_METHOD_OPTIONS, SAAS_INVOICE_KIND_OPTIONS, SAAS_INVOICE_STATE_OPTIONS, SAAS_ORDER_CANCEL_REASON_OPTIONS,
  SAAS_ORDER_STATE_OPTIONS, SAAS_PAYMENT_METHOD_OPTIONS,
  type ApiError, type SaasAdminOrderActionResponse, type SaasLineDto, type SaasOrderAdminDetail, type SaasOrderAdminDto,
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
import { KIND_OPTIONS_P10, ORDER_CANCEL_OPTIONS_P10, attemptStatusKey, eventOutcomeText, orderActions, withOptions, type OrderActionOption } from './billing-view';
import { BillingLines } from './billing-lines';
import { OrderActionDialog, type OrderActionData } from './order-action.dialog';

type Load = 'loading' | 'ready' | 'missing' | 'error';

/** `billing_ops.state` → a status chip appearance. */
const OP_TONE: Record<string, string> = { pending: 'info', in_flight: 'info', in_doubt: 'warning', done: 'positive', failed: 'negative', dead: 'negative' };
/** an attempt's state → a chip appearance */
const ATTEMPT_TONE: Record<string, string> = { starting: 'info', draft: 'info', pending: 'warning', done: 'positive', cancel: 'neutral', error: 'negative' };

/**
 * /admin/m/saas-order/:id — one subscription ORDER in the console (cart payments, W2; FORM_OVERRIDES['saas-order']; GET
 * API.platform.billing.order, `saas-order:read`): the order (amount VAT included, period, due date, who offered it, when it
 * was shown, when the payment started), its current payment attempt and the timeline of every attempt (method, Fawry's
 * fixed status codes — never card data), the Odoo mirror (its order, state and VAT split; «فتح في mediafish» in the back
 * office), the mirror invoice once paid, the payments, the billing events and the outbox ops, and — for
 * `saas-invoice:manage` — the actions «مزامنة»، «إلغاء محاولة الدفع»، «إلغاء الطلب» and, for money that arrived after a
 * void, «تطبيق دفعة متأخرة», each with a required reason (OrderActionDialog). OWNER: W2.
 * Phase 10: the order's lines (BillingLines: the plan, the packs, a prorated `change` order's days) and the kind
 * «ترقية أو إضافة مساحة» / the cancel reason `repriced`.
 */
@Component({
  selector: 'ecms-order-detail-page',
  imports: [
    RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiStatus, PageHeader, EmptyState, StatusBadge, SaasMoneyPipe, BillingLines,
    ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter" [attr.data-testid]="TID.orderDetail">
      @switch (state()) {
        @case ('loading') { <div class="loading"><tui-loader size="l" /></div> }
        @case ('missing') {
          <div class="card"><ecms-empty-state icon="file-question" [title]="'platform.billing.errors.order_not_found' | transloco" message="">
            <a tuiButton appearance="secondary" size="m" routerLink="/billing/orders">{{ 'platform.billing.nav.orders' | transloco }}</a>
          </ecms-empty-state></div>
        }
        @case ('error') {
          <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
            <button tuiButton type="button" appearance="secondary" size="m" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state></div>
        }
        @default {
          @let det = detail()!;
          @let o = det.order;
          <ecms-page-header [title]="o.number" [subtitle]="o.tenantName">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.list" routerLink="/billing/orders">{{ 'platform.billing.nav.orders' | transloco }}</a>
            @if (o.odooUrl) {
              <a tuiButton appearance="secondary" size="s" iconStart="@tui.external-link" [href]="o.odooUrl" target="_blank" rel="noopener noreferrer">{{ 'platform.billing.openInOdoo' | transloco }}</a>
            }
          </ecms-page-header>

          <div class="chips" [attr.data-order-state]="o.state">
            <ecms-status-badge [value]="o.state" [options]="stateOptions" />
            <ecms-status-badge [value]="o.environment" [options]="envOptions" />
            <ecms-status-badge [value]="o.kind" [options]="kindOptions" />
            @if (o.paymentInProgress) { <span tuiBadge tuiStatus appearance="warning" size="m">{{ 'platform.billing.orders.inProgress' | transloco }}</span> }
            @if (o.paidAfterVoid) { <span tuiBadge tuiStatus appearance="negative" size="m">{{ 'platform.billing.orders.paidAfterVoid' | transloco }}</span> }
            @if (o.reconcileStatus === 'mismatch') { <span tuiBadge tuiStatus appearance="negative" size="m">{{ 'platform.billing.reconcileMismatch' | transloco }}</span> }
          </div>

          @if (o.paidAfterVoid && o.state !== 'paid') {
            <div class="notice bad" role="status"><tui-icon icon="@tui.hand-coins" /><span>{{ 'platform.billing.orders.paidAfterVoidHint' | transloco }}</span></div>
          }

          <div class="grid">
            <div class="col">
              <section class="card">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.shopping-cart" /></span>
                  <h2>{{ 'platform.billing.orders.order' | transloco }}</h2>
                </header>
                <div class="amounts">
                  <div class="big"><span class="b-label">{{ 'platform.billing.detail.gross' | transloco }}</span><span class="b-value">{{ o.amountGross | saasMoney }}</span>
                    <span class="b-note">{{ 'platform.billing.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span></div>
                </div>
                <!-- Phase 10: the plan's line and the packs' lines -->
                <ecms-billing-lines [lines]="lines()" [amountGross]="o.amountGross" />
                <dl class="kv">
                  <dt>{{ 'platform.billing.detail.center' | transloco }}</dt>
                  <dd><a class="link" [routerLink]="['/m/tenant', o.tenantId]"><bdi>{{ o.tenantName }}</bdi></a> · <bdi dir="ltr" class="mono">{{ o.tenantSlug }}</bdi></dd>
                  <dt>{{ 'platform.billing.detail.period' | transloco }}</dt>
                  <dd><bdi>{{ 'platform.billing.range' | transloco: { from: (o.periodStart | appDate), to: (o.periodEnd | appDate) } }}</bdi> · {{ 'platform.subscription.period.' + o.period | transloco }}</dd>
                  <dt>{{ 'platform.billing.detail.dueDate' | transloco }}</dt><dd>{{ o.dueDate | appDate }}</dd>
                  @if (o.method) { <dt>{{ 'platform.billing.cols.method' | transloco }}</dt><dd>{{ cartMethod(o.method) }}</dd> }
                  @if (o.offeredAt) { <dt>{{ 'platform.billing.detail.offeredAt' | transloco }}</dt><dd>{{ o.offeredAt | appDate: 'datetime' }}</dd> }
                  @if (o.payStartedAt) { <dt>{{ 'platform.billing.orders.payStartedAt' | transloco }}</dt><dd>{{ o.payStartedAt | appDate: 'datetime' }}</dd> }
                  @if (o.paidAt) { <dt>{{ 'platform.billing.detail.paidAt' | transloco }}</dt><dd>{{ o.paidAt | appDate: 'datetime' }}</dd> }
                  @if (o.cancelReason) { <dt>{{ 'platform.billing.detail.cancelReason' | transloco }}</dt><dd><ecms-status-badge [value]="o.cancelReason" [options]="cancelOptions" /></dd> }
                  @if (o.expiresAt && (o.state === 'awaiting_payment' || o.state === 'pending' || o.state === 'draft')) {
                    <dt>{{ 'platform.billing.orders.expiresAt' | transloco }}</dt><dd>{{ o.expiresAt | appDate: 'datetime' }}</dd>
                  }
                  <dt>{{ 'platform.billing.orders.createdBy' | transloco }}</dt><dd>{{ actorText(o.createdBy) }}</dd>
                  <dt>{{ 'platform.billing.detail.createdAt' | transloco }}</dt><dd>{{ o.createdAt | appDate: 'datetime' }}</dd>
                </dl>
              </section>

              <section class="card">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.credit-card" /></span>
                  <div><h2>{{ 'platform.billing.orders.attempts' | transloco }}</h2><div class="hint">{{ 'platform.billing.orders.attemptsHint' | transloco }}</div></div>
                </header>
                @if (o.attempt; as a) {
                  <div class="current" [attr.data-attempt-state]="a.state">
                    <span class="c-title">{{ 'platform.billing.orders.current' | transloco: { n: (a.n | num) } }}</span>
                    <span tuiBadge tuiStatus size="s" [appearance]="attemptTone(a.state)">{{ 'platform.billing.orders.attemptStates.' + a.state | transloco }}</span>
                    <span>{{ cartMethod(a.method) }}</span>
                    @if (a.reference) { <bdi dir="ltr" class="mono">{{ a.reference }}</bdi> }
                    @if (a.expiresAt) { <span class="muted">{{ 'platform.billing.detail.until' | transloco: { at: (a.expiresAt | appDate: 'datetime') } }}</span> }
                    @if (a.error) { <span class="bad">{{ statusText(a.error) }}</span> }
                  </div>
                } @else { <p class="muted">{{ 'platform.billing.orders.noAttempt' | transloco }}</p> }
                @if (det.attempts.length) {
                  <ol class="events" tabindex="0">
                    @for (s of det.attempts; track s.id) {
                      <li [attr.data-step]="s.step">
                        <span class="ev-src">{{ 'platform.billing.orders.steps.' + s.step | transloco: { n: ((s.n ?? 0) | num) } }}</span>
                        @if (s.method) { <span>{{ cartMethod(s.method) }}</span> }
                        @if (s.status) { <span class="ev-out">{{ statusText(s.status) }}</span> }
                        <span class="ev-at">{{ s.at | appDate: 'datetime' }}</span>
                      </li>
                    }
                  </ol>
                }
              </section>

              <section class="card">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.landmark" /></span>
                  <div><h2>{{ 'platform.billing.detail.odoo' | transloco }}</h2><div class="hint">{{ 'platform.billing.orders.odooHint' | transloco }}</div></div>
                </header>
                @if (o.odooOrderId) {
                  <dl class="kv">
                    <dt>{{ 'platform.billing.orders.odooState' | transloco }}</dt><dd><bdi dir="ltr" class="mono">{{ o.odooState ?? '—' }}</bdi></dd>
                    <dt>{{ 'platform.billing.detail.untaxed' | transloco }}</dt><dd>{{ o.amountUntaxed | saasMoney }}</dd>
                    <dt>{{ 'platform.billing.detail.tax' | transloco }}</dt><dd>{{ o.amountTax | saasMoney }}</dd>
                    <dt>{{ 'platform.billing.detail.total' | transloco }}</dt><dd>{{ o.amountTotal | saasMoney }}</dd>
                    @if (o.lastPulledAt) { <dt>{{ 'platform.billing.detail.lastPulled' | transloco }}</dt><dd>{{ o.lastPulledAt | appDate: 'datetime' }}</dd> }
                  </dl>
                } @else {
                  <p class="muted">{{ (o.state === 'draft' ? 'platform.billing.orders.notCreatedDraft' : 'platform.billing.orders.notCreated') | transloco }}</p>
                }
                @if (det.invoice; as inv) {
                  <div class="mirror">
                    <tui-icon icon="@tui.receipt-text" />
                    <span>{{ 'platform.billing.orders.mirror' | transloco }}</span>
                    <a class="link" [routerLink]="['/m/saas-invoice', inv.id]"><bdi dir="ltr">{{ inv.number }}</bdi></a>
                    @if (inv.odooName) { <bdi dir="ltr" class="mono">{{ inv.odooName }}</bdi> }
                    <ecms-status-badge [value]="inv.state" [options]="invoiceStateOptions" />
                  </div>
                }
              </section>

              <section class="card flush">
                <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.banknote" /></span><h2>{{ 'platform.billing.detail.payments' | transloco }}</h2></header>
                @if (det.payments.length) {
                  <!-- scrolls sideways on a phone: focusable, named (axe scrollable-region-focusable) -->
                  <div class="table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.billing.detail.payments' | transloco">
                    <table class="simple">
                      <thead><tr>
                        <th scope="col">{{ 'platform.billing.cols.date' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.amount' | transloco }}</th>
                        <th scope="col">{{ 'platform.billing.cols.method' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.ref' | transloco }}</th>
                      </tr></thead>
                      <tbody>
                        @for (p of det.payments; track p.id) {
                          <tr><td>{{ p.paymentDate | appDate }}</td><td class="num">{{ p.amount | saasMoney }}</td><td>{{ payMethod(p.method) }}</td>
                            <td><bdi dir="ltr" class="mono">{{ p.odooPaymentRef }}</bdi>@if (p.providerReference) { <span class="sub"><bdi dir="ltr" class="mono">{{ p.providerReference }}</bdi></span> }</td></tr>
                        }
                      </tbody>
                    </table>
                  </div>
                } @else { <p class="muted pad-b">{{ 'platform.billing.orders.noPayments' | transloco }}</p> }
              </section>

              <section class="card">
                <header class="section-header"><span class="section-icon"><tui-icon icon="@tui.activity" /></span><h2>{{ 'platform.billing.detail.events' | transloco }}</h2></header>
                @if (det.events.length) {
                  <ol class="events" tabindex="0">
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
                  <div class="table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.billing.detail.ops' | transloco">
                    <table class="simple">
                      <thead><tr>
                        <th scope="col">{{ 'platform.billing.cols.op' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.state' | transloco }}</th>
                        <th scope="col">{{ 'platform.billing.cols.attempts' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.updated' | transloco }}</th>
                      </tr></thead>
                      <tbody>
                        @for (x of det.ops; track x.id) {
                          <tr>
                            <td><bdi dir="ltr" class="mono">{{ x.kind }}</bdi>@if (x.lastError) { <span class="sub err"><bdi dir="ltr" class="mono">{{ x.lastError }}</bdi></span> }</td>
                            <td><span tuiBadge tuiStatus size="s" [appearance]="opTone(x.state)">{{ 'platform.billing.opStates.' + x.state | transloco }}</span></td>
                            <td class="num">{{ x.attempts | num }}</td>
                            <td>{{ x.updatedAt | appDate: 'datetime' }}</td>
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
                              [disabled]="!!a.disabledWhy" [tuiHint]="a.disabledWhy ? ('platform.billing.orders.why.' + a.disabledWhy | transloco) : null"
                              (click)="open(a)" [attr.data-testid]="TID.orderAction(a.action)">{{ 'platform.billing.orders.actions.' + a.action | transloco }}</button>
                      <span class="act-hint">{{ (a.disabledWhy ? 'platform.billing.orders.why.' + a.disabledWhy : 'platform.billing.orders.actions.' + a.action + 'Short') | transloco }}</span>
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
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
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
    .b-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .current { display: flex; flex-wrap: wrap; align-items: center; gap: 6px var(--ecms-space-3); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); }
    .c-title { font-weight: 600; }
    .mirror { display: flex; flex-wrap: wrap; align-items: center; gap: 6px var(--ecms-space-3); padding-block-start: var(--ecms-space-3);
      border-block-start: 1px solid var(--ecms-border); tui-icon { font-size: 16px; color: var(--ecms-text-2); } }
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
      .actions-card { flex-direction: row; flex-wrap: wrap; align-items: center; }
      .actions-card > .section-header, .actions-card > .small { flex-basis: 100%; }
      .act { padding: 0; border: 0; }
      .act-hint { display: none; }
    }
    /* Taiga's negative red on the secondary fill is 4.1:1: the theme's «bad» text colour keeps 4.5:1 (axe color-contrast) */
    [tuiButton][data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
})
export class OrderDetailPage {
  /** 'new' or the engine id (the /m/:model/:id host passes it) */
  readonly recordId = input.required<string>();
  protected readonly TID = ADMIN_TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly stateOptions = SAAS_ORDER_STATE_OPTIONS;
  protected readonly invoiceStateOptions = SAAS_INVOICE_STATE_OPTIONS;
  protected readonly envOptions = ODOO_ENVIRONMENT_OPTIONS;
  protected readonly kindOptions = withOptions(SAAS_INVOICE_KIND_OPTIONS, KIND_OPTIONS_P10);
  protected readonly cancelOptions = withOptions(SAAS_ORDER_CANCEL_REASON_OPTIONS, ORDER_CANCEL_OPTIONS_P10);
  private api = inject(BillingApi);
  private access = inject(PlatformAccess);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);

  readonly state = signal<Load>('loading');
  readonly detail = signal<SaasOrderAdminDetail | null>(null);
  protected readonly actions = computed(() => {
    const d = this.detail();
    return d ? orderActions(d.order, d.lateApplyBlockedBy, (p) => this.access.can(p)) : [];
  });
  /** Phase 10: the order's lines (B1 answers them with the order; none from an API before Phase 10) */
  protected readonly lines = computed(() => (this.detail()?.order as (SaasOrderAdminDto & { lines?: SaasLineDto[] }) | undefined)?.lines ?? null);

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
      this.detail.set(await firstValueFrom(this.api.order(id)));
      this.state.set('ready');
    } catch (e) {
      const status = (e as { status?: number }).status;
      const code = (e as { error?: Partial<ApiError> }).error?.code;
      this.state.set(status === 404 || code === 'order_not_found' ? 'missing' : 'error');
    }
  }

  protected cartMethod(m: string): string {
    return this.i18n.l(SAAS_CART_METHOD_OPTIONS.find((o) => o.value === m)?.label) || m;
  }

  protected payMethod(m: string): string {
    return this.i18n.l(SAAS_PAYMENT_METHOD_OPTIONS.find((o) => o.value === m)?.label) || m;
  }

  /** a fixed status / error code in words (unknown codes as they are) */
  protected statusText(code: string): string {
    const key = attemptStatusKey(code);
    const t = key ? this.i18n.t(key) : code;
    return t && t !== key ? t : code;
  }

  /** `system` | `owner:<id>` | `admin:<id>` in words */
  protected actorText(a: string): string {
    const kind = /^(owner|admin):/.exec(a)?.[1] ?? (a === 'system' ? 'system' : null);
    return kind ? this.i18n.t(`platform.billing.actors.${kind}`) : a;
  }

  /** an event outcome that names a reconciliation finding, in words (billing-view.ts eventOutcomeText) */
  protected outcomeText(outcome: string): { key: string; fixed: boolean } | null {
    return eventOutcomeText(outcome, 'order');
  }

  protected opTone(s: string): string {
    return OP_TONE[s] ?? 'neutral';
  }

  protected attemptTone(s: string): string {
    return ATTEMPT_TONE[s] ?? 'neutral';
  }

  protected async open(a: OrderActionOption): Promise<void> {
    const det = this.detail();
    if (!det || a.disabledWhy) return;
    const r = await this.dialogs.open<SaasAdminOrderActionResponse, OrderActionData>(OrderActionDialog, {
      label: this.i18n.t(`platform.billing.orders.actions.${a.action}`), size: 's', destroyRef: this.destroyRef,
      data: { action: a.action, order: det.order },
    });
    if (!r) return;
    const { queued, ...next } = r;
    this.detail.set(next);
    this.toast.success(this.i18n.t(queued ? 'platform.billing.actions.queued' : 'platform.billing.actions.done'));
  }
}
