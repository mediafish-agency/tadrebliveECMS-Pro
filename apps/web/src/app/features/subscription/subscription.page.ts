import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TID, cairoToday, isSaasInvoiceRef, normalizeEgMobile, type CenterSubscriptionView } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingDetailsForm } from './billing-details.form';
import { CenterBillingStore } from './billing.store';
import { billingPanel, checkoutBlockKey, checkoutOffer, liveOrder, statusNotice } from './billing.view';
import { CheckoutCard } from './checkout.card';
import { ConfirmingCard } from './confirming.card';
import { InvoicesList } from './invoices.list';
import { OpenInvoiceCard } from './open-invoice.card';
import { OpenOrderCard } from './open-order.card';
import { PlanStateCard } from './plan-state.card';
import { pageIntent, planActions, type PageIntent } from './plans.view';
import { CONFIRM_PATIENCE, PaymentConfirmation } from './payment-confirmation';
import { SubscriptionActions } from './subscription.actions';
import { CenterSubscriptionStore } from './subscription.store';
import { SUBSCRIPTION_STATE_TONE, type SubscriptionFacts, canSubscribe, subscriptionFacts, trialEnded, whatsappLink } from './subscription.view';

/**
 * «اشتراك المركز» — the center's own SaaS subscription (docs/SAAS-DESIGN.md §4, §9 W4; docs/BILLING.md §5). The ONE
 * top-level route `subscription`: /subscription under the root base, /admin/subscription under /admin — inside the
 * full Shell, and inside the minimal PaywallShell for a `billing_only` (locked / ended) center. Center hosts only; the
 * page is the owner's (users.is_owner; the API answers 403 owner_only otherwise). OWNER: W3 (Phase 1), W4 (Phase 2).
 *  - Billing OFF (Phase 1 / the kill switch): plan, state, dates; «الاشتراك الآن» opens «التواصل معنا» (WhatsApp).
 *  - Billing ON: the status line with the exact last days (B3's lifecycle), then ONE action area — the checkout
 *    (period, «بيانات الفاتورة», «الاشتراك الآن»), the open invoice («الدفع الآن», the Pay-at-Fawry reference) or why
 *    paying is not possible here — then «بيانات الفاتورة», the invoices with their PDF and «إلغاء الاشتراك».
 *  - The return page `?inv=<ref>` «جارٍ تأكيد الدفع…»: pulls until Odoo's answer settles it; paid → the boot is read
 *    again (and a lifted lock leaves the paywall for `/`).
 *  - Cart mode (`billing.mode = cart`, docs/CART-PAYMENTS-PLAN.md §C): the checkout's «الاستمرار إلى الدفع» creates an
 *    order and opens its method list (`subscription/checkout/<ref>`, cart/*), the live order shows as «لديك عملية دفع
 *    قيد الانتظار» (open-order.card.ts). Invoice mode stays exactly as it was.
 * Every call is an @BillingAccess route (the paywall answers nothing else): no engine picker, no settings/me.
 *  - Phase 10 (`planState`): «باقتك» under the summary — what the plan includes, the learning storage, what is scheduled,
 *    «ترقية إلى باقة التعلّم» / «زيادة المساحة» (prorated, the change dialog) and «تغيير الباقة عند التجديد»; the checkout
 *    offers the plans and packs. `?change=storage|upgrade|renewal` (the learning pages' «زيادة المساحة», the grace
 *    banner) opens the matching dialog once the page knows it is possible.
 */
@Component({
  selector: 'ecms-subscription-page',
  imports: [
    TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, TuiStatus, PageHeader, EmptyState, BillingDetailsForm, CheckoutCard,
    ConfirmingCard, InvoicesList, OpenInvoiceCard, OpenOrderCard, PlanStateCard, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('subscription'), CenterBillingStore, SubscriptionActions],
  template: `
    <section class="page narrow enter" [attr.data-testid]="TID.subscription.page">
      <ecms-page-header [title]="'subscription.title' | transloco" [subtitle]="'subscription.subtitle' | transloco" [pinnable]="false" />

      @if (!isOwner()) {
        <div class="card">
          <ecms-empty-state icon="lock-keyhole" [title]="'subscription.ownerOnly' | transloco" [message]="'subscription.ownerOnlyHint' | transloco" />
        </div>
      } @else {
        @if (confirmation(); as c) {
          @if (c.phase() !== 'paid' && c.phase() !== 'reference' && c.phase() !== 'void') { <ecms-confirming-card [confirmation]="c" /> }
        }
        @if (actions.paidNow(); as paid) {
          <section class="card paid" role="status" [attr.data-testid]="TID.subscription.paid">
            <span class="paid-ico" aria-hidden="true"><tui-icon icon="@tui.circle-check-big" /></span>
            <div class="paid-text">
              <h2>{{ 'subscription.confirm.paidTitle' | transloco }}</h2>
              @if (view()?.currentPeriodEnd; as end) { <p>{{ 'subscription.confirm.paidBody' | transloco: { date: (end | appDate) } }}</p> }
              @else { <p>{{ 'subscription.confirm.paidBodyNoDate' | transloco }}</p> }
              <div class="paid-actions">
                @if (paid.pdfUrl) {
                  <a tuiButton appearance="secondary" size="s" iconStart="@tui.file-down" [href]="paid.pdfUrl" target="_blank" rel="noopener noreferrer"
                     [attr.data-testid]="TID.subscription.invoicePdf(paid.ref)">{{ 'subscription.invoice.pdf' | transloco }}</a>
                }
                @if (actions.stuckOnPaywall()) {
                  <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.log-in" (click)="actions.enterCenter()">{{ 'subscription.confirm.enter' | transloco }}</button>
                }
              </div>
            </div>
          </section>
        }

        @switch (store.load()) {
          @case ('ready') {
            @let v = store.view()!;
            <div class="card summary" [attr.data-testid]="TID.subscription.summary">
              <div class="head">
                <span class="plan-ico" aria-hidden="true"><tui-icon icon="@tui.badge-check" /></span>
                <div class="plan-text">
                  <span class="label">{{ 'subscription.plan' | transloco }}</span>
                  <h2 class="plan" [attr.data-testid]="TID.subscription.plan">
                    {{ v.billingMode === 'free' ? ('subscription.foundingTitle' | transloco) : (v.plan.name | l) }}
                  </h2>
                </div>
                <!-- data-subscription-state, not data-state: Taiga's appearance owns data-state on the badge -->
                <span tuiBadge tuiStatus size="l" [appearance]="tone()" [attr.data-subscription-state]="v.state" [attr.data-testid]="TID.subscription.state">
                  {{ (ended() ? 'subscription.trialEndedBadge' : 'subscription.states.' + v.state) | transloco }}
                </span>
              </div>

              @if (facts().days; as d) {
                <p class="days" [attr.data-kind]="d.kind" [attr.data-testid]="TID.subscription.daysLeft">
                  <tui-icon icon="@tui.hourglass" />{{ 'subscription.days.' + d.kind | transloco: { n: (d.n | num) } }}
                </p>
              }

              @if (v.period || facts().dates.length) {
                <dl class="facts">
                  @if (v.period) {
                    <div><dt>{{ 'subscription.period' | transloco }}</dt><dd>{{ 'subscription.periods.' + v.period | transloco }}</dd></div>
                  }
                  @for (row of facts().dates; track row.key) {
                    <div [attr.data-date]="row.key"><dt>{{ 'subscription.' + row.key | transloco }}</dt><dd>{{ row.date | appDate }}</dd></div>
                  }
                </dl>
              }

              @if (notice(); as n) {
                <div class="notice" [class.ok]="n.tone === 'ok'" [class.warn]="n.tone === 'warn'" [class.bad]="n.tone === 'bad'" [class.muted]="n.tone === 'muted'"
                     [attr.data-testid]="TID.subscription.notice" [attr.data-key]="n.key">
                  <tui-icon [icon]="n.icon" />
                  <span>{{ n.key | transloco: { date: (n.params['date'] | appDate), periodEnd: (n.params['periodEnd'] | appDate), due: (n.params['due'] | appDate) } }}</span>
                </div>
              }
              @if (billingOn() && v.nextPeriod) {
                <p class="next"><tui-icon icon="@tui.repeat" />{{ 'subscription.nextPeriod' | transloco: { period: ('subscription.periods.' + v.nextPeriod | transloco) } }}</p>
              }

              @if (subscribable()) {
                <div class="actions">
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.credit-card" (click)="showContact.set(true)"
                          [attr.aria-expanded]="showContact()" aria-controls="subscription-contact" [attr.data-testid]="TID.subscription.subscribe">
                    {{ 'subscription.subscribe' | transloco }}
                  </button>
                </div>
              }
              @if (billingOn() && v.cancelAtPeriodEnd && v.state === 'active') {
                <div class="actions">
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.rotate-ccw" [loading]="billing.busy() === 'keep'"
                          [disabled]="!!billing.busy() && billing.busy() !== 'keep'" (click)="actions.keep()" [attr.data-testid]="TID.subscription.keep">
                    {{ 'subscription.cancel.keep' | transloco }}
                  </button>
                </div>
              }
            </div>

            @if (v.planState) { <ecms-plan-state-card [view]="v" [billing]="billingOn() && billing.load() === 'ready' ? billing.view() : null" /> }

            @if (subscribable() && showContact()) {
              <div class="card contact enter" id="subscription-contact" role="region" [attr.aria-label]="'subscription.contactTitle' | transloco">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.message-circle" /></span>
                  <h2>{{ 'subscription.contactTitle' | transloco }}</h2>
                </header>
                @if (contactHref(); as href) {
                  <p class="body">{{ 'subscription.contactBody' | transloco }}</p>
                  <a tuiButton appearance="secondary" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer"
                     [attr.data-testid]="TID.subscription.contact">{{ 'subscription.contact' | transloco }}</a>
                } @else {
                  <p class="body" [attr.data-testid]="TID.subscription.contact">{{ 'subscription.contactNoNumber' | transloco }}</p>
                }
              </div>
            }

            @if (billingOn()) {
              @switch (billing.load()) {
                @case ('ready') {
                  @let b = billing.view()!;
                  @switch (panel()) {
                    @case ('checkout') { <ecms-checkout-card [view]="v" [billing]="b" /> }
                    @case ('invoice') {
                      <ecms-open-invoice-card [invoice]="b.openInvoice!" [billing]="b" [contactHref]="contactHref()" [confirming]="confirmingRef() === b.openInvoice!.ref"
                                              (changePeriod)="changing.set(true)"
                                              (reload)="billing.reload()" />
                      @if (changing()) { <ecms-checkout-card class="enter" [view]="v" [billing]="b" [replaces]="b.openInvoice" /> }
                    }
                    @case ('order') {
                      <ecms-open-order-card [order]="openOrder(b)!" [billing]="b" (changePeriod)="changing.set(true)" />
                      @if (changing()) { <ecms-checkout-card class="enter" [view]="v" [billing]="b" [replaces]="openOrder(b)" /> }
                    }
                    @case ('blocked') {
                      <section class="card blocked" [attr.data-testid]="TID.subscription.blocked" [attr.data-block]="offer(b).blockedBy">
                        <header class="section-header">
                          <span class="section-icon"><tui-icon icon="@tui.message-circle" /></span>
                          <h2>{{ 'subscription.contactTitle' | transloco }}</h2>
                        </header>
                        <p class="body">{{ blockKey(offer(b).blockedBy) | transloco }}</p>
                        @if (contactHref(); as href) {
                          <a tuiButton appearance="secondary" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer"
                             [attr.data-testid]="TID.subscription.contact">{{ 'subscription.contact' | transloco }}</a>
                        }
                      </section>
                    }
                  }

                  @if (panel() !== 'checkout' && !changing()) {
                    <section class="card details-card">
                      <header class="section-header">
                        <span class="section-icon"><tui-icon icon="@tui.building-2" /></span>
                        <div><h2>{{ 'subscription.details.title' | transloco }}</h2><div class="hint">{{ 'subscription.details.hint' | transloco }}</div></div>
                      </header>
                      <ecms-billing-details #df [details]="b.details" [defaults]="defaults()" [locked]="!!billing.busy() || actions.leaving()"
                                            [saving]="billing.busy() === 'details'" (saveRequest)="actions.saveDetails(df)" />
                    </section>
                  }

                  @if (b.invoices.length) { <ecms-invoices-list [invoices]="b.invoices" /> }

                  @if (v.cancellable) {
                    <section class="card quiet" [attr.data-testid]="TID.subscription.cancelCard">
                      <div class="quiet-text">
                        <h2>{{ 'subscription.cancel.title' | transloco }}</h2>
                        <p>{{ 'subscription.cancel.body' | transloco: { date: (v.currentPeriodEnd | appDate) } }}</p>
                      </div>
                      <button tuiButton type="button" appearance="secondary-destructive" iconStart="@tui.calendar-x" [loading]="billing.busy() === 'cancel'"
                              [disabled]="!!billing.busy() && billing.busy() !== 'cancel'" (click)="actions.cancelSubscription(v.currentPeriodEnd)"
                              [attr.data-testid]="TID.subscription.cancel">{{ 'subscription.cancel.button' | transloco }}</button>
                    </section>
                  }
                }
                @case ('failed') {
                  <div class="card">
                    <ecms-empty-state icon="cloud-off" [title]="'subscription.billingLoadFailed' | transloco" message="">
                      <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="billing.reload()">
                        {{ 'subscription.retry' | transloco }}
                      </button>
                    </ecms-empty-state>
                  </div>
                }
                @default {
                  <div class="card skeleton" aria-busy="true">
                    <span class="sk sk-title" [tuiSkeleton]="true">—</span>
                    <span class="sk sk-block" [tuiSkeleton]="true">—</span>
                  </div>
                }
              }
            }
          }
          @case ('missing') {
            <div class="card">
              <ecms-empty-state icon="file-question" [title]="'subscription.missing' | transloco" [message]="'subscription.missingHint' | transloco" />
            </div>
          }
          @case ('forbidden') {
            <div class="card">
              <ecms-empty-state icon="lock-keyhole" [title]="'subscription.ownerOnly' | transloco" [message]="'subscription.ownerOnlyHint' | transloco" />
            </div>
          }
          @case ('failed') {
            <div class="card">
              <ecms-empty-state icon="cloud-off" [title]="'subscription.loadFailed' | transloco" message="">
                <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="store.reload()">
                  {{ 'subscription.retry' | transloco }}
                </button>
              </ecms-empty-state>
            </div>
          }
          @default {
            <div class="card skeleton" aria-busy="true">
              <span class="sk sk-title" [tuiSkeleton]="true">—</span>
              <span class="sk sk-line" [tuiSkeleton]="true">—</span>
              <span class="sk sk-block" [tuiSkeleton]="true">—</span>
            </div>
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .head { display: flex; align-items: center; gap: var(--ecms-space-3); flex-wrap: wrap; }
    .plan-ico {
      display: grid; place-items: center; inline-size: 44px; block-size: 44px; border-radius: var(--ecms-radius-m); flex: none;
      background: var(--ecms-ink); color: var(--ecms-on-ink); tui-icon { font-size: 22px; }
    }
    /* the state badge wraps under the plan on a phone rather than squeezing its name */
    .plan-text { display: flex; flex-direction: column; min-inline-size: min(100%, 12rem); flex: 1; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .plan { margin: 0; font: var(--ecms-font-title); }
    .days { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-heading); tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--ecms-space-3); margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .facts dt { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .facts dd { margin: 0; font: var(--ecms-font-heading); font-variant-numeric: tabular-nums; }
    .next { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
    .actions { display: flex; justify-content: flex-end; }
    .contact .body, .blocked .body { margin: 0; color: var(--ecms-text-2); max-inline-size: 64ch; line-height: 1.6; }
    .contact a, .blocked a { align-self: flex-start; }
    .paid { flex-direction: row; align-items: flex-start; gap: var(--ecms-space-4); background: var(--ecms-ok-bg); box-shadow: none; }
    .paid-ico { display: grid; place-items: center; flex: none; inline-size: 48px; block-size: 48px; border-radius: 50%; background: var(--ecms-surface); color: var(--ecms-ok);
      tui-icon { font-size: 28px; } }
    .paid-text { display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; }
    .paid-text h2 { margin: 0; font: var(--ecms-font-heading); color: var(--ecms-text); }
    .paid-text p { margin: 0; color: var(--ecms-text); line-height: 1.6; }
    .paid-actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .paid-actions:empty { display: none; }
    .quiet { flex-direction: row; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: var(--ecms-space-3) var(--ecms-space-5);
      background: transparent; box-shadow: none; border: 1px solid var(--ecms-border); }
    .quiet-text { display: flex; flex-direction: column; gap: 4px; flex: 1 1 22rem; min-inline-size: 0; }
    .quiet-text h2 { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; }
    .quiet-text p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .skeleton { gap: var(--ecms-space-3); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-title { block-size: 28px; inline-size: 45%; }
    .sk-line { block-size: 16px; inline-size: 30%; }
    .sk-block { block-size: 96px; }
    @media (max-width: 599.98px) {
      .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
      .facts div:only-child { grid-column: 1 / -1; }
      .actions button { inline-size: 100%; }
      .contact a, .blocked a { align-self: stretch; }
      .paid { flex-direction: column; }
      .quiet button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionPage {
  protected readonly TID = TID;
  protected readonly store = inject(CenterSubscriptionStore);
  protected readonly billing = inject(CenterBillingStore);
  protected readonly actions = inject(SubscriptionActions);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private readonly today = cairoToday();

  /** «الاشتراك الآن» was pressed: the contact panel (billing off) */
  readonly showContact = signal(false);
  /** «تغيير دورة الدفع» was pressed on the open invoice */
  readonly changing = signal(false);
  /** the return page (`?inv=`): the payment being confirmed */
  readonly confirmation = signal<PaymentConfirmation | null>(null);

  readonly isOwner = computed(() => !!this.auth.user()?.isOwner);
  /** the invoice the return page is still confirming (its «الدفع الآن» waits) */
  readonly confirmingRef = computed(() => {
    const c = this.confirmation();
    const p = c?.phase();
    return c && (p === 'checking' || (p === 'waiting' && c.attempts() < CONFIRM_PATIENCE)) ? c.ref : null;
  });
  protected readonly view = computed<CenterSubscriptionView | null>(() => (this.store.load() === 'ready' ? this.store.view() : null));
  readonly billingOn = computed(() => {
    const v = this.view();
    return !!v && v.billingEnabled && v.billingMode !== 'free';
  });
  readonly tone = computed(() => {
    const v = this.view();
    return v ? SUBSCRIPTION_STATE_TONE[v.state] : 'neutral';
  });
  /** the countdown line and the dates (subscriptionFacts) */
  readonly facts = computed<SubscriptionFacts>(() => {
    const v = this.view();
    return v ? subscriptionFacts(v, this.today) : { days: null, dates: [] };
  });
  readonly ended = computed(() => {
    const v = this.view();
    return !!v && trialEnded(v);
  });
  /** billing off: «الاشتراك الآن» opens «التواصل معنا» (Phase 1, unchanged) */
  readonly subscribable = computed(() => {
    const v = this.view();
    return !!v && !v.billingEnabled && canSubscribe(v);
  });
  readonly panel = computed(() => {
    const v = this.view();
    return v ? billingPanel(v, this.billing.view()) : 'none';
  });
  readonly notice = computed(() => {
    const v = this.view();
    return v ? statusNotice(v, this.billing.view(), this.today) : null;
  });
  /** «التواصل معنا»: WhatsApp to sales, with the center named in the message */
  readonly contactHref = computed(() => {
    const v = this.view();
    const text = this.i18n.t('subscription.whatsappText', { center: this.i18n.l(this.ctx.displayName()), host: location.host });
    return v ? whatsappLink(v.contactWhatsApp, text) : null;
  });
  /** a first «بيانات الفاتورة»: the center's Arabic name and the owner's mobile */
  readonly defaults = computed(() => ({ legalName: this.ctx.displayName().ar ?? '', phone: normalizeEgMobile(this.auth.user()?.login ?? null) }));
  protected readonly blockKey = checkoutBlockKey;
  protected readonly offer = checkoutOffer;
  protected readonly openOrder = liveOrder;

  constructor() {
    effect(() => {
      if (this.isOwner()) untracked(() => void this.store.ensure());
    });
    // billing on: the billing part (once the subscription says so; again when it flips)
    effect(() => {
      if (this.billingOn()) untracked(() => void this.billing.reload());
    });
    // the open invoice / order changed (a new checkout, a payment): the period-change panel closes
    let openRef: string | null = null;
    effect(() => {
      const b = this.billing.view();
      const ref = b?.openInvoice?.ref ?? liveOrder(b)?.ref ?? null;
      untracked(() => {
        if (ref === openRef) return;
        openRef = ref;
        this.changing.set(false);
      });
    });
    // Phase 10: `?change=` opens the change / renewal dialog once the page knows it is possible (then the URL forgets it)
    let intent: PageIntent | null = pageIntent(this.route.snapshot.queryParamMap.get('change'));
    effect(() => {
      const v = this.view();
      const b = this.billing.view();
      if (!intent || !v || !this.isOwner()) return;
      if (this.billingOn() && this.billing.load() !== 'ready') return;
      untracked(() => {
        const want = intent;
        intent = null;
        void this.router.navigate([], { queryParams: { change: null }, queryParamsHandling: 'merge', replaceUrl: true });
        const can = planActions(v, b, this.today);
        if (!b) return;
        if (want === 'renewal' && can.renewal) void this.actions.openRenewal(v, b);
        else if (want === 'storage' && can.storage) void this.actions.openChange('storage', v, b);
        else if (want === 'upgrade' && can.upgrade) void this.actions.openChange('upgrade', v, b);
        // F2 item 6: from a storage refusal — the upgrade with one more pack
        else if (want === 'upgradeStorage' && can.upgrade) void this.actions.openChange('upgrade', v, b, { morePacks: true });
      });
    });
    // the return page: Odoo sent the payer back to ?inv=<ref>
    effect(() => {
      if (!this.isOwner()) return;
      untracked(() => this.startConfirmation());
    });
    inject(DestroyRef).onDestroy(() => this.confirmation()?.stop());
  }

  private startConfirmation(): void {
    if (this.confirmation()) return;
    const ref = this.route.snapshot.queryParamMap.get('inv');
    if (!isSaasInvoiceRef(ref)) return;
    const c = new PaymentConfirmation(
      ref,
      {
        refresh: (r) => this.billing.refresh(r),
        later: (fn, ms) => {
          const t = setTimeout(fn, ms);
          return () => clearTimeout(t);
        },
      },
      (phase, r) => {
        if (phase === 'paid') {
          void this.actions.paid(r);
          return;
        }
        // a Pay-at-Fawry reference, or the invoice went away: the page shows it; the return URL is done with
        this.store.set(r.subscription);
        void this.billing.reload();
        void this.router.navigate([], { queryParams: { inv: null }, queryParamsHandling: 'merge', replaceUrl: true });
      },
    );
    this.confirmation.set(c);
    c.start();
  }
}
