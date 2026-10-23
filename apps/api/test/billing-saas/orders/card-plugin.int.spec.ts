/**
 * v1.3 — «إضافة بطاقة جديدة» (`POST API.saas.subscriptionOrders.addCard`, docs/ODOO-ECMS-API.md §23.6) over the real HTTP
 * stack against the fake Odoo: the owner only, the center host only, no-store, 5 a minute; the order created in Odoo
 * first while it is a draft; start_card_tokenization with the center's card page as its return URL; the plugin URL
 * answered only as Fawry's plugin page (https on a FAWRY_REDIRECT_HOSTS host with its path — here the fake's loopback
 * page, outside production); the refusals (cart mode off, a payment live, paid, the card not offered, a v1.2 Odoo,
 * Odoo's Return URL Pattern, a plugin URL off the allowlist, Odoo down); then the round trip through the fake Fawry
 * plugin back to the card page and `pay/card` `{tokenId}`.
 */
import { CARDS, startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API, addDays, cairoToday, type SaasCardAddResponse, type SaasOrderView, type SaasPayStep } from '@ecms/shared';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { BillingReadinessService } from '../../../src/commerce/billing/readiness.js';
import { orderById } from '../../../src/commerce/billing/orders/order-rows.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { sql } from 'drizzle-orm';
import { PLATFORM } from '../harness.js';

const t = await startCartHarness();
const h = t.h;

describe.skipIf(!h.up)('«إضافة بطاقة جديدة»: pay/card/add (integration, fake Odoo v1.3)', () => {
  let center: Awaited<ReturnType<typeof h.provisionCenter>>;
  let ref = '';
  const as = () => ({ host: center.host, token: center.ownerToken });
  const add = (o: Partial<Parameters<typeof h.call>[2]> = {}) => h.call<SaasCardAddResponse & { code?: string; details?: Record<string, unknown> }>('POST', API.saas.subscriptionOrders.addCard(ref), { ...as(), body: {}, ...o });
  const view = async () => (await h.call<SaasOrderView>('GET', API.saas.subscriptionOrders.order(ref), as())).body;
  /** ECMS keeps an order's methods a minute (list_payment_methods): forgotten after a test flips Odoo's setup */
  const forgetMethods = () => (t.pay as unknown as { methodsCache: Map<string, unknown> }).methodsCache.clear();
  const fresh = async () => {
    // a test before paid the center's order (its next period pending): that period has started — Phase 10 review #1
    // refuses a period after a pending one (checkout_blocked renewal_paid)
    await platformDb().execute(sql`update subscriptions set pending_plan_id = null, pending_from = null where tenant_id = ${center.tenantId}`);
    const r = await h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { ...as(), body: { period: 'month' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    ref = r.body.order.ref;
  };

  beforeAll(async () => {
    await t.boot();
    center = await h.provisionCenter('01022233366');
    await h.app.get(CenterBillingService).saveDetails(center.tenantId, center.ownerId, {
      legalName: 'مركز البطاقات', legalNameEn: 'Cards Center', phoneE164: '+201022233366', email: null, taxId: null, nationalId: null, address: null, lang: 'ar',
    });
    await fresh();
  }, 120_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    forgetMethods();
  });

  it('the owner gets Fawry\'s plugin page for this order: the card page as Odoo\'s return URL, the owner\'s language, no-store', async () => {
    const r = await add({ headers: { 'accept-language': 'en' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['expiresAt', 'pluginUrl']);
    const u = new URL(r.body.pluginUrl);
    expect(u.pathname).toBe('/atfawry/plugin/card-token');
    expect(u.searchParams.get('locale')).toBe('en');
    expect(Date.parse(r.body.expiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(String(r.headers['cache-control'])).toContain('no-store');
    expect(r.headers['pragma']).toBe('no-cache');
    const call = h.odoo.fake.callsOf('start_card_tokenization').at(-1)!;
    expect(Object.keys(call.data).sort()).toEqual(['ecms_order_ref', 'lang', 'return_url']);
    expect(call.data).toMatchObject({ ecms_order_ref: ref, lang: 'en' });
    expect(String(call.data['return_url'])).toMatch(new RegExp(`^http://${center.host.replace(/\./g, '\\.')}:\\d+/admin/subscription/pay/${ref}/card$`));
    expect(h.odoo.fake.cardSessionList().at(-1)).toMatchObject({ orderRef: ref, state: 'open', lang: 'en' });
    // recorded as an order event and in the call log (never the plugin URL)
    const ev = (await platformDb().execute(`select type, outcome from billing_events where order_ref = '${ref}' and type = 'card_add:start'`)).rows as { outcome: string }[];
    expect(ev.map((e) => e.outcome)).toEqual([`owner:${center.ownerId}`]);
    const logged = (await platformDb().execute(`select t::text as x from billing_calls t where callname = 'start_card_tokenization'`)).rows as { x: string }[];
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.map((l) => l.x).join('\n')).not.toContain('atfawry');
  });

  it('owner only, center host only, 5 a minute per host and address', async () => {
    const staff = await add({ token: center.staffToken });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('owner_only');
    const platform = await add({ host: PLATFORM });
    expect(platform.status).toBe(404);
    const anon = await add({ token: undefined });
    expect(anon.status).toBe(401);
    const ip = { 'x-forwarded-for': '198.18.7.7' };
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await add({ headers: ip })).status);
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes[5]).toBe(429);
  });

  it('a draft order is created in Odoo first (as pay/card), then the plugin opens', async () => {
    const c = await t.center();
    const prices = await h.prices();
    const start = addDays(cairoToday(), 5);
    const r = await runInPlatformTx((tx) => t.issuer.offer({
      subscriptionId: c.subscriptionId, kind: 'initial', priceId: prices.month, periodStart: start, periodEnd: saasPeriodEnd(start, 'month'), dueDate: start, actor: 'owner:1',
    }, tx), platformDb());
    if (!r.ok) throw new Error(`offer: ${r.reason}`);
    const draft = (await orderById(platformDb(), r.orderId))!;
    expect(draft.state).toBe('draft');
    const before = h.odoo.fake.callsOf('create_order').length;
    const a = await t.pay.addCard(c.tenantId, 1, draft.ref, 'ar');
    expect(a.pluginUrl).toContain('/atfawry/plugin/card-token?');
    expect(h.odoo.fake.callsOf('create_order').length).toBe(before + 1);
    expect((await orderById(platformDb(), r.orderId))!.state).toBe('awaiting_payment');
    expect(h.odoo.fake.callsOf('start_card_tokenization').at(-1)!.data['ecms_order_ref']).toBe(draft.ref);
  });

  it('refusals: cart mode off, a live payment, the card not offered, a v1.2 Odoo, the Return URL Pattern, a plugin URL off the allowlist, Odoo down', async () => {
    await t.mode('invoice');
    expect((await add()).body.code).toBe('cart_mode_off');
    await t.mode('cart');

    // a reference is live: no card may be added meanwhile
    expect((await h.call<SaasPayStep>('POST', API.saas.subscriptionOrders.payReference(ref), as())).body.step).toBe('reference');
    const live = await add();
    expect(live.status).toBe(409);
    expect(live.body.code).toBe('payment_in_progress');
    expect((await h.call('POST', API.saas.subscriptionOrders.reset(ref), as())).status).toBe(200);

    // the client offers no card (an express_checkout provider): method_unavailable — from Odoo while ECMS's list of
    // the order's methods is a minute old, then without asking Odoo's plugin at all
    h.odoo.fake.env.cardMode = 'express_checkout';
    forgetMethods();
    await fresh();
    const none = await add();
    expect(none.status).toBe(422);
    expect(none.body.code).toBe('method_unavailable');
    const n = h.odoo.fake.callsOf('start_card_tokenization').length;
    expect((await add()).body.code).toBe('method_unavailable');
    expect(h.odoo.fake.callsOf('start_card_tokenization').length).toBe(n);
    h.odoo.fake.env.cardMode = 'server_side';

    // a v1.2 Odoo (the card typed in ECMS): the card is not a method any more
    h.odoo.fake.env.cardEntry = 'native';
    await h.app.get(OdooService).ping();
    forgetMethods();
    await fresh();
    expect((await view()).methods.map((m) => m.code)).toEqual(['pay_at_fawry', 'wallet', 'myfawry']);
    expect((await add()).body.code).toBe('method_unavailable');
    const billing = await h.call<{ cart: { methods: string[]; cardEntry: string } }>('GET', API.saas.subscriptionBilling.view, as());
    // the cart view and the readiness item say why the card is not offered
    expect(billing.body.cart).toMatchObject({ cardEntry: 'native' });
    expect(billing.body.cart.methods).not.toContain('card');
    const ready = await h.app.get(BillingReadinessService).check();
    expect(ready.items.find((i) => i.key === 'cart_methods')).toMatchObject({ ok: true, detail: 'pay_at_fawry, wallet, myfawry · card: card_entry native' });
    h.odoo.fake.env.cardEntry = 'fawry_plugin';
    await h.app.get(OdooService).ping();
    forgetMethods();
    await fresh();

    // Odoo refuses ECMS's card page as its return URL: 503, a critical setup alert
    h.odoo.fake.env.returnUrlPattern = '^https://nowhere\\.example/';
    const pattern = await add();
    expect(pattern.status).toBe(503);
    expect(pattern.body.code).toBe('billing_unavailable');
    expect((await t.alerts('billing_card_setup')).map((a) => a.subject)).toContain('return_url');
    h.odoo.fake.env.returnUrlPattern = FAKE_PATTERN;

    // Odoo answers a page that is not Fawry's plugin: never answered (503), alerted, never logged
    for (const bad of ['https://evil.example/atfawry/plugin/card-token?x=1', 'https://www.atfawry.com/ECommercePlugin/addCard/creatCardToken.jsp', 'http://127.0.0.1:1/somewhere', 'javascript:alert(1)']) {
      h.odoo.fake.env.pluginUrl = bad;
      const r = await add();
      expect(r.status, bad).toBe(503);
      expect(JSON.stringify(r.body)).not.toContain('evil');
    }
    expect((await t.alerts('billing_card_setup')).map((a) => a.subject)).toContain('plugin_url');
    // Fawry's real hosts are accepted as they are
    h.odoo.fake.env.pluginUrl = 'https://atfawry.fawrystaging.com/atfawry/plugin/card-token?accNo=x&customerProfileId=1&returnUrl=https%3A%2F%2Fodoo.example%2Fecms%2Ffawry%2Fcard%2Freturn%2Fn&locale=ar';
    expect((await add()).body.pluginUrl).toBe(h.odoo.fake.env.pluginUrl);
    h.odoo.fake.env.pluginUrl = null;

    // Odoo down / a v1.2 cart addon that does not know the call: 503
    h.odoo.fake.faults.push({ callname: 'start_card_tokenization', kind: 'http500' });
    expect((await add()).status).toBe(503);
  });

  it('paid meanwhile in Odoo: the add is refused and the order pulled (paid)', async () => {
    await fresh();
    h.odoo.fake.orderPay(ref);
    const r = await add();
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('order_state_conflict');
    expect((await view()).order.state).toBe('paid');
    await t.settle();
  });

  it('the round trip: the plugin → Odoo\'s return → the card page with the token → pay/card {tokenId} → 3DS → paid', async () => {
    await fresh();
    const a = await add();
    expect(a.status).toBe(200);
    const back = await t.plugin(a.body.pluginUrl, CARDS.threeDs);
    expect(back.hostname).toBe(center.host);
    expect(back.pathname).toBe(`/admin/subscription/pay/${ref}/card`);
    expect(back.searchParams.get('card')).toBe('added');
    const tokenId = Number(back.searchParams.get('token_id'));
    const cards = await h.call<{ savedCards: { tokenId: number; lastFour: string }[] }>('GET', API.saas.subscriptionOrders.savedCards(ref), as());
    expect(cards.body.savedCards).toEqual([expect.objectContaining({ tokenId, lastFour: '0002', brand: 'visa' })]);
    const step = await h.call<SaasPayStep>('POST', API.saas.subscriptionOrders.payCard(ref), { ...as(), body: { tokenId } });
    expect(step.status, JSON.stringify(step.body)).toBe(200);
    expect(step.body.step).toBe('redirect_3ds');
    t.threeDs(ref, true);
    await t.settle();
    const polled = await h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.poll(ref), as());
    expect(polled.body.order).toMatchObject({ state: 'paid', attempt: { method: 'card', tokenId } });
    // a failed return names its reason (cancelled on Fawry's page)
    await fresh();
    const c = await add();
    const cancelled = await t.plugin(c.body.pluginUrl, CARDS.threeDs, { cancel: true });
    expect([...cancelled.searchParams.entries()]).toEqual([['card', 'failed'], ['reason', 'cancelled']]);
    const refused = await t.plugin((await add()).body.pluginUrl, CARDS.refused);
    expect(refused.searchParams.get('reason')).toBe('declined');
    // «إزالة»: the saved card archived
    expect((await h.call('DELETE', API.saas.subscriptionOrders.deleteSavedCard(tokenId), as())).status).toBe(204);
    expect((await h.call<{ savedCards: unknown[] }>('GET', API.saas.subscriptionOrders.savedCards(ref), as())).body.savedCards).toEqual([]);
  });
});

const FAKE_PATTERN = '^https?://([a-z0-9-]+\\.)?(ecms\\.tadreb\\.live|ecms\\.localhost)(:[0-9]+)?/';
