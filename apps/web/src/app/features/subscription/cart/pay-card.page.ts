import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield, TuiTitle } from '@taiga-ui/core';
import { TuiBlock, TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type SaasPayStep, type SaasSavedCardDto } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SaasMoneyPipe } from '../billing-money';
import { CartApi } from './cart.api';
import { CartFrame } from './cart-frame';
import {
  caretAfterFormat, cardBrand, cardDigits, cardNumberState, cardPayRequest, cvvDigits, cvvState, expiryState, fieldError, formatCardNumber, formatExpiry,
  holderText, knownBrand, maxLengthOf, type CardField,
} from './card-input';
import { checkoutTarget, orderOutcome, payLogo, resultTarget } from './cart.view';
import { threeDsUrl } from './fawry-urls';
import { OrderSession } from './order-session';

/**
 * «الدفع بالبطاقة البنكية» (`/subscription/pay/:ref/card`, docs/CART-PAYMENTS-PLAN.md §C «The card page»; the owner chose
 * the card form inside ECMS, PCI-hardened — docs/PCI.md §3 row 8):
 *  - saved cards «•••• 1234» (the CVV only) and «استخدام بطاقة جديدة»; `?token=` preselects the saved card a 3DS just
 *    saved (needs_cvv, F1), with the reason;
 *  - a new card: the number in groups of four with its brand, MM/YY, the CVV and the name, our own tui-textfield inputs
 *    (`dir=ltr`, `inputmode=numeric`, `autocomplete` cc-number / cc-exp / cc-csc / cc-name, `spellcheck=false`), the
 *    inline errors after leaving a field, a live preview of the card (never the CVV);
 *  - «تُحفظ البطاقة بأمان لدى فوري لاستخدامها لاحقًا» (F2: every successful card is saved), «دفع 1,140 ج.م»;
 *  - `redirect_3ds` → Fawry's page as a top-level navigation, after checking it against FAWRY_REDIRECT_HOSTS (https);
 *    paid / checking → the result page;
 *  - a live card attempt: «عملية دفع بالبطاقة قيد التحقق» with «تحديث الحالة» and «إلغاء المحاولة والبدء من جديد».
 * PCI in the browser: the card values live ONLY in this component's signals (never a store, the router, storage,
 * Transloco params or analytics); they are cleared on every submit, on destroy and on `pagehide`; the inputs carry no
 * `name` and the form no `action` (a native submit can never put them in a URL); the card goes only to POST …/pay/card.
 */
@Component({
  selector: 'ecms-cart-pay-card-page',
  imports: [NgTemplateOutlet, TranslocoPipe, TuiBlock, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield, TuiTitle, CartFrame, SaasMoneyPipe, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription'), OrderSession],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-cart-frame [title]="'subscription.cart.card.title' | transloco" [testId]="TID.subscription.cart.cardPage" [load]="s.load()" [order]="s.order()"
                     [testEnvironment]="s.testEnvironment()" [back]="back()" backLabelKey="subscription.cart.changeMethod" (retry)="init()">
      @if (s.order(); as o) {
        @if (liveCard()) {
          <section class="card live" role="status" aria-live="polite" [attr.data-testid]="TID.subscription.cart.inProgress">
            <span class="pulse" aria-hidden="true"><tui-icon icon="@tui.shield-check" /></span>
            <h2>{{ 'subscription.cart.card.liveTitle' | transloco }}</h2>
            <p>{{ (s.pollState() === 'manual' ? 'subscription.cart.card.liveLate' : 'subscription.cart.card.liveBody') | transloco }}</p>
            <div class="actions">
              <button tuiButton type="button" appearance="flat" iconStart="@tui.rotate-ccw" [loading]="s.busy() === 'reset'" [disabled]="!!s.busy() && s.busy() !== 'reset'"
                      (click)="s.startOver('attempt')" [attr.data-testid]="TID.subscription.cart.startOver">{{ 'subscription.cart.card.cancelAttempt' | transloco }}</button>
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="s.busy() === 'refresh'" [disabled]="!!s.busy() && s.busy() !== 'refresh'"
                      (click)="s.pollNow()" [attr.data-testid]="TID.subscription.cart.refreshStatus">{{ 'subscription.cart.refreshStatus' | transloco }}</button>
            </div>
          </section>
        } @else if (leaving()) {
          <section class="card live" role="status" aria-live="polite">
            <span class="pulse" aria-hidden="true"><tui-icon icon="@tui.shield-check" /></span>
            <h2>{{ 'subscription.cart.card.toBank' | transloco }}</h2>
            <p>{{ 'subscription.cart.card.toBankBody' | transloco }}</p>
          </section>
        } @else {
          @if (cvvReason()) {
            <div class="notice" role="status" [attr.data-testid]="TID.subscription.cart.needsCvv"><tui-icon icon="@tui.badge-check" /><span>{{ 'subscription.cart.card.needsCvv' | transloco }}</span></div>
          }
          @if (formError(); as fe) {
            <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ fe | transloco }}</span></div>
          }
          <!-- no action, no method: never a native submit; the inputs have no name (nothing of them could reach a URL) -->
          <form class="card pay" novalidate autocomplete="on" (submit)="onSubmit($event)" [attr.aria-label]="'subscription.cart.card.title' | transloco">
            @if (savedCards().length) {
              <fieldset class="saved">
                <legend>{{ 'subscription.cart.card.saved' | transloco }}</legend>
                @for (c of savedCards(); track c.tokenId) {
                  <label tuiBlock="m" appearance="outline-grayscale" class="saved-row" [class.on]="tokenId() === c.tokenId" [attr.data-testid]="TID.subscription.cart.savedCard(c.tokenId)">
                    <input tuiRadio type="radio" name="cart-saved-card" [checked]="tokenId() === c.tokenId" (change)="select(c.tokenId)" [disabled]="locked()" />
                    <img class="brand-logo" [src]="logoOf(c)" alt="" width="40" height="26" />
                    <span tuiTitle><bdi dir="ltr" class="last4">{{ c.label || '•••• ' + c.lastFour }}</bdi>
                      @if (brandName(c); as bn) { <span tuiSubtitle>{{ bn }}</span> }</span>
                  </label>
                }
                <label tuiBlock="m" appearance="outline-grayscale" class="saved-row" [class.on]="tokenId() === null" [attr.data-testid]="TID.subscription.cart.newCard">
                  <input tuiRadio type="radio" name="cart-saved-card" [checked]="tokenId() === null" (change)="select(null)" [disabled]="locked()" />
                  <span class="new-ico" aria-hidden="true"><tui-icon icon="@tui.plus" /></span>
                  <span tuiTitle>{{ 'subscription.cart.card.newCard' | transloco }}</span>
                </label>
              </fieldset>
            }

            @if (tokenId() === null) {
              <div class="preview" [class.flipped]="cvvFocused()" aria-hidden="true" dir="ltr">
                <div class="flipper">
                  <div class="face front">
                    <div class="top"><span class="chip"></span>
                      @if (brand(); as b) { <img class="p-brand" [src]="logo(b)" alt="" width="56" height="36" /> }
                    </div>
                    <div class="p-number">{{ numberText() || '•••• •••• •••• ••••' }}</div>
                    <div class="p-meta">
                      <div class="p-field grow"><span class="p-label">CARDHOLDER</span><span class="p-value">{{ holder() || '—' }}</span></div>
                      <div class="p-field"><span class="p-label">MM/YY</span><span class="p-value">{{ expiry() || 'MM/YY' }}</span></div>
                    </div>
                  </div>
                  <div class="face back"><div class="stripe"></div><div class="p-cvv"><span class="p-label">CVV</span><span class="p-value">•••</span></div></div>
                </div>
              </div>

              <div class="fields">
                <div class="field full">
                  <tui-textfield iconStart="@tui.credit-card">
                    <label tuiLabel for="cc-number">{{ 'subscription.cart.card.number' | transloco }}</label>
                    <input #numberInput tuiInput id="cc-number" type="text" dir="ltr" inputmode="numeric" autocomplete="cc-number" spellcheck="false" autocapitalize="off"
                           autocorrect="off" [attr.maxlength]="numberMax()" placeholder="0000 0000 0000 0000" [value]="numberText()" [disabled]="locked()"
                           [attr.aria-invalid]="!!errorOf('number')" [attr.aria-describedby]="errorOf('number') ? 'cc-number-error' : null"
                           (input)="onNumber($event)" (blur)="blurred('number')" [attr.data-testid]="TID.subscription.cart.cardNumber" />
                    @if (brand(); as b) { <img class="field-brand" [src]="logo(b)" [alt]="'subscription.cart.brands.' + b | transloco" width="36" height="24" [attr.data-testid]="TID.subscription.cart.cardBrand" [attr.data-brand]="b" /> }
                  </tui-textfield>
                  @if (errorOf('number'); as e) { <p class="error" id="cc-number-error" role="alert" [attr.data-testid]="TID.subscription.cart.cardError('number')"><tui-icon icon="@tui.circle-alert" />{{ e | transloco }}</p> }
                </div>
                <div class="field">
                  <tui-textfield iconStart="@tui.calendar">
                    <label tuiLabel for="cc-exp">{{ 'subscription.cart.card.expiry' | transloco }}</label>
                    <input #expiryInput tuiInput id="cc-exp" type="text" dir="ltr" inputmode="numeric" autocomplete="cc-exp" spellcheck="false" autocapitalize="off" autocorrect="off"
                           maxlength="7" placeholder="MM/YY" [value]="expiry()" [disabled]="locked()"
                           [attr.aria-invalid]="!!errorOf('expiry')" [attr.aria-describedby]="errorOf('expiry') ? 'cc-exp-error' : 'cc-exp-hint'"
                           (input)="onExpiry($event)" (blur)="blurred('expiry')" [attr.data-testid]="TID.subscription.cart.cardExpiry" />
                  </tui-textfield>
                  @if (errorOf('expiry'); as e) { <p class="error" id="cc-exp-error" role="alert" [attr.data-testid]="TID.subscription.cart.cardError('expiry')"><tui-icon icon="@tui.circle-alert" />{{ e | transloco }}</p> }
                  @else { <small class="field-hint" id="cc-exp-hint">{{ 'subscription.cart.card.expiryHint' | transloco }}</small> }
                </div>
                <ng-container [ngTemplateOutlet]="cvvField" />
                <div class="field full">
                  <tui-textfield iconStart="@tui.user">
                    <label tuiLabel for="cc-name">{{ 'subscription.cart.card.holder' | transloco }}</label>
                    <input #holderInput tuiInput id="cc-name" type="text" dir="ltr" lang="en" autocomplete="cc-name" spellcheck="false" autocapitalize="characters" autocorrect="off"
                           maxlength="64" [value]="holder()" [disabled]="locked()" (input)="onHolder($event)" [attr.data-testid]="TID.subscription.cart.cardHolder" />
                  </tui-textfield>
                  <small class="field-hint">{{ 'subscription.cart.card.holderHint' | transloco }}</small>
                </div>
              </div>
              <p class="notice muted save" [attr.data-testid]="TID.subscription.cart.saveNotice"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'subscription.cart.card.saveNotice' | transloco }}</span></p>
            } @else {
              <div class="fields one"><ng-container [ngTemplateOutlet]="cvvField" /></div>
            }

            <ng-template #cvvField>
              <div class="field">
                <tui-textfield iconStart="@tui.shield-ellipsis">
                  <label tuiLabel for="cc-csc">{{ 'subscription.cart.card.cvv' | transloco }}</label>
                  <input #cvvInput tuiInput id="cc-csc" type="text" dir="ltr" inputmode="numeric" autocomplete="cc-csc" spellcheck="false" autocapitalize="off" autocorrect="off"
                         [attr.maxlength]="cvvMax()" placeholder="•••" [value]="cvv()" [disabled]="locked()"
                         [attr.aria-invalid]="!!errorOf('cvv')" [attr.aria-describedby]="errorOf('cvv') ? 'cc-csc-error' : 'cc-csc-hint'"
                         (input)="onCvv($event)" (focus)="cvvFocused.set(true)" (blur)="cvvFocused.set(false); blurred('cvv')" [attr.data-testid]="TID.subscription.cart.cardCvv" />
                </tui-textfield>
                @if (errorOf('cvv'); as e) { <p class="error" id="cc-csc-error" role="alert" [attr.data-testid]="TID.subscription.cart.cardError('cvv')"><tui-icon icon="@tui.circle-alert" />{{ e | transloco }}</p> }
                @else { <small class="field-hint" id="cc-csc-hint">{{ 'subscription.cart.card.cvvHint' | transloco }}</small> }
              </div>
            </ng-template>

            <div class="pay-bar">
              <p class="secure"><tui-icon icon="@tui.shield-check" />{{ 'subscription.cart.card.threeDs' | transloco }}</p>
              <button tuiButton type="submit" appearance="accent" size="l" iconStart="@tui.lock" class="pay-btn" [loading]="s.busy() === 'pay'"
                      [disabled]="!!s.busy() && s.busy() !== 'pay'" [attr.data-testid]="TID.subscription.cart.pay">
                {{ 'subscription.cart.card.pay' | transloco: { amount: (o.amountGross | saasMoney) } }}
              </button>
            </div>
          </form>
        }
      }
    </ecms-cart-frame>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .live { align-items: center; text-align: center; padding-block: var(--ecms-space-6); }
    .live h2 { margin: 0; font: var(--ecms-font-heading); }
    .live p { margin: 0; color: var(--ecms-text-2); max-inline-size: 52ch; line-height: 1.6; }
    .pulse {
      position: relative; display: grid; place-items: center; inline-size: 64px; block-size: 64px; border-radius: 50%;
      background: var(--ecms-info-bg); color: var(--ecms-info); tui-icon { font-size: 28px; }
      &::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid currentColor; opacity: .35; animation: cart-pulse 1.8s ease-out infinite; }
    }
    @keyframes cart-pulse { from { transform: scale(1); opacity: .45; } to { transform: scale(1.45); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .pulse::before { animation: none; } .flipper { transition: none !important; } }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--ecms-space-2); }
    .saved { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; padding: 0; border: 0; min-inline-size: 0; }
    .saved legend { padding: 0; margin-block-end: var(--ecms-space-2); font: var(--ecms-font-subheading); color: var(--ecms-text); }
    .saved-row { align-items: center; gap: var(--ecms-space-3); cursor: pointer; }
    .saved-row.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .brand-logo { inline-size: 40px; block-size: 26px; flex: none; }
    .new-ico { display: grid; place-items: center; inline-size: 40px; block-size: 26px; flex: none; border-radius: 6px; border: 1px dashed var(--ecms-border-strong); color: var(--ecms-text-2); tui-icon { font-size: 16px; } }
    .last4 { align-self: flex-start; font-variant-numeric: tabular-nums; letter-spacing: .04em; font-weight: 600; }
    /* LTR digits inside an RTL Taiga textfield (the app's phone-input rule): under the label, clear of the icon */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; padding-inline-start: var(--t-space-end); padding-inline-end: calc(var(--t-start) + var(--t-padding)); }

    .preview { inline-size: min(100%, 360px); aspect-ratio: 1.586; margin-inline: auto; perspective: 1200px; }
    .flipper { position: relative; inline-size: 100%; block-size: 100%; transform-style: preserve-3d; transition: transform .6s cubic-bezier(.2, .7, .2, 1); }
    .preview.flipped .flipper { transform: rotateY(180deg); }
    .face {
      position: absolute; inset: 0; border-radius: 16px; padding: 18px 20px; color: #fff; backface-visibility: hidden; overflow: hidden;
      display: flex; flex-direction: column; justify-content: space-between;
      background: radial-gradient(120% 120% at 0% 0%, rgb(255 255 255 / 16%), transparent 45%), linear-gradient(135deg, #2b2b2b, #111);
      box-shadow: 0 18px 36px -16px rgb(0 0 0 / 55%), inset 0 0 0 1px rgb(255 255 255 / 12%);
    }
    .back { transform: rotateY(180deg); justify-content: flex-start; gap: 18px; padding-inline: 0; }
    .top { display: flex; align-items: center; justify-content: space-between; }
    .chip { inline-size: 42px; block-size: 32px; border-radius: 7px; background: linear-gradient(135deg, #f6e8b0, #d9b85c 48%, #b8923c); box-shadow: inset 0 0 0 1px rgb(0 0 0 / 15%); }
    .p-brand { inline-size: 56px; block-size: 36px; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 40%)); }
    .p-number { font: 600 clamp(17px, 5vw, 22px) / 1.2 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; letter-spacing: .08em; white-space: nowrap; }
    .p-meta { display: flex; gap: 16px; }
    .p-field { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .p-field.grow { flex: 1; }
    .p-label { font-size: 10px; letter-spacing: .12em; opacity: .7; }
    .p-value { font-size: 14px; font-weight: 600; letter-spacing: .06em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: uppercase; }
    .stripe { block-size: 40px; background: #0a0a0a; margin-block-start: 8px; }
    .p-cvv { align-self: flex-end; margin-inline-end: 20px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }

    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4); align-items: start; }
    .fields.one { grid-template-columns: minmax(0, 18rem); }
    .fields .full { grid-column: 1 / -1; }
    .fields tui-textfield { inline-size: 100%; }
    .field-brand { inline-size: 36px; block-size: 24px; flex: none; align-self: center; margin-inline-start: 8px; }
    .error { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); font-weight: 500; tui-icon { font-size: 14px; flex: none; } }
    .save { margin: 0; }
    .pay-bar { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: var(--ecms-space-3) var(--ecms-space-5);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    .secure { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; flex: 1 1 18rem; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; } }
    .pay-btn { flex: none; }
    @media (max-width: 599.98px) {
      .fields { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--ecms-space-3); }
      .fields.one { grid-template-columns: minmax(0, 1fr); }
      .pay-btn { inline-size: 100%; }
      .actions { flex-direction: column-reverse; align-items: stretch; inline-size: 100%; }
    }
  `,
})
export class CartPayCardPage {
  protected readonly TID = TID;
  protected readonly s = inject(OrderSession);
  protected readonly i18n = inject(I18nService);
  private api = inject(CartApi);
  private doc = inject(DOCUMENT);
  private route = inject(ActivatedRoute);

  /* ---- card data: these signals are the ONLY place it lives (docs/PCI.md §3 row 8) ---- */
  /** digits only */
  private readonly number = signal('');
  readonly expiry = signal('');
  readonly cvv = signal('');
  readonly holder = signal('');
  /* ---- */

  readonly savedCards = signal<SaasSavedCardDto[]>([]);
  /** null = «استخدام بطاقة جديدة» */
  readonly tokenId = signal<number | null>(null);
  readonly cvvFocused = signal(false);
  /** fields left once (their «incomplete» error shows from then on) */
  private readonly touched = signal<Record<CardField, boolean>>({ number: false, expiry: false, cvv: false });
  /** a field the API refused (the fixed code names the field, never its value) */
  private readonly serverError = signal<Partial<Record<CardField, string>>>({});
  /** the refusal shown above the form (a decline, a saved card gone…) */
  readonly formError = signal<string | null>(null);
  /** the saved card a 3DS just saved needs its CVV (needs_cvv) */
  readonly cvvReason = signal(false);
  /** on the way to the bank's 3DS page (the page stays frozen until it unloads) */
  readonly leaving = signal(false);

  private readonly numberInput = viewChild<ElementRef<HTMLInputElement>>('numberInput');
  private readonly expiryInput = viewChild<ElementRef<HTMLInputElement>>('expiryInput');
  private readonly cvvInput = viewChild<ElementRef<HTMLInputElement>>('cvvInput');
  private readonly holderInput = viewChild<ElementRef<HTMLInputElement>>('holderInput');

  readonly numberText = computed(() => formatCardNumber(this.number()));
  readonly brand = computed(() => cardBrand(this.number()));
  protected readonly numberMax = computed(() => formatCardNumber('9'.repeat(maxLengthOf(this.brand()))).length + 4);
  protected readonly cvvMax = computed(() => (this.tokenId() === null && this.brand() !== 'amex' && this.brand() !== null ? 3 : 4));
  protected readonly locked = computed(() => !!this.s.busy() || this.leaving());
  /** a card attempt is live on this order: no new payment, «قيد التحقق» */
  readonly liveCard = computed(() => {
    const o = this.s.order();
    return !!o && orderOutcome(o) === 'pending' && (o.attempt?.method ?? o.method) === 'card';
  });
  protected readonly back = computed(() => checkoutTarget(this.s.ref));

  constructor() {
    const win = this.doc.defaultView;
    // leaving the page (another tab's navigation, the bfcache, closing it): nothing of the card stays in the page
    const onHide = () => this.clearCard();
    win?.addEventListener('pagehide', onHide);
    inject(DestroyRef).onDestroy(() => {
      win?.removeEventListener('pagehide', onHide);
      this.clearCard();
    });
    void this.init();
  }

  async init(): Promise<void> {
    const v = await this.s.open();
    if (!v || this.s.leaveIfSettled(v)) return;
    if (this.liveCard()) {
      this.watchLive();
      return;
    }
    const a = v.order.attempt;
    const wanted = Number(this.route.snapshot.queryParamMap.get('token')) || (a?.needsCvv ? a.tokenId : null) || null;
    await this.loadCards(wanted);
  }

  /** The saved cards (a failure is no saved cards); `wanted` = the one to preselect (needs_cvv). */
  private async loadCards(wanted: number | null = null): Promise<void> {
    let cards: SaasSavedCardDto[] = [];
    if (this.s.view()?.methods.find((m) => m.code === 'card')?.savedCards !== false) {
      try {
        cards = (await this.api.savedCards(this.s.ref)).savedCards ?? [];
      } catch {
        cards = [];
      }
    }
    this.savedCards.set(cards);
    const pick = cards.find((c) => c.tokenId === wanted) ?? null;
    this.cvvReason.set(!!pick);
    this.tokenId.set(pick ? pick.tokenId : (cards[0]?.tokenId ?? null));
  }

  protected select(tokenId: number | null): void {
    this.tokenId.set(tokenId);
    this.cvv.set('');
    this.cvvReason.set(false);
    this.formError.set(null);
    this.serverError.set({});
    this.touched.set({ number: false, expiry: false, cvv: false });
  }

  protected logo = payLogo;
  protected logoOf(c: SaasSavedCardDto): string {
    return payLogo(knownBrand(c.brand) ?? 'card');
  }
  protected brandName(c: SaasSavedCardDto): string | null {
    const b = knownBrand(c.brand);
    return b ? this.i18n.t(`subscription.cart.brands.${b}`) : null;
  }

  /* ------------------------------------------------------------------ input */

  protected onNumber(e: Event): void {
    const el = e.target as HTMLInputElement;
    const caret = el.selectionStart ?? el.value.length;
    const digitsBefore = cardDigits(el.value.slice(0, caret)).length;
    const digits = cardDigits(el.value);
    this.number.set(digits);
    const text = formatCardNumber(digits);
    if (el.value !== text) {
      el.value = text;
      const at = caretAfterFormat(text, digitsBefore);
      el.setSelectionRange(at, at);
    }
    this.fieldEdited('number');
  }

  protected onExpiry(e: Event): void {
    const el = e.target as HTMLInputElement;
    const text = formatExpiry(el.value);
    this.expiry.set(text);
    if (el.value !== text) el.value = text;
    this.fieldEdited('expiry');
  }

  protected onCvv(e: Event): void {
    const el = e.target as HTMLInputElement;
    const digits = cvvDigits(el.value).slice(0, this.cvvMax());
    this.cvv.set(digits);
    if (el.value !== digits) el.value = digits;
    this.fieldEdited('cvv');
  }

  protected onHolder(e: Event): void {
    const el = e.target as HTMLInputElement;
    this.holder.set(holderText(el.value));
  }

  private fieldEdited(f: CardField): void {
    if (this.serverError()[f]) this.serverError.update((m) => ({ ...m, [f]: undefined }));
    this.formError.set(null);
  }

  protected blurred(f: CardField): void {
    this.touched.update((t) => (t[f] ? t : { ...t, [f]: true }));
  }

  private stateOf(f: CardField) {
    switch (f) {
      case 'number': return cardNumberState(this.number());
      case 'expiry': return expiryState(this.expiry());
      case 'cvv': return cvvState(this.cvv(), this.tokenId() === null ? this.brand() : knownBrand(this.savedCards().find((c) => c.tokenId === this.tokenId())?.brand));
    }
  }

  /** The field's inline message (i18n key): the API's refusal of it, else the form's own rule. */
  protected errorOf(f: CardField): string | null {
    return this.serverError()[f] ?? fieldError(f, this.stateOf(f), this.touched()[f]);
  }

  /* ------------------------------------------------------------------ pay */

  protected onSubmit(e: Event): void {
    e.preventDefault();
    void this.pay();
  }

  async pay(): Promise<void> {
    if (this.locked()) return;
    const tokenId = this.tokenId();
    this.touched.set({ number: true, expiry: true, cvv: true });
    this.formError.set(null);
    const req = cardPayRequest({ number: this.number(), expiry: this.expiry(), cvv: this.cvv(), holder: this.holder() }, tokenId);
    if (!req) {
      this.focusFirstError(tokenId === null);
      return;
    }
    // submitted: the values leave the page's signals now, whatever the answer (the fields start clean again)
    this.clearCard();
    this.touched.set({ number: false, expiry: false, cvv: false });
    await this.s.run('pay', async () => {
      try {
        this.handleStep(await this.api.payCard(this.s.ref, req));
      } catch (err) {
        // shown on the page itself (under the field, or above the form): no toast on top of it
        const t = await this.s.failed(err, { inline: true });
        if (t.field && t.field !== 'phone') this.serverError.set({ [t.field]: t.key });
        else if (t.action === 'none') this.formError.set(t.key);
        if (t.action === 'cards') await this.loadCards();
        // another card attempt turned out to be live (payment_in_progress): «قيد التحقق»
        if (t.action === 'reload' && this.liveCard()) this.watchLive();
      }
    });
  }

  private handleStep(step: SaasPayStep): void {
    this.s.setView({ ...this.s.view()!, order: step.order });
    if (step.step === 'redirect_3ds') {
      const url = threeDsUrl(step.redirectUrl, this.doc.location.hostname);
      if (url) {
        this.leaving.set(true);
        this.doc.location.assign(url);
        return;
      }
    }
    // paid, checking, or a 3DS page we will not open: the result page settles it
    void this.s.go(resultTarget(this.s.ref));
  }

  /** «عملية دفع بالبطاقة قيد التحقق»: poll until the attempt settles, then the result page. */
  private watchLive(): void {
    this.s.startPolling({
      settled: (v) => orderOutcome(v.order) !== 'pending',
      onSettled: () => void this.s.go(resultTarget(this.s.ref), true),
    });
  }

  private focusFirstError(newCard: boolean): void {
    const order: [CardField, ElementRef<HTMLInputElement> | undefined][] = newCard
      ? [['number', this.numberInput()], ['expiry', this.expiryInput()], ['cvv', this.cvvInput()]]
      : [['cvv', this.cvvInput()]];
    const bad = order.find(([f]) => this.stateOf(f) !== 'ok');
    bad?.[1]?.nativeElement.focus();
  }

  /** Every card value out of the page: the signals and the inputs themselves (a frozen page may never re-render). */
  clearCard(): void {
    this.number.set('');
    this.expiry.set('');
    this.cvv.set('');
    this.holder.set('');
    for (const ref of [this.numberInput(), this.expiryInput(), this.cvvInput(), this.holderInput()]) {
      if (ref) ref.nativeElement.value = '';
    }
  }
}
