import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiRadio, TuiTitle } from '@taiga-ui/core';
import { TuiBlock, TuiButtonLoading } from '@taiga-ui/kit';
import { TID, parseCardReturn, type SaasCardReturn, type SaasPayStep, type SaasSavedCardDto } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SaasMoneyPipe } from '../billing-money';
import { CartApi } from './cart.api';
import { CartFrame } from './cart-frame';
import { cardReturnText, checkoutTarget, knownBrand, orderOutcome, payLogo, resultTarget, savedCardLabel } from './cart.view';
import { pluginUrl, threeDsUrl } from './fawry-urls';
import { OrderSession } from './order-session';

/**
 * «الدفع بالبطاقة البنكية» (`/subscription/pay/:ref/card`; docs/ODOO-ECMS-API.md §23, the owner's decision of 2026-10-20):
 * **no card input exists in ECMS.** A card is typed only on Fawry's secure plugin page; ECMS pays a saved card by its
 * token.
 *  - the saved cards (brand + «•••• 0002») as a radio list, each with «إزالة» (asks first); «دفع 1,140 ج.م» charges the
 *    chosen one (no CVV; the bank may ask for 3DS: Fawry's page as a top-level navigation, then the result page);
 *  - «إضافة بطاقة جديدة» → POST …/pay/card/add → `location.assign(pluginUrl)` — a TOP-LEVEL navigation to Fawry's plugin
 *    page (checked again here: https on a FAWRY_REDIRECT_HOSTS host, the plugin's path), never a frame, so the CSP is
 *    unchanged;
 *  - back from Fawry (Odoo's card return): `?card=added&token_id=N` preselects the new card with «تمت إضافة البطاقة
 *    •••• 0001. اضغط «دفع» لإتمام الدفع.»; `?card=failed&reason=…` says why; the query is read once and removed
 *    (replaceState);
 *  - the notice «تُكتب بيانات بطاقتك في صفحة فوري الآمنة، ولا تمر على ECMS ولا تُحفظ لدينا؛ تحفظ فوري البطاقة لتدفع بها
 *    لاحقًا.»;
 *  - a live card attempt: «عملية دفع بالبطاقة قيد التحقق» with «تحديث الحالة» and «إلغاء المحاولة والبدء من جديد».
 */
@Component({
  selector: 'ecms-cart-pay-card-page',
  imports: [TranslocoPipe, TuiBlock, TuiButton, TuiButtonLoading, TuiIcon, TuiRadio, TuiTitle, CartFrame, SaasMoneyPipe, ...I18N_PIPES],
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
        } @else if (leaving(); as to) {
          <section class="card live" role="status" aria-live="polite">
            <span class="pulse" aria-hidden="true"><tui-icon [icon]="to === 'plugin' ? '@tui.lock-keyhole' : '@tui.shield-check'" /></span>
            <h2>{{ (to === 'plugin' ? 'subscription.cart.card.toFawry' : 'subscription.cart.card.toBank') | transloco }}</h2>
            <p>{{ (to === 'plugin' ? 'subscription.cart.card.toFawryBody' : 'subscription.cart.card.toBankBody') | transloco }}</p>
          </section>
        } @else {
          @if (returnText(); as rt) {
            <div class="notice" [class.ok]="rt.ok" [class.bad]="!rt.ok" [attr.role]="rt.ok ? 'status' : 'alert'" [attr.data-testid]="TID.subscription.cart.cardReturn(returned()!.kind)">
              <tui-icon [icon]="rt.ok ? '@tui.circle-check' : '@tui.circle-alert'" /><span>{{ rt.key | transloco: { card: rt.card } }}</span>
            </div>
          }
          @if (formError(); as fe) {
            <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ fe | transloco }}</span></div>
          }
          <section class="card pay" [attr.aria-label]="'subscription.cart.card.title' | transloco">
            @if (cardsLoaded()) {
              @if (savedCards().length) {
                <fieldset class="saved">
                  <legend>{{ 'subscription.cart.card.saved' | transloco }}</legend>
                  @for (c of savedCards(); track c.tokenId) {
                    <div class="saved-row">
                      <label tuiBlock="m" appearance="outline-grayscale" class="pick" [class.on]="tokenId() === c.tokenId" [attr.data-testid]="TID.subscription.cart.savedCard(c.tokenId)">
                        <input tuiRadio type="radio" name="cart-saved-card" [checked]="tokenId() === c.tokenId" (change)="select(c.tokenId)" [disabled]="locked()" />
                        <img class="brand-logo" [src]="logoOf(c)" alt="" width="40" height="26" />
                        <span tuiTitle><bdi dir="ltr" class="last4">{{ label(c) }}</bdi>
                          @if (brandName(c); as bn) { <span tuiSubtitle>{{ bn }}</span> }</span>
                      </label>
                      <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.trash-2" class="remove" [disabled]="locked()"
                              [loading]="removing() === c.tokenId" (click)="remove(c)" [attr.aria-label]="'subscription.cart.card.removeAria' | transloco: { card: label(c) }"
                              [attr.data-testid]="TID.subscription.cart.removeCard(c.tokenId)">{{ 'subscription.cart.card.remove' | transloco }}</button>
                    </div>
                  }
                </fieldset>
              } @else {
                <div class="empty" [attr.data-testid]="TID.subscription.cart.noSavedCards">
                  <span class="empty-ico" aria-hidden="true"><tui-icon icon="@tui.credit-card" /></span>
                  <div><p class="empty-title">{{ 'subscription.cart.card.noSaved' | transloco }}</p><p class="empty-hint">{{ 'subscription.cart.card.noSavedHint' | transloco }}</p></div>
                </div>
              }
              <button tuiButton type="button" [appearance]="savedCards().length ? 'secondary' : 'accent'" iconStart="@tui.plus" class="add" [loading]="s.busy() === 'add'"
                      [disabled]="!!s.busy() && s.busy() !== 'add'" (click)="addCard()" [attr.data-testid]="TID.subscription.cart.addCard">{{ 'subscription.cart.card.addCard' | transloco }}</button>
            } @else {
              <div class="loading" aria-hidden="true"><span class="bar"></span><span class="bar short"></span></div>
            }
            <p class="notice muted save" [attr.data-testid]="TID.subscription.cart.saveNotice"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'subscription.cart.card.saveNotice' | transloco }}</span></p>
            @if (savedCards().length) {
              <div class="pay-bar">
                <p class="secure"><tui-icon icon="@tui.shield-check" />{{ 'subscription.cart.card.threeDs' | transloco }}</p>
                <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.lock" class="pay-btn" [loading]="s.busy() === 'pay'"
                        [disabled]="tokenId() === null || (!!s.busy() && s.busy() !== 'pay')" (click)="pay()" [attr.data-testid]="TID.subscription.cart.pay">
                  {{ 'subscription.cart.card.pay' | transloco: { amount: (o.amountGross | saasMoney) } }}
                </button>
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
    .live { align-items: center; text-align: center; padding-block: var(--ecms-space-6); }
    .live h2 { margin: 0; font: var(--ecms-font-heading); }
    .live p { margin: 0; color: var(--ecms-text-2); max-inline-size: 52ch; line-height: 1.6; }
    .pulse {
      position: relative; display: grid; place-items: center; inline-size: 64px; block-size: 64px; border-radius: 50%;
      background: var(--ecms-info-bg); color: var(--ecms-info); tui-icon { font-size: 28px; }
      &::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid currentColor; opacity: .35; animation: cart-pulse 1.8s ease-out infinite; }
    }
    @keyframes cart-pulse { from { transform: scale(1); opacity: .45; } to { transform: scale(1.45); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .pulse::before { animation: none; } }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--ecms-space-2); }
    .saved { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; padding: 0; border: 0; min-inline-size: 0; }
    .saved legend { padding: 0; margin-block-end: var(--ecms-space-2); font: var(--ecms-font-subheading); color: var(--ecms-text); }
    .saved-row { display: flex; align-items: center; gap: var(--ecms-space-2); min-inline-size: 0; }
    .pick { flex: 1 1 auto; min-inline-size: 0; align-items: center; gap: var(--ecms-space-3); cursor: pointer; }
    .pick.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .remove { flex: none; }
    .brand-logo { inline-size: 40px; block-size: 26px; flex: none; }
    .last4 { align-self: flex-start; font-variant-numeric: tabular-nums; letter-spacing: .04em; font-weight: 600; }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      border: 1px dashed var(--ecms-border-strong); }
    .empty-ico { display: grid; place-items: center; inline-size: 44px; block-size: 44px; flex: none; border-radius: 50%; background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 20px; } }
    .empty-title { margin: 0; font-weight: 600; color: var(--ecms-text); }
    .empty-hint { margin: 2px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; }
    .add { align-self: flex-start; }
    .loading { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .bar { block-size: 56px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .bar.short { block-size: 36px; inline-size: 12rem; }
    .save { margin: 0; }
    .pay-bar { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: var(--ecms-space-3) var(--ecms-space-5);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    .secure { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; flex: 1 1 18rem; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; } }
    .pay-btn { flex: none; }
    @media (max-width: 599.98px) {
      .pay-btn, .add { inline-size: 100%; }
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
  private location = inject(Location);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);

  readonly savedCards = signal<SaasSavedCardDto[]>([]);
  readonly cardsLoaded = signal(false);
  /** the saved card «دفع» charges (null = none chosen / none saved) */
  readonly tokenId = signal<number | null>(null);
  /** Fawry's plugin sent the owner back (read once from the query, which is then removed) */
  readonly returned = signal<SaasCardReturn | null>(null);
  /** the refusal shown above the list (a decline, a saved card gone…) */
  readonly formError = signal<string | null>(null);
  /** on the way to Fawry's plugin page or to the bank's 3DS page (the page stays frozen until it unloads) */
  readonly leaving = signal<'plugin' | 'bank' | null>(null);
  /** the saved card being removed */
  readonly removing = signal<number | null>(null);
  /** the return query of the first load (the query itself is removed at once) */
  private readonly firstReturn: SaasCardReturn | null;

  protected readonly locked = computed(() => !!this.s.busy() || !!this.leaving());
  /** a card attempt is live on this order: no new payment, «قيد التحقق» */
  readonly liveCard = computed(() => {
    const o = this.s.order();
    return !!o && orderOutcome(o) === 'pending' && (o.attempt?.method ?? o.method) === 'card';
  });
  protected readonly back = computed(() => checkoutTarget(this.s.ref));
  protected readonly returnText = computed(() => {
    const r = this.returned();
    return r ? cardReturnText(r, this.savedCards()) : null;
  });

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    this.firstReturn = parseCardReturn((k) => q.get(k));
    // the return query is read once: it must not stay in the address bar, the history or a reload
    if (q.keys.length) this.location.replaceState(this.location.path().split('?')[0] ?? '');
    void this.init();
  }

  async init(): Promise<void> {
    const v = await this.s.open();
    if (!v || this.s.leaveIfSettled(v)) return;
    if (this.liveCard()) {
      this.watchLive();
      return;
    }
    const r = this.firstReturn;
    await this.loadCards(r?.kind === 'added' ? r.tokenId : null);
    if (r && !this.returned()) this.returned.set(r);
  }

  /** The saved cards (a failure is no saved cards); `wanted` = the one to preselect (the card Fawry just added). */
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
    this.cardsLoaded.set(true);
    const keep = this.tokenId();
    const pick = cards.find((c) => c.tokenId === wanted) ?? cards.find((c) => c.tokenId === keep) ?? cards[0] ?? null;
    this.tokenId.set(pick ? pick.tokenId : null);
  }

  protected select(tokenId: number): void {
    this.tokenId.set(tokenId);
    this.formError.set(null);
  }

  protected label = savedCardLabel;
  protected logoOf(c: SaasSavedCardDto): string {
    return payLogo(knownBrand(c.brand) ?? 'card');
  }
  protected brandName(c: SaasSavedCardDto): string | null {
    const b = knownBrand(c.brand);
    return b ? this.i18n.t(`subscription.cart.brands.${b}`) : null;
  }

  /* ------------------------------------------------------------------ «إضافة بطاقة جديدة» */

  /** Fawry's plugin page for this order, as a top-level navigation (checked again before it is opened). */
  async addCard(): Promise<void> {
    if (this.locked()) return;
    this.formError.set(null);
    this.returned.set(null);
    await this.s.run('add', async () => {
      try {
        const r = await this.api.addCard(this.s.ref);
        const url = pluginUrl(r.pluginUrl, this.doc.location.hostname);
        if (!url) {
          this.formError.set('subscription.cart.card.pluginRefused');
          return;
        }
        this.leaving.set('plugin');
        this.doc.location.assign(url);
      } catch (err) {
        const t = await this.s.failed(err, { inline: true });
        if (t.action === 'none') this.formError.set(t.key);
        // another attempt turned out to be live (payment_in_progress): «قيد التحقق»
        if (t.action === 'reload' && this.liveCard()) this.watchLive();
      }
    });
  }

  /* ------------------------------------------------------------------ «إزالة» */

  async remove(c: SaasSavedCardDto): Promise<void> {
    if (this.locked()) return;
    const card = savedCardLabel(c);
    const ok = await this.confirm.ask({
      title: this.i18n.t('subscription.cart.card.removeTitle'),
      message: this.i18n.t('subscription.cart.card.removeMessage', { card }),
      confirmText: this.i18n.t('subscription.cart.card.remove'),
      cancelText: this.i18n.t('subscription.cart.card.removeKeep'),
      icon: 'trash-2',
      danger: true,
      confirmTestId: TID.subscription.cart.removeCardConfirm,
    });
    if (!ok) return;
    this.removing.set(c.tokenId);
    await this.s.run('remove', async () => {
      try {
        await this.api.deleteSavedCard(c.tokenId);
        this.toast.success(this.i18n.t('subscription.cart.card.removed'));
        if (this.returned()?.kind === 'added') this.returned.set(null);
      } catch (err) {
        await this.s.failed(err);
      } finally {
        this.removing.set(null);
      }
      await this.loadCards();
    });
  }

  /* ------------------------------------------------------------------ «دفع» */

  async pay(): Promise<void> {
    const tokenId = this.tokenId();
    if (this.locked() || tokenId === null) return;
    this.formError.set(null);
    this.returned.set(null);
    await this.s.run('pay', async () => {
      try {
        this.handleStep(await this.api.payCard(this.s.ref, { tokenId }));
      } catch (err) {
        // shown on the page itself (above the list): no toast on top of it
        const t = await this.s.failed(err, { inline: true });
        if (t.action === 'none') this.formError.set(t.key);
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
        this.leaving.set('bank');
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
}
