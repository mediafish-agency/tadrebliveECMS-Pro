import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type SaasOrderView } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { SaasMoneyPipe } from '../billing-money';
import { CenterBillingStore } from '../billing.store';
import { SubscriptionActions } from '../subscription.actions';
import { CenterSubscriptionStore } from '../subscription.store';
import { CartFrame } from './cart-frame';
import { checkoutTarget, cvvTarget, failureReason, orderOutcome, payTarget, resumeTarget, type OrderOutcome } from './cart.view';
import { OrderSession } from './order-session';

/** How long a paid order is polled for its mirror invoice (the PDF link) before the page stops asking. */
const INVOICE_WAIT_MS = 2 * 60 * 1000;

/**
 * The result of a payment (`/subscription/result/:ref`: the order's `return_url`, where Fawry's 3DS comes back through
 * Odoo, and where every method page lands once settled; docs/CART-PAYMENTS-PLAN.md §C «The result page»). It polls the
 * order at once (POST poll applies Odoo's answer), then:
 *  - paid → «تم الدفع بنجاح»: the subscription and the boot are read again (a lifted lock leaves the paywall for the
 *    home page), the invoice PDF once its mirror exists;
 *  - pending → «جارٍ تأكيد الدفع…» with polling (a reference, a wallet or a myFawry attempt goes back to its own page);
 *  - needs_cvv → the card page with the saved card (`?token=`);
 *  - failed → the reason, «إعادة المحاولة» or «اختيار طريقة دفع أخرى»;
 *  - cancelled / expired → back to «اشتراك المركز».
 */
@Component({
  selector: 'ecms-cart-result-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, CartFrame, SaasMoneyPipe, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession, CenterBillingStore, SubscriptionActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.result.title' | transloco" [testId]="TID.subscription.cart.resultPage" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" (retry)="init()">
      @if (s.order(); as o) {
        <section class="card hero" [attr.data-outcome]="outcome()" [attr.data-testid]="TID.subscription.cart.resultState(outcome() ?? 'pending')"
                 [attr.role]="outcome() === 'failed' || outcome() === 'closed' ? 'alert' : 'status'" aria-live="polite">
          @switch (outcome()) {
            @case ('paid') {
              <span class="medal ok" aria-hidden="true"><tui-icon icon="@tui.circle-check-big" /></span>
              <h2>{{ 'subscription.confirm.paidTitle' | transloco }}</h2>
              <p class="amount">{{ o.amountGross | saasMoney }}</p>
              @if (periodEnd(); as end) { <p>{{ 'subscription.confirm.paidBody' | transloco: { date: (end | appDate) } }}</p> }
              @else { <p>{{ 'subscription.confirm.paidBodyNoDate' | transloco }}</p> }
              <div class="actions">
                @if (o.invoice?.pdfUrl; as pdf) {
                  <a tuiButton appearance="secondary" iconStart="@tui.file-down" [href]="pdf" target="_blank" rel="noopener noreferrer"
                     [attr.data-testid]="TID.subscription.cart.invoicePdf">{{ 'subscription.invoice.pdf' | transloco }}</a>
                } @else if (s.pollState() !== 'manual' && s.pollState() !== 'stopped') {
                  <span class="soft">{{ 'subscription.cart.result.invoiceSoon' | transloco }}</span>
                }
                @if (actions.stuckOnPaywall()) {
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.log-in" (click)="actions.enterCenter()">{{ 'subscription.confirm.enter' | transloco }}</button>
                } @else {
                  <a tuiButton appearance="accent" routerLink="/subscription">{{ 'subscription.cart.backToSubscription' | transloco }}</a>
                }
              </div>
            }
            @case ('failed') {
              <span class="medal bad" aria-hidden="true"><tui-icon icon="@tui.circle-x" /></span>
              <h2>{{ 'subscription.cart.result.failedTitle' | transloco }}</h2>
              <p>{{ 'subscription.cart.reasons.' + (reason() ?? 'unknown') | transloco }}</p>
              <div class="actions">
                <button tuiButton type="button" appearance="secondary" iconStart="@tui.list" (click)="otherMethod()" [attr.data-testid]="TID.subscription.cart.otherMethod">
                  {{ 'subscription.cart.result.otherMethod' | transloco }}
                </button>
                @if (retryable()) {
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.rotate-ccw" (click)="retry()" [attr.data-testid]="TID.subscription.cart.retry">
                    {{ 'subscription.cart.result.retry' | transloco }}
                  </button>
                }
              </div>
            }
            @case ('closed') {
              <span class="medal muted" aria-hidden="true"><tui-icon icon="@tui.calendar-x" /></span>
              <h2>{{ 'subscription.cart.result.closed.' + o.state | transloco }}</h2>
              <p>{{ 'subscription.cart.result.closedBody' | transloco }}</p>
              <div class="actions">
                <a tuiButton appearance="accent" routerLink="/subscription">{{ 'subscription.cart.backToSubscription' | transloco }}</a>
              </div>
            }
            @default {
              <span class="medal wait" aria-hidden="true"><tui-icon icon="@tui.hourglass" /></span>
              <h2>{{ (late() ? 'subscription.confirm.timeoutTitle' : 'subscription.confirm.title') | transloco }}</h2>
              <p>{{ (late() ? 'subscription.cart.result.lateBody' : 'subscription.cart.result.pendingBody') | transloco }}</p>
              <div class="actions">
                <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="s.busy() === 'refresh'" [disabled]="!!s.busy() && s.busy() !== 'refresh'"
                        (click)="s.pollNow()" [attr.data-testid]="TID.subscription.cart.refreshStatus">{{ 'subscription.cart.refreshStatus' | transloco }}</button>
              </div>
            }
          }
        </section>
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .hero { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--ecms-space-3); padding-block: var(--ecms-space-6); }
    .hero h2 { margin: 0; font: var(--ecms-font-title); }
    .hero p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; max-inline-size: 56ch; }
    .hero .amount { font: var(--ecms-font-display); color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    .medal { display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 50%; tui-icon { font-size: 34px; } }
    .medal.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .medal.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .medal.muted { background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .medal.wait { background: var(--ecms-info-bg); color: var(--ecms-info); animation: cart-breathe 2.4s ease-in-out infinite; }
    @keyframes cart-breathe { 50% { transform: scale(1.06); } }
    @media (prefers-reduced-motion: reduce) { .medal.wait { animation: none; } }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
    .soft { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; inline-size: 100%; }
    }
  `,
})
export class CartResultPage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  protected readonly actions = inject(SubscriptionActions);
  private subscription = inject(CenterSubscriptionStore);
  private settled = false;

  protected readonly outcome = computed<OrderOutcome | null>(() => this.s.outcome());
  protected readonly reason = computed(() => {
    const o = this.s.order();
    return o ? failureReason(o) : null;
  });
  /** the same method again (not after a saved card's needs_cvv or an expired reference: those have their own way) */
  protected readonly retryable = computed(() => !!(this.s.order()?.attempt?.method ?? this.s.order()?.method));
  protected readonly late = computed(() => this.s.pollState() === 'manual');
  protected readonly periodEnd = signal<string | null>(null);

  constructor() {
    void this.init();
  }

  async init(): Promise<void> {
    // the return from Fawry: ask Odoo now (poll applies its answer); a failed poll falls back to the stored order
    const v = (await this.s.refresh()) ?? (await this.s.open());
    if (v) this.route(v);
  }

  /** What the outcome calls for; polling while it is pending (and, once paid, until the invoice PDF exists). */
  private route(v: SaasOrderView): void {
    const o = v.order;
    switch (orderOutcome(o)) {
      case 'paid':
        void this.onPaid(v);
        if (!o.invoice?.pdfUrl) this.waitForInvoice();
        return;
      case 'needs_cvv':
        void this.s.go(cvvTarget(o.ref, o.attempt!.tokenId!), true);
        return;
      case 'start':
        void this.s.go(checkoutTarget(o.ref), true);
        return;
      case 'pending': {
        const m = o.attempt?.method ?? o.method;
        // a reference to pay, a wallet request or a myFawry payment waits on its own page (with its number / QR)
        if (m && m !== 'card' && o.paymentInProgress) {
          void this.s.go(resumeTarget(o), true);
          return;
        }
        this.s.startPolling({ settled: (x) => orderOutcome(x.order) !== 'pending', onSettled: (x) => this.route(x) });
        return;
      }
      default:
        return;
    }
  }

  private async onPaid(v: SaasOrderView): Promise<void> {
    if (this.settled) return;
    this.settled = true;
    await this.subscription.reload();
    const sub = this.subscription.view();
    this.periodEnd.set(sub?.currentPeriodEnd ?? v.order.periodEnd ?? null);
    await this.actions.settle(sub);
  }

  /** The mirror invoice (its PDF) is written a moment after the payment: ask for it a little longer. */
  private waitForInvoice(): void {
    this.s.startPolling({
      schedule: (t) => (t < INVOICE_WAIT_MS ? 5_000 : null),
      settled: (x) => !!x.order.invoice?.pdfUrl || orderOutcome(x.order) !== 'paid',
    });
  }

  protected retry(): void {
    const o = this.s.order();
    const m = o?.attempt?.method ?? o?.method;
    if (o && m) void this.s.go(payTarget(o.ref, m));
  }

  protected otherMethod(): void {
    void this.s.go(checkoutTarget(this.s.ref));
  }
}
