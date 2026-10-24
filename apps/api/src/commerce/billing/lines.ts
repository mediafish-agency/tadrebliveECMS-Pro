/**
 * Phase 10 «باقتان ومساحة إضافية» — the LINES of an order (cart mode) or an invoice-mode invoice (`billing_lines`,
 * platform migration 0018; @ecms/shared saas-plans.ts §4; docs/ODOO-ECMS-API.md v1.4 §24). ECMS decides the lines, stores
 * them ONCE with their document (never updated), and sends them to mediafish (create_order `lines[]`); Odoo never
 * prorates and books one invoice line per order line.
 *
 *  - a period document (initial / renewal / reactivation / manual): the plan line (the price's plan, quantity 1, the
 *    full-period price) + one line per add-on with a quantity (the add-on's active price for the period, × packs);
 *  - a `change` document: the prorated items of saasProrate() — the target plan's difference and / or the packs ADDED,
 *    for [today, the current period end];
 *  - Σ amount_gross of a document's lines = its expected_gross (piastre-exact: saasLineAmount / saasLinesTotal);
 *  - a document of an earlier release has no lines: it reads as ONE plan line (saasLegacyPlanLine) — never backfilled;
 *  - a MIRROR invoice has no lines of its own: its order's are read.
 * Pure helpers + plain queries (no DI): the issuers, the lifecycle, the endpoints and the console share them.
 */
import {
  SAAS_ADDON_LIMITS, readPlanEntitlements, saasLegacyPlanLine, saasLineAmount, saasLineDescription, saasLinesTotal, toPiastres,
  type L, type PlanEntitlementKey, type SaasLineDto, type SaasLineKind, type SaasPeriod, type SaasProratedItem,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { saasAddonPrices, saasAddons } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import type { PlanRow, PriceRow } from '../plans/plans.service.js';
import { productCodeOf } from './products.js';

export type AddonRow = typeof saasAddons.$inferSelect;
export type AddonPriceRow = typeof saasAddonPrices.$inferSelect;

/** One line as ECMS decides it (a billing_lines row before its insert; `lineNo` comes from its position). */
export interface LineDraft extends Omit<SaasLineDto, 'lineNo'> {
  planId: number | null;
  priceId: number | null;
  addonId: number | null;
  addonPriceId: number | null;
}

/** A stored line with its row ids (the product upserts and the lifecycle need them). */
export type StoredLine = SaasLineDto & Pick<LineDraft, 'planId' | 'priceId' | 'addonId' | 'addonPriceId'>;

/** An add-on of the catalog with its ACTIVE prices. */
export interface AddonEntry {
  addon: AddonRow;
  prices: AddonPriceRow[];
}

const num = (v: unknown): number => Number(v);
const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/* ------------------------------------------------------------------ the catalog */

/** The add-on catalog (every add-on; `prices` = the active ones, month first), by code. */
export async function addonCatalog(conn: PlatformConn): Promise<Map<string, AddonEntry>> {
  const a = await conn.execute(sql`
    select id, code, name, description, limit_key as "limitKey", unit_value as "unitValue", requires_entitlement as "requiresEntitlement",
      max_quantity as "maxQuantity", is_public as "isPublic", sort, active, created_at as "createdAt", updated_at as "updatedAt"
      from addons order by sort, id`);
  const p = await conn.execute(sql`
    select id, addon_id as "addonId", period, amount_gross::float8 as "amountGross", currency, active, valid_from as "validFrom",
      odoo_product_code as "odooProductCode", created_at as "createdAt"
      from addon_prices where active order by case period when 'month' then 0 else 1 end, id`);
  const prices = (p.rows as Record<string, unknown>[]).map((r) => ({ ...r, id: num(r['id']), addonId: num(r['addonId']), amountGross: num(r['amountGross']), validFrom: day(r['validFrom']) }) as unknown as AddonPriceRow);
  const out = new Map<string, AddonEntry>();
  for (const r of a.rows as Record<string, unknown>[]) {
    const addon = { ...r, id: num(r['id']), unitValue: num(r['unitValue']), maxQuantity: num(r['maxQuantity']), sort: num(r['sort']) } as unknown as AddonRow;
    out.set(addon.code, { addon, prices: prices.filter((x) => x.addonId === addon.id) });
  }
  return out;
}

/** The add-on's active price for a period type. */
export const addonPriceFor = (e: AddonEntry | undefined, period: SaasPeriod): AddonPriceRow | null => e?.prices.find((p) => p.period === period) ?? null;

/** Whether a plan's entitlements allow an add-on (`requires` null = any billable plan). */
export function planAllowsAddon(plan: Pick<PlanRow, 'entitlements' | 'billable'>, addon: Pick<AddonRow, 'requiresEntitlement'>): boolean {
  if (!plan.billable) return false;
  const req = addon.requiresEntitlement as PlanEntitlementKey | null;
  return !req || readPlanEntitlements(plan.entitlements)[req];
}

/* ------------------------------------------------------------------ building lines */

const describe = (l: Omit<LineDraft, 'description'>): L => saasLineDescription(l);

/** The plan line of a full period (quantity 1, the price as it is). */
export function planLine(plan: Pick<PlanRow, 'id' | 'code' | 'name'>, price: Pick<PriceRow, 'id' | 'period' | 'amountGross' | 'odooProductCode'>, start: string, end: string): LineDraft {
  const base: Omit<LineDraft, 'description'> = {
    kind: 'plan', code: plan.code, name: plan.name, productCode: productCodeOf(price), period: price.period, quantity: 1, unitGross: price.amountGross,
    amountGross: saasLineAmount(price.amountGross, 1), listGross: price.amountGross, prorated: false, periodStart: start, periodEnd: end, days: null,
    periodDays: null, planId: plan.id, priceId: price.id, addonId: null, addonPriceId: null,
  };
  return { ...base, description: describe(base) };
}

/** An add-on line of a full period (`quantity` packs at the price per pack). */
export function addonLine(addon: Pick<AddonRow, 'id' | 'code' | 'name'>, price: Pick<AddonPriceRow, 'id' | 'period' | 'amountGross' | 'odooProductCode'>, quantity: number, start: string, end: string): LineDraft {
  const base: Omit<LineDraft, 'description'> = {
    kind: 'addon', code: addon.code, name: addon.name, productCode: price.odooProductCode, period: price.period, quantity, unitGross: price.amountGross,
    amountGross: saasLineAmount(price.amountGross, quantity), listGross: price.amountGross, prorated: false, periodStart: start, periodEnd: end, days: null,
    periodDays: null, planId: null, priceId: null, addonId: addon.id, addonPriceId: price.id,
  };
  return { ...base, description: describe(base) };
}

export type LinesRefusal =
  | { refused: 'addon_not_found'; code: string }
  | { refused: 'addon_needs_plan'; code: string; requires: PlanEntitlementKey | null }
  | { refused: 'addon_max'; code: string; max: number }
  | { refused: 'price_not_set'; code: string };

/** A wanted add-on quantity is a whole number 0–100 (the line's own limit; `max_quantity` is checked against the catalog). */
export const validQuantity = (q: unknown): q is number => typeof q === 'number' && Number.isInteger(q) && q >= 0 && q <= SAAS_ADDON_LIMITS.maxLineQuantity;

/**
 * The lines of a full period: the plan line, then one line per add-on with a quantity > 0 (catalog order). Refused when
 * an add-on is unknown / inactive, the plan lacks its entitlement, the quantity passes its `max_quantity`, or it has no
 * active price for the period type. `opts.held` (review 2: an OWNER's document): the packs the center holds per add-on
 * — a non-public add-on is never sold by code, only renewed up to what is held (else `addon_not_found`).
 */
export function periodLines(
  catalog: Map<string, AddonEntry>, plan: Pick<PlanRow, 'id' | 'code' | 'name' | 'entitlements' | 'billable'>,
  price: Pick<PriceRow, 'id' | 'period' | 'amountGross' | 'odooProductCode'>, addons: Readonly<Record<string, number>>, start: string, end: string,
  opts: { held?: Readonly<Record<string, number>> } = {},
): LineDraft[] | LinesRefusal {
  const out: LineDraft[] = [planLine(plan, price, start, end)];
  for (const [code, q] of Object.entries(addons)) if (!catalog.has(code) && q > 0) return { refused: 'addon_not_found', code };
  for (const [code, e] of catalog) {
    const q = addons[code] ?? 0;
    if (!(q > 0)) continue;
    if (!e.addon.active) return { refused: 'addon_not_found', code };
    if (opts.held && !e.addon.isPublic && q > (opts.held[code] ?? 0)) return { refused: 'addon_not_found', code };
    if (!planAllowsAddon(plan, e.addon)) return { refused: 'addon_needs_plan', code, requires: (e.addon.requiresEntitlement as PlanEntitlementKey | null) ?? null };
    if (q > e.addon.maxQuantity) return { refused: 'addon_max', code, max: e.addon.maxQuantity };
    const p = addonPriceFor(e, price.period);
    if (!p) return { refused: 'price_not_set', code };
    out.push(addonLine(e.addon, p, q, start, end));
  }
  return out;
}

/**
 * The lines of a `change`: one per prorated item (saasProrate) — the target plan's line (its price row for the period,
 * its product), then the add-ons' (the pack's price row and product). `unitGross` is the prorated unit, `listGross` the
 * full-period figure it came from.
 */
export function changeLines(
  items: readonly SaasProratedItem[], plan: Pick<PlanRow, 'id' | 'code' | 'name'>, planPrice: Pick<PriceRow, 'id' | 'odooProductCode' | 'period'>,
  catalog: Map<string, AddonEntry>,
): LineDraft[] {
  return items.map((i) => {
    const kind: SaasLineKind = i.kind;
    const common = {
      kind, code: i.code, period: i.period, quantity: i.quantity, unitGross: i.unitGross, amountGross: saasLineAmount(i.unitGross, i.quantity), listGross: i.listGross,
      prorated: true, periodStart: i.start, periodEnd: i.end, days: i.days, periodDays: i.periodDays,
    };
    let base: Omit<LineDraft, 'description'>;
    if (kind === 'plan') {
      base = { ...common, name: plan.name, productCode: productCodeOf(planPrice), planId: plan.id, priceId: planPrice.id, addonId: null, addonPriceId: null };
    } else {
      const e = catalog.get(i.code)!;
      const p = addonPriceFor(e, i.period)!;
      base = { ...common, name: e.addon.name, productCode: p.odooProductCode, planId: null, priceId: null, addonId: e.addon.id, addonPriceId: p.id };
    }
    return { ...base, description: describe(base) };
  });
}

/** Σ of the lines' amounts (piastre-exact). */
export const linesTotal = (lines: readonly Pick<LineDraft, 'amountGross'>[]): number => saasLinesTotal(lines);

/* ------------------------------------------------------------------ storing and reading */

/** Store a document's lines (1–10), in the caller's transaction. */
export async function insertLines(tx: PlatformConn, owner: { orderId: number } | { invoiceId: number }, lines: readonly LineDraft[]): Promise<void> {
  if (lines.length < 1 || lines.length > SAAS_ADDON_LIMITS.maxLines) throw new Error(`a document has 1 to ${SAAS_ADDON_LIMITS.maxLines} lines (${lines.length})`);
  const orderId = 'orderId' in owner ? owner.orderId : null;
  const invoiceId = 'invoiceId' in owner ? owner.invoiceId : null;
  let n = 0;
  for (const l of lines) {
    n++;
    await tx.execute(sql`
      insert into billing_lines (order_id, invoice_id, line_no, kind, plan_id, price_id, addon_id, addon_price_id, product_code, period, quantity, unit_gross,
        amount_gross, list_gross, prorated, period_start, period_end, days, period_days, description)
      values (${orderId}, ${invoiceId}, ${n}, ${l.kind}, ${l.planId}, ${l.priceId}, ${l.addonId}, ${l.addonPriceId}, ${l.productCode}, ${l.period}, ${l.quantity},
        ${l.unitGross}, ${l.amountGross}, ${l.listGross}, ${l.prorated}, ${l.periodStart}::date, ${l.periodEnd}::date, ${l.days}, ${l.periodDays},
        ${JSON.stringify(l.description)}::jsonb)`);
  }
}

const lineCols = sql.raw(`l.id, l.order_id as "orderId", l.invoice_id as "invoiceId", l.line_no as "lineNo", l.kind, l.plan_id as "planId",
  l.price_id as "priceId", l.addon_id as "addonId", l.addon_price_id as "addonPriceId", l.product_code as "productCode", l.period, l.quantity,
  l.unit_gross::float8 as "unitGross", l.amount_gross::float8 as "amountGross", l.list_gross::float8 as "listGross", l.prorated,
  l.period_start as "periodStart", l.period_end as "periodEnd", l.days, l.period_days as "periodDays", l.description,
  coalesce(p.code, a.code) as code, coalesce(p.name, a.name) as name`);

function lineOf(r: Record<string, unknown>): StoredLine & { orderId: number | null; invoiceId: number | null } {
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return {
    orderId: n(r['orderId']), invoiceId: n(r['invoiceId']), lineNo: Number(r['lineNo']), kind: r['kind'] as SaasLineKind, code: String(r['code'] ?? ''),
    name: (r['name'] as L | null) ?? { ar: '', en: '' }, productCode: String(r['productCode']), period: r['period'] as SaasPeriod, quantity: Number(r['quantity']),
    unitGross: Number(r['unitGross']), amountGross: Number(r['amountGross']), listGross: Number(r['listGross']), prorated: r['prorated'] === true,
    periodStart: day(r['periodStart']), periodEnd: day(r['periodEnd']), days: n(r['days']), periodDays: n(r['periodDays']), description: r['description'] as L,
    planId: n(r['planId']), priceId: n(r['priceId']), addonId: n(r['addonId']), addonPriceId: n(r['addonPriceId']),
  };
}

/** The stored lines of documents (by order ids and invoice ids), in line order. */
async function linesWhere(conn: PlatformConn, orderIds: readonly number[], invoiceIds: readonly number[]) {
  if (!orderIds.length && !invoiceIds.length) return [];
  const r = await conn.execute(sql`
    select ${lineCols} from billing_lines l left join plans p on p.id = l.plan_id left join addons a on a.id = l.addon_id
     where l.order_id = any(${sql.param([...orderIds, -1])}::int[]) or l.invoice_id = any(${sql.param([...invoiceIds, -1])}::int[])
     order by l.order_id nulls last, l.invoice_id nulls last, l.line_no`);
  return (r.rows as Record<string, unknown>[]).map(lineOf);
}

/** The stored lines of one order or one (invoice-mode) invoice; empty for a document of an earlier release. */
export async function storedLines(conn: PlatformConn, owner: { orderId: number } | { invoiceId: number }): Promise<StoredLine[]> {
  return 'orderId' in owner ? linesWhere(conn, [owner.orderId], []) : linesWhere(conn, [], [owner.invoiceId]);
}

/** What a document needs to read as lines: its own id(s) and its plan facts (for the legacy line). */
export interface LineDoc {
  /** an order's id, or a MIRROR invoice's order (its lines are its order's) */
  orderId?: number | null;
  /** an invoice-mode invoice's id */
  invoiceId?: number | null;
  planId: number;
  priceId: number;
  period: SaasPeriod;
  periodStart: string;
  periodEnd: string;
  expectedGross: number;
}

/**
 * The lines of many documents at once (the DTOs): the stored ones, else the ONE legacy plan line (saasLegacyPlanLine:
 * its plan's code and name, its price's product). The answer is in the order of `docs`.
 */
export async function documentsLines(conn: PlatformConn, docs: readonly LineDoc[]): Promise<SaasLineDto[][]> {
  if (!docs.length) return [];
  const orderIds = docs.map((d) => d.orderId).filter((x): x is number => !!x);
  const invoiceIds = docs.filter((d) => !d.orderId && d.invoiceId).map((d) => d.invoiceId!);
  const rows = await linesWhere(conn, orderIds, invoiceIds);
  const missing = docs.filter((d) => !rows.some((l) => (d.orderId ? l.orderId === d.orderId : l.invoiceId === d.invoiceId)));
  const facts = new Map<number, { code: string; name: L; product: string }>();
  if (missing.length) {
    const r = await conn.execute(sql`
      select pp.id, p.code, p.name, pp.odoo_product_code as "odooProductCode", pp.period from plan_prices pp join plans p on p.id = pp.plan_id
       where pp.id = any(${sql.param([...new Set(missing.map((d) => d.priceId)), -1])}::int[])`);
    for (const x of r.rows as { id: number; code: string; name: L; odooProductCode: string | null; period: SaasPeriod }[]) {
      facts.set(Number(x.id), { code: x.code, name: x.name, product: productCodeOf({ odooProductCode: x.odooProductCode, period: x.period }) });
    }
  }
  return docs.map((d) => {
    const own = rows.filter((l) => (d.orderId ? l.orderId === d.orderId : l.invoiceId === d.invoiceId));
    if (own.length) return own.map(({ orderId: _o, invoiceId: _i, planId: _p, priceId: _pr, addonId: _a, addonPriceId: _ap, ...dto }) => dto);
    const f = facts.get(d.priceId) ?? { code: '', name: { ar: '', en: '' }, product: productCodeOf({ odooProductCode: null, period: d.period }) };
    return [saasLegacyPlanLine({ planCode: f.code, planName: f.name, productCode: f.product, period: d.period, periodStart: d.periodStart, periodEnd: d.periodEnd, expectedGross: d.expectedGross })];
  });
}

/** The LineDoc of an invoice row (a mirror reads its order's lines). */
export const invoiceLineDoc = (i: { id: number; orderId?: number | null; planId: number; priceId: number; period: SaasPeriod; periodStart: string; periodEnd: string; expectedGross: number }): LineDoc => ({
  orderId: i.orderId ?? null, invoiceId: i.id, planId: i.planId, priceId: i.priceId, period: i.period, periodStart: i.periodStart, periodEnd: i.periodEnd, expectedGross: i.expectedGross,
});

/** The LineDoc of an order row. */
export const orderLineDoc = (o: { id: number; planId: number; priceId: number; period: SaasPeriod; periodStart: string; periodEnd: string; expectedGross: number }): LineDoc => ({
  orderId: o.id, planId: o.planId, priceId: o.priceId, period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, expectedGross: o.expectedGross,
});

/** The lines of one document (stored, else its legacy plan line). */
export async function documentLines(conn: PlatformConn, d: LineDoc): Promise<SaasLineDto[]> {
  return (await documentsLines(conn, [d]))[0]!;
}

/** Σ amount per product code of a document's lines, in PIASTRES (the per-product check at payment, §24.5). */
export function totalsByProduct(lines: readonly Pick<SaasLineDto, 'productCode' | 'amountGross'>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) out.set(l.productCode, (out.get(l.productCode) ?? 0) + toPiastres(l.amountGross));
  return out;
}

/**
 * The packs a center HOLDS per add-on (review 2): those of its latest paid period — paid ahead (`pending_quantity`), else
 * in force (`quantity`). What a non-public add-on may be renewed up to on an owner's document.
 */
export const heldQuantities = (rows: readonly { code: string; quantity: number; pendingQuantity: number | null }[]): Record<string, number> =>
  Object.fromEntries(rows.map((r) => [r.code, r.pendingQuantity ?? r.quantity]));

/** The add-on quantities a period document bills (code → packs; a code with no line = 0). */
export const addonQuantitiesOf = (lines: readonly Pick<SaasLineDto, 'kind' | 'code' | 'quantity'>[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const l of lines) if (l.kind === 'addon') out[l.code] = (out[l.code] ?? 0) + l.quantity;
  return out;
};
