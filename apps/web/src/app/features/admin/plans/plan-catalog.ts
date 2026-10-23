/**
 * Phase 10 «باقتان ومساحة إضافية» — pure rules of the console's plans and add-ons pages (docs/PHASE10-PLANS-PLAN.md §3.1,
 * §3.6 flow 12; saas-plans.ts): a plan's entitlements as the editor writes them (`video` only with `learning`), what a
 * plan card says it includes, an add-on's unit in words, and the mediafish product code a new price row proposes
 * (each price row carries its own code — an empty one falls back to the Basic plan's ECMS-STD-*, so only the Basic plan
 * may leave it empty). Unit-tested in plan-catalog.spec.ts.
 */
import {
  LIMIT_KEYS, SAAS_BASIC_PLAN, SAAS_PRODUCT_CODES, readLimits, readPlanEntitlements,
  type Lang, type LimitKey, type PlanEntitlementKey, type PlanEntitlements, type SaasPeriod,
} from '@ecms/shared';
import { formatLimit } from '../limits/limits.model';

/** The entitlements after one switch: turning «التعلّم» off takes protected video with it; video needs «التعلّم». */
export function setEntitlement(prev: unknown, key: PlanEntitlementKey, on: boolean): PlanEntitlements {
  const cur = readPlanEntitlements(prev);
  if (key === 'learning') return { learning: on, video: on ? cur.video : false };
  return { learning: cur.learning, video: on && cur.learning };
}

/** What a plan card / the editor says the plan includes, in display order (none for the Basic plan). */
export function includedKeys(stored: unknown): PlanEntitlementKey[] {
  const e = readPlanEntitlements(stored);
  return (['learning', 'video'] as const).filter((k) => e[k]);
}

/**
 * The learning storage a plan with «التعلّم» includes («5 جيجابايت»): its own `limits.learningStorageBytes`, else the
 * default every center gets (null when the plan has no «التعلّم»: its storage only matters during a grace).
 */
export function includedStorage(entitlements: unknown, limits: unknown, fallback: number): number | null {
  if (!readPlanEntitlements(entitlements).learning) return null;
  return readLimits(limits).learningStorageBytes ?? fallback;
}

/** An add-on's unit in words: «+5 جيجابايت من مساحة التعلّم لكل حزمة» needs the limit's own unit («5 جيجابايت»). */
export function addonUnitText(limitKey: string, unitValue: number, lang: Lang): string {
  return isLimitKey(limitKey) && unitValue > 0 ? formatLimit(limitKey, unitValue, lang) : '—';
}

export const isLimitKey = (k: unknown): k is LimitKey => (LIMIT_KEYS as readonly unknown[]).includes(k);

/** `addon_prices.odoo_product_code` (CHECK in migration 0018), the same rule for a plan's price in the dialog. */
export const PRODUCT_CODE_RE = /^[A-Z0-9-]{1,32}$/;

/** Who owns a price row: a plan (by its code) or an add-on (by its code). */
export interface PriceOwner {
  kind: 'plan' | 'addon';
  code: string;
}

/** Only the Basic plan may leave its product code empty (its prices fall back to ECMS-STD-*, migration 0002's product). */
export const productCodeRequired = (o: PriceOwner): boolean => !(o.kind === 'plan' && o.code === SAAS_BASIC_PLAN);

/**
 * The code a new price row proposes: the known one (docs/ODOO-ECMS-API.md v1.4 §24.2: ECMS-STD-*, ECMS-LRN-*, ECMS-STG5-*),
 * else ECMS-<CODE>-M / -Y from the plan's or add-on's own code (letters and digits, at most 32 characters).
 */
export function suggestedProductCode(o: PriceOwner, period: SaasPeriod): string {
  const table = (o.kind === 'plan' ? SAAS_PRODUCT_CODES.plans : SAAS_PRODUCT_CODES.addons) as Readonly<Record<string, Record<SaasPeriod, string>>>;
  const known = Object.prototype.hasOwnProperty.call(table, o.code) ? table[o.code]![period] : null;
  if (known) return known;
  const stem = o.code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24) || 'PLAN';
  return `ECMS-${stem}-${period === 'year' ? 'Y' : 'M'}`;
}
