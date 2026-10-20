import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiRadio, TuiTitle } from '@taiga-ui/core';
import { TuiBlock, TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type SaasCartMethod } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CartFrame } from './cart-frame';
import { canStartPayment, methodItems, payTarget, resumeTarget } from './cart.view';
import { OrderSession } from './order-session';

/**
 * «اختيار طريقة الدفع» (`/subscription/checkout/:ref`, docs/CART-PAYMENTS-PLAN.md §C): the order (amount VAT included,
 * number, period) and the methods Odoo offers for it as a radio list with their logos and one line each — «البطاقة
 * البنكية», «الدفع في منافذ فوري», «المحفظة الإلكترونية», «تطبيق myFawry» — then «متابعة» to that method's page. Nothing
 * is sent here: the payment starts on the method's own page. A live attempt shows «لديك عملية دفع قيد الانتظار» with
 * «متابعة» to its page and «البدء من جديد»; a paid or closed order goes to the result page.
 */
@Component({
  selector: 'ecms-cart-checkout-page',
  imports: [FormsModule, TranslocoPipe, TuiBlock, TuiButton, TuiButtonLoading, TuiIcon, TuiRadio, TuiTitle, CartFrame, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.checkout.title' | transloco" [testId]="TID.subscription.cart.checkout" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" (retry)="s.open()">
      @if (s.order(); as o) {
        @if (o.paymentInProgress) {
          <section class="card live" role="status" [attr.data-testid]="TID.subscription.cart.inProgress">
            <header class="section-header">
              <span class="section-icon"><tui-icon icon="@tui.hourglass" /></span>
              <div><h2>{{ 'subscription.cart.openOrder.inProgress' | transloco }}</h2>
                <div class="hint">{{ 'subscription.cart.checkout.liveHint' | transloco: { method: ('subscription.methods.' + (o.attempt?.method ?? o.method) | transloco) } }}</div></div>
            </header>
            <div class="actions">
              <button tuiButton type="button" appearance="flat" iconStart="@tui.rotate-ccw" [loading]="s.busy() === 'reset'" [disabled]="!!s.busy() && s.busy() !== 'reset'"
                      (click)="s.startOver(o.attempt?.method === 'pay_at_fawry' ? 'reference' : 'attempt')" [attr.data-testid]="TID.subscription.cart.startOver">
                {{ 'subscription.cart.startOver.button' | transloco }}
              </button>
              <button tuiButton type="button" appearance="accent" iconStart="@tui.arrow-right-left" (click)="resume()" [attr.data-testid]="TID.subscription.cart.openOrderResume">
                {{ 'subscription.cart.openOrder.resume' | transloco }}
              </button>
            </div>
          </section>
        } @else {
          <section class="card methods" [attr.aria-labelledby]="'methods-title'">
            <header class="section-header">
              <span class="section-icon"><tui-icon icon="@tui.wallet-cards" /></span>
              <div><h2 id="methods-title">{{ 'subscription.cart.checkout.choose' | transloco }}</h2>
                <div class="hint">{{ 'subscription.cart.checkout.hint' | transloco }}</div></div>
            </header>
            @if (!startable()) {
              <div class="notice warn" role="status"><tui-icon icon="@tui.circle-alert" /><span>{{ 'subscription.cart.checkout.notPayable' | transloco }}</span></div>
            }
            @if (items().length) {
              <div class="list" role="radiogroup" [attr.aria-label]="'subscription.cart.checkout.choose' | transloco">
                @for (m of items(); track m.code) {
                  <label tuiBlock="l" appearance="outline-grayscale" class="method" [class.on]="method() === m.code" [attr.data-testid]="TID.subscription.cart.method(m.code)">
                    <input tuiRadio type="radio" name="cart-method" [value]="m.code" [ngModel]="method()" (ngModelChange)="method.set($event)" [disabled]="!startable()" />
                    <span tuiTitle class="m-text">
                      <span class="m-name">{{ 'subscription.methods.' + m.code | transloco }}</span>
                      <span tuiSubtitle class="m-line">{{ 'subscription.cart.checkout.lines.' + m.code | transloco }}</span>
                    </span>
                    <span class="logos" aria-hidden="true">
                      @for (src of m.logos; track src) { <img [src]="src" alt="" width="44" height="28" /> }
                    </span>
                  </label>
                }
              </div>
              <div class="pay-bar">
                <p class="secure"><tui-icon icon="@tui.shield-check" />{{ 'subscription.cart.checkout.secure' | transloco }}</p>
                <button tuiButton type="button" appearance="accent" size="l" [iconEnd]="i18n.isRtl() ? '@tui.chevron-left' : '@tui.chevron-right'" class="next"
                        [disabled]="!method() || !startable()" (click)="next()" [attr.data-testid]="TID.subscription.cart.methodNext">
                  {{ 'subscription.cart.checkout.next' | transloco }}
                </button>
              </div>
            } @else {
              <div class="notice warn" role="status"><tui-icon icon="@tui.circle-alert" /><span>{{ 'subscription.cart.checkout.noMethods' | transloco }}</span></div>
              <div class="actions">
                <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="s.open()">{{ 'subscription.retry' | transloco }}</button>
              </div>
            }
          </section>
        }
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .list { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .method { align-items: center; gap: var(--ecms-space-3); cursor: pointer; min-inline-size: 0; }
    .method.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .m-text { flex: 1; min-inline-size: 0; gap: 2px; }
    .m-name { font-weight: 600; color: var(--ecms-text); }
    .m-line { color: var(--ecms-text-2); white-space: normal; line-height: 1.5; }
    .logos { display: flex; align-items: center; gap: 6px; flex: none; }
    .logos img { display: block; inline-size: 44px; block-size: 28px; }
    .pay-bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5); justify-content: space-between;
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    .secure { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; flex: 1 1 18rem; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; } }
    .next { flex: none; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .method { flex-wrap: wrap; }
      .logos { order: 3; inline-size: 100%; padding-inline-start: 36px; }
      .logos img { inline-size: 38px; block-size: 24px; }
      .next { inline-size: 100%; }
      .actions { flex-direction: column-reverse; align-items: stretch; }
    }
  `,
})
export class CartCheckoutPage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  protected readonly i18n = inject(I18nService);

  readonly method = signal<SaasCartMethod | null>(null);
  protected readonly items = computed(() => methodItems(this.s.view()?.methods ?? []));
  protected readonly startable = computed(() => {
    const o = this.s.order();
    return !!o && canStartPayment(o) && (o.payable || o.state === 'draft');
  });

  constructor() {
    void this.s.open().then((v) => {
      if (!v || this.s.leaveIfSettled(v)) return;
      const offered = methodItems(v.methods).map((m) => m.code);
      // the method tried last (a retry), else the first one offered
      const last = v.order.attempt?.method ?? v.order.method;
      this.method.set(last && offered.includes(last) ? last : (offered[0] ?? null));
    });
  }

  protected next(): void {
    const m = this.method();
    if (m && this.startable()) void this.s.go(payTarget(this.s.ref, m));
  }

  protected resume(): void {
    const o = this.s.order();
    if (o) void this.s.go(resumeTarget(o));
  }
}
