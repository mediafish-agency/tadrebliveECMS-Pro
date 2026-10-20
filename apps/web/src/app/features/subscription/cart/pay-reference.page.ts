import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';
import { SaasMoneyPipe } from '../billing-money';
import { groupReference } from '../open-invoice.card';
import { CartApi } from './cart.api';
import { CartFrame } from './cart-frame';
import { canStartPayment, checkoutTarget, countdown, orderOutcome, resultTarget, resumeTarget, subscriptionTarget } from './cart.view';
import { referenceSchedule } from './order-poller';
import { OrderSession } from './order-session';

/**
 * «الدفع في منافذ فوري» (`/subscription/pay/:ref/reference`, docs/CART-PAYMENTS-PLAN.md §C): «إصدار الرقم المرجعي», then
 * the reference large, left to right, in groups (read out at the outlet) with «نسخ»; «صالح حتى …» with the time left
 * (a warning under 2 h); how to pay in three steps; the page may be closed (the payment is confirmed by itself). It
 * polls every 30 s until the reference expires; paid → the result page. «البدء من جديد» asks first (a reference already
 * paid at an outlet must not be cancelled), then Fawry cancels it and the method list opens.
 */
@Component({
  selector: 'ecms-cart-pay-reference-page',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, CopyButton, CartFrame, SaasMoneyPipe, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.reference.title' | transloco" [testId]="TID.subscription.cart.referencePage" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" [back]="back()" backLabelKey="subscription.cart.changeMethod" (retry)="init()">
      @if (s.order(); as o) {
        @if (mode() === 'voucher' && reference(); as r) {
          <section class="card voucher" [attr.data-state]="left().state">
            <div class="v-head">
              <span class="eyebrow"><tui-icon icon="@tui.store" />{{ 'subscription.cart.reference.number' | transloco }}</span>
              <ecms-copy-button [value]="r" [testId]="TID.subscription.cart.referenceCopy" />
            </div>
            <bdi dir="ltr" class="ref" [attr.aria-label]="r" [attr.data-testid]="TID.subscription.cart.referenceNumber" [attr.data-reference]="r">{{ grouped(r) }}</bdi>
            <div class="tear" aria-hidden="true"></div>
            <dl class="v-rows">
              <div><dt>{{ 'subscription.cart.amount' | transloco }}</dt><dd class="amt">{{ (issued()?.amount ?? o.amountGross) | saasMoney }}</dd></div>
              @if (expiresAt(); as at) {
                <div [attr.data-testid]="TID.subscription.cart.referenceExpiry">
                  <dt>{{ 'subscription.cart.reference.validUntilLabel' | transloco }}</dt>
                  <dd>
                    <span>{{ at | appDate: 'datetime' }}</span>
                    @switch (left().state) {
                      @case ('expired') { <span tuiBadge appearance="negative" size="m">{{ 'subscription.cart.reference.expired' | transloco }}</span> }
                      @case ('soon') { <span tuiBadge appearance="warning" size="m" class="left">{{ 'subscription.cart.reference.left' | transloco: { time: left().text } }}</span> }
                      @case ('ok') { <span tuiBadge appearance="neutral" size="m" class="left">{{ 'subscription.cart.reference.left' | transloco: { time: left().text } }}</span> }
                    }
                  </dd>
                </div>
              }
            </dl>
            @if (left().state === 'soon') {
              <div class="notice warn" role="status"><tui-icon icon="@tui.alarm-clock" /><span>{{ 'subscription.cart.reference.soon' | transloco }}</span></div>
            }
          </section>

          @if (left().state !== 'expired') {
            <section class="card steps-card">
              <h2>{{ 'subscription.cart.reference.howTitle' | transloco }}</h2>
              <ol class="steps">
                <li><span class="n" aria-hidden="true">1</span><span>{{ 'subscription.cart.reference.step1' | transloco }}</span></li>
                <li><span class="n" aria-hidden="true">2</span><span>{{ 'subscription.cart.reference.step2' | transloco }}</span></li>
                <li><span class="n" aria-hidden="true">3</span><span>{{ 'subscription.cart.reference.step3' | transloco }}</span></li>
              </ol>
              <p class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'subscription.cart.reference.closeSafe' | transloco }}</span></p>
            </section>
          }

          <div class="bar">
            <button tuiButton type="button" appearance="flat" iconStart="@tui.rotate-ccw" [loading]="s.busy() === 'reset'" [disabled]="!!s.busy() && s.busy() !== 'reset'"
                    (click)="s.startOver('reference')" [attr.data-testid]="TID.subscription.cart.startOver">{{ 'subscription.cart.startOver.button' | transloco }}</button>
            <span class="grow"></span>
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="s.busy() === 'refresh'" [disabled]="!!s.busy() && s.busy() !== 'refresh'"
                    (click)="s.pollNow()" [attr.data-testid]="TID.subscription.cart.refreshStatus">{{ 'subscription.invoice.refresh' | transloco }}</button>
            <button tuiButton type="button" appearance="accent" iconStart="@tui.check" (click)="done()">{{ 'subscription.cart.reference.done' | transloco }}</button>
          </div>
        } @else if (mode() === 'other') {
          <section class="card" role="status">
            <div class="notice"><tui-icon icon="@tui.hourglass" /><span>{{ 'subscription.cart.otherLive' | transloco: { method: ('subscription.methods.' + (o.attempt?.method ?? o.method) | transloco) } }}</span></div>
            <div class="bar end">
              <button tuiButton type="button" appearance="accent" (click)="resume()" [attr.data-testid]="TID.subscription.cart.openOrderResume">{{ 'subscription.cart.openOrder.resume' | transloco }}</button>
            </div>
          </section>
        } @else if (mode() === 'waiting') {
          <section class="card" role="status" aria-live="polite">
            <div class="notice"><tui-icon icon="@tui.loader" /><span>{{ 'subscription.cart.reference.waiting' | transloco }}</span></div>
            <div class="bar end">
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="s.busy() === 'refresh'" (click)="s.pollNow()"
                      [attr.data-testid]="TID.subscription.cart.refreshStatus">{{ 'subscription.cart.refreshStatus' | transloco }}</button>
            </div>
          </section>
        } @else {
          <section class="card intro">
            @if (expiredBefore()) {
              <div class="notice warn" role="status"><tui-icon icon="@tui.clock-alert" /><span>{{ 'subscription.cart.reference.expiredBefore' | transloco }}</span></div>
            }
            <header class="section-header">
              <span class="section-icon"><img src="img/pay/fawry.svg" alt="" width="28" height="28" /></span>
              <div><h2>{{ 'subscription.cart.reference.introTitle' | transloco }}</h2><div class="hint">{{ 'subscription.cart.reference.introHint' | transloco }}</div></div>
            </header>
            <ol class="steps">
              <li><span class="n" aria-hidden="true">1</span><span>{{ 'subscription.cart.reference.introStep1' | transloco }}</span></li>
              <li><span class="n" aria-hidden="true">2</span><span>{{ 'subscription.cart.reference.step1' | transloco }}</span></li>
              <li><span class="n" aria-hidden="true">3</span><span>{{ 'subscription.cart.reference.step3' | transloco }}</span></li>
            </ol>
            <div class="bar end">
              <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.ticket" class="cta" [loading]="s.busy() === 'pay'"
                      [disabled]="!startable() || (!!s.busy() && s.busy() !== 'pay')" (click)="issue()" [attr.data-testid]="TID.subscription.cart.issueReference">
                {{ (expiredBefore() ? 'subscription.cart.reference.issueAgain' : 'subscription.cart.reference.issue') | transloco }}
              </button>
            </div>
          </section>
        }
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .section-icon img { inline-size: 28px; block-size: 28px; }
    .voucher { position: relative; gap: var(--ecms-space-3); border-block-start: 4px solid #ffd200; }
    .v-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .eyebrow { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-label); color: var(--ecms-text-2); tui-icon { font-size: 16px; } }
    .ref {
      display: block; text-align: center; padding: var(--ecms-space-4) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      font: 600 clamp(26px, 7vw, 40px) / 1.2 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; letter-spacing: .08em; color: var(--ecms-text);
      font-variant-numeric: tabular-nums; word-spacing: .25em; overflow-wrap: anywhere;
    }
    .voucher[data-state='expired'] .ref { color: var(--ecms-text-3); text-decoration: line-through; }
    .tear { block-size: 0; border-block-start: 2px dashed var(--ecms-border-strong); margin-inline: calc(-1 * var(--ecms-space-5)); opacity: .6; }
    .v-rows { display: flex; flex-direction: column; gap: var(--ecms-space-3); margin: 0; }
    .v-rows div { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .v-rows dt { color: var(--ecms-text-2); }
    .v-rows dd { margin: 0; display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2); font-weight: 500; }
    .amt { font: var(--ecms-font-heading); font-variant-numeric: tabular-nums; }
    .left { font-variant-numeric: tabular-nums; }
    h2 { margin: 0; font: var(--ecms-font-heading); }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .steps li { display: flex; align-items: flex-start; gap: var(--ecms-space-3); line-height: 1.6; }
    .steps .n { display: inline-grid; place-items: center; flex: none; inline-size: 26px; block-size: 26px; border-radius: 50%; background: var(--ecms-ink); color: var(--ecms-on-ink);
      font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .notice { margin: 0; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar.end { justify-content: flex-end; }
    .grow { flex: 1; }
    @media (max-width: 599.98px) {
      .tear { margin-inline: calc(-1 * var(--ecms-space-4)); }
      .bar { flex-direction: column-reverse; align-items: stretch; }
      .grow { display: none; }
      .cta { inline-size: 100%; }
    }
  `,
})
export class CartPayReferencePage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  private api = inject(CartApi);

  /** the step answered by «إصدار الرقم المرجعي» (the order's attempt says the same once stored) */
  readonly issued = signal<{ reference: string; expiresAt: string | null; amount: number } | null>(null);
  private readonly now = signal(Date.now());

  private readonly attempt = computed(() => {
    const a = this.s.order()?.attempt ?? null;
    return a && a.method === 'pay_at_fawry' ? a : null;
  });
  /** the live reference of this order (none once it was reset, paid, expired or replaced by another method) */
  readonly reference = computed(() => {
    const o = this.s.order();
    if (!o || orderOutcome(o) !== 'pending' || (o.attempt?.method ?? o.method) !== 'pay_at_fawry') return null;
    return this.attempt()?.reference ?? this.issued()?.reference ?? null;
  });
  protected readonly expiresAt = computed(() => this.attempt()?.expiresAt ?? this.issued()?.expiresAt ?? null);
  protected readonly left = computed(() => countdown(this.expiresAt(), this.now()));
  /** the last reference of this order expired (the intro says so and issues a new one) */
  protected readonly expiredBefore = computed(() => this.attempt()?.error === 'expired');
  /**
   * What the page shows: the voucher; another method's live attempt («متابعة» to its page); a reference being issued
   * (no number yet: the answer was late); the intro with «إصدار الرقم المرجعي».
   */
  protected readonly mode = computed<'voucher' | 'other' | 'waiting' | 'intro'>(() => {
    const o = this.s.order();
    if (!o) return 'intro';
    if (this.reference()) return 'voucher';
    if (orderOutcome(o) !== 'pending') return 'intro';
    return (o.attempt?.method ?? o.method) === 'pay_at_fawry' ? 'waiting' : 'other';
  });
  protected readonly startable = computed(() => {
    const o = this.s.order();
    return !!o && canStartPayment(o) && (o.payable || o.state === 'draft');
  });
  protected readonly back = computed(() => checkoutTarget(this.s.ref));
  protected readonly grouped = groupReference;

  constructor() {
    const t = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
    void this.init();
  }

  async init(): Promise<void> {
    const v = await this.s.open();
    if (!v || this.s.leaveIfSettled(v)) return;
    if (this.mode() === 'voucher' || this.mode() === 'waiting') this.watch();
  }

  async issue(): Promise<void> {
    if (!this.startable()) return;
    await this.s.run('pay', async () => {
      try {
        const step = await this.api.payReference(this.s.ref);
        this.s.setView({ ...this.s.view()!, order: step.order });
        if (step.step !== 'reference') {
          await this.s.go(resultTarget(this.s.ref));
          return;
        }
        this.issued.set({ reference: step.reference, expiresAt: step.expiresAt, amount: step.amount });
        this.now.set(Date.now());
        this.watch();
      } catch (e) {
        await this.s.failed(e);
      }
    });
  }

  /** Every 30 s until the reference expires: paid (or the order closed) → the result page. */
  private watch(): void {
    const at = this.expiresAt();
    this.s.startPolling({
      schedule: referenceSchedule(at ? Date.parse(at) : null),
      settled: (v) => orderOutcome(v.order) !== 'pending',
      onSettled: (v) => {
        this.now.set(Date.now());
        const out = orderOutcome(v.order);
        // paid or closed: the result page; expired (failed): the intro says so and offers a new reference
        if (out === 'paid' || out === 'closed') void this.s.go(resultTarget(this.s.ref), true);
        else this.issued.set(null);
      },
    });
  }

  protected done(): void {
    void this.s.go(subscriptionTarget());
  }

  protected resume(): void {
    const o = this.s.order();
    if (o) void this.s.go(resumeTarget(o), true);
  }
}
