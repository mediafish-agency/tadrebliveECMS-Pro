import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type InvOrderSummary, type PosBookItem, type SelectionOption } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import type { BooksState } from '@ecms/client/pos/books.state';
import { parseNumberText } from '../../shared/forms/number-text';

const SEARCH_DEBOUNCE_MS = 250;

/**
 * The «الكتب» tab of the reception screen and «بيع سريع» (inventory.ts; the logic is BooksState): on the inline-start
 * side what can go in the basket — the free copies the student is due (chips), the items of their groups, the ready
 * pre-orders («تسليم») and the catalog search (a scan anywhere on the page adds the item too, and «مسح بالكاميرا» beside the
 * search reads it with the device's camera); on the inline-end side the
 * basket, the total, the method and «تسليم وطباعة» / «تحصيل وطباعة» (never Enter). A walk-in basket («بيع سريع») takes an
 * optional name and phone instead and has no free copies.
 */
@Component({
  selector: 'ecms-pos-books',
  imports: [TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  template: `
    <div class="books" *transloco="let t; read: 'pos.books'" [attr.data-testid]="state().walkIn ? TID.pos.books.quickDialog : TID.pos.books.panel">
      @let s = state();
      <section class="pick">
        @if (s.walkIn) {
          <div class="buyer">
            <tui-textfield class="grow">
              <label tuiLabel>{{ t('buyerName') }}</label>
              <input tuiInput autocomplete="off" [value]="s.buyerName()" [attr.data-testid]="TID.pos.books.walkInName"
                     (input)="s.setBuyer($any($event.target).value, s.buyerPhone())" (keydown.enter)="noEnter($event)" />
            </tui-textfield>
            <tui-textfield class="grow">
              <label tuiLabel>{{ t('buyerPhone') }}</label>
              <input tuiInput dir="ltr" inputmode="tel" autocomplete="off" [value]="s.buyerPhone()" [attr.data-testid]="TID.pos.books.walkInPhone"
                     (input)="s.setBuyer(s.buyerName(), $any($event.target).value)" (keydown.enter)="noEnter($event)" />
            </tui-textfield>
          </div>
          <p class="muted">{{ t('walkInHint') }}</p>
        } @else {
          @if (s.loading() && !s.card()) { <tui-loader size="m" /> }
          @if (s.freeLeft().length) {
            <h4>{{ t('free') }}</h4>
            <div class="chips" [attr.data-testid]="TID.pos.books.freeList">
              @for (f of s.freeLeft(); track f.itemId) {
                <button tuiButton type="button" size="l" appearance="secondary" class="chip free" iconStart="@tui.gift"
                        [disabled]="s.pending()" [attr.data-testid]="TID.pos.books.free(f.itemId)" (click)="s.addFree(f)">
                  <span class="chip-text"><bdi class="trunc">{{ f.name }}</bdi>@if (f.groupName) { <small><bdi>{{ f.groupName }}</bdi></small> }</span>
                </button>
              }
            </div>
          }
          @if (s.readyOrders().length || s.waitingOrders().length) {
            <h4>{{ t('orders') }}</h4>
            <div class="orders" [attr.data-testid]="TID.pos.books.orders">
              @for (o of s.readyOrders(); track o.id) {
                <div class="order">
                  <div class="order-text">
                    <bdi dir="ltr" class="strong">{{ o.orderNo }}</bdi>
                    <span class="sub">{{ linesText(o) }}</span>
                  </div>
                  <span class="amt">{{ o.total | money }}</span>
                  <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.package-check"
                          [loading]="s.delivering() === o.id" [disabled]="s.delivering() !== null"
                          [attr.data-testid]="TID.pos.books.deliver(o.id)" (click)="s.deliver(o)">{{ t('deliver') }}</button>
                </div>
              }
              @for (o of s.waitingOrders(); track o.id) {
                <div class="order waiting">
                  <div class="order-text">
                    <bdi dir="ltr" class="strong">{{ o.orderNo }}</bdi>
                    <span class="sub">{{ linesText(o) }}</span>
                  </div>
                  <span class="tag">{{ t('awaiting') }}</span>
                </div>
              }
            </div>
          }
          @if (s.card()?.items?.length) {
            <h4>{{ t('items') }}</h4>
            <div class="list" [attr.data-testid]="TID.pos.books.items">
              @for (i of s.card()!.items; track i.id) {
                <button type="button" class="row" [disabled]="s.pending()" [attr.data-testid]="TID.pos.books.item(i.id)" (click)="s.addItem(i)">
                  <span class="row-text"><bdi class="trunc">{{ i.name }}</bdi>@if (i.link) { <small><bdi>{{ i.link }}</bdi></small> }</span>
                  <span class="avail" [class.bad]="i.available <= 0">{{ t('available', { n: (i.available | num) }) }}</span>
                  <span class="amt">{{ i.freeForEnrolled && due(i) ? t('freeTag') : (i.price | money) }}</span>
                </button>
              }
            </div>
          } @else if (s.card() && !s.freeLeft().length && !s.readyOrders().length) {
            <p class="muted">{{ t('noItems') }}</p>
          }
        }

        <div class="search-row">
          <tui-textfield class="search" iconStart="@tui.search">
            <label tuiLabel>{{ t('search') }}</label>
            <input tuiInput autocomplete="off" [value]="s.query()" [placeholder]="t('searchHint')" [attr.data-testid]="TID.pos.books.search"
                   (input)="onSearch($any($event.target).value)" (keydown.enter)="noEnter($event)" />
          </tui-textfield>
          @if (camera()) {
            <button tuiIconButton type="button" size="l" appearance="secondary" iconStart="@tui.scan-barcode" [tuiHint]="i18n.t('pos.camera.open')"
                    [attr.data-testid]="TID.pos.books.camera" (click)="cameraScan.emit()">{{ i18n.t('pos.camera.open') }}</button>
          }
        </div>
        @if (s.searching()) { <tui-loader size="s" /> }
        @if (s.results(); as list) {
          <div class="list" [attr.data-testid]="TID.pos.books.results">
            @for (i of list; track i.id) {
              <button type="button" class="row" [disabled]="s.pending()" [attr.data-testid]="TID.pos.books.searchResult(i.id)" (click)="s.addItem(i)">
                <span class="row-text"><bdi class="trunc">{{ i.name }}</bdi><small><bdi dir="ltr">{{ i.barcode }}</bdi></small></span>
                <span class="avail" [class.bad]="i.available <= 0">{{ t('available', { n: (i.available | num) }) }}</span>
                <span class="amt">{{ i.price | money }}</span>
              </button>
            } @empty {
              <p class="muted">{{ t('noResults') }}</p>
            }
          </div>
        }
      </section>

      <section class="basket" [attr.data-testid]="TID.pos.books.basket" [attr.aria-label]="t('basket')">
        <div class="basket-head">
          <h4>{{ t('basket') }}</h4>
          @if (s.lines().length && !s.done()) {
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.x" [disabled]="s.pending()"
                    [attr.data-testid]="TID.pos.books.clear" (click)="s.clear()">{{ t('clear') }}</button>
          }
        </div>
        @for (l of s.lines(); track l.itemId + (l.free ? 'f' : 'p')) {
          <div class="line" [attr.data-testid]="TID.pos.books.line(l.itemId, l.free)">
            <div class="line-text">
              <bdi class="trunc strong">{{ l.name }}</bdi>
              @if (l.free) { <span class="tag ok">{{ t('freeTag') }}</span> } @else { <small>{{ l.price | money }}</small> }
              @if (!l.allowNegative && l.qty > l.available) { <small class="bad">{{ t('short', { n: (l.available | num) }) }}</small> }
            </div>
            @if (l.free) {
              <span class="qty-fixed num">{{ 1 | num }}</span>
            } @else {
              <span class="qty">
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.minus" [disabled]="s.pending() || !!s.done()"
                        (click)="s.setQty(l.itemId, false, l.qty - 1)">−</button>
                <input type="text" inputmode="numeric" autocomplete="off" maxlength="3" [value]="l.qty" [attr.aria-label]="t('qty')"
                       [disabled]="s.pending() || !!s.done()" [attr.data-testid]="TID.pos.books.qty(l.itemId)"
                       (change)="setQty(l.itemId, $any($event.target).value)" (keydown.enter)="noEnter($event); setQty(l.itemId, $any($event.target).value)" />
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.plus" [disabled]="s.pending() || !!s.done()"
                        (click)="s.setQty(l.itemId, false, l.qty + 1)">+</button>
              </span>
            }
            <span class="amt">{{ l.free ? '' : (l.qty * l.price | money) }}</span>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="s.pending() || !!s.done()"
                    [attr.data-testid]="TID.pos.books.remove(l.itemId, l.free)" (click)="s.remove(l.itemId, l.free)">{{ t('remove') }}</button>
          </div>
        } @empty {
          <p class="muted empty">{{ t(s.walkIn ? 'emptyWalkIn' : 'empty') }}</p>
        }

        <div class="total" [attr.data-testid]="TID.pos.books.total" role="status">
          <span>{{ t('total') }}</span>
          <strong class="num">{{ s.total() | money }}</strong>
        </div>

        @if (s.total() > 0) {
          <div class="methods" role="radiogroup" [attr.aria-label]="t('method')">
            @for (m of methods(); track m.value) {
              <button tuiButton type="button" size="l" role="radio" class="method"
                      [appearance]="s.method() === m.value ? 'primary' : 'secondary'" [attr.aria-checked]="s.method() === m.value"
                      [attr.data-testid]="TID.pos.books.method(m.value)" (click)="s.setMethod(m.value)">{{ i18n.l(m.label) }}</button>
            }
          </div>
          @if (s.method() !== 'cash') {
            <tui-textfield>
              <label tuiLabel>{{ t('reference') }}</label>
              <input tuiInput dir="ltr" autocomplete="off" [value]="s.reference()" [attr.data-testid]="TID.pos.books.reference"
                     (input)="s.setReference($any($event.target).value)" (keydown.enter)="noEnter($event)" />
            </tui-textfield>
          }
        }

        @if (s.done(); as d) {
          <div class="notice ok" [attr.data-testid]="TID.pos.books.done">
            <tui-icon icon="@tui.circle-check" />
            <div class="done-text">
              <strong>{{ d.total > 0 ? t('doneSold') : t('doneHanded') }}@if (d.total > 0) { · {{ d.total | money }} }</strong>
              <span>{{ t('no') }}: <bdi dir="ltr" class="num">{{ d.receiptNo ?? d.saleNo ?? d.orderNo }}</bdi></span>
              <small>{{ t('next') }}</small>
            </div>
            <button tuiButton type="button" size="l" appearance="secondary" iconStart="@tui.printer" [attr.data-testid]="TID.pos.books.reprint"
                    (click)="s.reprint()">{{ t('reprint') }}</button>
          </div>
        }

        <button tuiButton type="button" size="l" appearance="accent" class="checkout" iconStart="@tui.printer"
                [disabled]="!s.canCheckout()" [loading]="s.pending()" [attr.data-testid]="TID.pos.books.checkout"
                (keydown.enter)="noEnter($event)" (click)="s.checkout()">{{ checkoutLabel() }}</button>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .books { display: grid; grid-template-columns: minmax(280px, 1fr) minmax(300px, 1fr); gap: var(--ecms-space-5); align-items: start; }
    .pick, .basket { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    h4 { margin: 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .muted { margin: 0; color: var(--ecms-text-2); }
    .strong { font-weight: 600; }
    .bad { color: var(--ecms-bad); }
    .trunc { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .search-row { display: flex; align-items: center; gap: var(--ecms-space-2); .search { flex: 1 1 auto; min-inline-size: 0; } }
    .buyer { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); .grow { flex: 1 1 200px; } }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .chip { min-block-size: 56px; max-inline-size: 100%; }
    .chip-text { display: flex; flex-direction: column; align-items: flex-start; min-inline-size: 0; line-height: 1.25;
      small { font: var(--ecms-font-caption); color: var(--ecms-text-2); } }
    .orders, .list { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .order {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border);
      &.waiting { opacity: 0.75; }
    }
    .order-text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; .sub { color: var(--ecms-text-2); font: var(--ecms-font-caption); } }
    .row {
      display: flex; align-items: center; gap: var(--ecms-space-3); min-block-size: 56px; padding: var(--ecms-space-2) var(--ecms-space-3);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: var(--ecms-text);
      font: inherit; text-align: start; cursor: pointer;
      &:hover:not(:disabled) { background: var(--ecms-surface-2); }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
      &:disabled { cursor: default; opacity: 0.6; }
    }
    .row-text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; small { color: var(--ecms-text-3); font: var(--ecms-font-caption); } }
    .avail { flex: none; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .amt { flex: none; font-weight: 600; font-variant-numeric: tabular-nums; min-inline-size: 5ch; text-align: end; }
    .tag { padding: 2px 8px; border-radius: var(--ecms-radius-pill); font: var(--ecms-font-caption); background: var(--ecms-info-bg); color: var(--ecms-info);
      &.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); } }
    .basket { padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .basket-head { display: flex; align-items: center; justify-content: space-between; }
    .line { display: flex; align-items: center; gap: var(--ecms-space-2); padding-block: var(--ecms-space-2); border-block-end: 1px solid var(--ecms-border); }
    .line-text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; small { font: var(--ecms-font-caption); color: var(--ecms-text-2); } }
    .qty { display: inline-flex; align-items: center; gap: 2px; flex: none;
      input { inline-size: 3.5ch; block-size: 40px; border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-s); text-align: center;
        font: 600 18px / 1 var(--ecms-font); background: var(--ecms-surface); color: var(--ecms-text); } }
    .qty-fixed { flex: none; inline-size: 3.5ch; text-align: center; font-weight: 600; }
    .empty { padding-block: var(--ecms-space-3); }
    .total { display: flex; align-items: baseline; justify-content: space-between; padding-block: var(--ecms-space-2);
      strong { font: 600 30px / 1.2 var(--ecms-font); } }
    .methods { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .method { inline-size: 100%; }
    .notice { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); &.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); tui-icon { font-size: 28px; } } }
    .done-text { flex: 1 1 180px; display: flex; flex-direction: column; gap: 2px; small { color: var(--ecms-text-2); } }
    .checkout { inline-size: 100%; min-block-size: 64px; font-size: 18px; }
    @media (max-width: 1100px) { .books { grid-template-columns: minmax(0, 1fr); } }
    /* a phone or a narrow tablet: a long book name wraps instead of being cut (a result: the name, then what is left and
       the price; a basket line: the name, then the quantity, the amount and «إزالة»), touch targets of 44px, a method
       that does not fit half the basket on two lines */
    @media (max-width: 860px) {
      .row, .line { flex-wrap: wrap; row-gap: var(--ecms-space-1); }
      .row-text, .line-text { flex-basis: 100%; }
      .row .trunc, .line .trunc { white-space: normal; overflow-wrap: anywhere; }
      .row .amt { margin-inline-start: auto; }
      .line .amt { flex: 1 1 auto; }
      .qty input { block-size: var(--tui-height-m); min-inline-size: var(--tui-height-m); }
      .line [tuiIconButton], .basket-head [tuiButton] { --t-size: var(--tui-height-m); }
      .method { white-space: normal; block-size: auto; min-block-size: var(--t-size); line-height: 1.2; text-align: center; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PosBooks {
  protected readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  readonly state = input.required<BooksState>();
  /** the staff methods the center enabled */
  readonly methods = input.required<readonly SelectionOption[]>();
  /** this desk prints after a sale (the button says «… وطباعة») */
  readonly autoPrint = input(true);
  /** «مسح بالكاميرا» beside the search (the page opens the scanner; the read goes where a scanner's would) */
  readonly camera = input(false);
  readonly cameraScan = output<void>();

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
    });
  }

  protected readonly checkoutLabel = computed(() => {
    const paid = this.state().total() > 0;
    const key = paid ? (this.autoPrint() ? 'checkoutPaid' : 'checkoutPaidNoPrint') : (this.autoPrint() ? 'checkoutFree' : 'checkoutFreeNoPrint');
    return this.i18n.t(`pos.books.${key}`);
  });

  /** an item the student is still due free */
  protected due(i: PosBookItem): boolean {
    return this.state().freeLeft().some((f) => f.itemId === i.id);
  }

  protected linesText(o: InvOrderSummary): string {
    return o.lines.map((l) => `${l.name} × ${l.qty}`).join(this.i18n.lang() === 'ar' ? '، ' : ', ');
  }

  protected onSearch(text: string) {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.state().query.set(text);
    this.searchTimer = setTimeout(() => this.state().search(text), SEARCH_DEBOUNCE_MS);
  }

  protected setQty(itemId: number, text: string) {
    const v = parseNumberText(text, true).value;
    if (v !== null) this.state().setQty(itemId, false, v);
  }

  /** Enter never confirms a sale: only a tap (or Space on a focused button) does. */
  protected noEnter(e: Event) {
    e.preventDefault();
  }
}
