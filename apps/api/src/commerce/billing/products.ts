/**
 * The Odoo service product of a price (docs/ODOO-ECMS-API.md §10.3): one product per environment company and code —
 * `plan_prices.odoo_product_code`, else `ECMS-STD-M` / `ECMS-STD-Y` (saasDefaultOdooProductCode). The price itself
 * travels with each create_invoice, so a product only carries its names and period; a change of either is a new op
 * key (the first 12 hex of their hash), the same data the same key (Odoo replays).
 */
import { SAAS_ODOO_PRODUCT_CODE_RE, SAAS_STANDARD_PLAN, saasDefaultOdooProductCode, type L, type OdooEnvironment, type SaasPeriod } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { PlatformConn } from '../../db/types.js';
import type { PlanRow, PriceRow } from '../plans/plans.service.js';
import { productOpKey } from './keys.js';
import { ensureOp } from './ops.js';

/** The Odoo product code of a price. */
export function productCodeOf(price: Pick<PriceRow, 'odooProductCode' | 'period'>): string {
  const code = price.odooProductCode?.trim();
  return code && SAAS_ODOO_PRODUCT_CODE_RE.test(code) ? code : saasDefaultOdooProductCode(price.period);
}

/** The product's names (≤ 128 each): «اشتراك ECMS Pro الشهري» / «ECMS Pro monthly subscription», with the plan for other plans. */
export function productName(plan: Pick<PlanRow, 'code' | 'name'>, period: SaasPeriod): L {
  const tag = plan.code === SAAS_STANDARD_PLAN ? '' : ` (${plan.name.ar || plan.code})`;
  const tagEn = plan.code === SAAS_STANDARD_PLAN ? '' : ` (${plan.name.en || plan.name.ar || plan.code})`;
  return {
    ar: `اشتراك ECMS Pro${tag} ${period === 'year' ? 'السنوي' : 'الشهري'}`.slice(0, 128),
    en: `ECMS Pro${tagEn} ${period === 'year' ? 'yearly' : 'monthly'} subscription`.slice(0, 128),
  };
}

/** Queue the price's upsert_product unless the same data was already queued (any state: a failed one is re-queued on demand). */
export async function ensureProductOp(tx: PlatformConn, environment: OdooEnvironment, plan: Pick<PlanRow, 'code' | 'name'>, price: Pick<PriceRow, 'odooProductCode' | 'period'>): Promise<string> {
  const code = productCodeOf(price);
  const name = productName(plan, price.period);
  const key = productOpKey(environment, code, name, price.period);
  await ensureOp(tx, { kind: 'upsert_product', environment, subjectRef: code, opKey: key, params: { idempotency_key: key, code, name, period: price.period } });
  return code;
}

/** Whether a product (code + current names) was upserted successfully in `environment` (readiness `products_synced`). */
export async function productSynced(conn: PlatformConn, environment: OdooEnvironment, plan: Pick<PlanRow, 'code' | 'name'>, price: Pick<PriceRow, 'odooProductCode' | 'period'>): Promise<boolean> {
  const key = productOpKey(environment, productCodeOf(price), productName(plan, price.period), price.period);
  const r = await conn.execute(sql`select 1 from billing_ops where op_key = ${key} and state = 'done'`);
  return r.rows.length > 0;
}
