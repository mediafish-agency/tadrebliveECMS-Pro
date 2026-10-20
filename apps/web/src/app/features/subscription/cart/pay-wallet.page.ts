import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { TID, e164ToLocal, normalizeEgMobile, type SaasPayStep, type SaasWalletSubtype } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { CartApi } from './cart.api';
import { CartFrame } from './cart-frame';
import { toAsciiDigits } from './card-input';
import { canStartPayment, checkoutTarget, defaultWalletSubtype, orderOutcome, resultTarget, resumeTarget, walletSubtypes } from './cart.view';
import { qrImageSrc } from './fawry-urls';
import { OrderSession } from './order-session';

/**
 * «المحفظة الإلكترونية» (`/subscription/pay/:ref/wallet`, docs/CART-PAYMENTS-PLAN.md §C): a TuiSegmented between
 *  - «الموافقة من الهاتف» (R2P, the default on a phone): «رقم المحفظة» (an Egyptian mobile, normalized like every phone
 *    in the app), then «افتح تطبيق المحفظة ووافق على طلب الدفع»;
 *  - «رمز QR» (the default on a computer): Fawry's QR as a `data:` URI to scan with the wallet app;
 * then «في انتظار تأكيد الدفع من المحفظة…» with polling; settled → the result page. The wallet number is sent once and
 * kept nowhere (this component's signal only, cleared on submit, destroy and `pagehide`: docs/PCI.md treats it as card
 * data). Back on the page with a live wallet attempt: the QR is asked for again (`poll?display=1`).
 */
@Component({
  selector: 'ecms-cart-pay-wallet-page',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiSegmented, TuiTextfield, CartFrame, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.wallet.title' | transloco" [testId]="TID.subscription.cart.walletPage" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" [back]="back()" backLabelKey="subscription.cart.changeMethod" (retry)="init()">
      @if (s.order(); as o) {
        @switch (mode()) {
          @case ('waiting') {
            <section class="card wait" role="status" aria-live="polite">
              @if (qr(); as src) {
                <h2>{{ 'subscription.cart.wallet.scanTitle' | transloco }}</h2>
                <p>{{ 'subscription.cart.wallet.scanHint' | transloco }}</p>
                <img class="qr" [src]="src" [alt]="'subscription.cart.wallet.qrAlt' | transloco" width="240" height="240" [attr.data-testid]="TID.subscription.cart.walletQr" />
              } @else {
                <span class="phone-ico" aria-hidden="true"><tui-icon icon="@tui.smartphone" /></span>
                <h2>{{ 'subscription.cart.wallet.approveTitle' | transloco }}</h2>
                <p>{{ 'subscription.cart.wallet.approveHint' | transloco }}</p>
              }
              <div class="waiting"><tui-loader size="s" [inheritColor]="true" /><span>{{ (s.pollState() === 'manual' ? 'subscription.cart.stillWaiting' : 'subscription.cart.wallet.waiting') | transloco }}</span></div>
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
            <section class="card form">
              @if (subtypes().length > 1) {
                <tui-segmented size="l" class="modes" [activeItemIndex]="subtypes().indexOf(subtype())" (activeItemIndexChange)="setSubtype(subtypes()[$event]!)">
                  @for (m of subtypes(); track m) {
                    <button type="button" [attr.aria-pressed]="subtype() === m" [attr.data-testid]="TID.subscription.cart.walletMode(m)" [disabled]="!!s.busy()">
                      <tui-icon [icon]="m === 'r2p' ? '@tui.smartphone' : '@tui.qr-code'" />{{ 'subscription.cart.wallet.modes.' + m | transloco }}
                    </button>
                  }
                </tui-segmented>
              }
              @if (subtype() === 'r2p') {
                <p class="lead">{{ 'subscription.cart.wallet.r2pHint' | transloco }}</p>
                <form class="r2p" novalidate (submit)="onSubmit($event)">
                  <div class="field">
                    <tui-textfield iconStart="@tui.smartphone">
                      <label tuiLabel for="wallet-phone">{{ 'subscription.cart.wallet.phone' | transloco }}</label>
                      <input #phoneInput tuiInput id="wallet-phone" type="text" dir="ltr" inputmode="tel" autocomplete="tel-national" spellcheck="false" maxlength="16"
                             placeholder="01X XXXX XXXX" [value]="phone()" [disabled]="!!s.busy()" (input)="onPhone($event)" (blur)="phoneTouched.set(true)"
                             [attr.aria-invalid]="!!phoneError()" [attr.aria-describedby]="phoneError() ? 'wallet-phone-error' : 'wallet-phone-hint'"
                             [attr.data-testid]="TID.subscription.cart.walletPhone" />
                    </tui-textfield>
                    @if (phoneError(); as e) { <p class="error" id="wallet-phone-error" role="alert"><tui-icon icon="@tui.circle-alert" />{{ e | transloco }}</p> }
                    @else { <small class="field-hint" id="wallet-phone-hint">{{ 'subscription.cart.wallet.phoneHint' | transloco }}</small> }
                  </div>
                  <div class="actions end">
                    <button tuiButton type="submit" appearance="accent" size="l" iconStart="@tui.send" class="cta" [loading]="s.busy() === 'pay'"
                            [disabled]="!startable() || (!!s.busy() && s.busy() !== 'pay')" [attr.data-testid]="TID.subscription.cart.walletSend">
                      {{ 'subscription.cart.wallet.send' | transloco }}
                    </button>
                  </div>
                </form>
              } @else {
                <p class="lead">{{ 'subscription.cart.wallet.qrIntro' | transloco }}</p>
                <div class="actions end">
                  <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.qr-code" class="cta" [loading]="s.busy() === 'pay'"
                          [disabled]="!startable() || (!!s.busy() && s.busy() !== 'pay')" (click)="pay()" [attr.data-testid]="TID.subscription.cart.walletSend">
                    {{ 'subscription.cart.wallet.showQr' | transloco }}
                  </button>
                </div>
              }
            </section>
          }
        }
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .modes { align-self: stretch; }
    .modes > * { flex: 1; gap: 6px; tui-icon { font-size: 18px; } }
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.6; max-inline-size: 64ch; }
    .r2p { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .r2p .field { max-inline-size: 22rem; }
    .r2p tui-textfield { inline-size: 100%; }
    /* LTR digits inside an RTL Taiga textfield (the app's phone-input rule): under the label, clear of the icon */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; padding-inline-start: var(--t-space-end); padding-inline-end: calc(var(--t-start) + var(--t-padding)); }
    input { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    .error { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); font-weight: 500; tui-icon { font-size: 14px; } }
    .wait { align-items: center; text-align: center; padding-block: var(--ecms-space-6); }
    .wait h2 { margin: 0; font: var(--ecms-font-heading); }
    .wait p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; max-inline-size: 52ch; }
    .qr { inline-size: min(240px, 70vw); block-size: auto; aspect-ratio: 1; padding: 12px; background: #fff; border-radius: var(--ecms-radius-m); box-shadow: var(--ecms-elevation-1);
      image-rendering: pixelated; }
    .phone-ico { display: grid; place-items: center; inline-size: 64px; block-size: 64px; border-radius: 50%; background: var(--ecms-info-bg); color: var(--ecms-info); tui-icon { font-size: 28px; } }
    .waiting { display: inline-flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-2); }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--ecms-space-2); }
    .actions.end { justify-content: flex-end; }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; inline-size: 100%; }
      .cta { inline-size: 100%; }
      .r2p .field { max-inline-size: none; }
    }
  `,
})
export class CartPayWalletPage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  private api = inject(CartApi);
  private doc = inject(DOCUMENT);

  /** the wallet number as typed: only here, cleared on submit / destroy / pagehide */
  readonly phone = signal('');
  readonly phoneTouched = signal(false);
  private readonly phoneServerError = signal<string | null>(null);
  readonly subtype = signal<SaasWalletSubtype>('r2p');
  /** the QR to scan (answered by the pay step or the poll's display; never stored) */
  readonly qr = signal<string | null>(null);
  private readonly phoneInput = viewChild<ElementRef<HTMLInputElement>>('phoneInput');

  protected readonly subtypes = computed(() => walletSubtypes(this.s.view()?.methods.find((m) => m.code === 'wallet')));
  protected readonly mode = computed<'form' | 'waiting' | 'other'>(() => {
    const o = this.s.order();
    if (!o || orderOutcome(o) !== 'pending') return 'form';
    return (o.attempt?.method ?? o.method) === 'wallet' ? 'waiting' : 'other';
  });
  protected readonly startable = computed(() => {
    const o = this.s.order();
    return !!o && canStartPayment(o) && (o.payable || o.state === 'draft');
  });
  protected readonly phoneError = computed(() => {
    if (this.phoneServerError()) return this.phoneServerError();
    const raw = this.phone();
    if (!this.phoneTouched()) return null;
    if (!raw.trim()) return 'subscription.cart.wallet.phoneRequired';
    return normalizeEgMobile(raw) ? null : 'subscription.cart.wallet.phoneInvalid';
  });
  protected readonly back = computed(() => checkoutTarget(this.s.ref));

  constructor() {
    const win = this.doc.defaultView;
    const onHide = () => this.clearPhone();
    win?.addEventListener('pagehide', onHide);
    inject(DestroyRef).onDestroy(() => {
      win?.removeEventListener('pagehide', onHide);
      this.clearPhone();
    });
    void this.init();
  }

  async init(): Promise<void> {
    const v = await this.s.open();
    if (!v || this.s.leaveIfSettled(v)) return;
    const isPhone = !!this.doc.defaultView?.matchMedia?.('(max-width: 599.98px), (pointer: coarse)').matches;
    this.subtype.set(defaultWalletSubtype(this.subtypes(), isPhone));
    if (this.mode() === 'waiting') {
      // back on the page: the QR again, if the live attempt is a QR one
      const again = await this.s.refresh(true);
      this.qr.set(qrImageSrc(again?.display?.walletQr));
      if (again && this.s.leaveIfSettled(again)) return;
      this.watch();
    }
  }

  protected setSubtype(m: SaasWalletSubtype): void {
    this.subtype.set(m);
  }

  protected onPhone(e: Event): void {
    const el = e.target as HTMLInputElement;
    const text = toAsciiDigits(el.value).replace(/[^\d+\s-]/g, '');
    this.phone.set(text);
    if (el.value !== text) el.value = text;
    this.phoneServerError.set(null);
  }

  protected onSubmit(e: Event): void {
    e.preventDefault();
    void this.pay();
  }

  async pay(): Promise<void> {
    if (this.s.busy() || !this.startable()) return;
    const subtype = this.subtype();
    let phone: string | null = null;
    if (subtype === 'r2p') {
      this.phoneTouched.set(true);
      const e164 = normalizeEgMobile(this.phone());
      if (!e164) {
        this.phoneInput()?.nativeElement.focus();
        return;
      }
      phone = e164ToLocal(e164);
      // submitted: the number leaves the page's signal now, whatever the answer
      this.clearPhone();
    }
    await this.s.run('pay', async () => {
      try {
        this.handleStep(await this.api.payWallet(this.s.ref, { subtype, phone }));
      } catch (err) {
        const t = await this.s.failed(err, { inline: true });
        if (t.field === 'phone') this.phoneServerError.set(t.key);
        if (t.action === 'reload' && this.mode() === 'waiting') this.watch();
      }
    });
  }

  private handleStep(step: SaasPayStep): void {
    this.s.setView({ ...this.s.view()!, order: step.order });
    if (step.step === 'wallet_scan') {
      this.qr.set(qrImageSrc(step.walletQr));
      this.watch();
      return;
    }
    if (step.step === 'wallet_approval') {
      this.qr.set(null);
      this.watch();
      return;
    }
    void this.s.go(resultTarget(this.s.ref));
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

  clearPhone(): void {
    this.phone.set('');
    this.phoneTouched.set(false);
    const el = this.phoneInput()?.nativeElement;
    if (el) el.value = '';
  }
}
