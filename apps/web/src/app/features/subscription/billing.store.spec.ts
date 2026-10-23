import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import { API, type SaasCenterBillingView, type SaasInvoiceDto } from '@ecms/shared';
import { CenterBillingStore } from './billing.store';

const inv = (patch: Partial<SaasInvoiceDto> = {}) => ({ ref: 'r1', state: 'open', number: 'SUB-2026-000001', ...patch }) as SaasInvoiceDto;
const VIEW = {
  environment: 'test', details: null, payMethods: [],
  checkout: { available: false, blockedBy: 'details_required', periods: [], periodStart: null },
  openInvoice: null, invoices: [],
} as unknown as SaasCenterBillingView;

/** The store over a hand-answered HttpClient: every call waits for `answer(i)`. */
function harness() {
  const calls: { method: string; url: string; body?: unknown; res: Subject<unknown> }[] = [];
  const req = (method: string) => vi.fn((url: string, body?: unknown) => {
    const res = new Subject<unknown>();
    calls.push({ method, url, body, res });
    return res;
  });
  const http = { get: req('GET'), post: req('POST'), put: req('PUT') };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, CenterBillingStore] });
  const store = runInInjectionContext(injector, () => injector.get(CenterBillingStore));
  const answer = (i: number, body: unknown) => {
    calls[i]!.res.next(body);
    calls[i]!.res.complete();
  };
  return { store, calls, answer };
}

describe('CenterBillingStore: one billing action at a time (no double checkout or payment)', () => {
  it('a second action while one runs is ignored (resolves undefined, never calls the API)', async () => {
    const { store, calls, answer } = harness();
    const first = store.run('checkout', () => store.checkout('month'));
    expect(store.busy()).toBe('checkout');
    const second = await store.run('checkout', () => store.checkout('month'));
    const pay = await store.run('pay', () => store.pay('r1'));
    expect(second).toBeUndefined();
    expect(pay).toBeUndefined();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST ${API.saas.subscriptionBilling.checkout}`]);
    expect(calls[0]!.body).toEqual({ period: 'month' });
    answer(0, { invoice: inv(), payUrl: 'https://odoo.example/ecms/pay/1?access_token=x' });
    expect((await first)?.payUrl).toContain('/ecms/pay/1');
    expect(store.busy()).toBeNull();
  });

  it('a refused action frees the store for the next one', async () => {
    const { store, calls } = harness();
    const p = store.run('pay', () => store.pay('r1'));
    calls[0]!.res.error({ status: 409, error: { code: 'payment_pending' } });
    await expect(p).rejects.toMatchObject({ status: 409 });
    expect(store.busy()).toBeNull();
    void store.run('refresh', () => store.refresh('r1'));
    expect(calls[1]!.url).toBe(API.saas.subscriptionBilling.refresh('r1'));
  });

  it('the answered invoice replaces the shown one at once; a paid one leaves the open slot', async () => {
    const { store, calls, answer } = harness();
    const loaded = store.reload();
    answer(0, { ...VIEW, openInvoice: inv(), invoices: [inv()] });
    await loaded;
    expect(store.load()).toBe('ready');
    const paid = store.refresh('r1');
    answer(1, { invoice: inv({ state: 'paid' }), subscription: {} });
    await paid;
    expect(store.view()?.openInvoice).toBeNull();
    expect(store.view()?.invoices.map((i) => i.state)).toEqual(['paid']);
    // a new invoice (another period) joins the history at the top and becomes the open one
    const co = store.checkout('year');
    answer(2, { invoice: inv({ ref: 'r2', number: 'SUB-2026-000002' }), payUrl: null });
    await co;
    expect(store.view()?.openInvoice?.ref).toBe('r2');
    expect(store.view()?.invoices.map((i) => i.ref)).toEqual(['r2', 'r1']);
  });

  it('saved details lift the details_required block without another GET', async () => {
    const { store, calls, answer } = harness();
    const loaded = store.reload();
    answer(0, VIEW);
    await loaded;
    const saved = store.saveDetails({ legalName: 'مركز', phone: '+201012345678', lang: 'ar' });
    expect(calls[1]).toMatchObject({ method: 'PUT', url: API.saas.subscriptionBilling.details });
    answer(1, { legalName: 'مركز', phone: '+201012345678', lang: 'ar', syncedAt: null, syncFailed: false });
    await saved;
    expect(store.view()?.checkout).toMatchObject({ available: true, blockedBy: null });
    expect(store.view()?.details?.legalName).toBe('مركز');
  });

  it('cart mode: «الاستمرار إلى الدفع» creates the order and «تغيير طريقة الدفع» resets it; the open order follows at once', async () => {
    const { store, calls, answer } = harness();
    const loaded = store.reload();
    answer(0, { ...VIEW, mode: 'cart', openOrder: null, cart: { available: true, blockedBy: null, methods: ['card'], cardEntry: 'fawry_plugin' } });
    await loaded;
    const order = { ref: 'o1', number: 'ORD-2026-000001', state: 'awaiting_payment' };
    const created = store.createOrder('month');
    expect(calls[1]).toMatchObject({ method: 'POST', url: API.saas.subscriptionOrders.create, body: { period: 'month' } });
    answer(1, { environment: 'test', order, methods: [{ code: 'card' }], display: null });
    expect((await created).order.ref).toBe('o1');
    expect(store.view()?.openOrder?.ref).toBe('o1');
    const reset = store.resetOrder('o1');
    expect(calls[2]).toMatchObject({ method: 'POST', url: API.saas.subscriptionOrders.reset('o1') });
    answer(2, { environment: 'test', order: { ...order, attemptNo: 1 }, methods: [], display: null });
    await reset;
    expect(store.view()?.openOrder).toMatchObject({ ref: 'o1', attemptNo: 1 });
  });

  it('a failed first load says so; a failed reload keeps what is shown', async () => {
    const { store, calls, answer } = harness();
    const first = store.reload();
    calls[0]!.res.error({ status: 503 });
    await first;
    expect(store.load()).toBe('failed');
    const second = store.reload();
    answer(1, VIEW);
    await second;
    const third = store.reload();
    calls[2]!.res.error({ status: 0 });
    await third;
    expect(store.load()).toBe('ready');
    expect(store.view()).toEqual(VIEW);
  });
});

describe('CenterBillingStore: Phase 10 (the plan and packs, the change, the renewal choice)', () => {
  it('a checkout / an order carries the chosen plan and the WHOLE pack quantity; none of it when nothing was chosen', async () => {
    const { store, calls } = harness();
    void store.createOrder('month', { planCode: 'learning', addons: { learning_storage_5gb: 2 } });
    void store.createOrder('year');
    void store.checkout('year', { planCode: 'standard' });
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', API.saas.subscriptionOrders.create, { period: 'month', planCode: 'learning', addons: { learning_storage_5gb: 2 } }],
      ['POST', API.saas.subscriptionOrders.create, { period: 'year' }],
      ['POST', API.saas.subscriptionBilling.checkout, { period: 'year', planCode: 'standard' }],
    ]);
  });

  it('change/quote and change go to their routes; the change order becomes the open order; the renewal choice is a PUT', async () => {
    const { store, calls, answer } = harness();
    store.view.set(VIEW);
    const q = store.quoteChange({ planCode: 'learning', addons: { learning_storage_5gb: 1 } });
    const c = store.change({ planCode: 'learning', addons: { learning_storage_5gb: 1 }, expectedGross: 260 });
    const r = store.saveRenewal({ planCode: 'standard', period: 'month', addons: { learning_storage_5gb: 0 } });
    expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      `POST ${API.saas.subscriptionOrders.changeQuote}`, `POST ${API.saas.subscriptionOrders.change}`, `PUT ${API.saas.subscriptionBilling.renewal}`,
    ]);
    expect(calls[1]!.body).toEqual({ planCode: 'learning', addons: { learning_storage_5gb: 1 }, expectedGross: 260 });
    answer(0, { available: true, totalGross: 260 });
    const order = { ref: 'o1', kind: 'change', state: 'awaiting_payment' };
    answer(1, { order, methods: [], environment: 'test', display: null });
    answer(2, { state: 'active' });
    expect((await q).totalGross).toBe(260);
    expect((await c).order.ref).toBe('o1');
    expect(store.view()?.openOrder).toEqual(order);
    expect((await r).state).toBe('active');
  });
});

