import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiRadio } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import {
  SAAS_STORAGE_ADDON, TID, normalizeEgMobile, type CenterSubscriptionView, type SaasCenterBillingView, type SaasInvoiceDto, type SaasLineDto, type SaasPeriod,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { BillingDetailsForm } from './billing-details.form';
import { SAAS_VAT_PCT, SaasMoneyPipe } from './billing-money';
import { CenterBillingStore } from './billing.store';
import { defaultPeriod, periodOptions, type PeriodOption } from './billing.view';
import { PLAN_PIPES } from './plan-format';
import { PacksField, PlanPicker } from './plan-picker';
import { checkoutPlans, checkoutSummary, clampPacks, initialPlan, orderPacks, packsOffered, planIncludes } from './plans.view';
import { PLAN_TID } from './plans.tids';
import { SubscriptionActions } from './subscription.actions';
import { payLogo } from './cart/cart.view';

/**
 * «الاشتراك الآن» on the «اشتراك المركز» page (billing on): 1. the period (monthly / yearly, the yearly saving), 2.
 * «بيانات الفاتورة» (the form when nothing is saved yet — the CTA saves it first), then the total VAT included, the
 * first day the payment covers (B1's `checkout.periodStart`) and «الاشتراك الآن» → the pay page (top-level). With an
 * open initial / reactivation invoice it is the «تغيير دورة الدفع» panel (`replaces`): another period re-issues it.
 * Cart mode: the same steps, then «الاستمرار إلى الدفع» → the order and its method list inside ECMS (never Odoo's page).
 *
 * Phase 10 (`checkout.plans` from the API): first «الباقة» (Basic / Learning: the price of the chosen period, what each
 * includes), then the period, then «مساحة تعلّم إضافية» (the packs, Learning plan + cart mode with order lines only),
 * and a live total — the plan + packs × the pack's price, VAT included, with its lines. During a trial the choice
 * starts when the trial ends («تبدأ الباقة والمساحة الإضافية في …»); Basic warns that «التعلّم» stops then (nothing is
 * deleted). Without `checkout.plans` the card is Phase 9's exactly.
 */
@Component({
  selector: 'ecms-checkout-card',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiRadio, BillingDetailsForm, PacksField, PlanPicker, SaasMoneyPipe, ...PLAN_PIPES,
    ...I18N_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card checkout" [attr.aria-labelledby]="'checkout-title'" [attr.data-testid]="TID.subscription.checkoutCard">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.credit-card" /></span>
        <div class="head-text">
          <h2 id="checkout-title">{{ titleKey() | transloco: { plan: (view().plan.name | l) } }}</h2>
          <div class="hint">{{ (plans().length ? 'subscription.plans.checkout.hint' : cart() ? 'subscription.cart.hint' : 'subscription.checkout.hint') | transloco }}</div>
        </div>
        @if (billing().environment === 'test') {
          <span tuiBadge appearance="info" size="m" class="env" [attr.data-testid]="TID.subscription.testEnvironment">
            <tui-icon icon="@tui.flask-conical" />{{ 'subscription.testEnvironment' | transloco }}
          </span>
        }
      </header>

      @if (plans().length) {
        <h3 class="step"><span class="n" aria-hidden="true">{{ step('plan') }}</span>{{ 'subscription.plans.checkout.planStep' | transloco }}</h3>
        <ecms-plan-picker [plans]="plans()" [period]="chosen()" [value]="planCode()" (valueChange)="pickPlan($event)" [trial]="view().state === 'trialing'"
                          [disabled]="locked()" name="checkout-plan" />
        @if (basicWarning(); as w) {
          <div class="notice warn" role="status" [attr.data-testid]="PLAN_TID.basicWarning"><tui-icon icon="@tui.triangle-alert" /><span>{{ w | transloco }}</span></div>
        }
      }

      <h3 class="step"><span class="n" aria-hidden="true">{{ step('period') }}</span>{{ 'subscription.checkout.period' | transloco }}</h3>
      @if (options().length) {
        <div class="periods" role="radiogroup" [attr.aria-label]="'subscription.checkout.period' | transloco">
          @for (o of options(); track o.period) {
            <label class="period" [class.on]="period.value === o.period">
              <input tuiRadio type="radio" [formControl]="period" [value]="o.period" [attr.data-testid]="TID.subscription.period(o.period)" />
              <span class="p-body">
                <span class="p-name">
                  {{ 'subscription.periods.' + o.period | transloco }}
                  @if (o.savingPct) { <span tuiBadge appearance="positive" size="s" class="save">{{ 'subscription.checkout.saving' | transloco: { pct: (o.savingPct | num: 0 : 'percent') } }}</span> }
                </span>
                <span class="p-price"><span class="amount">{{ o.amountGross | saasMoney }}</span><span class="per">{{ 'subscription.checkout.per.' + o.period | transloco }}</span></span>
                @if (o.perMonth) { <span class="p-note">{{ 'subscription.checkout.perMonth' | transloco: { amount: (o.perMonth | saasMoney) } }}</span> }
                @else { <span class="p-note">{{ 'subscription.checkout.monthNote' | transloco }}</span> }
              </span>
            </label>
          }
        </div>
        <p class="vat"><tui-icon icon="@tui.receipt-text" />{{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</p>
      }

      @if (addon(); as a) {
        <h3 class="step"><span class="n" aria-hidden="true">{{ step('packs') }}</span>{{ 'subscription.plans.checkout.packsStep' | transloco }}</h3>
        <ecms-packs-field [addon]="a" [period]="chosen()" [value]="packs()" (valueChange)="packs.set($event)" [disabled]="locked()" inputId="checkout-packs" />
      }

      <h3 class="step"><span class="n" aria-hidden="true">{{ step('details') }}</span>{{ 'subscription.details.title' | transloco }}</h3>
      <ecms-billing-details [details]="billing().details" [defaults]="defaults()" [embedded]="true" [locked]="locked()" />

      <div class="pay-bar">
        <div class="total">
          <span class="t-label">{{ 'subscription.checkout.total' | transloco }}</span>
          <span class="t-amount" [attr.data-testid]="PLAN_TID.total">{{ selectedAmount() | saasMoney }}</span>
          <span class="t-note">
            {{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}
            @if (!startsAfterTrial()) {
              @if (billing().checkout.periodStart; as start) { · {{ 'subscription.checkout.starts' | transloco: { date: (start | appDate) } }} }
            }
          </span>
          @if (summary().lines.length > 1) {
            <ul class="breakdown" [attr.aria-label]="'subscription.plans.checkout.summary' | transloco" [attr.data-testid]="PLAN_TID.summary">
              @for (l of summary().lines; track l.code) {
                <li [attr.data-testid]="PLAN_TID.summaryLine(l.kind)">
                  <span>@if (l.quantity > 1) { {{ 'subscription.plans.lines.qty' | transloco: { name: (l.name | l), n: (l.quantity | num) } }} } @else { {{ l.name | l }} }</span>
                  <span class="b-amt">{{ l.amountGross | saasMoney }}</span>
                </li>
              }
            </ul>
          }
          @if (startsAfterTrial(); as start) {
            <span class="t-starts" [attr.data-testid]="PLAN_TID.starts">{{ 'subscription.plans.checkout.startsTrial' | transloco: { date: (start | appDate) } }}</span>
          }
        </div>
        @if (cart()) {
          <button tuiButton type="button" appearance="accent" size="l" class="cta" [iconEnd]="i18n.isRtl() ? '@tui.chevron-left' : '@tui.chevron-right'"
                  [loading]="store.busy() === 'checkout'" [disabled]="!ready() || (!!store.busy() && store.busy() !== 'checkout')"
                  (click)="subscribe()" [attr.data-testid]="TID.subscription.cart.continue">
            {{ 'subscription.cart.continue' | transloco }}
          </button>
        } @else {
          <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.lock" class="cta"
                  [loading]="store.busy() === 'checkout' || actions.leaving()" [disabled]="!ready() || (!!store.busy() && store.busy() !== 'checkout')"
                  (click)="subscribe()" [attr.data-testid]="TID.subscription.checkout">
            {{ (replaces() ? 'subscription.change.cta' : 'subscription.subscribe') | transloco }}
          </button>
        }
      </div>
      <p class="secure"><tui-icon icon="@tui.shield-check" />{{ (cart() ? 'subscription.cart.checkout.secure' : 'subscription.checkout.secure') | transloco }}</p>
      @if (cart()) {
        <div class="pay-logos" aria-hidden="true">
          @for (l of logos; track l) { <img [src]="l" alt="" width="40" height="26" /> }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .checkout { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .checkout > .section-header { margin-block-end: 0; flex-wrap: wrap; }
    .head-text { flex: 1 1 14rem; min-inline-size: 0; }
    .env { gap: 4px; tui-icon { font-size: 14px; } }
    .step { display: flex; align-items: center; gap: var(--ecms-space-2); margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-subheading); font-weight: 600; color: var(--ecms-text); }
    .step .n {
      display: inline-grid; place-items: center; inline-size: 22px; block-size: 22px; border-radius: 50%; flex: none;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums;
    }
    .periods { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--ecms-space-3); }
    .period {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-4); cursor: pointer; min-inline-size: 0;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      transition: border-color var(--ecms-dur) var(--ecms-ease), background-color var(--ecms-dur) var(--ecms-ease);
      &:hover { background: var(--ecms-surface-2); }
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      input { flex: none; margin-block-start: 3px; }
    }
    .p-body { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; }
    .p-name { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2); font-weight: 600; color: var(--ecms-text); }
    .p-price { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
    .p-price .amount { font: var(--ecms-font-title); font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .p-price .per { color: var(--ecms-text-2); }
    .p-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .vat, .secure { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .vat tui-icon, .secure tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; }
    .pay-bar {
      display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); margin-block-start: var(--ecms-space-2);
    }
    .total { display: flex; flex-direction: column; gap: 2px; flex: 1 1 16rem; min-inline-size: 0; }
    .t-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .t-amount { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .t-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .t-starts { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; max-inline-size: 52ch; }
    .breakdown { list-style: none; margin: var(--ecms-space-2) 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-inline-size: 28rem; }
    .breakdown li { display: flex; justify-content: space-between; gap: var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .b-amt { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .cta { flex: none; }
    .pay-logos { display: flex; flex-wrap: wrap; gap: 6px; margin-block-start: calc(-1 * var(--ecms-space-2)); }
    .pay-logos img { inline-size: 40px; block-size: 26px; }
    @media (max-width: 599.98px) {
      .cta { inline-size: 100%; }
    }
  `,
})
export class CheckoutCard {
  protected readonly TID = TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly store = inject(CenterBillingStore);
  protected readonly actions = inject(SubscriptionActions);
  protected readonly i18n = inject(I18nService);
  private ctx = inject(AppContext);
  /** cart mode: «الاستمرار إلى الدفع» → an order and its method list inside ECMS (invoice mode: the Odoo pay page) */
  protected readonly cart = computed(() => this.billing().mode === 'cart');
  protected readonly logos = ['visa', 'mastercard', 'meeza', 'fawry', 'wallet', 'myfawry'].map(payLogo);
  private auth = inject(AuthService);

  readonly view = input.required<CenterSubscriptionView>();
  readonly billing = input.required<SaasCenterBillingView>();
  /** the open invoice (or, in cart mode, the open order) this checkout would replace (a period change before payment) */
  readonly replaces = input<(Pick<SaasInvoiceDto, 'period'> & { planCode?: string; lines?: SaasLineDto[] }) | null>(null);

  protected readonly PLAN_TID = PLAN_TID;
  private readonly form = viewChild(BillingDetailsForm);
  readonly period = new FormControl<SaasPeriod | null>(null);
  protected readonly chosen = signal<SaasPeriod | null>(null);

  /** Phase 10: the plans for sale ([] = an API of Phase 9: the plan in force, no plan step) */
  protected readonly plans = computed(() => checkoutPlans(this.billing()));
  readonly planCode = signal<string | null>(null);
  protected readonly plan = computed(() => this.plans().find((p) => p.code === this.planCode()) ?? null);
  /** the storage pack, when it is sold with the chosen plan (cart mode with order lines) */
  protected readonly addon = computed(() => packsOffered(this.billing(), this.plan(), this.chosen()));
  readonly packs = signal(0);

  protected readonly options = computed<PeriodOption[]>(() => {
    const p = this.plan();
    return p ? periodOptions({ checkout: { ...this.billing().checkout, periods: p.prices.map((x) => ({ ...x, currency: 'EGP' as const })) } }) : periodOptions(this.billing());
  });
  protected readonly summary = computed(() => checkoutSummary({ plan: this.plan(), period: this.chosen(), packs: this.addon() ? this.packs() : 0, addon: this.addon() }));
  protected readonly selectedAmount = computed(() =>
    this.plan() ? this.summary().totalGross : (this.options().find((o) => o.period === this.chosen())?.amountGross ?? null),
  );
  protected readonly ready = computed(() => !!this.chosen() && (!this.plans().length || !!this.plan()) && this.selectedAmount() !== null);
  /** a trial pays for a period that starts when the trial ends: the plan and packs are pending until then (D13) */
  protected readonly startsAfterTrial = computed(() => (this.plans().length && this.view().state === 'trialing' ? this.billing().checkout.periodStart : null));
  /** Basic chosen where «التعلّم» is on now (the trial is the Learning plan): it stops when the new period starts */
  protected readonly basicWarning = computed(() => {
    const p = this.plan();
    if (!p || planIncludes(p, 'learning')) return null;
    if (this.view().state === 'trialing') return 'subscription.plans.checkout.basicFromTrial';
    return this.view().planState?.entitlements.learning ? 'subscription.plans.checkout.basicNoLearning' : null;
  });
  /** the steps' numbers (the plan and packs steps come and go) */
  protected step(k: 'plan' | 'period' | 'packs' | 'details'): number {
    const order = [...(this.plans().length ? ['plan'] : []), 'period', ...(this.addon() ? ['packs'] : []), 'details'];
    return order.indexOf(k) + 1;
  }
  protected readonly locked = computed(() => !!this.store.busy() || this.actions.leaving());
  protected readonly titleKey = computed(() => {
    if (this.replaces()) return 'subscription.change.title';
    if (this.plans().length && this.view().state === 'trialing') return 'subscription.plans.checkout.title';
    const s = this.view().state;
    if (s === 'locked' || s === 'ended' || s === 'cancelled') return 'subscription.checkout.titleReactivate';
    if (s === 'trialing') return 'subscription.checkout.titleTrial';
    return 'subscription.checkout.titlePay';
  });
  /** a first entry: the center's Arabic name and the owner's mobile (the login of an owner is their mobile) */
  protected readonly defaults = computed(() => ({
    legalName: this.ctx.displayName().ar ?? '',
    phone: normalizeEgMobile(this.auth.user()?.login ?? null),
  }));

  constructor() {
    this.period.valueChanges.subscribe((p) => this.chosen.set(p));
    // Phase 10: the plan first (the open order's when it is being replaced, else the signup's choice, else the plan in force)
    effect(() => {
      const plans = this.plans();
      const open = this.replaces();
      untracked(() => {
        const cur = this.planCode();
        if (cur && plans.some((p) => p.code === cur)) return;
        this.planCode.set(initialPlan(plans, open?.planCode ?? null));
        const inForce = this.billing().checkout.addons?.find((a) => a.code === SAAS_STORAGE_ADDON)?.quantity ?? 0;
        this.packs.set(orderPacks(open?.lines) ?? inForce);
      });
    });
    effect(() => {
      const opts = this.options();
      const v = this.view();
      const open = this.replaces();
      const withPlans = this.plans().length > 0;
      untracked(() => {
        const cur = this.period.value;
        if (cur && opts.some((o) => o.period === cur)) return;
        // a period change of the open invoice / order picks the other period; with plans the order's own (the plan or packs may be what changes)
        const p = open ? ((withPlans ? opts.find((o) => o.period === open.period) : null) ?? opts.find((o) => o.period !== open.period) ?? opts[0])?.period ?? null : defaultPeriod(opts, v, null);
        this.period.setValue(p);
      });
    });
    // the packs stay within the pack's maximum (and none on a plan without it)
    effect(() => {
      const a = this.addon();
      untracked(() => this.packs.set(a ? clampPacks(this.packs(), a.maxQuantity) : this.packs()));
    });
    effect(() => (this.locked() ? this.period.disable({ emitEvent: false }) : this.period.enable({ emitEvent: false })));
  }

  protected pickPlan(code: string | null): void {
    this.planCode.set(code);
  }

  protected subscribe(): void {
    const p = this.period.value;
    if (!p || !this.ready()) return;
    const plan = this.plan();
    // Phase 10: the plan chosen and the WHOLE pack quantity (only when packs are sold here); none of it for an API of Phase 9
    const choice = plan ? { planCode: plan.code, ...(this.addon() ? { addons: { [SAAS_STORAGE_ADDON]: this.packs() } } : {}) } : {};
    if (this.cart()) void this.actions.continueToPayment(p, this.form() ?? null, { replaces: this.replaces(), choice });
    else void this.actions.subscribe(p, this.form() ?? null, { replaces: this.replaces() as SaasInvoiceDto | null, planCode: plan?.code });
  }
}
