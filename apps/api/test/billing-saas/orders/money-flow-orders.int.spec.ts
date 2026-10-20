/**
 * Cart payments, the money paths (B1 + B2; docs/CART-PAYMENTS-PLAN.md §D): every method end to end through the fake Odoo
 * v1.2 — the order created in Odoo, the payment started from ECMS, Fawry's confirmation (a kiosk, the 3DS page, a wallet,
 * myFawry), then duplicated / reordered callbacks, polls and the result page — and each time EXACTLY ONCE: one mirror
 * invoice (the order's pre-chosen ref, directly paid), one sink call with the order, one `paid` subscription event, the
 * payments mirrored with the order. Also: a card added on Fawry's plugin page (v1.3) then paid by its token with no CVV,
 * a decline then a success, «البدء من جديد», a period change before payment, and invoice mode left exactly as it was.
 */
import { CARDS, startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { WalletPhone } from '../../../src/commerce/billing/orders/card-input.js';
import { platformDb } from '../../../src/db/platform-db.js';

const t = await startCartHarness();
const h = t.h;


describe.skipIf(!h.up)('cart payments: every method, exactly once (integration, fake Odoo v1.2)', () => {
  beforeAll(async () => {
    await t.boot();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  /** exactly one: a mirror, a sink call, an applied paid event; the order paid with its mirror */
  const exactlyOnce = async (ref: string, subscriptionId: number, method: string, amount = 1140) => {
    const o = await t.order(ref);
    expect(o.state).toBe('paid');
    const mirrors = await t.mirrors(o.id);
    expect(mirrors).toHaveLength(1);
    expect(mirrors[0]).toMatchObject({ ref: o.invoiceRef, state: 'paid', order_id: o.id });
    expect(mirrors[0]!.number).toMatch(/^SUB-\d{4}-\d{6,}$/);
    expect(o.invoiceId).toBe(mirrors[0]!.id);
    expect(t.sinkCalls(o.id)).toBe(1);
    expect(await t.paidEvents(subscriptionId)).toBe(1);
    const pays = await t.payments(o.id);
    expect(pays).toEqual([{ invoice_id: mirrors[0]!.id, order_id: o.id, amount, method }]);
    const sub = await h.subscriptionOf(subscriptionId);
    expect(sub.state).toBe('active');
    expect(sub.currentPeriodEnd).toBe(o.periodEnd);
    // Odoo's invoice is the order's pre-chosen ref (get_invoice works unchanged)
    expect(h.odoo.fake.invoices.get(o.invoiceRef)).toMatchObject({ payment_state: 'paid', amount_total: amount });
  };

  it('the order: created in Odoo on «الاستمرار إلى الدفع» (VAT included), its methods, the same period reused', async () => {
    const c = await t.ready();
    expect(c.view.order).toMatchObject({ state: 'awaiting_payment', amountGross: 1140, amountUntaxed: 1000, amountTax: 140, payable: true, paymentInProgress: false, attempt: null });
    expect(c.view.order.number).toMatch(/^ORD-\d{4}-\d{6,}$/);
    expect(c.view.methods.map((m) => m.code)).toEqual(['card', 'pay_at_fawry', 'wallet', 'myfawry']);
    expect(t.fakeOrder(c.ref)).toMatchObject({ state: 'open', priceGross: 1140 });
    const again = await t.pay.create(c.tenantId, 1, 'month');
    expect(again.order.ref).toBe(c.ref);
    expect(h.odoo.fake.callsOf('create_order').filter((x) => x.data['ecms_order_ref'] === c.ref)).toHaveLength(1);
    // the center page in cart mode: the live order, the cart's availability
    const v = await t.billing.view(c.tenantId);
    expect(v).toMatchObject({ mode: 'cart', openOrder: { ref: c.ref, state: 'awaiting_payment' }, cart: { available: true, blockedBy: null } });
  });

  it('Pay at Fawry: the reference; paid at a kiosk; duplicated callbacks, polls and the result page apply it once', async () => {
    const c = await t.ready();
    h.odoo.fake.callbackSettings.duplicate = true;
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    expect(step).toMatchObject({ step: 'reference', amount: 1140, reference: expect.stringMatching(/^\d{10}$/), order: { state: 'pending', paymentInProgress: true } });
    if (step.step !== 'reference') throw new Error('step');
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 60_000));
    await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 120_000));
    await t.settle();
    await exactlyOnce(c.ref, c.subscriptionId, 'pay_at_fawry');
    // the order events reached the doorbell with both refs, and the invoice event mapped back to the order
    const ev = (await platformDb().execute(sql`select type, outcome from billing_events where order_ref = ${c.ref} and source = 'callback' order by id`)).rows as { type: string }[];
    expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['order.pending', 'invoice.paid', 'order.paid']));
  });

  it('a card through 3DS: redirect_3ds on the fake Fawry host; approved; reordered callbacks; paid once', async () => {
    const c = await t.ready();
    h.odoo.fake.callbackSettings.hold = true;
    const step = await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.threeDs));
    expect(step.step).toBe('redirect_3ds');
    if (step.step !== 'redirect_3ds') throw new Error('step');
    expect(step.redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__fawry\/3ds\/\d+$/);
    expect(step.order).toMatchObject({ state: 'pending', attempt: { method: 'card', state: 'pending', n: 1 } });
    t.threeDs(c.ref, true);
    h.odoo.fake.callbackSettings.reorder = true;
    await h.odoo.fake.flushCallbacks();
    await t.settle();
    const view = await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 60_000));
    expect(view.order).toMatchObject({ state: 'paid', invoice: { state: 'paid' } });
    await exactlyOnce(c.ref, c.subscriptionId, 'card');
  });

  it('a frictionless card: paid at once; the callbacks after it change nothing; the saved card is listed', async () => {
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.frictionless));
    expect(step).toMatchObject({ step: 'paid', order: { state: 'paid' } });
    await t.settle();
    await exactlyOnce(c.ref, c.subscriptionId, 'card');
    expect((await t.pay.savedCards(c.tenantId, c.ref)).savedCards).toEqual([{ tokenId: expect.any(Number), brand: 'visa', lastFour: '1111', label: '•••• 1111' }]);
  });

  it('v1.3: «إضافة بطاقة جديدة» → Fawry\'s plugin → back on the card page with the token → paid by the token, no CVV, through 3DS', async () => {
    const c = await t.ready();
    const add = await t.pay.addCard(c.tenantId, 1, c.ref, 'en');
    expect(add.pluginUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/atfawry\/plugin\/card-token\?/);
    expect(new URL(add.pluginUrl).searchParams.get('locale')).toBe('en');
    expect(Date.parse(add.expiresAt)).toBeGreaterThan(Date.now());
    // Odoo got the center's card page of this order as the return URL
    const sessions = h.odoo.fake.cardSessionList();
    expect(sessions.at(-1)).toMatchObject({ orderRef: c.ref, state: 'open', returnUrl: expect.stringMatching(new RegExp(`/admin/subscription/pay/${c.ref}/card$`)) });
    const back = await t.plugin(add.pluginUrl, CARDS.mastercard);
    expect(back.pathname).toBe(`/admin/subscription/pay/${c.ref}/card`);
    expect(back.searchParams.get('card')).toBe('added');
    const tokenId = Number(back.searchParams.get('token_id'));
    expect((await t.pay.savedCards(c.tenantId, c.ref)).savedCards).toEqual([{ tokenId, brand: 'mastercard', lastFour: '0008', label: '•••• 0008' }]);
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', tokenId });
    expect(step.step).toBe('redirect_3ds');
    // init_payment carried the token only: no card, no CVV
    const sent = h.odoo.fake.callsOf('init_payment').filter((x) => x.data['ecms_order_ref'] === c.ref).at(-1)!;
    expect(Object.keys(sent.data).sort()).toEqual(['ecms_order_ref', 'idempotency_key', 'method', 'token_id']);
    expect(sent.data['token_id']).toBe(tokenId);
    t.threeDs(c.ref, true);
    await t.settle();
    const v = await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 60_000));
    expect(v.order).toMatchObject({ state: 'paid', attempt: { tokenId, method: 'card' } });
    expect(v.order.attempt).not.toHaveProperty('needsCvv');
    await exactlyOnce(c.ref, c.subscriptionId, 'card');
    // the stored attempt has no needs_cvv any more
    expect(Object.keys((await t.order(c.ref)).attempt!)).not.toContain('needs_cvv');
  });

  it('a decline (402 with the reason, the order payable again), a 3DS the bank refused, then a success', async () => {
    const c = await t.ready();
    await expect(t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.declined))).rejects.toMatchObject({ response: { code: 'payment_declined', details: { reason: 'declined' } } });
    const s2 = await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.threeDs));
    expect(s2.step).toBe('redirect_3ds');
    t.threeDs(c.ref, false);
    await t.settle();
    expect((await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 60_000))).order).toMatchObject({ state: 'awaiting_payment', payable: true, attempt: { state: 'error', error: 'three_ds_failed', n: 2 } });
    expect(await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.frictionless))).toMatchObject({ step: 'paid' });
    await t.settle();
    await exactlyOnce(c.ref, c.subscriptionId, 'card');
  });

  it('v1.3: Fawry answers the token charge without PAID (502 provider_error, the attempt pending in Odoo): «checking», then settled once', async () => {
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.unanswered));
    expect(step.step).toBe('checking');
    // ECMS kept the attempt live (never settled as an error): no new payment may start meanwhile
    expect(await t.order(c.ref)).toMatchObject({ state: 'pending', attempt: { state: 'pending', method: 'card', n: 1 } });
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    // Fawry confirms it later (the poll / the webhook): paid exactly once
    h.odoo.fake.orderPay(c.ref);
    await t.settle();
    const v = await t.pay.poll(c.tenantId, c.ref, false, new Date(Date.now() + 60_000));
    expect(v.order).toMatchObject({ state: 'paid' });
    await exactlyOnce(c.ref, c.subscriptionId, 'card');
  });

  it('wallets: R2P approved on the phone; a QR scanned (its display answered again by poll); myFawry', async () => {
    const a = await t.ready();
    const r2p = await t.pay.pay(a.tenantId, 1, a.ref, { method: 'wallet', subtype: 'r2p', phone: WalletPhone.of('01012345678') });
    expect(r2p).toMatchObject({ step: 'wallet_approval', order: { state: 'pending' } });
    // the wallet phone is never kept: not in the attempt, not in an op
    expect(JSON.stringify((await t.order(a.ref)).attempt)).not.toContain('1012345678');
    h.odoo.fake.walletPay(a.ref);
    await t.settle();
    await exactlyOnce(a.ref, a.subscriptionId, 'wallet');

    const b = await t.ready();
    const qr = await t.pay.pay(b.tenantId, 1, b.ref, { method: 'wallet', subtype: 'qr' });
    expect(qr).toMatchObject({ step: 'wallet_scan', walletQr: expect.stringMatching(/^data:image\/png;base64,/) });
    const shown = await t.pay.poll(b.tenantId, b.ref, true, new Date(Date.now() + 60_000));
    expect(shown.display).toMatchObject({ walletQr: expect.stringMatching(/^data:image/), deepLink: null });
    h.odoo.fake.walletPay(b.ref);
    await t.settle();
    await exactlyOnce(b.ref, b.subscriptionId, 'wallet');

    const m = await t.ready();
    const mf = await t.pay.pay(m.tenantId, 1, m.ref, { method: 'myfawry' });
    expect(mf).toMatchObject({ step: 'myfawry', deepLink: expect.stringMatching(/^myfawry:\/\//), qr: expect.stringMatching(/^data:image/) });
    h.odoo.fake.myfawryPay(m.ref);
    await t.settle();
    await exactlyOnce(m.ref, m.subscriptionId, 'myfawry');
  });

  it('a second payment of the same order (an old reference paid late): a second order.paid, applied once, billing_overpaid', async () => {
    const c = await t.ready();
    const s1 = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (s1.step !== 'reference') throw new Error('step');
    await t.pay.reset(c.tenantId, 1, c.ref);
    expect((await t.pay.pay(c.tenantId, 1, c.ref, t.card(c.ref, CARDS.frictionless))).step).toBe('paid');
    await t.settle();
    // the old reference is paid at a kiosk anyway (Fawry's cancel lost the race): Odoo books it as a credit on the invoice
    h.odoo.fake.orderPay(c.ref);
    await t.settle();
    const o = await t.order(c.ref);
    expect(h.odoo.fake.events.filter((e) => e.ecms_order_ref === c.ref && e.type === 'order.paid')).toHaveLength(2);
    expect(t.sinkCalls(o.id)).toBe(1);
    expect(await t.paidEvents(c.subscriptionId)).toBe(1);
    expect((await t.alerts('billing_overpaid')).map((a) => a.subject)).toContain(o.number);
    expect(await t.mirrors(o.id)).toHaveLength(1);
  });

  it('«البدء من جديد»: the live reference cancelled at Fawry, a new attempt with a new key pays once', async () => {
    const c = await t.ready();
    await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    const v = await t.pay.reset(c.tenantId, 1, c.ref);
    expect(v.order).toMatchObject({ state: 'awaiting_payment', payable: true, attempt: { state: 'cancel', error: 'cancelled' } });
    const s2 = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' });
    expect(s2.order.attempt).toMatchObject({ n: 2, method: 'myfawry' });
    h.odoo.fake.myfawryPay(c.ref);
    await t.settle();
    await exactlyOnce(c.ref, c.subscriptionId, 'myfawry');
    const keys = h.odoo.fake.callsOf('init_payment').filter((x) => x.data['ecms_order_ref'] === c.ref).map((x) => x.data['idempotency_key']);
    expect(keys).toEqual([`ecms-test-init_payment-${c.ref}-1`, `ecms-test-init_payment-${c.ref}-2`]);
  });

  it('another period before payment: the order is cancelled in Odoo (plan_change) and a new one offered', async () => {
    const c = await t.ready();
    const year = await t.pay.create(c.tenantId, 1, 'year');
    expect(year.order).toMatchObject({ period: 'year', amountGross: 11400, state: 'awaiting_payment' });
    expect(year.order.ref).not.toBe(c.ref);
    expect(await t.order(c.ref)).toMatchObject({ state: 'cancelled', cancelReason: 'plan_change' });
    expect(t.fakeOrder(c.ref).state).toBe('cancelled');
    expect(await t.pay.pay(c.tenantId, 1, year.order.ref, t.card(year.order.ref, CARDS.frictionless))).toMatchObject({ step: 'paid' });
    await t.settle();
    await exactlyOnce(year.order.ref, c.subscriptionId, 'card', 11400);
  });

  it('invoice mode is untouched: no order is offered, the cart routes answer cart_mode_off, the view says invoice', async () => {
    await t.mode('invoice');
    const c = await t.center();
    await expect(t.pay.create(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'cart_mode_off' } });
    const v = await t.billing.view(c.tenantId);
    expect(v).toMatchObject({ mode: 'invoice', openOrder: null, cart: null });
    const r = await t.billing.checkout(c.tenantId, 1, 'month');
    expect(r.invoice.state).toBe('open');
    expect((await platformDb().execute(sql`select count(*)::int as n from billing_orders where tenant_id = ${c.tenantId}`)).rows[0]).toEqual({ n: 0 });
  });
});
