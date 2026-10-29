import { describe, expect, it } from 'vitest';
import { Subject, of, throwError, type Observable } from 'rxjs';
import type { CheckoutRequest, CheckoutResponse, DeliverRequest, InvOrderSummary, PosBookItem, PosBooksCard } from '@ecms/shared';
import { BooksState, type BooksStateApi, type BooksStateDeps } from './books.state';

const item = (id: number, over: Partial<PosBookItem> = {}): PosBookItem => ({
  id, code: `IT0000${id}`, name: `صنف ${id}`, nameAr: `صنف ${id}`, kind: 'book', barcode: `290000000000${id}`, barcodeType: 'internal', price: 50,
  available: 10, allowNegative: false, freeForEnrolled: false, link: null, ...over,
});
const READY: InvOrderSummary = {
  id: 90, orderNo: 'BO-2026-000090', status: 'ready', channel: 'pickup', payMode: 'prepaid', total: 60, createdAt: '2026-10-27T10:00:00Z',
  lines: [{ id: 1, itemId: 3, name: 'صنف 3', barcode: 'x', qty: 1, unitPrice: 60, free: false, amount: 60, returnedQty: 0 }],
};
const CARD: PosBooksCard = {
  studentId: 7,
  free: [{ itemId: 2, name: 'صنف 2', groupName: 'رياضيات (أ)', available: 5 }],
  given: [],
  items: [item(1), item(2, { freeForEnrolled: true })],
  orders: [READY, { ...READY, id: 91, orderNo: 'BO-2026-000091', status: 'awaiting_stock' }],
};
const httpError = (status: number, code: string, details?: Record<string, unknown>) => ({ status, error: { code, message: { ar: 'x', en: 'x' }, details } });
const result = (over: Partial<CheckoutResponse> = {}): CheckoutResponse => ({
  orderId: 55, orderNo: 'BO-2026-000055', total: 100, paymentId: 501, receiptNo: 'RC-2026-000501', cashSaleId: null, saleNo: null, balance: null,
  handedOver: 0, ...over,
});

/** The API fake: the checkout is answered by hand; everything else at once. */
function harness(over: Partial<BooksStateDeps> = {}, opts: { walkIn?: boolean } = {}) {
  const calls = {
    checkouts: [] as { body: CheckoutRequest; key: string; res: Subject<CheckoutResponse> }[],
    delivers: [] as { id: number; body: DeliverRequest; key: string }[],
    cards: [] as number[],
    catalogs: [] as { q?: string; barcode?: string }[],
  };
  let catalog: PosBookItem[] = [item(1)];
  let deliverRes: Observable<CheckoutResponse> = of(result({ orderId: 90, total: 60 }));
  const api: BooksStateApi = {
    posStudent: (id) => {
      calls.cards.push(id);
      return of(structuredClone(CARD));
    },
    catalog: (q) => {
      calls.catalogs.push(q);
      // the name search: the name or the code contains the text (an empty text: everything)
      return of(q.barcode ? catalog.filter((i) => i.barcode === q.barcode) : catalog.filter((i) => !q.q || i.name.includes(q.q) || i.code.includes(q.q)));
    },
    checkout: (body, key) => {
      const res = new Subject<CheckoutResponse>();
      calls.checkouts.push({ body, key, res });
      return res;
    },
    deliver: (id, body, key) => {
      calls.delivers.push({ id, body, key });
      return deliverRes;
    },
  };
  let keyNo = 0;
  let collect = true;
  const printed: CheckoutResponse[] = [];
  const sold: CheckoutResponse[] = [];
  const beeps: string[] = [];
  const state = new BooksState({
    api, newKey: () => `key-${++keyNo}`, canCollect: () => collect, print: (r) => printed.push(r), onSold: (r) => sold.push(r),
    beep: (k) => beeps.push(k), ...over,
  }, opts);
  const answer = (i: number, r: CheckoutResponse | { error: unknown }) => {
    const call = calls.checkouts[i]!;
    if ('error' in r) call.res.error(r.error);
    else {
      call.res.next(r);
      call.res.complete();
    }
  };
  return {
    state, calls, printed, sold, beeps, answer,
    setCollect: (v: boolean) => (collect = v),
    setCatalog: (c: PosBookItem[]) => (catalog = c),
    setDeliverRes: (r: Observable<CheckoutResponse>) => (deliverRes = r),
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('«الكتب»: the student\'s basket', () => {
  it('opening a student loads their card; an item due free becomes a free copy, a second copy of it a paid line', async () => {
    const { state, calls } = harness();
    state.openStudent(7);
    await flush();
    expect(calls.cards).toEqual([7]);
    expect(state.freeLeft().map((f) => f.itemId)).toEqual([2]);
    expect(state.readyOrders().map((o) => o.id)).toEqual([90]);
    expect(state.waitingOrders().map((o) => o.id)).toEqual([91]);

    state.addItem(item(2, { freeForEnrolled: true }));
    expect(state.lines()).toEqual([expect.objectContaining({ itemId: 2, free: true, qty: 1, price: 0 })]);
    expect(state.freeLeft()).toEqual([]);
    state.addItem(item(2, { freeForEnrolled: true }));
    state.addItem(item(1));
    state.addItem(item(1));
    expect(state.lines().map((l) => [l.itemId, l.free, l.qty])).toEqual([[2, true, 1], [2, false, 1], [1, false, 2]]);
    expect(state.total()).toBe(150);
    expect(state.body()).toEqual({
      studentId: 7, expectedTotal: 150, method: 'cash', reference: null,
      lines: [{ itemId: 2, qty: 1, free: true }, { itemId: 2, qty: 1, free: false }, { itemId: 1, qty: 2, free: false }],
    });
  });

  it('quantities: a paid line takes any count (0 removes it), a free copy stays one; remove', async () => {
    const { state } = harness();
    state.openStudent(7);
    await flush();
    state.addFree(CARD.free[0]!);
    state.addItem(item(1));
    state.setQty(1, false, 4);
    state.setQty(2, true, 3);
    expect(state.lines().map((l) => l.qty)).toEqual([1, 4]);
    state.setQty(1, false, 0);
    expect(state.lines().map((l) => l.itemId)).toEqual([2]);
    state.remove(2, true);
    expect(state.lines()).toEqual([]);
  });

  it('without payment:collect (book:sell alone): free copies only, a paid line is refused with a hint', async () => {
    const { state, setCollect, beeps } = harness();
    setCollect(false);
    state.openStudent(7);
    await flush();
    expect(state.addItem(item(1))).toBe(false);
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'freeOnly' });
    expect(beeps).toContain('warn');
    expect(state.addFree(CARD.free[0]!)).toBe(true);
    expect(state.canCheckout()).toBe(true);
    expect(state.body()).toEqual({ studentId: 7, expectedTotal: 0, lines: [{ itemId: 2, qty: 1, free: true }] });
  });

  it('a free copy the student is not due is refused', async () => {
    const { state } = harness();
    state.openStudent(7);
    await flush();
    expect(state.addItem(item(1), { free: true })).toBe(false);
    expect(state.message()).toMatchObject({ key: 'freeNotDue' });
  });

  it('a new student starts an empty basket; the same one keeps it', async () => {
    const { state } = harness();
    state.openStudent(7);
    await flush();
    state.addItem(item(1));
    state.openStudent(7);
    expect(state.lines()).toHaveLength(1);
    state.openStudent(8);
    expect(state.lines()).toEqual([]);
    expect(state.card()).toBeNull();
  });
});

describe('«الكتب»: checkout', () => {
  it('one POST per basket; the key survives a failure; success prints, reloads the card, and the next basket gets a new key', async () => {
    const { state, calls, answer, printed, sold } = harness();
    state.openStudent(7);
    await flush();
    state.addItem(item(1));
    state.addItem(item(1));
    expect(state.checkout()).toBe(true);
    expect(state.checkout()).toBe(false); // double tap
    expect(calls.checkouts).toHaveLength(1);
    expect(state.pending()).toBe(true);
    answer(0, { error: { status: 0 } });
    expect(state.pending()).toBe(false);
    expect(state.message()).toMatchObject({ kind: 'bad' });

    state.checkout();
    expect(calls.checkouts[1]!.key).toBe(calls.checkouts[0]!.key);
    answer(1, result());
    await flush();
    expect(printed).toEqual([result()]);
    expect(sold).toEqual([result()]);
    expect(state.done()).toEqual(result());
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'sold', params: { no: 'RC-2026-000501' } });
    expect(calls.cards).toEqual([7, 7]);
    expect(state.canCheckout()).toBe(false);

    // the next item starts a new basket with a new key
    state.addItem(item(1));
    expect(state.done()).toBeNull();
    expect(state.lines().map((l) => l.qty)).toEqual([1]);
    state.checkout();
    expect(calls.checkouts[2]!.key).not.toBe(calls.checkouts[0]!.key);
  });

  it('409 inv_price_changed: the prices are refreshed, the user confirms the new total with the same key', async () => {
    const { state, calls, answer } = harness();
    state.openStudent(7);
    await flush();
    state.addItem(item(1));
    state.checkout();
    answer(0, { error: httpError(409, 'inv_price_changed', { total: 65, prices: [{ itemId: 1, price: 65 }] }) });
    expect(state.total()).toBe(65);
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'priceChanged', params: { total: 65 } });
    state.checkout();
    expect(calls.checkouts[1]!.body.expectedTotal).toBe(65);
    expect(calls.checkouts[1]!.key).toBe(calls.checkouts[0]!.key);
  });

  it('a free-only hand-over: no method, the hand-over message', async () => {
    const { state, calls, answer } = harness();
    state.openStudent(7);
    await flush();
    state.addFree(CARD.free[0]!);
    state.checkout();
    expect(calls.checkouts[0]!.body).toEqual({ studentId: 7, expectedTotal: 0, lines: [{ itemId: 2, qty: 1, free: true }] });
    answer(0, result({ total: 0, paymentId: null, receiptNo: null, handedOver: 1 }));
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'handedOver' });
  });

  it('a scanned barcode joins the basket; an unknown one resolves null (the page looks it up as a student)', async () => {
    const { state, setCatalog } = harness();
    state.openStudent(7);
    await flush();
    setCatalog([item(1, { barcode: '9780306406157' })]);
    expect(await state.scan('9780306406157')).toMatchObject({ id: 1 });
    expect(state.lines().map((l) => l.itemId)).toEqual([1]);
    expect(await state.scan('9780306406150')).toBeNull();
    expect(state.lines()).toHaveLength(1);
  });

  it('the search box: a text no name or code has is tried as the exact barcode (a label\'s Code 128, an ISBN-10)', async () => {
    const { state, calls, setCatalog } = harness();
    setCatalog([item(1, { barcode: 'LBL-0042', barcodeType: 'other' }), item(2, { barcode: '9780306406157', barcodeType: 'isbn' })]);
    state.search('LBL-0042');
    await flush();
    expect(calls.catalogs).toEqual([{ q: 'LBL-0042' }, { barcode: 'LBL-0042' }]);
    expect(state.results()?.map((i) => i.id)).toEqual([1]);
    expect(state.searching()).toBe(false);
    // an ISBN-10 finds the item stored as its ISBN-13
    state.search('0-306-40615-2');
    await flush();
    expect(calls.catalogs.at(-1)).toEqual({ barcode: '9780306406157' });
    expect(state.results()?.map((i) => i.id)).toEqual([2]);
    // a name found by the name search: no second call; a text that cannot be a barcode: none either
    calls.catalogs.length = 0;
    state.search('صنف 2');
    await flush();
    expect(calls.catalogs).toEqual([{ q: 'صنف 2' }]);
    expect(state.results()?.map((i) => i.id)).toEqual([2]);
    state.search('كتاب غير موجود');
    await flush();
    expect(calls.catalogs).toEqual([{ q: 'صنف 2' }, { q: 'كتاب غير موجود' }]);
    expect(state.results()).toEqual([]);
  });

  it('«تسليم» a ready pre-order: its own key, kept after a failure; success prints and reloads', async () => {
    const { state, calls, setDeliverRes, printed } = harness();
    state.openStudent(7);
    await flush();
    setDeliverRes(throwError(() => ({ status: 0 })));
    expect(await state.deliver(READY)).toBeNull();
    setDeliverRes(of(result({ orderId: 90, total: 60 })));
    expect(await state.deliver(READY)).toMatchObject({ orderId: 90 });
    const [first, second] = calls.delivers.map((d) => d.key);
    expect(second).toBe(first);
    expect(first).not.toBe(state.idempotencyKey);
    expect(calls.delivers[1]!.body).toEqual({ expectedTotal: 60, method: 'cash' });
    expect(printed).toHaveLength(1);
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'delivered' });
  });
});

describe('«بيع سريع»: a walk-in basket', () => {
  it('no free copies; the buyer\'s optional name and phone; a walk-in body', () => {
    const { state, calls } = harness({}, { walkIn: true });
    expect(state.addItem(item(2), { free: true })).toBe(false);
    state.addItem(item(1));
    state.setBuyer(' ولي أمر ', '01012345678');
    expect(state.body()).toEqual({
      walkIn: { name: 'ولي أمر', phone: '01012345678' }, lines: [{ itemId: 1, qty: 1, free: false }], expectedTotal: 50, method: 'cash', reference: null,
    });
    state.checkout();
    expect(calls.checkouts).toHaveLength(1);
  });

  it('needs the right to take money', () => {
    const { state, setCollect } = harness({}, { walkIn: true });
    setCollect(false);
    expect(state.addItem(item(1))).toBe(false);
    expect(state.canCheckout()).toBe(false);
  });
});
