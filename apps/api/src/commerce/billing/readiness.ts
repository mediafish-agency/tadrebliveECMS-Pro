/**
 * «جاهزية الفوترة» — the billing readiness checklist (GET API.platform.billing.readiness, `integrations:test`; W4 renders
 * it). Every required item must pass before `billing.enabled` may be switched on in a production deployment (the
 * settings PUT asks this service through registerBillingEnableCheck, platform/settings). It pings Odoo and reads
 * get_config live (two reads, outside any transaction):
 *
 *   odoo_configured     ODOO_API_URL and ECMS_INSTANCE_ID are set
 *   credentials         the client keys are stored and open (cli/odoo-credentials.ts)
 *   callback_secret     the callback secret is stored (the doorbell answers 503 without it)
 *   ping_recent         a ping succeeded now
 *   billing_addon       get_config answers (an Odoo without the Phase 2 addon answers 404 / 501: §14 D1, D2)
 *   currency_egp        Phase 10 review 2: get_config's currency is EGP (required; an order or a payment in another
 *                       currency is never offered nor applied — order-apply.ts)
 *   journal · tax · outstanding_account · portal_payment   the ping checklist (§8)
 *   providers_enabled   ≥ 1 provider; in production every one `enabled` (§14 D4, odooBillingReady)
 *   prices_set          every active billable plan has an active price
 *   products_synced     each active plan price's and (Phase 10) each active add-on price's Odoo product was upserted in
 *                       this environment (informative: the issuer queues it before the first invoice / order)
 *   totp_enrolled       every active console account of a TOTP_REQUIRED_ROLES role (owner, accounting) has TOTP on
 *                       (`platform_admins.totp_enabled`, A4); the detail counts who has not
 *   clock_skew          |Odoo's clock − ours| ≤ 120 s (callbacks are refused beyond ±300 s)
 *   callback_seen       a signed callback has arrived (informative until the first payment)
 *   cart_api            cart payments: get_config.cart says the cart addon answers (`available`)
 *   cart_methods        cart payments: at least one method in get_config.cart.methods — what list_payment_methods
 *                       offers (Odoo leaves out express_checkout providers and, in production, providers not enabled);
 *                       v1.3: the card counts only when `card_entry` is `fawry_plugin` — else the detail says why
 *                       (`card: card_entry native` from a v1.2 cart addon, or `unknown`)
 *   product_codes       Phase 10: every active plan / add-on price has its OWN mediafish product code (a plan other than
 *                       `standard` never falls back to ECMS-STD-*), unique across all of them (required; the detail names
 *                       the offending codes / plans)
 *   addon_prices_set    Phase 10: every active public add-on has an active price for each period its plans sell (required)
 *   cart_lines          Phase 10: get_config.cart.lines (v1.4) — informative: without it packs and mid-period changes are
 *                       not offered, a plan alone is sold as one v1.3 product
 * In invoice mode (`billing.mode`) the two cart items are informative and `portal_payment` is required (Phase 2 as
 * before); in cart mode the cart items are required and `portal_payment` is informative (the owner never pays on
 * Odoo's portal page). B4's mode switch (invoice → cart) needs both cart items green.
 */
import { Injectable } from '@nestjs/common';
import { SAAS_CURRENCY, TOTP_REQUIRED_ROLES, type OdooPingResult, type SaasBillingReadiness, type SaasReadinessKey } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { platformDb } from '../../db/platform-db.js';
import { getSetting } from '../settings/platform-settings.js';
import { loadOdooCallbackSecret, loadOdooCredentials } from '../odoo/credentials.js';
import { OdooService } from '../odoo/odoo.service.js';
import { currentBillingEnv } from './deployment.js';
import { addonProductSynced, productCodeOf, productSynced } from './products.js';
import { readPlanEntitlements, type PlanEntitlementKey } from '@ecms/shared';

const MAX_SKEW_SEC = 120;

@Injectable()
export class BillingReadinessService {
  constructor(private readonly odoo: OdooService) {}

  async check(now: Date = new Date()): Promise<SaasBillingReadiness> {
    const environment = currentBillingEnv();
    const e = env();
    const cart = (await getSetting('billing', platformDb())).mode === 'cart';
    const items: SaasBillingReadiness['items'] = [];
    const add = (key: SaasReadinessKey, ok: boolean, detail: string | null = null, required = true) => items.push({ key, ok, required, detail });

    add('odoo_configured', !!e.ODOO_API_URL && !!e.ECMS_INSTANCE_ID, e.ODOO_API_URL ? safeHost(e.ODOO_API_URL) : null);
    add('credentials', !!(await loadOdooCredentials(platformDb())));
    add('callback_secret', !!(await loadOdooCallbackSecret(platformDb())));

    // withCart: the cart-mode checklist is recorded too (B4's invoice → cart switch asks this service first)
    const ping: OdooPingResult = await this.odoo.ping({ withCart: true });
    add('ping_recent', ping.ok, ping.ok ? ping.checkedAt : ping.error);
    // ping() read get_config right after a healthy ping (its cart part): reused here, no second call
    const cfg = ping.ok ? await this.odoo.config(60_000) : { data: null, error: ping.error };
    add('billing_addon', !!cfg.data, cfg.data ? null : cfg.error);
    // mediafish review: every price, line and payment is EGP — another currency is never applied nor offered (required)
    add('currency_egp', cfg.data?.currency === SAAS_CURRENCY, cfg.data && cfg.data.currency !== SAAS_CURRENCY ? cfg.data.currency : null);
    add('journal', ping.ok && ping.journalOk, ping.journal?.code ?? null);
    add('tax', ping.ok && ping.taxOk, ping.tax ? `${ping.tax.amount}%` : null);
    add('outstanding_account', ping.ok && ping.outstandingAccountOk);
    add('portal_payment', ping.ok && ping.portalPaymentEnabled, null, !cart);
    const providersOk = ping.ok && ping.providers.length > 0 && (environment !== 'production' || ping.providers.every((p) => p.state === 'enabled'));
    add('providers_enabled', providersOk, ping.providers.map((p) => `${p.code}:${p.state}`).join(', ') || null);

    const prices = await platformDb().execute(sql`
      select p.id as plan_id, p.code, p.name, pp.id as price_id, pp.period, pp.odoo_product_code
        from plans p left join plan_prices pp on pp.plan_id = p.id and pp.active
       where p.active and p.billable order by p.id, pp.period`);
    const rows = prices.rows as { plan_id: number; code: string; name: { ar: string; en: string }; price_id: number | null; period: 'month' | 'year' | null; odoo_product_code: string | null }[];
    const plansWithout = [...new Set(rows.filter((r) => !rows.some((x) => x.plan_id === r.plan_id && x.price_id)).map((r) => r.code))];
    add('prices_set', rows.length > 0 && plansWithout.length === 0, plansWithout.length ? plansWithout.join(', ') : `${rows.filter((r) => r.price_id).length}`);
    let unsynced = 0;
    for (const r of rows) {
      if (!r.price_id || !r.period) continue;
      if (!(await productSynced(platformDb(), environment, { code: r.code, name: r.name }, { odooProductCode: r.odoo_product_code, period: r.period }))) unsynced++;
    }
    // Phase 10: the add-ons' products too (each active price of an active add-on: its own code, ECMS-STG5-*)
    const addonPrices = await platformDb().execute(sql`select a.code, a.name, ap.period, ap.odoo_product_code from addon_prices ap join addons a on a.id = ap.addon_id
      where ap.active and a.active order by a.id, ap.period`);
    for (const r of addonPrices.rows as { code: string; name: { ar: string; en: string }; period: 'month' | 'year'; odoo_product_code: string }[]) {
      if (!(await addonProductSynced(platformDb(), environment, { code: r.code, name: r.name }, { odooProductCode: r.odoo_product_code, period: r.period }))) unsynced++;
    }
    add('products_synced', unsynced === 0, unsynced ? `${unsynced}` : null, false);

    const totp = await platformDb().execute(sql`
      select count(*) filter (where not totp_enabled)::int as missing, count(*)::int as total
        from platform_admins where active and role = any(${sql.param([...TOTP_REQUIRED_ROLES])}::text[])`);
    const t = totp.rows[0] as { missing: number; total: number };
    add('totp_enrolled', Number(t.total) > 0 && Number(t.missing) === 0, `${Number(t.total) - Number(t.missing)}/${Number(t.total)}`);

    add('clock_skew', ping.ok && ping.clockSkewSec !== null && Math.abs(ping.clockSkewSec) <= MAX_SKEW_SEC, ping.clockSkewSec === null ? null : `${ping.clockSkewSec}s`);
    const cb = await platformDb().execute(sql`select last_callback_at as at from billing_cursor where id = 1`);
    const at = (cb.rows[0] as { at: Date | string | null } | undefined)?.at ?? null;
    add('callback_seen', !!at, at ? new Date(at).toISOString() : null, false);

    // cart payments (v1.2 §19.6): required in cart mode only
    const cartCfg = cfg.data?.cart ?? null;
    add('cart_api', !!cartCfg?.available, cartCfg ? (cartCfg.available ? 'available' : 'unavailable') : null, cart);
    // v1.3: a card method Odoo has (card_mode set) is offered only with Fawry's plugin; the detail names why it is not
    const cardOff = cartCfg && cartCfg.card_mode && cartCfg.card_entry !== 'fawry_plugin' ? `card: card_entry ${cartCfg.card_entry}` : null;
    const listed = cartCfg?.methods.length ? cartCfg.methods.join(', ') : null;
    add('cart_methods', (cartCfg?.methods.length ?? 0) > 0, [listed, cardOff].filter(Boolean).join(' · ') || null, cart);

    // Phase 10: own, unique product codes; the add-ons priced for every period their plans sell; mediafish's lines
    const codes = await this.productCodes(rows);
    add('product_codes', codes.length === 0, codes.length ? codes.join(', ') : null);
    const missing = await this.addonPricesMissing(rows);
    add('addon_prices_set', missing.length === 0, missing.length ? missing.join(', ') : null);
    add('cart_lines', cartCfg?.lines === true, cartCfg?.lines ? `${cartCfg.max_lines ?? 10}` : null, false);

    return { environment, ready: items.every((i) => !i.required || i.ok), items, checkedAt: now.toISOString() };
  }

  /** The active prices whose product code is missing (a plan other than `standard`) or shared (`code:…` / `missing:<plan>`). */
  private async productCodes(rows: { plan_id: number; code: string; price_id: number | null; period: 'month' | 'year' | null; odoo_product_code: string | null }[]): Promise<string[]> {
    const out: string[] = [];
    const seen = new Map<string, string>();
    for (const r of rows) {
      if (!r.price_id || !r.period) continue;
      if (!r.odoo_product_code?.trim() && r.code !== 'standard') {
        out.push(`missing:${r.code}`);
        continue;
      }
      const code = productCodeOf({ odooProductCode: r.odoo_product_code, period: r.period });
      const who = `${r.code}/${r.period}`;
      if (seen.has(code) && seen.get(code) !== who) out.push(`duplicate:${code}`);
      seen.set(code, who);
    }
    const a = await platformDb().execute(sql`select a.code, ap.period, ap.odoo_product_code as code2 from addon_prices ap join addons a on a.id = ap.addon_id
      where ap.active and a.active order by a.id, ap.period`);
    for (const r of a.rows as { code: string; period: string; code2: string }[]) {
      const who = `${r.code}/${r.period}`;
      if (seen.has(r.code2) && seen.get(r.code2) !== who) out.push(`duplicate:${r.code2}`);
      seen.set(r.code2, who);
    }
    return [...new Set(out)];
  }

  /** `<add-on>/<period>` for each period a plan allowing the add-on sells and the add-on has no active price for. */
  private async addonPricesMissing(rows: { plan_id: number; price_id: number | null; period: 'month' | 'year' | null }[]): Promise<string[]> {
    const plans = await platformDb().execute(sql`select id, entitlements from plans where active and billable`);
    const ents = new Map((plans.rows as { id: number; entitlements: unknown }[]).map((p) => [Number(p.id), readPlanEntitlements(p.entitlements)]));
    const addons = await platformDb().execute(sql`select a.id, a.code, a.requires_entitlement as req,
        coalesce(array_agg(ap.period) filter (where ap.id is not null), '{}') as periods
      from addons a left join addon_prices ap on ap.addon_id = a.id and ap.active where a.active and a.is_public group by a.id order by a.id`);
    const out: string[] = [];
    for (const a of addons.rows as { code: string; req: PlanEntitlementKey | null; periods: string[] }[]) {
      const sold = new Set(rows.filter((r) => r.price_id && r.period && (!a.req || ents.get(Number(r.plan_id))?.[a.req])).map((r) => r.period!));
      for (const p of sold) if (!a.periods.includes(p)) out.push(`${a.code}/${p}`);
    }
    return out;
  }
}

const safeHost = (url: string): string | null => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};
