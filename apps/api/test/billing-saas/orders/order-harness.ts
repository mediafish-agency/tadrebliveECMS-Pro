/**
 * The cart specs' helpers (B1 / B2) on top of the billing harness (../harness.ts): cart mode on, the fake's v1.2 cart,
 * short per-call timeouts, a center ready to pay (billing details, an order of 1140 created in Odoo), the counts the
 * money assertions need (mirror invoices, sink calls, `paid` subscription events per order), and the fake's controls.
 * Import it FIRST in a spec (it imports the harness, which must come first).
 */
import { startBillingHarness, type BillingHarness, type HarnessOptions } from '../harness.js';
import { addDays, cairoToday, type OdooEnvironment, type SaasOrderView } from '@ecms/shared';
import type { PayInput } from '../../../src/commerce/billing/orders/order-payment.service.js';
import { sql } from 'drizzle-orm';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { OrderPaymentService } from '../../../src/commerce/billing/orders/order-payment.service.js';
import { SaasOrderIssuerService } from '../../../src/commerce/billing/orders/order-issuer.js';
import { orderByRef, type OrderRow } from '../../../src/commerce/billing/orders/order-rows.js';
import { OdooService, setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { env } from '../../../src/config/env.js';
import { platformDb } from '../../../src/db/platform-db.js';

export { startBillingHarness };

export const DETAILS = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};
/**
 * The fake plugin's test cards (fake-odoo-server.ts PLUGIN_CARDS; v1.3): a card is added on Fawry's plugin page, then its
 * TOKEN is charged — threeDs / mastercard through the 3DS page, frictionless paid at once, declined refused at the
 * charge (402 declined), unanswered answered 502 provider_error with the attempt pending; refused never becomes a token
 * (the plugin answers reason=declined).
 */
export const CARDS = {
  threeDs: '4000000000000002', mastercard: '5123450000000008', frictionless: '4111111111111111', declined: '4000000000000010', unanswered: '4000000000000101',
  refused: '4000000000000069',
} as const;

export async function startCartHarness(opts: HarnessOptions = {}) {
  const h = await startBillingHarness(opts);
  const t = {
    h,
    get worker() {
      return h.app.get(BillingWorker);
    },
    get pay() {
      return h.app.get(OrderPaymentService);
    },
    get billing() {
      return h.app.get(CenterBillingService);
    },
    get issuer() {
      return h.app.get(SaasOrderIssuerService);
    },
    /** cart mode on (billing enabled, a fresh ping), the fake's cart in its defaults, the client's short timeouts */
    async boot(): Promise<void> {
      if (!h.up) return;
      setOdooClientOptionsForTests({
        url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000,
        callTimeoutsMs: { init_payment: 3_000, reset_payment: 3_000, cancel_order: 3_000, poll_payment: 3_000, start_card_tokenization: 3_000 },
      });
      h.app.get(BillingWorker).autoWake = false;
      await h.prices();
      await h.enableBilling();
      await t.mode('cart');
      // the cart-mode checklist (get_config.cart) recorded by a ping in cart mode (billing_cursor.last_ping_cart_ok)
      await h.app.get(OdooService).ping();
    },
    async mode(mode: 'invoice' | 'cart', testTenantIds: number[] = []): Promise<void> {
      await putSetting('billing', { enabled: true, testTenantIds, mode }, platformDb());
    },
    /** the fake back to its defaults (the books stay), cart mode with a fresh ping, no faults, the kill switch off */
    async reset(): Promise<void> {
      h.resetOdoo();
      h.sink.reset();
      (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
      (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = 'test';
      h.app.get(BillingWorker).resume();
      await t.mode('cart');
      // a test may have recorded a failed cart checklist (the fake's cart off): a healthy one again
      await h.app.get(OdooService).ping();
    },
    /** the fake's callbacks delivered, then every due op worked (the worker never runs by itself here) */
    async settle(): Promise<void> {
      for (let i = 0; i < 3; i++) {
        await h.odoo.fake.settle();
        await h.app.get(BillingWorker).drain();
      }
    },
    /** a trialing center with billing details */
    async center(o: Parameters<BillingHarness['center']>[0] = {}) {
      const c = await h.center({ trialEndsAt: addDays(cairoToday(), 5), ...o });
      await h.app.get(CenterBillingService).saveDetails(c.tenantId, 1, DETAILS);
      return c;
    },
    /** a center and its order (created in Odoo): the view */
    async ready(o: Parameters<BillingHarness['center']>[0] = {}, period: 'month' | 'year' = 'month'): Promise<{ tenantId: number; subscriptionId: number; view: SaasOrderView; ref: string }> {
      const c = await t.center(o);
      const view = await h.app.get(OrderPaymentService).create(c.tenantId, 1, period);
      return { ...c, view, ref: view.order.ref };
    },
    order: async (ref: string): Promise<OrderRow> => (await orderByRef(platformDb(), ref))!,
    /** the fake's order (its transactions) */
    fakeOrder: (ref: string) => h.odoo.fake.orders.get(ref)!,
    /** the mirror invoices of an order */
    mirrors: async (orderId: number) => (await platformDb().execute(sql`select id, ref::text as ref, number, state, order_id, reconcile_status from billing_invoices where order_id = ${orderId}`)).rows as {
      id: number; ref: string; number: string; state: string; order_id: number; reconcile_status: string | null;
    }[],
    /** the sink calls of an order */
    sinkCalls: (orderId: number) => h.sink.paid.filter((f) => f.orderId === orderId).length,
    /** the subscription's applied `paid` events */
    paidEvents: async (subscriptionId: number) => Number(((await platformDb().execute(sql`select count(*)::int as n from subscription_events
      where subscription_id = ${subscriptionId} and kind = 'paid' and (details->>'applied')::boolean`)).rows[0] as { n: number }).n),
    payments: async (orderId: number) => (await platformDb().execute(sql`select invoice_id, order_id, amount::float8 as amount, method from billing_payments where order_id = ${orderId}`)).rows as {
      invoice_id: number; order_id: number; amount: number; method: string;
    }[],
    alerts: async (kind: string) => (await platformDb().execute(sql`select subject, severity, details from ops_alerts where kind = ${kind} order by id`)).rows as { subject: string; severity: string; details: Record<string, unknown> }[],
    /** a card of the order's customer saved as through Fawry's plugin (its token at the fake Fawry and in Odoo): its token id */
    savedCard: (ref: string, number: string = CARDS.threeDs): number => h.odoo.fake.addSavedCard(h.odoo.fake.orders.get(ref)!.customerRef, number).tokenId,
    /** pay() input of a card: a card of the customer saved through the plugin, charged by its token (v1.3) */
    card: (ref: string, number: string = CARDS.threeDs): PayInput => ({ method: 'card', tokenId: h.odoo.fake.addSavedCard(h.odoo.fake.orders.get(ref)!.customerRef, number).tokenId }),
    /**
     * The browser on Fawry's plugin page (the fake's, over HTTP): the card typed and posted, the plugin's multipart post
     * to Odoo's card return, its 303 — the Location (ECMS's card page with `card=added&token_id=…` / `card=failed&reason=…`).
     * `cancel`: «Cancel» (a GET of the plugin's returnUrl with nothing).
     */
    async plugin(pluginUrl: string, number: string = CARDS.threeDs, o: { cancel?: boolean } = {}): Promise<URL> {
      const q = new URL(pluginUrl).searchParams;
      const returnUrl = q.get('returnUrl') ?? '';
      let res: Response;
      if (o.cancel) res = await fetch(returnUrl, { redirect: 'manual' });
      else {
        const form = new URLSearchParams({ accNo: q.get('accNo') ?? '', customerProfileId: q.get('customerProfileId') ?? '', returnUrl, locale: q.get('locale') ?? '', cardNumber: number });
        const html = await (await fetch(new URL('/atfawry/plugin/card-token', pluginUrl), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).text();
        const body = new FormData();
        for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
          body.set(m[1]!, m[2]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
        }
        res = await fetch(returnUrl, { method: 'POST', body, redirect: 'manual' });
      }
      if (res.status !== 303) throw new Error(`card return: HTTP ${res.status}`);
      return new URL(res.headers.get('location')!);
    },
    /** the 3DS page answered (as the browser would through Fawry's return) */
    threeDs: (ref: string, approve = true) => {
      const tx = h.odoo.fake.orders.get(ref)!.txs.at(-1)!;
      h.odoo.fake.threeDs(tx.id, approve);
    },
  };
  return t;
}

export type CartHarness = Awaited<ReturnType<typeof startCartHarness>>;
