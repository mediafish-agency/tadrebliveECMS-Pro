/**
 * Phase 10 «باقتان ومساحة إضافية» — two plans and learning-storage add-ons (docs/PHASE10-PLANS-PLAN.md; the step-0
 * contract docs/CONTRACTS.md «Phase 10 — step 0»; platform migration 0018_plans_addons; the wire contract
 * docs/ODOO-ECMS-API.md v1.4). Shared contracts only (p10-0): the API (commerce/**, core/limits/**, learning/**) and the
 * web (features/subscription/**, features/admin/**, features/learning/**) implement behind them.
 *
 * The owner's decisions (2026-10-23, binding):
 *  - «الباقة الأساسية» (code `standard`, protected; renamed only) WITHOUT «التعلّم»: 1,140 EGP a month, 11,400 a year;
 *  - «باقة التعلّم» (code `learning`) WITH «التعلّم» and protected video and 5 GB of learning storage: 1,640 / 16,400;
 *    prices VAT included (14 %), yearly = 10 × monthly;
 *  - the add-on «مساحة تعلّم إضافية 5 جيجابايت» +5 GB for 150 EGP a month (1,500 a year), recurring with the
 *    subscription, several packs per center, for the Learning plan only;
 *  - an upgrade (Basic → Learning) or packs bought mid-period apply AT ONCE after paying the prorated difference for the
 *    remaining days of the current paid period; a downgrade and removing packs take effect at the renewal; a trial / an
 *    expired center chooses the plan and the packs at checkout and a new period starts;
 *  - the 14-day trial is the Learning plan; founding centers keep «التعلّم» free; a paying Basic center that had
 *    «التعلّم» on 2026-10-23 keeps it until its paid period ends (`subscriptions.learning_grace_until`);
 *  - over the limit or after a downgrade nothing is ever deleted: uploads are refused with the upgrade / a pack
 *    offered; «التعلّم» turns off for staff and learners on a plan without it (data kept; an upgrade restores it).
 *
 * Seven groups: 1. plans and their entitlements; 2. a center's entitlements and the grace rule; 3. the add-on catalog
 * and a subscription's add-ons; 4. order / invoice lines; 5. proration (pure, piastre-exact); 6. the DTOs of the owner's
 * endpoints and the console; 7. the error table (Egyptian MSA, docs/ARABIC-STYLE.md) and the storage accounting rule.
 *
 * Plain TypeScript, no zod (the SPA imports values from here); type-only imports from the older modules so this one never
 * takes part in a value import cycle. Names: `Saas*` / `SAAS_*` / `Plan*` — never bare `plan*` / `billing*` (student fees).
 */
import type { L } from './i18n.js';
import type { SaasPeriod } from './commerce.js';
import type { LimitKey } from './limits.js';
import { LRN_LADDER, type LrnRendition } from './learning/playback.js';

/* ================================================================== 1. plans and entitlements */

/** «الباقة الأساسية» — the existing public plan (0002's `standard`): no «التعلّم». The code is protected. */
export const SAAS_BASIC_PLAN = 'standard';
/** «باقة التعلّم» — platform migration 0018: «التعلّم» + protected video + 5 GB of learning storage. Protected code. */
export const SAAS_LEARNING_PLAN = 'learning';
/** The plan of every new trial (decision 5): the Learning plan. */
export const SAAS_TRIAL_PLAN = SAAS_LEARNING_PLAN;
/**
 * Plans whose `code` and `billable` never change and which are never archived (plans.hooks.ts; Phase 9 had founding and
 * standard): the code paths name them.
 */
export const SAAS_PROTECTED_PLAN_CODES = ['founding', SAAS_BASIC_PLAN, SAAS_LEARNING_PLAN] as const;

/**
 * The mediafish product codes of the plans and the add-on (docs/ODOO-ECMS-API.md v1.4 §24.2). Every price row carries
 * its own code (`plan_prices.odoo_product_code`, `addon_prices.odoo_product_code`): a price with an empty code falls
 * back to `ECMS-STD-*` (saasDefaultOdooProductCode — the Basic plan's), so a price of ANY other plan without its own
 * code would rename the Basic product in mediafish; from Phase 10 the price hooks refuse that (B1).
 */
export const SAAS_PRODUCT_CODES = {
  plans: {
    [SAAS_BASIC_PLAN]: { month: 'ECMS-STD-M', year: 'ECMS-STD-Y' },
    [SAAS_LEARNING_PLAN]: { month: 'ECMS-LRN-M', year: 'ECMS-LRN-Y' },
  },
  addons: {
    learning_storage_5gb: { month: 'ECMS-STG5-M', year: 'ECMS-STG5-Y' },
  },
} as const satisfies { plans: Record<string, Record<SaasPeriod, string>>; addons: Record<string, Record<SaasPeriod, string>> };

/**
 * `plans.entitlements` (jsonb, platform migration 0018): what a plan includes beyond the base product.
 *  - learning  «التعلّم» (the LMS: courses, lessons, quizzes, the learner area, the `/learn` catalog);
 *  - video     protected video (Phase 9b P2) — only with `learning`.
 * A missing key is false. The platform setting `learning` stays the global switch and the exception list
 * (learning/availability.ts): a plan's entitlement only matters while the setting offers «التعلّم» by plan.
 */
export const PLAN_ENTITLEMENT_KEYS = ['learning', 'video'] as const;
export type PlanEntitlementKey = (typeof PLAN_ENTITLEMENT_KEYS)[number];
export type PlanEntitlements = Record<PlanEntitlementKey, boolean>;
export const NO_PLAN_ENTITLEMENTS: Readonly<PlanEntitlements> = Object.freeze({ learning: false, video: false });
/** What migration 0018 writes: the Learning and founding plans include both; the Basic plan neither. */
export const SAAS_PLAN_ENTITLEMENTS_0018: Readonly<Record<'standard' | 'learning' | 'founding', PlanEntitlements>> = {
  standard: { learning: false, video: false },
  learning: { learning: true, video: true },
  founding: { learning: true, video: true },
};

export const PLAN_ENTITLEMENT_LABELS: Readonly<Record<PlanEntitlementKey, L>> = {
  learning: { ar: 'التعلّم: المقررات والدروس والاختبارات الإلكترونية', en: 'Learning: online courses, lessons and quizzes' },
  video: { ar: 'الفيديو المحمي', en: 'Protected video' },
};

/** Read a stored `plans.entitlements` (any shape): booleans of the whitelisted keys; `video` only with `learning`. */
export function readPlanEntitlements(stored: unknown): PlanEntitlements {
  const o = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const learning = o['learning'] === true;
  return { learning, video: learning && o['video'] === true };
}

export type PlanEntitlementsIssue = 'invalid_type' | 'unknown_key' | 'video_needs_learning';
/** A write of `plans.entitlements` (the console's plan editor; plans.hooks.ts): whitelisted boolean keys only. */
export function checkPlanEntitlements(raw: unknown): { ok: true; value: PlanEntitlements } | { ok: false; code: PlanEntitlementsIssue } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'invalid_type' };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(PLAN_ENTITLEMENT_KEYS as readonly string[]).includes(k)) return { ok: false, code: 'unknown_key' };
    if (typeof v !== 'boolean') return { ok: false, code: 'invalid_type' };
  }
  const o = raw as Partial<PlanEntitlements>;
  if (o.video === true && o.learning !== true) return { ok: false, code: 'video_needs_learning' };
  return { ok: true, value: { learning: o.learning === true, video: o.video === true } };
}

/* ================================================================== 2. a center's entitlements (the grace rule) */

/**
 * Where an entitlement of a center comes from:
 *  - plan     the plan in force (`subscriptions.plan_id`; a trial is on the Learning plan, a founding center on `founding`);
 *  - pending  a paid period of another plan whose first day has come (`pending_plan_id` from `pending_from`; the
 *             lifecycle tick then makes it the plan in force — read here too, so there is no gap before the tick);
 *  - grace    `learning_grace_until`: a paying Basic center that had «التعلّم» on 2026-10-23 keeps the Learning plan's
 *             entitlements through that day (the end of its paid period then; migration 0018);
 *  - none     not included.
 */
export const ENTITLEMENT_SOURCES = ['plan', 'pending', 'grace', 'none'] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

/**
 * The subscription facts that decide whether its plan's entitlements AND its packs apply (the second Phase 10 review,
 * security P1: a trial that lapsed without ever paying kept the Learning plan's «التعلّم», protected video and packs).
 */
export interface SaasPlanStanding {
  /** subscriptions.state */
  state: string;
  /** subscriptions.billing_mode (`free` = founding: never invoiced, always in standing) */
  billingMode: string;
  /** a period bought by a paid document (subscriptions.current_period_end is set — only a payment writes it) */
  paidPeriod: boolean;
}
/** The states whose plan applies whatever was paid (a trial, a running period). */
export const SAAS_STANDING_STATES = ['trialing', 'active'] as const;
/**
 * The states whose plan applies only after a paid period: the payment grace and the read-only days after it, and (the
 * re-review's #4) a cancellation at the period's end — its read-only export window, like a non-payer's.
 */
export const SAAS_STANDING_PAID_STATES = ['past_due', 'read_only', 'cancelled'] as const;

/**
 * Do the plan's entitlements and the packs apply? Founding (`free`) always; `trialing` / `active`; `past_due` /
 * `read_only` / `cancelled` only WITH a paid period (a lapsed never-paid trial is Basic-equivalent: no «التعلّم» by
 * plan, no packs); `locked`, `ended` never. The grace (learning_grace_until) and the platform's own lists are not plan
 * entitlements: they keep working whatever the state. The SQL twin is core/limits standingSql (the API's spec compares).
 */
export function saasPlanInStanding(s: SaasPlanStanding | null | undefined): boolean {
  if (!s) return false;
  if (s.billingMode === 'free') return true;
  if ((SAAS_STANDING_STATES as readonly string[]).includes(s.state)) return true;
  return (SAAS_STANDING_PAID_STATES as readonly string[]).includes(s.state) && s.paidPeriod;
}

/**
 * The notice the «حسب الباقة» switch (learning.byPlan) gives a center it takes «التعلّم» from (the second review, F2):
 * its grace becomes at least the switch's Cairo day + this many days (a trial: its end, when later) — the API grants it in
 * the switch's transaction (platform/settings/learning-flip.ts), the console's confirmation names the day.
 */
export const SAAS_LEARNING_FLIP_NOTICE_DAYS = 14;

export interface CenterEntitlementInput {
  /** the in-force plan's `plans.entitlements` as stored (null: no subscription → nothing) */
  plan: unknown;
  /**
   * the subscription's standing (saasPlanInStanding): out of standing the plan and a pending plan give nothing (the grace
   * still does); null = no subscription
   */
  standing: SaasPlanStanding | null;
  /** a paid period of another plan starting on `from` (subscriptions.pending_from / pending_plan_id → plans.entitlements) */
  pending?: { from: string; entitlements: unknown } | null;
  /** subscriptions.learning_grace_until (inclusive Cairo date) */
  learningGraceUntil?: string | null;
  /** today, Africa/Cairo (cairoToday()) */
  today: string;
}

export interface CenterEntitlements extends PlanEntitlements {
  source: Record<PlanEntitlementKey, EntitlementSource>;
  /** the grace's last day while it runs (else null) */
  graceUntil: string | null;
}

/** A center's entitlements today (pure; the API's resolver passes the stored values, core/limits B2). */
export function centerEntitlements(i: CenterEntitlementInput): CenterEntitlements {
  const pendingOn = !!i.pending && i.pending.from <= i.today;
  const base = saasPlanInStanding(i.standing) ? readPlanEntitlements(pendingOn ? i.pending!.entitlements : i.plan) : NO_PLAN_ENTITLEMENTS;
  const baseSource: EntitlementSource = pendingOn ? 'pending' : 'plan';
  const grace = !!i.learningGraceUntil && i.today <= i.learningGraceUntil;
  const learning = base.learning || grace;
  const video = base.video || grace;
  return {
    learning,
    video,
    source: {
      learning: base.learning ? baseSource : grace ? 'grace' : 'none',
      video: base.video ? baseSource : grace ? 'grace' : 'none',
    },
    graceUntil: grace ? i.learningGraceUntil! : null,
  };
}

/* ================================================================== 3. add-ons */

/** `addons.code` (CHECK in migration 0018). */
export const SAAS_ADDON_CODE_RE = /^[a-z][a-z0-9_]{1,30}$/;
/** The one add-on of decision 3: +5 GB of learning storage. */
export const SAAS_STORAGE_ADDON = 'learning_storage_5gb';
const GiB = 1024 ** 3;
/** 5 GB as the limits count it (GiB, as LIMIT_DEFAULTS.learningStorageBytes; shown «5 جيجابايت»). */
export const SAAS_STORAGE_PACK_BYTES = 5 * GiB;
/** The Learning plan's included learning storage (plans.limits.learningStorageBytes, migration 0018). */
export const SAAS_LEARNING_PLAN_STORAGE_BYTES = 5 * GiB;

export const SAAS_ADDON_LIMITS = {
  /** the default `addons.max_quantity` (packs per center); the CHECK allows 1–100 */
  maxQuantity: 20,
  /** lines of one order (docs/ODOO-ECMS-API.md v1.4 §24.1: Odoo's limit too) */
  maxLines: 10,
  /** quantity of one line */
  maxLineQuantity: 100,
} as const;

/** One `addon_prices` row (VAT included; immutable once referenced, as plan_prices). */
export interface SaasAddonPriceDto {
  id: number;
  addonId: number;
  period: SaasPeriod;
  /** per unit (one pack), VAT included, EGP */
  amountGross: number;
  currency: 'EGP';
  active: boolean;
  validFrom: string;
  /** required (no fallback): e.g. ECMS-STG5-M */
  odooProductCode: string;
}

/** One `addons` row with its prices (the console's «الإضافات»). */
export interface SaasAddonDto {
  id: number;
  code: string;
  name: L;
  description: L;
  /** the limit it raises and by how much per unit (learningStorageBytes + 5 GiB) */
  limitKey: LimitKey;
  unitValue: number;
  /** the plan entitlement the plan in force must include (the storage pack: `learning`); null = any billable plan */
  requires: PlanEntitlementKey | null;
  maxQuantity: number;
  isPublic: boolean;
  sort: number;
  active: boolean;
  prices: SaasAddonPriceDto[];
}

/** An add-on on /pricing and in the checkout (no internal ids). */
export interface SaasPublicAddon {
  code: string;
  name: L;
  description: L;
  limitKey: LimitKey;
  unitValue: number;
  requires: PlanEntitlementKey | null;
  maxQuantity: number;
  /** active prices per unit, month first */
  prices: { period: SaasPeriod; amountGross: number; currency: 'EGP' }[];
}

/**
 * A subscription's add-on (`subscription_addons`, one row per subscription and add-on):
 *  - quantity         in force now (the limits resolver adds `quantity × unit_value`);
 *  - nextQuantity     the owner's choice for the NEXT renewal (null = keep `quantity`); removing packs = a lower value,
 *                     applied when the renewal is paid and its period starts;
 *  - pendingQuantity  paid for the period starting on `pendingFrom` (subscriptions.pending_from: a renewal paid before
 *                     its first day) — becomes `quantity` that day.
 * A row with every quantity 0 / null is kept (the history is in subscription_events).
 */
export interface SaasSubscriptionAddonDto {
  code: string;
  name: L;
  limitKey: LimitKey;
  unitValue: number;
  quantity: number;
  nextQuantity: number | null;
  pendingQuantity: number | null;
  pendingFrom: string | null;
}

/** The quantity of each add-on the next renewal will bill (`nextQuantity ?? pendingQuantity ?? quantity`, per code). */
export function saasRenewalAddonQuantities(rows: readonly Pick<SaasSubscriptionAddonDto, 'code' | 'quantity' | 'nextQuantity' | 'pendingQuantity'>[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.code, r.nextQuantity ?? r.pendingQuantity ?? r.quantity]));
}

/**
 * The extra each limit key gets from the add-ons in force (Σ quantity × unit_value per key) — the 4th argument of
 * resolveLimitValue() (limits.ts). `pendingOn`: the pending quantities apply (their first day has come). `inStanding`
 * (saasPlanInStanding of the subscription; the second review's P1): out of standing no pack applies.
 */
export function addonLimitValues(
  rows: readonly { limitKey: string; unitValue: number; quantity: number; pendingQuantity?: number | null }[], pendingOn = false, inStanding = true,
): Partial<Record<LimitKey, number>> {
  const out: Partial<Record<LimitKey, number>> = {};
  if (!inStanding) return out;
  for (const r of rows) {
    const q = pendingOn && r.pendingQuantity != null ? r.pendingQuantity : r.quantity;
    if (!(q > 0) || !(r.unitValue > 0)) continue;
    const k = r.limitKey as LimitKey;
    out[k] = Math.min(Number.MAX_SAFE_INTEGER, (out[k] ?? 0) + q * r.unitValue);
  }
  return out;
}

/* ================================================================== 4. order / invoice lines (`billing_lines`) */

/**
 * `billing_lines.kind`. An order (cart mode) or an invoice (invoice mode) of Phase 10 has 1–10 lines: the plan's line
 * (at most one per period segment) and the add-ons' lines. The mirror invoice of an order has NO lines of its own: its
 * lines are its order's (billing_lines.order_id). Rows written before Phase 10 have no lines: read them as ONE plan line
 * (saasLegacyPlanLine) — never backfilled (a rollback's rows would lack them anyway).
 */
export const SAAS_LINE_KINDS = ['plan', 'addon'] as const;
export type SaasLineKind = (typeof SAAS_LINE_KINDS)[number];

/** One line as the owner and the console see it (and as the order issuer stores it). */
export interface SaasLineDto {
  lineNo: number;
  kind: SaasLineKind;
  /** the plan's or the add-on's code */
  code: string;
  name: L;
  /** the mediafish product (the price row's code) */
  productCode: string;
  period: SaasPeriod;
  /** 1 for a plan line; the packs for an add-on line */
  quantity: number;
  /** per unit, VAT included, 2 decimals (a prorated line: the prorated unit) */
  unitGross: number;
  /** round2(unitGross × quantity) — Σ of an order's lines = its expected_gross */
  amountGross: number;
  /** the full-period list price per unit the line was computed from (= unitGross unless prorated) */
  listGross: number;
  prorated: boolean;
  /** the days the line covers (Cairo dates, inclusive) */
  periodStart: string;
  periodEnd: string;
  /** prorated lines: the days charged and the length of the paid period they are a part of */
  days: number | null;
  periodDays: number | null;
  /** the text on the mediafish order / invoice line (≤ 512 each; saasLineDescription) */
  description: L;
}

/** Whole piastres of an EGP amount (2 decimals). */
export const toPiastres = (egp: number): number => Math.round((egp + Number.EPSILON) * 100);
/** EGP of whole piastres. */
export const fromPiastres = (p: number): number => p / 100;

/** A line's amount: unit × quantity, piastre-exact (Odoo's price-included line total, round per line). */
export const saasLineAmount = (unitGross: number, quantity: number): number => fromPiastres(toPiastres(unitGross) * quantity);
/** Σ of line amounts, piastre-exact. */
export const saasLinesTotal = (lines: readonly Pick<SaasLineDto, 'amountGross'>[]): number => fromPiastres(lines.reduce((s, l) => s + toPiastres(l.amountGross), 0));

/** Days from `start` to `end`, both included (Cairo calendar dates). */
export function saasDaysInclusive(start: string, end: string): number {
  const d = (s: string) => {
    const [y, m, dd] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((d(end) - d(start)) / 86_400_000) + 1;
}

const GB_TEXT = (bytes: number): { ar: string; en: string } => {
  const gb = Math.round((bytes / GiB) * 10) / 10;
  return { ar: `${gb} جيجابايت`, en: `${gb} GB` };
};

/**
 * The text of a line on the mediafish order and invoice (Egyptian MSA; Western digits and ISO dates, as every ECMS
 * description sent to mediafish): «باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30»,
 * «مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك شهري من … إلى …», a prorated line «ترقية إلى باقة التعلّم — 12 يومًا من
 * 2026-11-19 إلى 2026-11-30» / «مساحة تعلّم إضافية 5 جيجابايت × 2 — 12 يومًا من … إلى …».
 */
export function saasLineDescription(l: Pick<SaasLineDto, 'kind' | 'name' | 'period' | 'quantity' | 'prorated' | 'periodStart' | 'periodEnd' | 'days'>): L {
  const qty = l.kind === 'addon' && l.quantity > 1 ? { ar: ` × ${l.quantity}`, en: ` × ${l.quantity}` } : { ar: '', en: '' };
  const range = { ar: `من ${l.periodStart} إلى ${l.periodEnd}`, en: `${l.periodStart} to ${l.periodEnd}` };
  if (l.prorated) {
    const days = l.days ?? saasDaysInclusive(l.periodStart, l.periodEnd);
    const daysAr = days === 1 ? 'يوم واحد' : days === 2 ? 'يومان' : days <= 10 ? `${days} أيام` : `${days} يومًا`;
    const head = l.kind === 'plan' ? { ar: `ترقية إلى ${l.name.ar}`, en: `Upgrade to the ${l.name.en || l.name.ar}` } : { ar: `${l.name.ar}${qty.ar}`, en: `${l.name.en || l.name.ar}${qty.en}` };
    return { ar: `${head.ar} — ${daysAr} ${range.ar}`.slice(0, 512), en: `${head.en} — ${days} day${days === 1 ? '' : 's'}, ${range.en}`.slice(0, 512) };
  }
  const per = l.period === 'year' ? { ar: 'اشتراك سنوي', en: 'yearly subscription' } : { ar: 'اشتراك شهري', en: 'monthly subscription' };
  return {
    ar: `${l.name.ar}${qty.ar} — ${per.ar} ${range.ar}`.slice(0, 512),
    en: `${l.name.en || l.name.ar}${qty.en} — ${per.en}, ${range.en}`.slice(0, 512),
  };
}

/** The storage pack's name with its size («مساحة تعلّم إضافية 5 جيجابايت»), from the add-on's unit. */
export const saasStoragePackName = (unitBytes: number): L => {
  const g = GB_TEXT(unitBytes);
  return { ar: `مساحة تعلّم إضافية ${g.ar}`, en: `Extra learning storage ${g.en}` };
};

/**
 * The ONE plan line of an order / invoice written before Phase 10 (no billing_lines rows): its plan, price, period,
 * dates and expected_gross. Readers use it so every document has lines.
 */
export function saasLegacyPlanLine(r: {
  planCode: string; planName: L; productCode: string; period: SaasPeriod; periodStart: string; periodEnd: string; expectedGross: number;
}): SaasLineDto {
  const base = {
    lineNo: 1, kind: 'plan' as const, code: r.planCode, name: r.planName, productCode: r.productCode, period: r.period, quantity: 1,
    unitGross: r.expectedGross, amountGross: r.expectedGross, listGross: r.expectedGross, prorated: false, periodStart: r.periodStart,
    periodEnd: r.periodEnd, days: null, periodDays: null,
  };
  return { ...base, description: saasLineDescription(base) };
}

/* ================================================================== 5. proration (a mid-period change) */

/**
 * A paid period segment still running on `today` (B1 builds it from the subscription row: [current_period_start,
 * current_period_end], `period`, the paid plan price = the `price_id` row's amount, the add-on quantities in force).
 * Phase 10 passes ONE segment: a change is refused while the next period is already paid (`renewal_paid`: the row
 * then describes that next period) — the array keeps the function ready for more.
 */
export interface SaasPaidSegment {
  /** the paid period's first and last day (inclusive) */
  start: string;
  end: string;
  period: SaasPeriod;
  planCode: string;
  /** the full-period gross price paid for the plan (VAT included) */
  planGross: number;
  /** add-on quantities in force (code → quantity; missing = 0) */
  addons: Readonly<Record<string, number>>;
}

/** What the owner wants after the change (the WHOLE add-on quantities: a missing code = 0). */
export interface SaasChangeTarget {
  planCode: string;
  /** the target plan's active full-period gross price per period type */
  planPrices: Readonly<Partial<Record<SaasPeriod, number>>>;
  addons: Readonly<Record<string, number>>;
  /** each add-on's active full-period gross price per unit and period type */
  addonPrices: Readonly<Record<string, Readonly<Partial<Record<SaasPeriod, number>>>>>;
}

/** One charged item of a change: the target plan's difference, or added packs, for a segment's remaining days. */
export interface SaasProratedItem {
  kind: SaasLineKind;
  code: string;
  period: SaasPeriod;
  /** the days charged: [max(today, segment start), segment end] */
  start: string;
  end: string;
  days: number;
  periodDays: number;
  /** 1 for the plan; the packs ADDED for an add-on */
  quantity: number;
  /** per unit: round(listDelta × days ÷ periodDays) to the piastre, half up */
  unitGross: number;
  amountGross: number;
  /** the full-period figure prorated: (target plan − paid plan) for the plan, the pack's price for an add-on */
  listGross: number;
}

/**
 * Why a change cannot be charged:
 *  - downgrade          a cheaper plan or fewer packs (they take effect at the renewal: PUT renewal choices instead);
 *  - nothing_to_change  the target equals what is in force (or every difference rounds to 0.00);
 *  - price_not_set      the target plan or an add-on has no active price for the segment's period type;
 *  - no_days            no segment covers today (no running paid period).
 */
export const SAAS_PRORATION_REFUSALS = ['downgrade', 'nothing_to_change', 'price_not_set', 'no_days'] as const;
export type SaasProrationRefusal = (typeof SAAS_PRORATION_REFUSALS)[number];
export type SaasProration =
  | { ok: true; items: SaasProratedItem[]; totalGross: number; start: string; end: string }
  | { ok: false; refusal: SaasProrationRefusal };

/**
 * The prorated difference of a change made `today` (decision 4; pure, piastre-exact, half up). For each segment the
 * remaining days are [max(today, start), end], both included (today is a day of the new plan); the plan line charges
 * (target price − paid price) × days ÷ periodDays when the plan changes, an add-on line charges its price × days ÷
 * periodDays per pack ADDED. A lower plan price or fewer packs anywhere → `downgrade` (never a negative line: removals
 * and downgrades are renewal choices). The items are ordered plan first, then add-ons by code, segment by segment.
 */
export function saasProrate(today: string, paid: readonly SaasPaidSegment[], target: SaasChangeTarget): SaasProration {
  const items: SaasProratedItem[] = [];
  let covered = false;
  let changed = false;
  for (const seg of paid) {
    const from = today > seg.start ? today : seg.start;
    if (from > seg.end) continue;
    covered = true;
    const days = saasDaysInclusive(from, seg.end);
    const periodDays = saasDaysInclusive(seg.start, seg.end);
    const prorate = (listPiastres: number): number => Math.round((listPiastres * days) / periodDays);
    if (target.planCode !== seg.planCode) {
      changed = true;
      const price = target.planPrices[seg.period];
      if (price === undefined || !(price > 0)) return { ok: false, refusal: 'price_not_set' };
      const delta = toPiastres(price) - toPiastres(seg.planGross);
      if (delta < 0) return { ok: false, refusal: 'downgrade' };
      const unit = prorate(delta);
      if (unit > 0) {
        items.push({ kind: 'plan', code: target.planCode, period: seg.period, start: from, end: seg.end, days, periodDays, quantity: 1, unitGross: fromPiastres(unit), amountGross: fromPiastres(unit), listGross: fromPiastres(delta) });
      }
    }
    const codes = [...new Set([...Object.keys(seg.addons), ...Object.keys(target.addons)])].sort();
    for (const code of codes) {
      const have = Math.max(0, seg.addons[code] ?? 0);
      const want = Math.max(0, target.addons[code] ?? 0);
      if (want < have) return { ok: false, refusal: 'downgrade' };
      if (want === have) continue;
      changed = true;
      const price = target.addonPrices[code]?.[seg.period];
      if (price === undefined || !(price > 0)) return { ok: false, refusal: 'price_not_set' };
      const unit = prorate(toPiastres(price));
      if (unit > 0) {
        const quantity = want - have;
        items.push({ kind: 'addon', code, period: seg.period, start: from, end: seg.end, days, periodDays, quantity, unitGross: fromPiastres(unit), amountGross: fromPiastres(unit * quantity), listGross: price });
      }
    }
  }
  if (!covered) return { ok: false, refusal: 'no_days' };
  if (!changed || !items.length) return { ok: false, refusal: 'nothing_to_change' };
  const totalGross = fromPiastres(items.reduce((s, i) => s + toPiastres(i.amountGross), 0));
  return { ok: true, items, totalGross, start: items.reduce((m, i) => (i.start < m ? i.start : m), items[0]!.start), end: items.reduce((m, i) => (i.end > m ? i.end : m), items[0]!.end) };
}

/* ================================================================== 6. DTOs */

/** A plan the owner may choose at checkout / for the renewal (public, active, billable, with an active price). */
export interface SaasCheckoutPlanOption {
  code: string;
  name: L;
  tagline: L;
  entitlements: PlanEntitlements;
  /** plans.limits.learningStorageBytes (null when the plan has no «التعلّم») */
  includedStorageBytes: number | null;
  prices: { period: SaasPeriod; amountGross: number }[];
  /** the plan in force (a trial: the Learning plan) */
  current: boolean;
  /** what the page selects first: the signup's choice (signups.plan_code), else the plan in force */
  preferred: boolean;
}

/** An add-on the owner may buy with the chosen plan (requires its entitlement). */
export interface SaasCheckoutAddonOption extends SaasPublicAddon {
  /** the quantity in force now (0 for a trial or a new period) */
  quantity: number;
}

/**
 * Why a mid-period change (POST change / change/quote) is not possible:
 *  - not_active            no running paid period (state not active, or the period ended): pay the renewal with the
 *                          new choice instead (PUT renewal choices);
 *  - trial                 a trial chooses at checkout (SaasCreateOrderRequest.planCode / addons);
 *  - free_plan             a founding center (never invoiced);
 *  - renewal_paid          the next period is already paid (subscriptions.pending_from set): the change can be made
 *                          from its first day;
 *  - cancel_scheduled      the subscription ends at the period end (withdraw the cancellation first);
 *  - cart_required         billing.mode `invoice` (Phase 10's lines and changes are cart mode only);
 *  - lines_unsupported     mediafish does not take order lines yet (get_config.cart.lines false: v1.3);
 *  - billing_unavailable   billing off / not ready / the kill switch / outside the test allowlist (the checkout's
 *                          blocks, SaasCheckoutBlock, carry the detail);
 *  - payment_in_progress   a payment attempt is live on the subscription's order;
 *  - downgrade             a cheaper plan or fewer packs: a renewal choice;
 *  - nothing_to_change     the request equals what is in force;
 *  - addon_needs_plan      packs need the plan's `requires` entitlement (the Learning plan);
 *  - addon_max             more than `max_quantity` packs;
 *  - price_not_set         the target plan or the add-on has no active price for the subscription's period type;
 *  - period_mismatch       the running period is not one period of its price's type (current_period_end ≠ the
 *                          period end of current_period_start for price_id's `month` / `year`): the proration would
 *                          divide one type's price by the other's days, so nothing is quoted (review #4; a period type
 *                          changes at the renewal only);
 *  - entitlement_loss      the target plan does not include everything the plan in force includes (`learning`,
 *                          `video`): a mid-period change only adds (review #7) — such a plan is a renewal choice.
 * `addon_needs_plan` also covers a pack IN FORCE the target plan cannot hold (review #7), not only one added.
 */
export const SAAS_CHANGE_BLOCKS = [
  'not_active', 'trial', 'free_plan', 'renewal_paid', 'cancel_scheduled', 'cart_required', 'lines_unsupported', 'billing_unavailable',
  'payment_in_progress', 'downgrade', 'nothing_to_change', 'addon_needs_plan', 'addon_max', 'price_not_set', 'period_mismatch',
  'entitlement_loss',
] as const;
export type SaasChangeBlock = (typeof SAAS_CHANGE_BLOCKS)[number];

/**
 * POST API.saas.subscriptionOrders.changeQuote / change — an upgrade and / or packs added NOW (cart mode). `planCode`
 * absent = the plan in force; `addons` = the WHOLE wanted quantities (absent = those in force). `expectedGross` (change
 * only): the total the page showed — a different server total (the day changed, a price changed) answers 409
 * `change_quote_changed` with the new quote and creates nothing.
 */
export interface SaasChangeRequest {
  planCode?: string;
  addons?: Record<string, number>;
  expectedGross?: number;
}

/** The answer of change/quote (nothing is stored). */
export interface SaasChangeQuote {
  available: boolean;
  blockedBy: SaasChangeBlock | null;
  /** the days charged (today → the current period end), null when blocked */
  periodStart: string | null;
  periodEnd: string | null;
  lines: SaasLineDto[];
  totalGross: number;
  /** an unpaid renewal order is live: the change voids it (`plan_change`) and it is offered again with the new choice */
  renewalReoffered: boolean;
  /**
   * review #11: the renewal's period the owner chose (next_price_id: `year`, say) has no active price on the target plan —
   * the renewal keeps the current period, named here (`month` / `year`); absent / null otherwise. A chosen period the
   * new plan sells follows it (the new plan's price of that period); the packs the change does not touch keep their
   * renewal quantities.
   */
  renewalPeriodKept?: SaasPeriod | null;
  /** what is in force after the payment */
  after: { planCode: string; addons: Record<string, number>; learningStorageBytes: number | null };
}

/**
 * PUT API.saas.subscriptionBilling.renewal — the owner's choice for the NEXT renewal (decision 4: a downgrade, removing
 * packs, the period type): `next_price_id` (another plan's price is allowed from Phase 10) and
 * `subscription_addons.next_quantity`. An unpaid renewal order / invoice of other lines is voided (`plan_change`) and
 * offered again (kicks.renew). Answers the updated CenterSubscriptionView.
 */
export interface SaasRenewalChoiceRequest {
  planCode?: string;
  period?: SaasPeriod;
  /** the WHOLE quantities for the renewal (a missing code keeps its current next value) */
  addons?: Record<string, number>;
}

/**
 * Why a renewal choice is refused: not_renewing (a trial — choose at checkout —, founding, cancelled or cancelling, no
 * paid period), addon_needs_plan, addon_max, price_not_set, payment_in_progress (the renewal is being paid).
 */
export const SAAS_RENEWAL_BLOCKS = ['not_renewing', 'free_plan', 'addon_needs_plan', 'addon_max', 'price_not_set', 'payment_in_progress'] as const;
export type SaasRenewalBlock = (typeof SAAS_RENEWAL_BLOCKS)[number];

/**
 * `CenterSubscriptionView.planState` (Phase 10; optional on the wire: an API without it still types): the plan, its
 * entitlements, the grace, what is scheduled, the add-ons and the learning storage of the center.
 */
export interface SaasCenterPlanState {
  entitlements: CenterEntitlements;
  /** the grace's last day (also after it ended: the page explains why «التعلّم» stopped), else null */
  learningGraceUntil: string | null;
  /**
   * the owner's view only (the second review, F2): whether the platform decides «التعلّم» by plan now (learning.byPlan).
   * false: every center has it whatever its plan — `entitlements` leave the grace out and `learningGraceUntil` is a
   * running grace's last day only, the day «التعلّم» stays AT LEAST until (the page never says it stops then). Absent:
   * the console's view (the stored facts) or an API before F2.
   */
  learningByPlan?: boolean;
  /** a paid period of another plan starting later (a renewal paid early, a trial paid before its end) */
  pendingPlan: { code: string; name: L; from: string } | null;
  /** the plan the next renewal will bill when it differs from the plan in force (next_price_id's plan) */
  nextPlan: { code: string; name: L } | null;
  addons: SaasSubscriptionAddonDto[];
  /** null while the center has no «التعلّم» entitlement and no learning files */
  learningStorage: {
    /** counted bytes (lrnCountedBytes: renditions + documents + images; video originals excluded) incl. reservations */
    usedBytes: number;
    /** the effective learningStorageBytes (center override or plan or default, + the packs in force) */
    limitBytes: number;
    /** the base (center override or plan or default) and the packs' part */
    baseBytes: number;
    addonBytes: number;
  } | null;
  /** whether «ترقية الباقة / إضافة مساحة» may be offered now */
  change: { available: boolean; blockedBy: SaasChangeBlock | null };
}

/**
 * The console's view of a subscription's Phase 10 state (`SaasSubscriptionDto.planState`, optional): the same facts plus
 * the override `learning-grace` (SubscriptionOverrideRequest.learningGraceUntil, SAAS_SUBSCRIPTION_OVERRIDES_P10).
 */
export type SaasConsolePlanState = Omit<SaasCenterPlanState, 'change'>;

/**
 * Override actions Phase 10 adds to SUBSCRIPTION_OVERRIDES (commerce.ts; B1 widens that list in its merge together
 * with its Record of icons in the console and the route): `learning-grace` sets / clears
 * `subscriptions.learning_grace_until` (a reason required; audited).
 */
export const SAAS_SUBSCRIPTION_OVERRIDES_P10 = ['learning-grace'] as const;
/**
 * The latest grace the console's `learning-grace` override sets: today + this many days (the second review's security
 * LOW 5, F2 — a grace is a free «التعلّم»: about a quarter, renewed by hand if ever needed; 422 learning_grace_too_far).
 */
export const SAAS_LEARNING_GRACE_MAX_DAYS = 92;

/* ================================================================== 7. errors and the storage accounting rule */

/**
 * The error table of Phase 10's endpoints: `ApiError.code` → HTTP status + the bilingual message (Egyptian MSA). The
 * API throws them with `tableError(SAAS_PLAN_ERRORS, code, details?)` (core/http/errors.ts); `details` carry codes and
 * numbers only. The existing tables (SAAS_MESSAGES, BILLING_MESSAGES) are not widened at step 0.
 */
export const SAAS_PLAN_ERRORS = {
  /** details {why: SaasChangeBlock} */
  plan_change_blocked: { status: 409, message: { ar: 'لا يمكن تنفيذ هذا التغيير الآن.', en: 'This change cannot be made now.' } },
  /** details {quote: SaasChangeQuote} */
  change_quote_changed: { status: 409, message: { ar: 'تغيّر المبلغ المستحق. راجع المبلغ الجديد ثم أكّد الطلب.', en: 'The amount due has changed. Review the new amount, then confirm.' } },
  /**
   * review #6: a payment (pay / pay/card/add) of a `change` order after its Cairo due day — its proration counted that day:
   * the owner asks for the change again (a new quote); the repriced sweep voids the old order
   */
  change_order_stale: {
    status: 409,
    message: { ar: 'انتهت صلاحية طلب التغيير لأن مبلغه محسوب ليوم إصداره. اطلب الترقية أو المساحة من جديد لحساب المبلغ الحالي.', en: 'This change order has expired: its amount was worked out for the day it was made. Ask for the upgrade or storage again to get the current amount.' },
  },
  /** details {why: SaasRenewalBlock} */
  renewal_choice_blocked: { status: 409, message: { ar: 'تعذّر حفظ اختيارك للتجديد الآن.', en: 'Your renewal choice cannot be saved now.' } },
  /** an unknown, archived or non-public plan code in a checkout / change / renewal choice */
  plan_not_available: { status: 409, message: { ar: 'هذه الباقة غير متاحة للاشتراك.', en: 'This plan is not available.' } },
  addon_not_found: { status: 404, message: { ar: 'هذه الإضافة غير متاحة.', en: 'This add-on is not available.' } },
  /** details {requires: PlanEntitlementKey} */
  addon_needs_learning_plan: { status: 409, message: { ar: 'المساحة الإضافية متاحة مع باقة التعلّم فقط.', en: 'Extra storage is available with the Learning plan only.' } },
  /** details {max} */
  addon_quantity_invalid: { status: 422, message: { ar: 'عدد الحزم غير صالح.', en: 'The number of packs is not valid.' } },
  /** mediafish does not take order lines yet (v1.3): packs and changes wait */
  lines_unsupported: { status: 409, message: { ar: 'هذه العملية غير متاحة حاليًا. حاول لاحقًا أو تواصل معنا.', en: 'This is not available right now. Try again later or contact us.' } },
  /** the console's learning-grace override: not a date, or before today */
  learning_grace_invalid: { status: 422, message: { ar: 'التاريخ غير صالح.', en: 'The date is not valid.' } },
  /** the console's learning-grace override: later than today + SAAS_LEARNING_GRACE_MAX_DAYS (the second review, F2); details {max} */
  learning_grace_too_far: {
    status: 422,
    message: { ar: 'لا يمكن أن يتجاوز تاريخ استمرار التعلّم 92 يومًا من اليوم.', en: 'Learning can be kept for at most 92 days from today.' },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type SaasPlanErrorCode = keyof typeof SAAS_PLAN_ERRORS;

/**
 * What the upload refusal 409 `learn_quota_exceeded` (learning/errors.ts) offers from Phase 10 on, in its details next
 * to {used, reserved, limit}: `upsell` — `addon` (the Learning plan: buy a pack), `upgrade` (a Basic center in its
 * grace, or a trial: the Learning plan / a pack at checkout), `contact` (founding, or the owner cannot buy: ask the
 * platform), and `owner` (whether the requester is the center owner, who alone can buy). Q1: `videoReserved`, the part
 * of `reserved` that videos being uploaded or processed hold (one admitted video may hold all the room left until its
 * conversion completes — lrnVideoFit): the page says «مساحة محجوزة لفيديوهات قيد المعالجة، وتُحرَّر عند اكتمالها».
 */
export const LEARN_QUOTA_UPSELLS = ['addon', 'upgrade', 'contact'] as const;
export type LearnQuotaUpsell = (typeof LEARN_QUOTA_UPSELLS)[number];
export interface LearnQuotaExceededDetails {
  used: number;
  reserved: number;
  limit: number;
  upsell?: LearnQuotaUpsell;
  owner?: boolean;
  /** Q1: bytes of `reserved` held by videos being uploaded or processed (absent from an API before Q1) */
  videoReserved?: number;
}

/** Decision 2: a ready video's ORIGINAL is free for this many days after it was ready (then it counts while kept). */
export const LRN_SOURCE_UNCOUNTED_DAYS = 30;
/**
 * The second review (F2, item 3): a ready video's original whose deletion is already SCHEDULED inside the free window
 * (src_delete_after ≤ ready + this many days — keep_source_days 30, with a day of slack) stays free until it is deleted:
 * the daily R44 pass runs after Cairo midnight, so the original no longer counts for the hours between its 30th day and
 * the pass.
 */
export const LRN_SOURCE_SCHEDULED_WINDOW_DAYS = 31;
/** … unless the deletion is this many days overdue (the pass keeps failing): then the original counts again. */
export const LRN_SOURCE_DELETE_OVERDUE_DAYS = 2;
/**
 * The second review (F2, item 7 L1): a video's original is free while it waits for its first probe (`uploaded` /
 * `queued`) for this many days after its upload (created_at) — a source never probed then (the worker off, protected
 * video turned off, the month's transcode budget spent) counts in full, and the daily upkeep alerts ops
 * (`learning_video_stuck`). `processing` (a worker on it) stays free.
 */
export const LRN_SOURCE_WAIT_FREE_DAYS = 7;
/** Review #2: a FAILED video's original is kept this many days (a retry), counted meanwhile, then deleted by the sweep. */
export const LRN_FAILED_SOURCE_KEEP_DAYS = 7;
/**
 * Review #2: the highest source bitrate the API assumes before the worker's probe knows the duration — 50 Mbit/s, above
 * a phone's 4K recording (≈ 40–50 Mbit/s; 1080p ≈ 16–20, a screen recording far less). The duration the browser sends
 * is never taken below the file's size read at this rate (lrnVideoDurationFloorSec): a client cannot make a large file
 * reserve almost nothing until its probe.
 */
export const LRN_SOURCE_MAX_KBPS = 50_000;
/** The shortest duration (seconds) a source of `srcBytes` can have at LRN_SOURCE_MAX_KBPS. */
export const lrnVideoDurationFloorSec = (srcBytes: number): number => Math.max(0, srcBytes) * 8 / (LRN_SOURCE_MAX_KBPS * 1000);

/** A day of the accounting rule: 24 hours exactly, in TypeScript and in SQL (`interval '<n × 24> hours'`) alike (L7). */
const LRN_DAY_MS = 86_400_000;
const ms = (v: string | Date | null | undefined): number | null => (v === null || v === undefined ? null : new Date(v).getTime());

/**
 * The learning storage a center's file counts (decision 2; B2 implements it in SQL — learning/media/storage-quota.ts
 * COUNTED_STORED_SQL — and every usage figure uses it: the upload check, «ملفات التعلّم», the staff overview, the
 * console's «استهلاك التعلّم», the daily snapshot): ALL learning files — a video's converted renditions in every quality,
 * lesson PDFs, images and diagram / molecule SVGs —, never website media or receipts (other tables). A video's ORIGINAL
 * upload is free while
 *  - it is `processing` (a worker on it), or `uploaded` / `queued` up to LRN_SOURCE_WAIT_FREE_DAYS (7) after its upload
 *    (`createdAt`; F2 L1: a source never probed then counts in full);
 *  - it is `ready`, for LRN_SOURCE_UNCOUNTED_DAYS (30) after `readyAt` (review #3: a center keeping its sources longer —
 *    keep_source_days up to 365 — counts them from then on), or while its deletion is scheduled inside the free window
 *    (`srcDeleteAfter` ≤ readyAt + 31 days; F2 item 3) and not LRN_SOURCE_DELETE_OVERDUE_DAYS (2) overdue;
 * a `failed` video's original counts while it is stored (review #2: purged LRN_FAILED_SOURCE_KEEP_DAYS later).
 * `stored_bytes` keeps its Phase 9 meaning (what the bucket holds: a ready video = source + renditions until the source
 * is purged), so the formula works for rows of every release and no tenant migration is needed:
 *   counted = max(0, stored − (video ∧ source still kept ∧ source free ? src_bytes : 0)) + live reserved
 * A video's reservation (`reserved_bytes`) holds its renditions' space (lrnVideoFit) from the upload's start until the
 * transcode completes — the settle of a video upload KEEPS it (its stored bytes are the source, not counted).
 * Days are 24 hours (the SQL's intervals are written in hours: the same answer in any session time zone). `readyAt` /
 * `createdAt` absent (a caller without them) = within their window.
 */
export function lrnCountedBytes(r: {
  kind: string; status: string; storedBytes: number; reservedBytes: number; srcBytes: number | null; srcKept: boolean; reservationLive?: boolean;
  readyAt?: string | Date | null; createdAt?: string | Date | null; srcDeleteAfter?: string | Date | null; now?: number;
}): number {
  const now = r.now ?? Date.now();
  const within = (at: number | null, days: number) => at === null || now - at < days * LRN_DAY_MS;
  let free = false;
  if (r.kind === 'video' && r.srcKept) {
    if (r.status === 'processing') free = true;
    else if (r.status === 'uploaded' || r.status === 'queued') free = within(ms(r.createdAt), LRN_SOURCE_WAIT_FREE_DAYS);
    else if (r.status === 'ready') {
      const ready = ms(r.readyAt);
      const del = ms(r.srcDeleteAfter);
      free = within(ready, LRN_SOURCE_UNCOUNTED_DAYS)
        || (ready !== null && del !== null && del <= ready + LRN_SOURCE_SCHEDULED_WINDOW_DAYS * LRN_DAY_MS && now < del + LRN_SOURCE_DELETE_OVERDUE_DAYS * LRN_DAY_MS);
    }
  }
  const src = free ? Math.max(0, r.srcBytes ?? 0) : 0;
  return Math.max(0, r.storedBytes - src) + (r.reservationLive === false ? 0 : Math.max(0, r.reservedBytes));
}

/** The fixed part of a video's reservation besides each rendition's VBV buffer: init segments, playlists and the poster. */
export const LRN_VIDEO_RESERVE_FIXED_BYTES = 1024 * 1024;

/**
 * What a video's reservation adds to its rate bound whatever its length: each rendition's encoder buffer (`-bufsize`:
 * over a clip of a few seconds the encoder may pass maxrate × seconds by up to its VBV buffer, which the 3 % of a long
 * video absorbs but a short one does not) + LRN_VIDEO_RESERVE_FIXED_BYTES (1 MiB).
 */
export function lrnVideoReserveSlackBytes(hd1080 = false): number {
  const ladder: LrnRendition[] = hd1080 ? ['1080p', '720p', '480p', '360p'] : ['720p', '480p', '360p'];
  return ladder.reduce((s, r) => s + (LRN_LADDER[r].bufsizeK * 1000) / 8, 0) + LRN_VIDEO_RESERVE_FIXED_BYTES;
}

/**
 * The measured average output of a lecture per rendition, kbit/s with its audio (docs/OPS.md §16.7; docs/CONTRACTS.md
 * «Phase 9b» S4: a 60-minute 1080p30 lecture, 0.65 GB per lecture-hour for the ladder — 720p 364 MB ≈ 810, 480p 171 MB
 * ≈ 380, 360p 109 MB ≈ 240 kbit/s). 1080p was never measured: 720p's measured share of its maxrate (810 / 1,896 ≈ 0.43)
 * applied to 1080p's (3,500 + 128) ≈ 1,550. To be recalibrated with the owner's real lecture (§16.4).
 */
export const LRN_LADDER_MEASURED_KBPS: Readonly<Record<LrnRendition, number>> = { '1080p': 1550, '720p': 810, '480p': 380, '360p': 240 };
/** The safety factor over the measured output (real camera footage can be busier than S4's synthetic lecture). */
export const LRN_VIDEO_ESTIMATE_SAFETY = 1.5;

/**
 * The second review (F2, item 5): a video's CALIBRATED size — Σ the measured output of its ladder (LRN_LADDER_MEASURED_KBPS,
 * + 1080p when the center allows it) × LRN_VIDEO_ESTIMATE_SAFETY × the seconds + LRN_VIDEO_RESERVE_FIXED_BYTES. 720p +
 * 480p + 360p: 2,145 kbit/s ≈ 0.97 GB per lecture-hour (the bound: 3,527 kbit/s ≈ 1.59 GB); with 1080p 4,470 kbit/s ≈
 * 2.0 GB (the bound 7,264 ≈ 3.27 GB). Upload refusals use it, never the bound (lrnVideoFit).
 */
export function lrnVideoEstimateBytes(o: { durationSec: number; hd1080?: boolean }): number {
  const ladder: LrnRendition[] = o.hd1080 ? ['1080p', '720p', '480p', '360p'] : ['720p', '480p', '360p'];
  const kbps = ladder.reduce((s, r) => s + LRN_LADDER_MEASURED_KBPS[r], 0) * LRN_VIDEO_ESTIMATE_SAFETY;
  return Math.ceil(((kbps * 1000) / 8) * Math.max(0, o.durationSec)) + LRN_VIDEO_RESERVE_FIXED_BYTES;
}

/**
 * The second review (F2, item 5) — THE reservation rule of a video (the upload's start, a retry, the probe): it holds
 * min(its renditions' bound, the room left), provided the room holds at least the calibrated estimate (capped by the
 * bound: a tiny file); below that it is refused (null). The bound (≈ 2.4 × the real output) no longer blocks a lecture
 * that fits: the reservation shrinks to the room, and at the completion the real size counts — an overshoot still
 * completes (nothing is deleted), raises the ops alert `learning_storage_overshoot`, and uploads are refused until
 * space frees.
 */
export function lrnVideoFit(o: { bound: number; estimate: number; room: number }): number | null {
  const bound = Math.max(0, Math.ceil(o.bound));
  if (o.room < Math.min(Math.ceil(o.estimate), bound)) return null;
  return Math.min(bound, Math.max(0, Math.floor(o.room)));
}

/**
 * A video's reservation at the upload's start (the renditions' upper bound, so a completed transcode never passes the
 * limit — the Phase 9b overshoot): with the duration the browser read from the file, Σ (maxrate + audio) of the ladder
 * (720p, 480p, 360p; + 1080p when the center allows it) × the seconds × 1.03 (container overhead) + the slack
 * (lrnVideoReserveSlackBytes: every rendition's encoder buffer + 1 MiB, so a clip of a few seconds is covered too);
 * without it, the source's size (the API re-reserves the bound at the worker's probe, which knows the duration:
 * lrnVideoReserveBytes with `durationSec` from ffprobe).
 */
export function lrnVideoReserveBytes(o: { srcBytes: number; durationSec?: number | null; hd1080?: boolean }): number {
  if (!o.durationSec || !(o.durationSec > 0)) return Math.max(0, Math.ceil(o.srcBytes));
  const ladder: LrnRendition[] = o.hd1080 ? ['1080p', '720p', '480p', '360p'] : ['720p', '480p', '360p'];
  const kbps = ladder.reduce((s, r) => s + LRN_LADDER[r].maxrateK + LRN_LADDER[r].audioK, 0);
  return Math.ceil(((kbps * 1000) / 8) * o.durationSec * 1.03) + lrnVideoReserveSlackBytes(o.hd1080);
}
