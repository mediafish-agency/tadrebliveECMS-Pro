import { computed, signal } from '@angular/core';
import { firstValueFrom, tap, type Observable } from 'rxjs';
import {
  INV_LIMITS, normalizeBarcode, round2,
  type CheckoutLine, type CheckoutRequest, type CheckoutResponse, type DeliverRequest, type InvOrderSummary, type PosBookItem, type PosBooksCard,
  type PosFreeCopy,
} from '@ecms/shared';
import { apiErrorCode } from '../attendance/attendance-sheet.state';
import { CollectSubmission } from '../payments/collect-submission';
import type { BeepKind } from './beep';

/** The endpoints the «الكتب» tab and «بيع سريع» use (InventoryApi in the app, a fake in tests). */
export interface BooksStateApi {
  posStudent(studentId: number): Observable<PosBooksCard>;
  catalog(q: { q?: string; barcode?: string }): Observable<PosBookItem[]>;
  checkout(body: CheckoutRequest, idempotencyKey: string): Observable<CheckoutResponse>;
  deliver(orderId: number, body: DeliverRequest, idempotencyKey: string): Observable<CheckoutResponse>;
}

export interface BooksStateDeps {
  api: BooksStateApi;
  /** a fresh idempotency key (newIdempotencyKey) */
  newKey: () => string;
  /** the user may take money (canSellPaidBooks: book:sell + payment:collect, never teacher-limited); else free copies only */
  canCollect: () => boolean;
  /** print what a sale or a delivery recorded (the receipt, the hand-over slip, the walk-in sale); `reprint` = asked by hand */
  print?: (r: CheckoutResponse, reprint: boolean) => void;
  /** money changed hands for the student on screen (the page reloads the POS card: dues, last receipt) */
  onSold?: (r: CheckoutResponse) => void;
  beep?: (kind: BeepKind) => void;
}

/** One line of the basket: a paid line (qty, price) or a free copy (qty 1, no price). */
export interface BasketLine {
  itemId: number;
  name: string;
  /** the price the screen shows (refreshed after 409 inv_price_changed) */
  price: number;
  qty: number;
  free: boolean;
  /** on hand − reserved when it was added (a hint: the server decides) */
  available: number;
  allowNegative: boolean;
}

export type BooksMessageKind = 'ok' | 'warn' | 'bad';
/** The line above the basket: a `pos.books.msg.<key>` text with its params, or an API error (Toast.message). */
export interface BooksMessage {
  kind: BooksMessageKind;
  key?: string;
  params?: Record<string, string | number>;
  error?: unknown;
}

const lineKey = (itemId: number, free: boolean) => `${itemId}:${free ? 'f' : 'p'}`;

/**
 * The «الكتب» tab of the reception screen and «بيع سريع» (inventory.ts), free of Angular DI (unit-tested in
 * books.state.spec.ts, like PosState):
 *  - the student on screen: their books card (free copies to hand over, their groups' items, ready pre-orders), then a
 *    basket of paid lines and free copies — a scanned or searched item becomes a free copy when the student is due one
 *    (PosBooksCard.free), else a paid line; paid lines need the right to take money (canCollect), else a hint;
 *  - «بيع سريع»: a walk-in basket (no student, no free copies; an optional name and phone);
 *  - «تسليم وطباعة» / «تحصيل وطباعة»: ONE POST per basket with an Idempotency-Key that survives a failure (a retry can
 *    never charge twice) and is renewed for the next basket (CollectSubmission); 409 inv_price_changed refreshes the
 *    prices and asks again; the result prints (the receipt or the slip) and the card is fetched again;
 *  - «تسليم» of a ready pre-order: its own key, kept until it is answered.
 */
export class BooksState {
  /** the student whose books are on screen (null: none, or a walk-in) */
  readonly studentId = signal<number | null>(null);
  readonly card = signal<PosBooksCard | null>(null);
  readonly loading = signal(false);
  /** «بيع سريع»: a walk-in buyer, no student */
  readonly walkIn: boolean;
  readonly buyerName = signal('');
  readonly buyerPhone = signal('');

  readonly lines = signal<readonly BasketLine[]>([]);
  readonly method = signal('cash');
  readonly reference = signal('');
  readonly message = signal<BooksMessage | null>(null);

  /** the catalog search */
  readonly query = signal('');
  readonly results = signal<readonly PosBookItem[] | null>(null);
  readonly searching = signal(false);

  /** the order whose «تسليم» is in flight */
  readonly delivering = signal<number | null>(null);

  private readonly submission: CollectSubmission<CheckoutResponse>;
  private readonly deliverKeys = new Map<number, string>();
  private seq = 0;
  private searchSeq = 0;
  private disposed = false;

  constructor(private readonly deps: BooksStateDeps, opts: { walkIn?: boolean } = {}) {
    this.walkIn = !!opts.walkIn;
    this.submission = new CollectSubmission<CheckoutResponse>(() => deps.newKey());
  }

  /** a basket is being sent */
  readonly pending = computed(() => this.submission.pending());
  /** the sale on screen (shown with «إعادة الطباعة» until the basket changes) */
  readonly done = computed(() => this.submission.result());
  /** the basket's idempotency key (kept after a failure, renewed for the next basket) */
  get idempotencyKey(): string {
    return this.submission.idempotencyKey;
  }

  /** what is paid: Σ qty × price of the paid lines */
  readonly total = computed(() => round2(this.lines().reduce((s, l) => s + (l.free ? 0 : l.qty * l.price), 0)));
  readonly hasPaid = computed(() => this.lines().some((l) => !l.free));
  readonly freeCount = computed(() => this.lines().filter((l) => l.free).length);
  /** free copies the student may still take (not in the basket yet) */
  readonly freeLeft = computed<readonly PosFreeCopy[]>(() => {
    const inBasket = new Set(this.lines().filter((l) => l.free).map((l) => l.itemId));
    return (this.card()?.free ?? []).filter((f) => !inBasket.has(f.itemId));
  });
  /** ready pre-orders of the student («تسليم») */
  readonly readyOrders = computed<readonly InvOrderSummary[]>(() => (this.card()?.orders ?? []).filter((o) => o.status === 'ready'));
  /** pre-orders still waiting for stock */
  readonly waitingOrders = computed<readonly InvOrderSummary[]>(() => (this.card()?.orders ?? []).filter((o) => o.status === 'awaiting_stock'));

  /** «تسليم وطباعة» / «تحصيل وطباعة» can be pressed */
  readonly canCheckout = computed(() => !!this.lines().length && !this.pending() && !this.done() && (!!this.studentId() || this.walkIn)
    && (!this.hasPaid() || this.deps.canCollect()));

  /* ------------------------------------------------------------------ the student */

  /** The student on screen (null: none): a new student starts an empty basket; the same one reloads the card. */
  openStudent(studentId: number | null): void {
    if (this.walkIn || this.disposed) return;
    if (studentId !== this.studentId()) {
      if (this.pending()) return;
      this.studentId.set(studentId);
      this.card.set(null);
      this.resetBasket();
      this.message.set(null);
    }
    if (studentId) void this.reload();
  }

  /** The books card again (after a sale, a delivery, or on demand). */
  async reload(): Promise<void> {
    const id = this.studentId();
    if (!id || this.disposed) return;
    const seq = ++this.seq;
    this.loading.set(true);
    try {
      const card = await firstValueFrom(this.deps.api.posStudent(id));
      if (seq === this.seq && this.studentId() === id) this.card.set(card);
    } catch (e) {
      if (seq === this.seq) this.message.set({ kind: 'bad', error: e });
    } finally {
      if (seq === this.seq) this.loading.set(false);
    }
  }

  /* ------------------------------------------------------------------ the basket */

  /**
   * An item from the catalog, the student's items or a scan: a free copy when the student is due one of it (and none is
   * in the basket yet), else one more paid copy. Returns false when refused (a paid line without the right to take
   * money, a walk-in basket's free copy).
   */
  addItem(item: PosBookItem, opts: { free?: boolean } = {}): boolean {
    if (this.pending()) return false;
    // after a sale the next item starts the next basket
    this.startNew();
    const due = !this.walkIn && (this.card()?.free ?? []).some((f) => f.itemId === item.id);
    const freeInBasket = this.lines().some((l) => l.free && l.itemId === item.id);
    const free = opts.free ?? (due && !freeInBasket);
    if (free) {
      if (this.walkIn || !due) {
        this.message.set({ kind: 'warn', key: 'freeNotDue', params: { name: item.name } });
        this.beep('warn');
        return false;
      }
      if (freeInBasket) return true;
      this.edit((ls) => [...ls, { itemId: item.id, name: item.name, price: 0, qty: 1, free: true, available: item.available, allowNegative: item.allowNegative }]);
      this.message.set({ kind: 'ok', key: 'freeAdded', params: { name: item.name } });
      this.beep('success');
      return true;
    }
    if (!this.deps.canCollect()) {
      this.message.set({ kind: 'warn', key: 'freeOnly' });
      this.beep('warn');
      return false;
    }
    const existing = this.lines().find((l) => !l.free && l.itemId === item.id);
    if (existing) {
      this.setQty(item.id, false, existing.qty + 1);
    } else {
      this.edit((ls) => [...ls, { itemId: item.id, name: item.name, price: item.price, qty: 1, free: false, available: item.available, allowNegative: item.allowNegative }]);
    }
    this.message.set(null);
    this.beep('success');
    return true;
  }

  /** A free-copy chip of the card. */
  addFree(copy: PosFreeCopy): boolean {
    const item = (this.card()?.items ?? []).find((i) => i.id === copy.itemId);
    return this.addItem(item ?? {
      id: copy.itemId, code: '', name: copy.name, nameAr: copy.name, kind: 'book', barcode: '', barcodeType: 'other', price: 0,
      available: copy.available, allowNegative: false, freeForEnrolled: true, link: copy.groupName,
    }, { free: true });
  }

  /** A paid line's quantity (1 … INV_LIMITS.qtyMax; 0 removes it). A free copy is always one. */
  setQty(itemId: number, free: boolean, qty: number): void {
    if (free || this.pending()) return;
    const q = Math.floor(qty);
    if (!Number.isFinite(q)) return;
    if (q <= 0) {
      this.remove(itemId, false);
      return;
    }
    this.edit((ls) => ls.map((l) => (!l.free && l.itemId === itemId ? { ...l, qty: Math.min(q, INV_LIMITS.qtyMax) } : l)));
  }

  remove(itemId: number, free: boolean): void {
    if (this.pending()) return;
    this.edit((ls) => ls.filter((l) => lineKey(l.itemId, l.free) !== lineKey(itemId, free)));
  }

  setMethod(method: string): void {
    if (method === this.method()) return;
    this.startNew();
    this.method.set(method);
  }

  setReference(text: string): void {
    this.startNew();
    this.reference.set(text);
  }

  /** «بيع سريع»: the buyer's optional name and phone. */
  setBuyer(name: string, phone: string): void {
    this.startNew();
    this.buyerName.set(name);
    this.buyerPhone.set(phone);
  }

  /** A change after a sale starts a new basket (an empty one, a new idempotency key: the sale is never offered again). */
  private edit(fn: (lines: readonly BasketLine[]) => readonly BasketLine[]): void {
    const fresh = this.startNew();
    this.lines.set(fn(fresh ? [] : this.lines()));
  }

  /** Returns true when a sale was on screen (the basket was emptied for the next one). */
  private startNew(): boolean {
    if (this.done() && this.submission.next()) {
      this.lines.set([]);
      this.reference.set('');
      if (this.walkIn) {
        this.buyerName.set('');
        this.buyerPhone.set('');
      }
      return true;
    }
    return false;
  }

  private resetBasket(): void {
    this.lines.set([]);
    this.method.set('cash');
    this.reference.set('');
    this.buyerName.set('');
    this.buyerPhone.set('');
    this.results.set(null);
    this.query.set('');
    this.submission.next();
  }

  /** «مسح»: an empty basket (a sale in flight is never cut). */
  clear(): void {
    if (this.pending()) return;
    this.resetBasket();
    this.message.set(null);
  }

  /* ------------------------------------------------------------------ scan and search */

  /**
   * A scanned barcode: its item joins the basket (a free copy when due, see addItem). Resolves the item, or null when
   * no active item has this barcode — the caller then looks the code up as a student.
   */
  async scan(barcode: string): Promise<PosBookItem | null> {
    if (this.disposed) return null;
    let found: PosBookItem | undefined;
    try {
      found = (await firstValueFrom(this.deps.api.catalog({ barcode })))[0];
    } catch (e) {
      this.message.set({ kind: 'bad', error: e });
      this.beep('error');
      return null;
    }
    if (!found) return null;
    this.addItem(found);
    return found;
  }

  /**
   * The catalog search (name, code or barcode); an empty text clears the results. A text it does not find that can be a
   * barcode (a label's own code — Code 128, not an EAN — or an ISBN-10 typed for an item stored as its ISBN-13) is then
   * looked up as the exact barcode.
   */
  search(text: string): void {
    const q = text.trim().slice(0, 100);
    this.query.set(text);
    const seq = ++this.searchSeq;
    if (!q) {
      this.results.set(null);
      this.searching.set(false);
      return;
    }
    this.searching.set(true);
    this.deps.api.catalog({ q }).subscribe({
      next: (items) => {
        if (seq !== this.searchSeq) return;
        const code = normalizeBarcode(q);
        if (!items.length && code.ok) {
          this.searchBarcode(code.code, seq);
          return;
        }
        this.searching.set(false);
        this.results.set(items);
      },
      error: (e) => {
        if (seq !== this.searchSeq) return;
        this.searching.set(false);
        this.message.set({ kind: 'bad', error: e });
      },
    });
  }

  /** The search's second try: the exact barcode (nothing found = an empty list, as the name search answers). */
  private searchBarcode(code: string, seq: number): void {
    this.deps.api.catalog({ barcode: code }).subscribe({
      next: (items) => {
        if (seq !== this.searchSeq) return;
        this.searching.set(false);
        this.results.set(items);
      },
      error: (e) => {
        if (seq !== this.searchSeq) return;
        this.searching.set(false);
        this.message.set({ kind: 'bad', error: e });
      },
    });
  }

  /* ------------------------------------------------------------------ checkout */

  /** The request of the basket on screen. */
  body(): CheckoutRequest | null {
    const lines = this.lines();
    if (!lines.length) return null;
    const out: CheckoutLine[] = lines.map((l) => ({ itemId: l.itemId, qty: l.qty, free: l.free }));
    const total = this.total();
    const money = total > 0 ? { method: this.method(), reference: this.method() !== 'cash' ? this.reference().trim() || null : null } : {};
    if (this.walkIn) {
      return { walkIn: { name: this.buyerName().trim() || null, phone: this.buyerPhone().trim() || null }, lines: out, expectedTotal: total, ...money };
    }
    const studentId = this.studentId();
    return studentId ? { studentId, lines: out, expectedTotal: total, ...money } : null;
  }

  /**
   * «تسليم وطباعة» / «تحصيل وطباعة»: one POST (double taps send one request). On success the paper prints, the card is
   * fetched again; on 409 inv_price_changed the prices are refreshed and the user confirms the new total. Returns false
   * when refused.
   */
  checkout(): boolean {
    const body = this.body();
    if (!body || !this.canCheckout() || this.disposed) return false;
    const studentId = this.studentId();
    this.message.set(null);
    return this.submission.submit((key) => this.deps.api.checkout(body, key).pipe(tap((r) => this.sold(r, studentId))), {
      error: (e) => this.failed(e),
    });
  }

  private sold(r: CheckoutResponse, studentId: number | null): void {
    this.deps.print?.(r, false);
    this.beep('success');
    const key = r.total > 0 ? (r.handedOver ? 'soldAndHanded' : 'sold') : 'handedOver';
    this.message.set({ kind: 'ok', key, params: { no: r.receiptNo ?? r.saleNo ?? r.orderNo, total: r.total, n: r.handedOver } });
    if (studentId && studentId === this.studentId()) {
      this.deps.onSold?.(r);
      void this.reload();
    }
  }

  private failed(e: unknown): void {
    const code = apiErrorCode(e);
    if (code === 'inv_price_changed') {
      const prices = ((e as { error?: { details?: { prices?: { itemId: number; price: number }[] } } }).error?.details?.prices) ?? [];
      const byId = new Map(prices.map((p) => [p.itemId, p.price]));
      this.lines.update((ls) => ls.map((l) => (!l.free && byId.has(l.itemId) ? { ...l, price: byId.get(l.itemId)! } : l)));
      this.message.set({ kind: 'warn', key: 'priceChanged', params: { total: this.total() } });
      this.beep('warn');
      return;
    }
    this.message.set({ kind: 'bad', error: e });
    this.beep('error');
  }

  /* ------------------------------------------------------------------ «تسليم» of a ready pre-order */

  /** «تسليم» a ready pre-order at its own price (its key survives a failure). Resolves the result, or null when refused. */
  async deliver(order: InvOrderSummary): Promise<CheckoutResponse | null> {
    if (this.delivering() !== null || this.disposed) return null;
    const paid = order.lines.some((l) => !l.free);
    if (paid && !this.deps.canCollect()) {
      this.message.set({ kind: 'warn', key: 'freeOnly' });
      this.beep('warn');
      return null;
    }
    let key = this.deliverKeys.get(order.id);
    if (!key) {
      key = this.deps.newKey();
      this.deliverKeys.set(order.id, key);
    }
    this.delivering.set(order.id);
    this.message.set(null);
    try {
      const body: DeliverRequest = { expectedTotal: order.total, ...(order.total > 0 ? { method: this.method() } : {}) };
      const r = await firstValueFrom(this.deps.api.deliver(order.id, body, key));
      this.deliverKeys.delete(order.id);
      this.deps.print?.(r, false);
      this.beep('success');
      this.message.set({ kind: 'ok', key: 'delivered', params: { no: r.orderNo } });
      if (r.paymentId) this.deps.onSold?.(r);
      await this.reload();
      return r;
    } catch (e) {
      this.message.set({ kind: 'bad', error: e });
      this.beep('error');
      return null;
    } finally {
      this.delivering.set(null);
    }
  }

  /** «إعادة الطباعة» of the sale on screen. */
  reprint(): void {
    const r = this.done();
    if (r) this.deps.print?.(r, true);
  }

  dispose(): void {
    this.disposed = true;
    this.submission.detach();
  }

  private beep(kind: BeepKind) {
    this.deps.beep?.(kind);
  }
}
