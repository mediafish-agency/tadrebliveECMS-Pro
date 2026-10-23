import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { TID, type SaasCenterBillingView, type SaasOrderDto } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CopyButton } from '../../core/ui/copy-button';
import { SAAS_VAT_PCT, SaasMoneyPipe } from './billing-money';
import { CenterBillingStore } from './billing.store';
import { checkoutOffer } from './billing.view';
import { groupReference } from './open-invoice.card';
import { SubscriptionActions } from './subscription.actions';
import { attemptLive } from './cart/cart.view';
import { LinesList } from './lines.list';
import { checkoutPlans } from './plans.view';

/**
 * Cart mode's open order on «اشتراك المركز» (SaasCenterBillingView.openOrder; docs/CART-PAYMENTS-PLAN.md §C): the
 * amount VAT included, the period and the due date; with a live attempt «لديك عملية دفع قيد الانتظار» (its method, a
 * Pay-at-Fawry reference with its validity). «متابعة» opens the page where the order stands (the method list, the live
 * attempt's page, the CVV of a saved card); «تغيير طريقة الدفع» asks first when an attempt is live, resets it (Fawry
 * cancels it first) and opens the method list; before any payment «تغيير دورة الدفع إلى …» opens the checkout for the
 * other period (the API cancels this order and creates the new one).
 * Phase 10: the order's lines (the plan, the packs, a prorated `change`) under the amount when there is more than the
 * plan's one line; with plans for sale the link reads «تغيير الباقة أو دورة الدفع».
 */
@Component({
  selector: 'ecms-open-order-card',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus, CopyButton, LinesList, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let o = order();
    <section class="card order" [attr.data-testid]="TID.subscription.cart.openOrder" [attr.data-state]="o.state" [attr.data-ref]="o.ref">
      <header class="section-header">
        <span class="section-icon"><tui-icon [icon]="live() ? '@tui.hourglass' : '@tui.shopping-cart'" /></span>
        <div class="head-text">
          <h2>{{ titleKey() | transloco }}</h2>
          <div class="hint"><bdi dir="ltr" class="num">{{ o.number }}</bdi> · {{ 'subscription.kinds.' + o.kind | transloco }}</div>
        </div>
        @if (live()) {
          <span tuiBadge tuiStatus size="m" appearance="info">{{ 'subscription.cart.openOrder.pendingBadge' | transloco }}</span>
        } @else {
          <span tuiBadge tuiStatus size="m" appearance="warning">{{ 'subscription.cart.openOrder.dueBadge' | transloco }}</span>
        }
      </header>

      <div class="facts">
        <div class="due">
          <span class="d-label">{{ 'subscription.invoice.amountDue' | transloco }}</span>
          <span class="d-amount">{{ o.amountGross | saasMoney }}</span>
          <span class="d-note">{{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span>
        </div>
        <dl class="kv">
          <dt>{{ 'subscription.invoice.period' | transloco }}</dt>
          <dd><bdi>{{ 'subscription.invoice.range' | transloco: { from: (o.periodStart | appDate), to: (o.periodEnd | appDate) } }}</bdi> · {{ 'subscription.periods.' + o.period | transloco }}</dd>
          <dt>{{ 'subscription.invoice.dueDate' | transloco }}</dt>
          <dd>{{ o.dueDate | appDate }}</dd>
          @if (method(); as m) {
            <dt>{{ 'subscription.cart.openOrder.method' | transloco }}</dt>
            <dd>{{ 'subscription.methods.' + m | transloco }}</dd>
          }
        </dl>
      </div>

      @if (showLines()) { <ecms-lines-list [lines]="order().lines!" /> }

      @if (billing().environment === 'test') {
        <div class="notice env" [attr.data-testid]="TID.subscription.testEnvironment">
          <tui-icon icon="@tui.flask-conical" /><span>{{ 'subscription.cart.testEnvironmentHint' | transloco }}</span>
        </div>
      }

      @if (live()) {
        <div class="live">
          @if (reference(); as r) {
            <p class="l-text">{{ 'subscription.cart.openOrder.referenceBody' | transloco }}</p>
            <div class="ref-number">
              <span class="ref-label">{{ 'subscription.cart.reference.number' | transloco }}</span>
              <bdi dir="ltr" class="ref-value" [attr.data-testid]="TID.subscription.referenceNumber">{{ grouped(r) }}</bdi>
              <ecms-copy-button [value]="r" />
            </div>
            @if (o.attempt?.expiresAt; as at) {
              <p class="ref-exp"><tui-icon icon="@tui.clock" />{{ 'subscription.reference.expires' | transloco: { at: (at | appDate: 'datetime') } }}</p>
            }
          } @else {
            <p class="l-text">{{ 'subscription.cart.openOrder.liveBody' | transloco: { method: ('subscription.methods.' + method() | transloco) } }}</p>
          }
        </div>
      } @else if (o.attempt?.error; as err) {
        <div class="notice warn"><tui-icon icon="@tui.circle-alert" /><span>{{ 'subscription.cart.reasons.' + err | transloco }}</span></div>
      }

      <div class="actions">
        @if (o.attempt) {
          <button tuiButton type="button" appearance="flat" iconStart="@tui.arrow-left-right" [loading]="store.busy() === 'reset'"
                  [disabled]="!!store.busy() && store.busy() !== 'reset'" (click)="actions.changeMethod(o)" [attr.data-testid]="TID.subscription.cart.openOrderChange">
            {{ 'subscription.cart.openOrder.change' | transloco }}
          </button>
        }
        <button tuiButton type="button" appearance="accent" size="l" class="resume" [iconEnd]="i18n.isRtl() ? '@tui.chevron-left' : '@tui.chevron-right'"
                [disabled]="!!store.busy()" (click)="actions.resumeOrder(o)" [attr.data-testid]="TID.subscription.cart.openOrderResume">
          {{ (o.attempt || live() ? 'subscription.cart.openOrder.resume' : 'subscription.cart.continue') | transloco }}
        </button>
      </div>
      <p class="secure"><tui-icon icon="@tui.shield-check" />{{ 'subscription.cart.checkout.secure' | transloco }}</p>
      @if (changeable()) {
        <div class="links">
          <button type="button" class="link" (click)="changePeriod.emit()" [disabled]="!!store.busy()" [attr.data-testid]="TID.subscription.changePeriod">
            <tui-icon icon="@tui.repeat" />
            @if (withPlans()) { {{ 'subscription.plans.checkout.changeLink' | transloco }} }
            @else { {{ 'subscription.change.link' | transloco: { period: ('subscription.periods.' + otherPeriod() | transloco) } }} }
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .order { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .order > .section-header { margin-block-end: 0; flex-wrap: wrap; }
    .head-text { flex: 1 1 14rem; min-inline-size: 0; }
    .num { font-variant-numeric: tabular-nums; }
    .facts { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-4) var(--ecms-space-6); }
    .due { display: flex; flex-direction: column; gap: 2px; min-inline-size: 12rem; }
    .d-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .d-amount { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .d-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .facts .kv { flex: 1 1 18rem; min-inline-size: 0; }
    .live {
      display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
    }
    .l-text { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .ref-number { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .ref-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .ref-value {
      font: var(--ecms-font-display); font-weight: 600; letter-spacing: .06em; font-variant-numeric: tabular-nums; color: var(--ecms-text);
      padding: 4px 12px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1);
    }
    .ref-exp { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-warn); font-weight: 500; tui-icon { font-size: 16px; } }
    .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ecms-space-2); }
    .secure { display: flex; align-items: center; justify-content: flex-end; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; } }
    .links { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-5); padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .link {
      display: inline-flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; cursor: pointer;
      color: var(--ecms-link); font: inherit; position: relative;
      tui-icon { font-size: 16px; }
      &:hover { text-decoration: underline; }
      &:disabled { color: var(--ecms-text-3); cursor: default; text-decoration: none; }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
      &::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: max(100%, 44px); block-size: 44px; transform: translate(-50%, -50%); }
    }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; }
      .actions > * { inline-size: 100%; }
      .secure { justify-content: flex-start; }
    }
  `,
})
export class OpenOrderCard {
  protected readonly TID = TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly store = inject(CenterBillingStore);
  protected readonly actions = inject(SubscriptionActions);
  protected readonly i18n = inject(I18nService);

  readonly order = input.required<SaasOrderDto>();
  readonly billing = input.required<SaasCenterBillingView>();
  /** «تغيير دورة الدفع إلى …» was pressed (the page shows the checkout for the other period) */
  readonly changePeriod = output<void>();

  protected readonly live = computed(() => attemptLive(this.order()));
  protected readonly method = computed(() => this.order().attempt?.method ?? this.order().method);
  protected readonly reference = computed(() => {
    const o = this.order();
    return this.live() && o.attempt?.method === 'pay_at_fawry' ? o.attempt.reference : null;
  });
  protected readonly titleKey = computed(() => {
    if (this.live()) return 'subscription.cart.openOrder.inProgress';
    const kind: string = this.order().kind;
    return kind === 'renewal' ? 'subscription.cart.openOrder.titleRenewal' : kind === 'change' ? 'subscription.plans.checkout.titleChangeOrder' : 'subscription.cart.openOrder.title';
  });
  /** Phase 10: the lines, when the order is more than its plan's one line (packs, a prorated change) */
  protected readonly showLines = computed(() => {
    const l = this.order().lines ?? [];
    return l.length > 1 || l.some((x) => x.prorated);
  });
  protected readonly withPlans = computed(() => checkoutPlans(this.billing()).length > 1);
  protected readonly grouped = groupReference;
  /**
   * The period may change before payment (the API cancels the order and creates one for the other period): a first or
   * reactivation order, nothing attempted live, and both periods offered.
   */
  protected readonly changeable = computed(() => {
    const o = this.order();
    const b = this.billing();
    const offer = checkoutOffer(b);
    return (o.kind === 'initial' || o.kind === 'reactivation') && (o.state === 'draft' || o.state === 'awaiting_payment') && !o.paymentInProgress
      && (b.checkout.periods.length > 1 || checkoutPlans(b).length > 1) && (offer.available || offer.blockedBy === 'order_open');
  });
  protected readonly otherPeriod = computed(() => (this.order().period === 'month' ? 'year' : 'month'));
}
