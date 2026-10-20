import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';
import { TID, type SaasPayStep } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';
import { CartApi } from './cart.api';
import { CartFrame } from './cart-frame';
import { canStartPayment, checkoutTarget, orderOutcome, resultTarget, resumeTarget } from './cart.view';
import { myFawryDeepLink, qrImageSrc } from './fawry-urls';
import { OrderSession } from './order-session';

/** The QR of a myFawry deep link drawn in the browser (lean-qr, an SVG `data:` URI: the link never leaves for a QR service). */
export function deepLinkQr(link: string): string {
  return toSvgDataURL(generate(link, { minCorrectionLevel: correction.M }), { on: 'black', off: 'white', pad: 4 });
}

/**
 * «تطبيق myFawry» (`/subscription/pay/:ref/myfawry`, docs/CART-PAYMENTS-PLAN.md §C): «الدفع عبر myFawry» starts the
 * payment, then «فتح تطبيق myFawry» (the deep link, its scheme allowlisted: `myfawry://` / `fawry://`) and a QR to scan
 * from another device — Odoo's `data:` image, else drawn here from the deep link — with the reference and «في انتظار
 * تأكيد الدفع من myFawry…» while it polls; settled → the result page. On a phone the button comes first (and the app
 * opens by itself), on a computer the QR. Back on the page with a live attempt, the display is asked for again (`poll?display=1`).
 */
@Component({
  selector: 'ecms-cart-pay-myfawry-page',
  imports: [NgTemplateOutlet, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, CopyButton, CartFrame, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.myfawry.title' | transloco" [testId]="TID.subscription.cart.myfawryPage" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" [back]="back()" backLabelKey="subscription.cart.changeMethod" (retry)="init()">
      @if (s.order(); as o) {
        @switch (mode()) {
          @case ('waiting') {
            <section class="card wait" [class.phone]="isPhone" role="status" aria-live="polite">
              <h2>{{ 'subscription.cart.myfawry.openTitle' | transloco }}</h2>
              @if (isPhone) {
                <p>{{ 'subscription.cart.myfawry.openHint' | transloco }}</p>
                <ng-container [ngTemplateOutlet]="openButton" [ngTemplateOutletContext]="{ appearance: 'accent' }" />
                @if (qr(); as src) {
                  <p>{{ 'subscription.cart.myfawry.qrHintPhone' | transloco }}</p>
                  <img class="qr" [src]="src" [alt]="'subscription.cart.myfawry.qrAlt' | transloco" width="220" height="220" [attr.data-testid]="TID.subscription.cart.myfawryQr" />
                }
              } @else {
                @if (qr(); as src) {
                  <p>{{ 'subscription.cart.myfawry.qrHint' | transloco }}</p>
                  <img class="qr" [src]="src" [alt]="'subscription.cart.myfawry.qrAlt' | transloco" width="220" height="220" [attr.data-testid]="TID.subscription.cart.myfawryQr" />
                } @else {
                  <p>{{ 'subscription.cart.myfawry.openHint' | transloco }}</p>
                }
                <ng-container [ngTemplateOutlet]="openButton" [ngTemplateOutletContext]="{ appearance: 'secondary' }" />
              }
              <ng-template #openButton let-appearance="appearance">
                @if (deepLink()) {
                  <button tuiButton type="button" [appearance]="appearance" size="l" class="cta" (click)="openApp()" [attr.data-testid]="TID.subscription.cart.myfawryOpen">
                    <img src="img/pay/myfawry.svg" alt="" width="24" height="24" class="btn-logo" />{{ 'subscription.cart.myfawry.open' | transloco }}
                  </button>
                }
              </ng-template>
              @if (reference(); as r) {
                <p class="ref-line">{{ 'subscription.cart.reference.number' | transloco }}: <bdi dir="ltr" class="ref">{{ r }}</bdi> <ecms-copy-button [value]="r" /></p>
              }
              <div class="waiting"><tui-loader size="s" [inheritColor]="true" /><span>{{ (s.pollState() === 'manual' ? 'subscription.cart.stillWaiting' : 'subscription.cart.myfawry.waiting') | transloco }}</span></div>
              <div class="actions">
                <button tuiButton type="button" appearance="flat" iconStart="@tui.rotate-ccw" [loading]="s.busy() === 'reset'" [disabled]="!!s.busy() && s.busy() !== 'reset'"
                        (click)="s.startOver('attempt')" [attr.data-testid]="TID.subscription.cart.startOver">{{ 'subscription.cart.startOver.button' | transloco }}</button>
                <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="s.busy() === 'refresh'" [disabled]="!!s.busy() && s.busy() !== 'refresh'"
                        (click)="s.pollNow()" [attr.data-testid]="TID.subscription.cart.refreshStatus">{{ 'subscription.cart.refreshStatus' | transloco }}</button>
              </div>
            </section>
          }
          @case ('other') {
            <section class="card" role="status">
              <div class="notice"><tui-icon icon="@tui.hourglass" /><span>{{ 'subscription.cart.otherLive' | transloco: { method: ('subscription.methods.' + (o.attempt?.method ?? o.method) | transloco) } }}</span></div>
              <div class="actions end">
                <button tuiButton type="button" appearance="accent" (click)="resume()" [attr.data-testid]="TID.subscription.cart.openOrderResume">{{ 'subscription.cart.openOrder.resume' | transloco }}</button>
              </div>
            </section>
          }
          @default {
            <section class="card intro">
              <header class="section-header">
                <span class="section-icon"><img src="img/pay/myfawry.svg" alt="" width="28" height="28" /></span>
                <div><h2>{{ 'subscription.cart.myfawry.introTitle' | transloco }}</h2><div class="hint">{{ 'subscription.cart.myfawry.introHint' | transloco }}</div></div>
              </header>
              <div class="actions end">
                <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.smartphone" class="cta" [loading]="s.busy() === 'pay'"
                        [disabled]="!startable() || (!!s.busy() && s.busy() !== 'pay')" (click)="start()" [attr.data-testid]="TID.subscription.cart.myfawryStart">
                  {{ 'subscription.cart.myfawry.start' | transloco }}
                </button>
              </div>
            </section>
          }
        }
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .section-icon img { inline-size: 28px; block-size: 28px; }
    .wait { align-items: center; text-align: center; padding-block: var(--ecms-space-5); }
    .wait h2 { margin: 0; font: var(--ecms-font-heading); }
    .wait p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; max-inline-size: 52ch; }
    .btn-logo { inline-size: 24px; block-size: 24px; margin-inline-end: 8px; border-radius: 6px; }
    .qr { inline-size: min(220px, 64vw); block-size: auto; aspect-ratio: 1; padding: 10px; background: #fff; border-radius: var(--ecms-radius-m); box-shadow: var(--ecms-elevation-1); }
    .ref-line { display: inline-flex; align-items: center; gap: var(--ecms-space-2); flex-wrap: wrap; justify-content: center; }
    .ref { font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: .04em; color: var(--ecms-text); }
    .waiting { display: inline-flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-2); }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--ecms-space-2); }
    .actions.end { justify-content: flex-end; }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; inline-size: 100%; }
      .cta { inline-size: 100%; }
    }
  `,
})
export class CartPayMyfawryPage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  private api = inject(CartApi);
  private doc = inject(DOCUMENT);
  protected readonly isPhone = !!this.doc.defaultView?.matchMedia?.('(max-width: 599.98px), (pointer: coarse)').matches;

  /** the attempt's display (answered once, never stored) */
  readonly deepLink = signal<string | null>(null);
  readonly qr = signal<string | null>(null);
  private readonly issuedRef = signal<string | null>(null);

  protected readonly mode = computed<'intro' | 'waiting' | 'other'>(() => {
    const o = this.s.order();
    if (!o || orderOutcome(o) !== 'pending') return 'intro';
    return (o.attempt?.method ?? o.method) === 'myfawry' ? 'waiting' : 'other';
  });
  protected readonly reference = computed(() => (this.s.order()?.attempt?.method === 'myfawry' ? this.s.order()?.attempt?.reference : null) ?? this.issuedRef());
  protected readonly startable = computed(() => {
    const o = this.s.order();
    return !!o && canStartPayment(o) && (o.payable || o.state === 'draft');
  });
  protected readonly back = computed(() => checkoutTarget(this.s.ref));

  constructor() {
    void this.init();
  }

  async init(): Promise<void> {
    const v = await this.s.open();
    if (!v || this.s.leaveIfSettled(v)) return;
    if (this.mode() === 'waiting') {
      const again = await this.s.refresh(true);
      if (again && this.s.leaveIfSettled(again)) return;
      this.show(again?.display?.deepLink ?? null, again?.display?.qr ?? null);
      this.watch();
    }
  }

  async start(): Promise<void> {
    if (!this.startable()) return;
    await this.s.run('pay', async () => {
      try {
        this.handleStep(await this.api.payMyfawry(this.s.ref));
      } catch (err) {
        const t = await this.s.failed(err);
        if (t.action === 'reload' && this.mode() === 'waiting') this.watch();
      }
    });
  }

  private handleStep(step: SaasPayStep): void {
    this.s.setView({ ...this.s.view()!, order: step.order });
    if (step.step !== 'myfawry') {
      void this.s.go(resultTarget(this.s.ref));
      return;
    }
    this.issuedRef.set(step.reference);
    this.show(step.deepLink, step.qr);
    this.watch();
    // a phone goes straight to the app (the page stays here, polling)
    if (this.isPhone) this.openApp();
  }

  /** The deep link (allowlisted scheme) and the QR: Odoo's data: image, else drawn from the deep link. */
  private show(link: string | null, qr: string | null): void {
    const safe = myFawryDeepLink(link);
    this.deepLink.set(safe);
    this.qr.set(qrImageSrc(qr) ?? (safe ? deepLinkQr(safe) : null));
  }

  protected openApp(): void {
    const link = myFawryDeepLink(this.deepLink());
    if (link) this.doc.location.assign(link);
  }

  private watch(): void {
    this.s.startPolling({
      settled: (v) => orderOutcome(v.order) !== 'pending',
      onSettled: () => void this.s.go(resultTarget(this.s.ref), true),
    });
  }

  protected resume(): void {
    const o = this.s.order();
    if (o) void this.s.go(resumeTarget(o), true);
  }
}
