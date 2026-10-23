/**
 * The Odoo service products (docs/ODOO-ECMS-API.md §10.3, v1.4 §24.2): one product per environment company and code.
 *  - a plan price: `plan_prices.odoo_product_code`, else `ECMS-STD-M` / `ECMS-STD-Y` (saasDefaultOdooProductCode — the
 *    Basic plan's; from Phase 10 the price hooks refuse an empty code for any other plan: plans.hooks.ts);
 *  - an add-on price: `addon_prices.odoo_product_code` (required, no fallback: the storage pack ECMS-STG5-M / -Y).
 * The price itself travels with each create_invoice / create_order line, so a product only carries its names and period;
 * a change of either is a new op key (the first 12 hex of their hash), the same data the same key (Odoo replays). Phase 10
 * names EVERY plan's product with its plan («اشتراك ECMS Pro (الباقة الأساسية) الشهري», §24.2): the Basic product is
 * renamed by that new key on the next order.
 */
import { SAAS_ODOO_PRODUCT_CODE_RE, saasDefaultOdooProductCode, type L, type OdooEnvironment, type SaasPeriod } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { PlatformConn } from '../../db/types.js';
import type { PlanRow, PriceRow } from '../plans/plans.service.js';
import { productOpKey } from './keys.js';
import { ensureOp } from './ops.js';

/** The Odoo product code of a plan price. */
export function productCodeOf(price: Pick<PriceRow, 'odooProductCode' | 'period'>): string {
  const code = price.odooProductCode?.trim();
  return code && SAAS_ODOO_PRODUCT_CODE_RE.test(code) ? code : saasDefaultOdooProductCode(price.period);
}

/** A plan product's names (≤ 128 each): «اشتراك ECMS Pro (باقة التعلّم) الشهري» / «ECMS Pro (Learning plan) monthly subscription». */
export function productName(plan: Pick<PlanRow, 'code' | 'name'>, period: SaasPeriod): L {
  const ar = plan.name.ar || plan.code;
  const en = plan.name.en || plan.name.ar || plan.code;
  return {
    ar: `اشتراك ECMS Pro (${ar}) ${period === 'year' ? 'السنوي' : 'الشهري'}`.slice(0, 128),
    en: `ECMS Pro (${en}) ${period === 'year' ? 'yearly' : 'monthly'} subscription`.slice(0, 128),
  };
}

/** An add-on product's names (≤ 128 each): «مساحة تعلّم إضافية 5 جيجابايت — شهري» / «Extra learning storage 5 GB — monthly». */
export function addonProductName(addon: { code: string; name: L }, period: SaasPeriod): L {
  const ar = addon.name.ar || addon.code;
  const en = addon.name.en || addon.name.ar || addon.code;
  return {
    ar: `${ar} — ${period === 'year' ? 'سنوي' : 'شهري'}`.slice(0, 128),
    en: `${en} — ${period === 'year' ? 'yearly' : 'monthly'}`.slice(0, 128),
  };
}

async function ensureNamedProduct(tx: PlatformConn, environment: OdooEnvironment, code: string, name: L, period: SaasPeriod): Promise<string> {
  const key = productOpKey(environment, code, name, period);
  await ensureOp(tx, { kind: 'upsert_product', environment, subjectRef: code, opKey: key, params: { idempotency_key: key, code, name, period } });
  return code;
}

/** Queue the plan price's upsert_product unless the same data was already queued (any state: a failed one is re-queued on demand). */
export async function ensureProductOp(tx: PlatformConn, environment: OdooEnvironment, plan: Pick<PlanRow, 'code' | 'name'>, price: Pick<PriceRow, 'odooProductCode' | 'period'>): Promise<string> {
  return ensureNamedProduct(tx, environment, productCodeOf(price), productName(plan, price.period), price.period);
}

/** The same for an add-on price (its own code, no fallback). */
export async function ensureAddonProductOp(tx: PlatformConn, environment: OdooEnvironment, addon: { code: string; name: L }, price: { odooProductCode: string; period: SaasPeriod }): Promise<string> {
  return ensureNamedProduct(tx, environment, price.odooProductCode, addonProductName(addon, price.period), price.period);
}

/** Whether a plan product (code + current names) was upserted successfully in `environment` (readiness `products_synced`). */
export async function productSynced(conn: PlatformConn, environment: OdooEnvironment, plan: Pick<PlanRow, 'code' | 'name'>, price: Pick<PriceRow, 'odooProductCode' | 'period'>): Promise<boolean> {
  const key = productOpKey(environment, productCodeOf(price), productName(plan, price.period), price.period);
  const r = await conn.execute(sql`select 1 from billing_ops where op_key = ${key} and state = 'done'`);
  return r.rows.length > 0;
}

/** The same for an add-on price. */
export async function addonProductSynced(conn: PlatformConn, environment: OdooEnvironment, addon: { code: string; name: L }, price: { odooProductCode: string; period: SaasPeriod }): Promise<boolean> {
  const key = productOpKey(environment, price.odooProductCode, addonProductName(addon, price.period), price.period);
  const r = await conn.execute(sql`select 1 from billing_ops where op_key = ${key} and state = 'done'`);
  return r.rows.length > 0;
}
