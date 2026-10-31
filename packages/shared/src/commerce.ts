/**
 * SaaS commerce «اشتراك المركز» (docs/SAAS-DESIGN.md §2.1, §4, §5.4–5.5): the center's own subscription to ECMS Pro,
 * its plans and prices, the lifecycle and access modes, self-serve signup, OTP, leads and the signup → center handoff.
 * Shared contracts only (p1-0): the API (commerce/**) and the web (features/signup, features/subscription, features/admin)
 * implement behind them.
 *
 * Naming rule: every export here is `Saas*` / `SUBSCRIPTION_*` / `SIGNUP_*` / `OTP_*` / `LEAD_*` — never bare `billing*` or
 * `plan*`, which mean student fees (API.billing, registry/billing.ts, /api/plans/preview). «الاشتراك» alone is a group
 * enrollment and «اشتراك المنصة» the LMS (docs/ARABIC-STYLE.md).
 */
import type { ProvisionStatus } from './api.js';
import type { SignupTextsGlobal } from './cms.js';
import type { L, Lang } from './i18n.js';
import { round2 } from './eg/money.js';
import type { SaasBillingMode, SaasCartMethod } from './saas-orders.js';
import type { PlanEntitlements, SaasCenterPlanState, SaasConsolePlanState, SaasPublicAddon } from './saas-plans.js';

/* ------------------------------------------------------------------ plans & prices */

/** `plans.code` (CHECK in platform migration 0002). */
export const SAAS_PLAN_CODE_RE = /^[a-z][a-z0-9_]{1,30}$/;
/** The hidden free plan of the centers that existed before the program (backfilled by 0002; never invoiced). */
export const SAAS_FOUNDING_PLAN = 'founding';
/**
 * The first public plan: billable, 14-day trial. Phase 10 (migration 0018): «الباقة الأساسية» / "Basic plan" (renamed
 * from «الباقة الاحترافية» while the name was 0002's), WITHOUT «التعلّم»; the second plan is saas-plans.ts
 * SAAS_LEARNING_PLAN, and new trials are on SAAS_TRIAL_PLAN (the Learning plan), not this one.
 */
export const SAAS_STANDARD_PLAN = 'standard';

export const SAAS_PERIODS = ['month', 'year'] as const;
export type SaasPeriod = (typeof SAAS_PERIODS)[number];

/** Prices are stored and shown VAT-included (`amount_gross`); the net is gross ÷ (1 + rate). */
export const SAAS_VAT_RATE = 0.14;
export const SAAS_CURRENCY = 'EGP';

export interface SaasPlanFeature {
  /** Lucide icon name (no `@tui.` prefix) */
  icon: string;
  text: L;
}

/** One `plan_prices` row. Immutable once a subscription references it: a price change inserts a new row. */
export interface SaasPriceDto {
  id: number;
  planId: number;
  period: SaasPeriod;
  /** VAT included (14%), EGP */
  amountGross: number;
  currency: typeof SAAS_CURRENCY;
  active: boolean;
  /** 'YYYY-MM-DD' */
  validFrom: string;
  /** product code in Odoo (Phase 2), e.g. 'ECMS-STD-M' */
  odooProductCode: string | null;
}

/** One `plans` row with its prices (admin view). `limits` is ENFORCED since Phase 9 (core/limits; limits.ts). */
export interface SaasPlanDto {
  id: number;
  code: string;
  name: L;
  tagline: L;
  features: SaasPlanFeature[];
  /** false = free (founding): the service refuses to invoice it */
  billable: boolean;
  isPublic: boolean;
  trialDays: number;
  highlight: boolean;
  limits: Record<string, number>;
  sort: number;
  active: boolean;
  prices: SaasPriceDto[];
  /** Phase 10: `plans.entitlements` (saas-plans.ts; optional on the wire until the console shows it) */
  entitlements?: PlanEntitlements;
}

/** A public plan on /pricing and in the JSON-LD `Offer`s (no internal ids). */
export interface SaasPublicPlan {
  code: string;
  name: L;
  tagline: L;
  features: SaasPlanFeature[];
  highlight: boolean;
  trialDays: number;
  /** active prices only; empty = «تواصل معنا» instead of a price */
  prices: { period: SaasPeriod; amountGross: number; currency: typeof SAAS_CURRENCY }[];
  /** Phase 10: what the plan includes (the pricing cards' «التعلّم» line), optional on the wire */
  entitlements?: PlanEntitlements;
  /** Phase 10: plans.limits.learningStorageBytes of a plan with «التعلّم» (null otherwise) */
  includedStorageBytes?: number | null;
}

/** GET API.saas.plans (public, platform host). */
export interface SaasPlansResponse {
  plans: SaasPublicPlan[];
  vatRate: number;
  currency: typeof SAAS_CURRENCY;
  /** Phase 10: the public add-ons (the storage pack under the Learning plan's card), optional on the wire */
  addons?: SaasPublicAddon[];
}

/** Net of a VAT-included amount (2 decimals): 1140 → 1000, 999 → 876.32. */
export const saasNetOf = (gross: number): number => round2(gross / (1 + SAAS_VAT_RATE));

/** «التوفير: {{n}}%» of a yearly price against 12 monthly ones (0 when there is no saving or no monthly price). */
export function saasYearlySavingPct(monthlyGross: number | null | undefined, yearlyGross: number | null | undefined): number {
  if (!monthlyGross || !yearlyGross || monthlyGross <= 0) return 0;
  const pct = Math.round((1 - yearlyGross / (monthlyGross * 12)) * 100);
  return pct > 0 ? pct : 0;
}

/** Monthly recurring revenue of one price (gross): yearly ÷ 12 (dashboard MRR; the net divides by 1.14 again). */
export const saasMonthlyGross = (amountGross: number, period: SaasPeriod): number => round2(period === 'year' ? amountGross / 12 : amountGross);

/* ------------------------------------------------------------------ subscription states & access */

/** `subscriptions.state` (§4.1). */
export const SUBSCRIPTION_STATES = ['trialing', 'active', 'past_due', 'read_only', 'locked', 'cancelled', 'ended'] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

/** `tenants.access`: what the center may do (§4.3). Written only by the subscription service. */
export const ACCESS_MODES = ['full', 'read_only', 'billing_only'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

/** `subscriptions.billing_mode`: free (founding: always active, no timers, never invoiced) or invoiced. */
export const SUBSCRIPTION_BILLING_MODES = ['free', 'invoice'] as const;
export type SubscriptionBillingMode = (typeof SUBSCRIPTION_BILLING_MODES)[number];

/** `platform_settings.enforcement`: restrictions stay `off` until billing is live, then `shadow` (14 days), then `on`. */
export const ENFORCEMENT_MODES = ['off', 'shadow', 'on'] as const;
export type EnforcementMode = (typeof ENFORCEMENT_MODES)[number];

/** `tenants.source`: created in the console or by self-serve signup. */
export const TENANT_SOURCES = ['console', 'signup'] as const;
export type TenantSource = (typeof TENANT_SOURCES)[number];

const ACCESS_OF: Record<SubscriptionState, AccessMode> = {
  trialing: 'full', active: 'full', past_due: 'full',
  read_only: 'read_only', cancelled: 'read_only',
  locked: 'billing_only', ended: 'billing_only',
};

/** The access mode of a state (§4.3): full (trialing, active, past_due), read_only (read_only, cancelled), billing_only (locked, ended). */
export const accessFor = (state: SubscriptionState): AccessMode => ACCESS_OF[state];

const ACCESS_RANK: Record<AccessMode, number> = { full: 0, read_only: 1, billing_only: 2 };
/** true when `to` allows less than `from` (a restriction). */
export const isAccessRestriction = (from: AccessMode, to: AccessMode): boolean => ACCESS_RANK[to] > ACCESS_RANK[from];

export const isSubscriptionState = (s: unknown): s is SubscriptionState => (SUBSCRIPTION_STATES as readonly unknown[]).includes(s);
export const isAccessMode = (s: unknown): s is AccessMode => (ACCESS_MODES as readonly unknown[]).includes(s);

/* ------------------------------------------------------------------ lifecycle */

/** `platform_settings.lifecycle` (editable in /admin/settings/lifecycle). Days unless the name says otherwise. */
export interface LifecycleTimers {
  /** standard trial length (also the plan's `trial_days` default) */
  trialDays: number;
  /** full-access grace after an unpaid trial end (past_due) */
  trialGraceDays: number;
  /** full-access grace after an unpaid paid period (past_due) */
  paidGraceDays: number;
  /** read_only before the lock */
  readOnlyDays: number;
  /** locked (billing_only) before `ended` (then an archive candidate; a database is never dropped automatically) */
  lockedDays: number;
  /** read_only after a cancellation at period end, for the export */
  cancelledReadOnlyDays: number;
  /** a renewal invoice goes out this many days before a monthly period ends */
  renewalLeadDaysMonthly: number;
  /** … and before a yearly period ends */
  renewalLeadDaysYearly: number;
  /** a way to pay must have been offered at least this long before any restriction (RESTRICT_OK) */
  offeredMinDays: number;
}

/** Decision 4 / §4.1 defaults. */
export const DEFAULT_LIFECYCLE: Readonly<LifecycleTimers> = Object.freeze({
  trialDays: 14,
  trialGraceDays: 3,
  paidGraceDays: 7,
  readOnlyDays: 7,
  lockedDays: 30,
  cancelledReadOnlyDays: 30,
  renewalLeadDaysMonthly: 7,
  renewalLeadDaysYearly: 14,
  offeredMinDays: 3,
});

/**
 * What can move a subscription (§4.1). Timer events are raised by the lifecycle tick when their date has passed;
 * `paid` only from a pulled Odoo state (`paid` / `in_payment`) of the CURRENT environment, applied once (§4.2 rule 2).
 *  - trial_end      trial_ends_at passed, unpaid
 *  - period_end     current_period_end passed, renewal unpaid (or cancel_at_period_end)
 *  - grace_end      grace_ends_at passed (past_due)
 *  - read_only_end  read_only_ends_at passed (read_only, or cancelled after its export window)
 *  - locked_end     locked_ends_at passed
 */
export const SUBSCRIPTION_EVENTS = ['paid', 'trial_end', 'period_end', 'grace_end', 'read_only_end', 'locked_end'] as const;
export type SubscriptionEvent = (typeof SUBSCRIPTION_EVENTS)[number];

/** Inputs of the RESTRICT_OK rule (§4.2 rule 1) and the subscription facts a transition depends on. */
export interface TransitionContext {
  billingMode: SubscriptionBillingMode;
  /** platform_settings.enforcement */
  enforcement: EnforcementMode;
  /** billing enabled and the last Odoo `ping` succeeded within 24 h with `portal_payment_enabled` */
  billingReady: boolean;
  /** a way to pay was offered at least `offeredMinDays` ago (an open invoice's offered_at, or a trial's pay_offered_at) */
  payOffered: boolean;
  /** `exempt_until` is unset or has passed */
  exemptOver: boolean;
  /** subscriptions.cancel_at_period_end */
  cancelAtPeriodEnd?: boolean;
}

/** Why a due restriction did not happen. */
export type RestrictBlock = 'enforcement_off' | 'billing_not_ready' | 'no_way_to_pay' | 'exempt';

/**
 * The outcome of one event:
 *  - move     the state becomes `to` (write it, the event, `tenants.access` = accessFor(to), invalidate, purge — after commit)
 *  - shadow   enforcement is `shadow` and the restriction would happen under `on`: record a `shadow_transition` event and an
 *             alert, leave the state and access alone
 *  - blocked  a restriction is due but not allowed (`reason`); nothing changes (the tick tries again next time)
 *  - none     the event does not apply to this state (e.g. `paid` on an active subscription only extends its period)
 */
export type TransitionResult =
  | { kind: 'move'; from: SubscriptionState; to: SubscriptionState }
  | { kind: 'shadow'; from: SubscriptionState; to: SubscriptionState }
  | { kind: 'blocked'; from: SubscriptionState; to: SubscriptionState; reason: RestrictBlock }
  | { kind: 'none'; from: SubscriptionState };

/** Raw transition table (§4.1), before the safety rules. Missing = the event does not apply. */
const TABLE: Record<SubscriptionState, Partial<Record<SubscriptionEvent, SubscriptionState>>> = {
  trialing: { paid: 'active', trial_end: 'past_due' },
  active: { period_end: 'past_due' }, // cancel_at_period_end → cancelled (below); paid only extends the period
  past_due: { paid: 'active', grace_end: 'read_only' },
  read_only: { paid: 'active', read_only_end: 'locked' },
  locked: { paid: 'active', locked_end: 'ended' }, // paid = the reactivation invoice
  cancelled: { paid: 'active', read_only_end: 'ended' },
  ended: { paid: 'active' }, // the owner can still pay a reactivation invoice (billing_only)
};

/** The first unmet RESTRICT_OK condition (enforcement aside), or null when every one holds. */
function restrictBlock(c: TransitionContext, needsPayOffer: boolean): RestrictBlock | null {
  if (!c.billingReady) return 'billing_not_ready';
  if (needsPayOffer && !c.payOffered) return 'no_way_to_pay';
  if (!c.exemptOver) return 'exempt';
  return null;
}

/**
 * The pure lifecycle transition function (§4.1 table + §4.2 safety rules); the lifecycle service applies its result
 * inside runInPlatformTx() under `SELECT … FOR UPDATE` on the subscription row.
 *  - founding (billing_mode `free`): always active — no event ever moves it (and it is never invoiced);
 *  - a move that reduces access (accessFor) needs enforcement `on` ("no restriction without a way to pay"); a move to
 *    `read_only` or `locked` needs ALL of RESTRICT_OK: enforcement `on`, billing ready, a way to pay offered
 *    `offeredMinDays` earlier, `exempt_until` passed. With enforcement `off` it is blocked (`enforcement_off`); in `shadow`
 *    a move that would pass under `on` is a `shadow` result, one that would not is blocked with the unmet condition;
 *  - `cancelled` (the owner's own choice at period end) and `ended` need enforcement `on` and billing ready, not a pay
 *    offer: paying a reactivation invoice is always possible from there;
 *  - moves that keep or widen access (trial_end / period_end → past_due, paid → active, locked → ended) always apply.
 */
export function nextSubscriptionState(state: SubscriptionState, event: SubscriptionEvent, c: TransitionContext): TransitionResult {
  if (c.billingMode === 'free') return { kind: 'none', from: state };
  let to = TABLE[state][event];
  if (state === 'active' && event === 'period_end' && c.cancelAtPeriodEnd) to = 'cancelled';
  if (!to) return { kind: 'none', from: state };
  if (!isAccessRestriction(accessFor(state), accessFor(to))) return { kind: 'move', from: state, to };
  if (c.enforcement === 'off') return { kind: 'blocked', from: state, to, reason: 'enforcement_off' };
  const block = restrictBlock(c, to === 'read_only' || to === 'locked');
  if (block) return { kind: 'blocked', from: state, to, reason: block };
  return c.enforcement === 'on' ? { kind: 'move', from: state, to } : { kind: 'shadow', from: state, to };
}

/** `subscription_events.kind` values written in Phase 1–2 (append-only log; `details` never holds personal data). */
export const SUBSCRIPTION_EVENT_KINDS = [
  'trial_started', 'invoice_issued', 'paid', 'period_extended', 'state_changed', 'shadow_transition', 'admin_override',
  'reminder_sent', 'backfill_founding', 'env_switch_cancel', 'note',
] as const;
export type SubscriptionEventKind = (typeof SUBSCRIPTION_EVENT_KINDS)[number];

/** `subscription_events.actor`: `system` | `admin:<id>` | `owner:<userId>` | `odoo`. */
export type SubscriptionActor = 'system' | 'odoo' | `admin:${number}` | `owner:${number}`;

/** Admin overrides (§4.6; POST API.platform.subscriptions.action): `accounting` or `owner` role, a reason, audited. */
/** Phase 10 (B1's merge): + `learning-grace` (saas-plans.ts SAAS_SUBSCRIPTION_OVERRIDES_P10). */
export const SUBSCRIPTION_OVERRIDES = ['extend-trial', 'exempt', 'set-founding', 'set-plan', 'force-state', 'note', 'learning-grace'] as const;
export type SubscriptionOverride = (typeof SUBSCRIPTION_OVERRIDES)[number];

export interface SubscriptionOverrideRequest {
  /** required, shown in the timeline and platform_audit */
  reason: string;
  /** extend-trial: days to add (1–90) */
  days?: number;
  /** exempt: complimentary days until (YYYY-MM-DD; null clears) */
  exemptUntil?: string | null;
  /** set-founding: true = founding (free), false = back to the standard plan's trial/period */
  founding?: boolean;
  /** set-plan */
  planCode?: string;
  period?: SaasPeriod;
  /** set-plan: now, or at the next renewal (next_price_id) */
  when?: 'now' | 'renewal';
  /** force-state: an allowed target (never bypasses the founding guard) */
  state?: SubscriptionState;
  /**
   * Phase 10, `learning-grace` (saas-plans.ts SAAS_SUBSCRIPTION_OVERRIDES_P10): the last day a Basic center keeps
   * «التعلّم» (YYYY-MM-DD, today or later; null clears the grace)
   */
  learningGraceUntil?: string | null;
}

/** A subscription as the platform admin sees it (center-detail «الاشتراك» panel; the engine model is `saas-subscription`). */
export interface SaasSubscriptionDto {
  id: number;
  tenantId: number;
  plan: { code: string; name: L; billable: boolean };
  billingMode: SubscriptionBillingMode;
  state: SubscriptionState;
  access: AccessMode;
  period: SaasPeriod | null;
  /** 'YYYY-MM-DD' Africa/Cairo dates (period end inclusive) */
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  lockedEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  exemptUntil: string | null;
  /** ISO timestamp */
  payOfferedAt: string | null;
  version: number;
  /** Phase 10: entitlements, grace, pending / next plan, add-ons, learning storage (optional on the wire) */
  planState?: SaasConsolePlanState;
}

export interface SaasSubscriptionEventDto {
  id: number;
  /** ISO timestamp */
  at: string;
  kind: SubscriptionEventKind | string;
  fromState: SubscriptionState | null;
  toState: SubscriptionState | null;
  actor: SubscriptionActor | string;
  reason: string | null;
  shadow: boolean;
  details: Record<string, unknown>;
}

/** GET API.platform.subscriptions.get(tenantId): the center-detail «الاشتراك» panel and its timeline. */
export interface SaasSubscriptionDetail {
  subscription: SaasSubscriptionDto;
  /** newest first (at most 200; subscription_events is append-only) */
  events: SaasSubscriptionEventDto[];
}

/**
 * GET API.saas.subscription (center host, the owner `users.is_owner` only): the «اشتراك المركز» page and the banner.
 * `/api/boot` carries only `access`; everything else comes from here.
 */
export interface CenterSubscriptionView {
  state: SubscriptionState;
  access: AccessMode;
  plan: { code: string; name: L };
  billingMode: SubscriptionBillingMode;
  period: SaasPeriod | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  lockedEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** whole days left in the current trial / grace / read-only window (null when no timer runs) */
  daysLeft: number | null;
  /** false while billing is off (Phase 1): «الاشتراك الآن» shows «التواصل معنا» instead of a checkout */
  billingEnabled: boolean;
  /** wa.me target of «التواصل معنا» (platform_settings.brand.salesWhatsApp), digits only */
  contactWhatsApp: string | null;
  /*
   * Phase 2 (B3, lifecycle): the billing state of the page. Optional on the wire type so an API without them still
   * types (the page treats a missing one as null / false).
   */
  /** the first day of the last paid period (Cairo date; the end is `currentPeriodEnd`, inclusive) */
  currentPeriodStart?: string | null;
  /** a monthly ↔ yearly change waiting for the next renewal (next_price_id), else null */
  nextPeriod?: SaasPeriod | null;
  /** «إلغاء الاشتراك» at the period end is possible (POST API.saas.subscriptionBilling.cancel {cancel: true}) */
  cancellable?: boolean;
  /*
   * Cart payments (integration): what the shell banner needs to word a payment it never loads the billing view for.
   * Optional on the wire like the Phase 2 fields (a missing one reads as invoice mode, no order).
   */
  /** `platform_settings.billing.mode`: `cart` = the owner pays an Odoo ORDER (no invoice exists before the payment) */
  mode?: SaasBillingMode;
  /** cart mode: the center's live order of this environment (draft / awaiting_payment / pending), else null */
  cartOrder?: { number: string; amountGross: number; dueDate: string } | null;
  /** Phase 10: the plan's entitlements, the grace, what is scheduled, the add-ons and the learning storage */
  planState?: SaasCenterPlanState;
}

/* ------------------------------------------------------------------ signup (§5.4) */

/** `platform_settings.signup.mode` (decision 9): off → the CTA goes to /demo; assisted → a lead + admin approval; instant → OTP + provisioning. */
export const SIGNUP_MODES = ['off', 'assisted', 'instant'] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

/** `signups.status`. */
export const SIGNUP_STATUSES = ['started', 'otp_sent', 'verified', 'awaiting_approval', 'provisioning', 'done', 'failed', 'rejected', 'expired'] as const;
export type SignupStatus = (typeof SIGNUP_STATUSES)[number];
/** Statuses that hold the slug (the partial unique index on `signups.slug`). */
export const SIGNUP_OPEN_STATUSES = ['started', 'otp_sent', 'verified', 'awaiting_approval', 'provisioning'] as const satisfies readonly SignupStatus[];

/** «عدد الطلاب التقريبي» buckets (signup and lead forms). */
export const STUDENTS_RANGES = ['lt_50', '50_150', '150_400', '400_1000', 'gt_1000'] as const;
export type StudentsRange = (typeof STUDENTS_RANGES)[number];

export const SIGNUP_LIMITS = {
  /** signups per hour / per day before a request falls back to assisted (platform_settings.signup defaults) */
  hourlyCap: 5,
  dailyCap: 25,
  /** the slug is reserved this long after step 3's check */
  slugReserveMinutes: 30,
  /** the `signup` JWT (aud `signup`, bound to the phone; kept in memory only) */
  tokenTtlMinutes: 30,
  /** a verified but abandoned signup becomes a `signup_abandoned` lead after this long (only with marketing consent) */
  abandonedLeadAfterHours: 24,
  /** password rules match the console (CreateTenantSchema) */
  passwordMin: 8,
  passwordMax: 200,
} as const;

export const SIGNUP_TOKEN_AUDIENCE = 'signup';
/** The handoff JWT audience for a center: never accepted by staff guards (they resolve `t:<id>`). */
export const handoffAudience = (tenantId: number): string => `handoff:t:${tenantId}`;
/** Single use, 120 s, delivered in the URL fragment `#handoff=<token>` (§5.4 step 5). */
export const HANDOFF_TTL_SEC = 120;
export const HANDOFF_FRAGMENT = 'handoff';

/** Consent stamps (terms / privacy versions come from the published legal pages). */
export interface SaasConsents {
  terms: boolean;
  privacy: boolean;
  marketing: boolean;
  /** legal page versions accepted, e.g. { terms: '2026-10', privacy: '2026-10' } */
  versions?: Record<string, string>;
}

/** UTM parameters captured at landing (utm_* plus the click ids; Phase 7: TikTok's ttclid, Google's gbraid / wbraid). */
export interface SaasUtm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
  gclid?: string;
  fbclid?: string;
  ttclid?: string;
  gbraid?: string;
  wbraid?: string;
}

/**
 * The first known touch of a visitor (Phase 7): site.js keeps it in localStorage `ecms_ft` only with analytics consent
 * and sends it with a lead or a signup (`utmFirst`); the server keeps it only when the visitor's `ecms_consent` cookie
 * holds analytics consent (leads.utm_first, signups.utm_first). `landing` = the path it landed on, `at` = ISO time.
 */
export interface SaasFirstTouch extends SaasUtm {
  landing?: string;
  at?: string;
}

/**
 * POST API.platform.signups.action(id, 'approve' | 'reject') — assisted mode (`signup:approve`). `id` is the ENGINE id
 * (`signups.id`, an integer: the `signup` model's record id); the public wizard uses `signups.public_id` (uuid) instead.
 * Approve provisions the center with the stored password hash; reject needs a reason (kept on the signup, audited).
 */
export interface SignupDecisionRequest {
  /** required for reject, optional for approve */
  reason?: string;
}

/** POST API.saas.signup.start — step 1 «بياناتك». The response is identical for any phone. */
export interface SignupStartRequest {
  ownerName: string;
  /** Egyptian mobile in any accepted spelling (normalizeEgMobile) */
  phone: string;
  consents: SaasConsents;
  planCode?: string;
  period?: SaasPeriod;
  utm?: SaasUtm;
  /** Phase 7: the first touch (`ecms_ft`), only with analytics consent */
  utmFirst?: SaasFirstTouch;
  /** the analytics client id (`_ecms_cid`) when analytics consent was given */
  cid?: string | null;
  lang: Lang;
  /** honeypot: must stay empty */
  website?: string;
  /** signed time trap issued with the form (rejects instant bots) */
  formToken?: string;
}

/**
 * GET API.saas.signup.config (no-store) — what /signup needs before step 1. `texts` null = the global was never
 * published (the wizard's own i18n texts apply).
 */
export interface SignupConfigResponse {
  /** platform_settings.signup.mode (the hourly / daily caps may still switch one request to assisted) */
  mode: SignupMode;
  /** the PUBLISHED cms_globals.signup_texts */
  texts: SignupTextsGlobal | null;
  /**
   * the `legal_version` of each published legal page (`legal/terms` → `terms`), sent back in `SaasConsents.versions`;
   * empty while none is published with a version
   */
  legalVersions: Record<string, string>;
  /** platform_settings.brand.salesWhatsApp (digits, no +): «تحتاج إلى مساعدة؟ راسلنا عبر واتساب»; null = not set */
  salesWhatsApp: string | null;
}

/** GET API.publicSite.formToken — the signed time trap of a public form, fetched when the form is shown. */
export interface FormTokenResponse {
  /** `formToken` of the form's POST */
  token: string;
  /** the token is refused (form_rejected) when posted sooner than this after it was issued… */
  minSec: number;
  /** …or later than this (fetch a new one) */
  maxAgeSec: number;
}

/**
 * Step 1's answer. When the first code cannot be delivered the API answers **502 `otp_delivery_failed`** with
 * `details: {signupId, resendAfterSec}` instead: the signup and its code challenge exist, so the wizard goes on to step 2
 * with that id and offers «إعادة الإرسال» (or WhatsApp) after the cooldown (docs/ODOO-ECMS-API.md §9).
 */
export interface SignupStartResponse {
  signupId: string;
  /** the mode this signup runs in (the caps may switch instant → assisted) */
  mode: Exclude<SignupMode, 'off'>;
  /** instant mode: the code was (or would have been) sent */
  otp: OtpChallengeInfo | null;
}

/** POST API.saas.signup.verify — step 2 «تأكيد الرقم». */
export interface SignupVerifyRequest {
  code: string;
}

export interface SignupVerifyResponse {
  /** the 30-minute `signup` JWT — keep it in memory only, never in localStorage */
  token: string;
  /** «لديك مركز مسجّل بالفعل»: the centers this (now proven) phone already owns */
  existingCenters: FoundCenter[];
}

/** GET API.saas.signup.slug?s= — the live slug check of step 3. */
export interface SignupSlugCheck {
  slug: string;
  available: boolean;
  problem: 'slug_invalid' | 'slug_reserved' | 'slug_taken' | null;
  /** `<slug>.ecms.tadreb.live` */
  host: string;
}

/** POST API.saas.signup.complete — step 3 «بيانات مركزك» (Authorization: Bearer <signup token> in instant mode). */
export interface SignupCompleteRequest {
  centerNameAr: string;
  centerNameEn?: string | null;
  slug: string;
  governorate: string;
  studentsRange: StudentsRange;
  /** instant: goes straight to TenantsService.create(); assisted: stored only as a scrypt hash until approval */
  password: string;
  /**
   * The wizard's language now (it may have changed since «بياناتك»): kept on the signup (`signups.lang`, platform
   * migration 0004) and seeded as the new owner's language. Absent = the start request's `lang` stays.
   */
  lang?: Lang;
}

/** GET API.saas.signup.status — step 4 «تجهيز مركزك» polls it (reuses shared/ui provision-checklist). */
export interface SignupStatusResponse {
  signupId: string;
  status: SignupStatus;
  /** provisioning progress once the center exists */
  provision: ProvisionStatus | null;
  /** «الدخول إلى مركزك»: `https://<slug>.<base>/admin/login#handoff=<token>` (instant, done) */
  handoffUrl: string | null;
  centerUrl: string | null;
}

/* ------------------------------------------------------------------ find my center (§5.5) */

export interface FoundCenter {
  slug: string;
  nameAr: string;
  nameEn: string | null;
  /** the center's sign-in page */
  url: string;
}

/** POST API.saas.findCenter.start — identical response whether or not the phone owns a center. */
export interface FindCenterStartRequest {
  phone: string;
  lang: Lang;
  website?: string;
}
export interface FindCenterStartResponse {
  challengeId: string;
  otp: OtpChallengeInfo;
}
/** POST API.saas.findCenter.verify */
export interface FindCenterVerifyRequest {
  challengeId: string;
  code: string;
}
export interface FindCenterVerifyResponse {
  centers: FoundCenter[];
}

/* ------------------------------------------------------------------ OTP (§3.7) */

/**
 * `otp_challenges.purpose`; each purpose has its own daily budget (the portal's is derived from the centers' caps).
 * `password_reset` («نسيت كلمة المرور؟» of a center owner, owner-reset.ts) has no daily budget: its hourly limits per
 * number, address and center (OWNER_RESET_LIMITS) bound it, and only a center owner's own number is ever sent a code.
 * `app_find_center` (Phase 8 §2.8, «نسيت عنوان المركز؟» in the app; platform migration 0016 widens the CHECK): its own
 * count against the SAME daily number as find_center (`otp.budgets.find_center`), per number with signup / find_center
 * (OTP_LIMITS.perPhonePer15Min / perPhonePerDay), per address in a group of its own (perIpPerHourAppFind) and per device
 * (perDevicePerHourAppFind, counted on `otp_challenges.device_hash`: P8-A2). Delivered only when the phone matches a
 * center (the owner's, or the directory's when on); the same answer and timing for every phone.
 * `center_reset` (center-wipe.ts, «إعادة تهيئة بيانات المركز»; platform migration 0020 widens the CHECK): the signed-in
 * owner's code to their OWN mobile before a reset — no daily budget, CENTER_RESET_LIMITS per center, number and address.
 */
export const OTP_PURPOSES = ['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center', 'center_reset'] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

export const OTP_CHANNELS = ['sms', 'whatsapp'] as const;
export type OtpChannel = (typeof OTP_CHANNELS)[number];

/** `OTP_DELIVERY` env: off → signup falls back to assisted; log → the code goes to the log (refused in production); odoo → send_otp. */
export const OTP_DELIVERY_MODES = ['off', 'log', 'odoo'] as const;
export type OtpDeliveryMode = (typeof OTP_DELIVERY_MODES)[number];

/** Odoo `send_otp.prefer`. Signup: SMS first, WhatsApp fallback, resends WhatsApp only; portal: WhatsApp first. */
export const OTP_PREFER = ['sms_first', 'whatsapp_first', 'whatsapp_only'] as const;
export type OtpPrefer = (typeof OTP_PREFER)[number];

/**
 * The code limits (apps/api/src/commerce/otp/otp-policy.ts). Signup and find-center count per NUMBER; the portal counts
 * per CENTER and per (number, address) — 3 / 15 min and 6 / day — under a per-number ceiling of perPhonePerDayPortal a
 * day from any address (Phase 4 final follow-up Q2: a stranger's requests from their own network never use up the
 * guardian's codes, and a number still gets at most 12 codes × 5 checks a day — 60 guesses at a 6-digit code).
 */
export const OTP_LIMITS = {
  codeLength: 6,
  ttlSec: 300,
  maxAttempts: 5,
  resendCooldownSec: 60,
  perPhonePer15Min: 3,
  perPhonePerDay: 6,
  /** the portal: a number's codes on one center in 24 hours from ANY address (the per-(number, address) limits sit under it) */
  perPhonePerDayPortal: 12,
  perIpPerHourSignup: 20,
  /** the portal: per address AND center (Q5; carrier NAT at platform scale) */
  perIpPerHourPortal: 60,
  /**
   * the portal: the codes one address may take of ONE center's daily budget (Cairo day), delivered or not (Q1: one
   * network can no longer spend a center's whole budget); refused like an exhausted budget (503 otp_budget_exhausted)
   */
  perIpPerDayPortal: 10,
  /** the app's find-center (`app_find_center`, Phase 8): per address an hour, apart from signup / find-center (carrier NAT) */
  perIpPerHourAppFind: 40,
  /** … and per device (X-ECMS-Device's hash) an hour */
  perDevicePerHourAppFind: 5,
  /** challenges are purged after this many days */
  retentionDays: 7,
} as const;

/** The Odoo idempotency key of one delivery: a resend is a new key (it really sends), a network retry of a send is not. */
export const otpSendKey = (challengeId: string, sendCount: number): string => `otp:${challengeId}:${sendCount}`;

/* ------------------------------------------------------------------ Odoo channel (docs/ODOO-ECMS-API.md v1) */

/** `ODOO_ENV` / the `environment` of every Odoo call. */
export const ODOO_ENVIRONMENTS = ['test', 'production'] as const;
export type OdooEnvironment = (typeof ODOO_ENVIRONMENTS)[number];

/** `send_otp` → `reason_code`: why the first channel tried did not deliver (null when it did). */
export const ODOO_OTP_REASONS = [
  'dry_run', 'otp_app_not_configured', 'sms_not_configured', 'sms_failed', 'whatsapp_not_configured', 'whatsapp_debug_logging',
  'whatsapp_template_unusable', 'whatsapp_failed',
] as const;
export type OdooOtpReason = (typeof ODOO_OTP_REASONS)[number];

/**
 * POST API.platform.integrations.odooPing (`integrations:test`): «اختبار الاتصال» — the `ping` readiness checklist as
 * ECMS saw it (camelCase of the wire fields, docs/ODOO-ECMS-API.md §ping). A failed call answers 200 with `ok: false`
 * and the error (the checklist then shows what is missing); the last result is stored for `billingReady`.
 */
export interface OdooPingResult {
  ok: boolean;
  /** envelope `error` (e.g. 'invalid_credentials'), or the client's transport error ('not_configured' | 'timeout' | 'unreachable' | 'bad_envelope') */
  error: string | null;
  /** ODOO_ENV of this API */
  environment: OdooEnvironment;
  /** `test` without a sandbox company: Odoo validates and answers fixtures, nothing is written or sent */
  dryRun: boolean;
  company: { id: number; name: string; vat: string | null } | null;
  currency: string | null;
  journalOk: boolean;
  journal: { id: number; name: string; code: string } | null;
  taxOk: boolean;
  tax: { id: number; name: string; amount: number; priceInclude: boolean } | null;
  outstandingAccountOk: boolean;
  /** `account_payment.enable_portal_payment`: billing stays blocked while false */
  portalPaymentEnabled: boolean;
  providers: { code: string; name: string; state: 'disabled' | 'enabled' | 'test' }[];
  otp: { installed: boolean; sms: boolean; whatsappAr: boolean; whatsappEn: boolean };
  schemaVersion: string | null;
  /** Odoo's clock minus ours, seconds (callbacks are refused beyond ±300 s); null when unknown */
  clockSkewSec: number | null;
  /**
   * cart payments (v1.2 §19.6): `get_config.cart` as read right after this ping (null: a v1.1 Odoo without the cart
   * addon, a failed get_config, or a failed ping) — what the cart-mode checklist needs instead of the portal payment;
   * absent from a ping recorded before cart payments (lastPing() reads old audit rows)
   */
  cart?: { available: boolean; methods: SaasCartMethod[] } | null;
  /**
   * every billing condition of the CURRENT `billing.mode` holds (odooBillingReady): ok, journalOk, taxOk,
   * outstandingAccountOk, in production at least one provider with every one `enabled` (docs/ODOO-ECMS-API.md v1.1 §14
   * D4), and — invoice mode — portalPaymentEnabled, or — cart mode — `cart.available` with at least one cart method
   */
  billingReady: boolean;
  /** the cart-mode checklist (odooBillingReady(…, 'cart')), whatever the current mode; absent before cart payments */
  cartReady?: boolean;
  /** ISO timestamp of this check */
  checkedAt: string;
}

/**
 * The billing part of the readiness checklist (TransitionContext.billingReady also needs a check within 24 h).
 * v1.1 (docs/ODOO-ECMS-API.md §14 D4): in `production` the client's providers must exist and ALL be `enabled` — a `test`
 * provider of the production company would accept sandbox payments (Odoo does not refuse it). `test` keeps accepting
 * `test` providers (payment_demo, Fawry staging).
 * Cart payments (docs/CART-PAYMENTS-PLAN.md §B.5 readiness): the owner never pays on Odoo's portal page in `cart` mode,
 * so `portalPaymentEnabled` is required in `invoice` mode only; `cart` mode needs `get_config.cart` available with at
 * least one method instead (Odoo lists only server_side providers, and in production only enabled ones, §19.6).
 */
export const odooBillingReady = (
  p: Pick<OdooPingResult, 'ok' | 'journalOk' | 'taxOk' | 'outstandingAccountOk' | 'portalPaymentEnabled' | 'environment' | 'providers'> &
    { cart?: OdooPingResult['cart'] },
  mode: SaasBillingMode = 'invoice',
): boolean =>
  p.ok && p.journalOk && p.taxOk && p.outstandingAccountOk &&
  (mode === 'cart' ? !!p.cart?.available && p.cart.methods.length > 0 : p.portalPaymentEnabled) &&
  (p.environment !== 'production' || (p.providers.length > 0 && p.providers.every((x) => x.state === 'enabled')));

/**
 * POST API.platform.integrations.odooTestOtp (`integrations:test`): «إرسال رمز تجريبي» to a staff phone through
 * `send_otp` (purpose `admin_test`, key `otp:test-<uuid>:1`; no challenge row). The code is random and never shown,
 * stored or logged.
 */
export interface OdooTestOtpRequest {
  /** Egyptian mobile in any accepted spelling */
  phone: string;
  lang: Lang;
  prefer?: OtpPrefer;
}

export interface OdooTestOtpResponse {
  sent: boolean;
  channel: OtpChannel | null;
  /** send_otp's reason_code, or the client's error ('otp_not_installed', 'not_configured', 'timeout', 'unreachable'…) */
  reasonCode: OdooOtpReason | (string & {}) | null;
}

/** What the client learns about a challenge (never whether the phone exists). */
export interface OtpChallengeInfo {
  /** «تم إرسال الرمز عبر واتساب» / «تم إرسال الرمز في رسالة نصية»; null when nothing is said (unknown phone, assisted) */
  channel: OtpChannel | null;
  /** seconds until «إعادة الإرسال» is allowed */
  resendAfterSec: number;
  expiresInSec: number;
}

/* ------------------------------------------------------------------ leads (§5.1 /demo, /contact) */

export const LEAD_KINDS = ['demo', 'contact', 'pricing', 'signup', 'assisted_signup', 'signup_abandoned'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
/** Kinds a public form may send (the others are created by the signup flow). */
export const PUBLIC_LEAD_KINDS = ['demo', 'contact', 'pricing'] as const satisfies readonly LeadKind[];
export type PublicLeadKind = (typeof PUBLIC_LEAD_KINDS)[number];

export const LEAD_STATUSES = ['new', 'contacted', 'demo_scheduled', 'qualified', 'won', 'lost', 'spam'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
/** Statuses that close a lead (`closed_at`; lost / spam are purged 24 months later). */
export const LEAD_CLOSED_STATUSES = ['won', 'lost', 'spam'] as const satisfies readonly LeadStatus[];

/** `inbound`: the customer reached out (a form, a signup); written by the server, never by hand. */
export const LEAD_ACTIVITY_KINDS = ['note', 'call', 'whatsapp', 'status', 'demo', 'inbound'] as const;
export type LeadActivityKind = (typeof LEAD_ACTIVITY_KINDS)[number];

export const LEAD_LIMITS = {
  nameMax: 120,
  messageMax: 2000,
  /** per IP hash and per phone, counted in the DB (survive restarts) */
  perIpPerHour: 5,
  perPhonePerDay: 3,
} as const;

/** POST API.publicSite.leads (JSON; `leadsForm` is the no-JS form post that answers 303). */
export interface LeadRequest {
  kind: PublicLeadKind;
  name: string;
  phone: string;
  email?: string | null;
  centerName?: string | null;
  governorate?: string | null;
  studentsRange?: StudentsRange | null;
  message?: string | null;
  preferredTime?: string | null;
  /** the page path the form was on */
  sourcePath?: string | null;
  utm?: SaasUtm;
  /** Phase 7: the first touch (`ecms_ft`), only with analytics consent */
  utmFirst?: SaasFirstTouch;
  lang: Lang;
  consent: { privacy: boolean; marketing: boolean };
  website?: string;
  formToken?: string;
}

/**
 * Phase 7: `eventId` = the lead's `generate_lead` id (`ld.<base64url 22>`, tracking.ts LEAD_EVENT_ID_RE): site.js
 * sends the browser's Lead / SubmitForm with it, the server relay already sent the same (Meta / TikTok keep one).
 */
export interface LeadResponse {
  ok: true;
  eventId: string;
}

/* ------------------------------------------------------------------ handoff (§5.4 step 5, 1b) */

/** POST API.saas.handoff on the center host (`X-ECMS: 1` + Origin): the normal session (AuthResponse). */
export interface HandoffRequest {
  token: string;
}

/* ------------------------------------------------------------------ error codes */

/**
 * `ApiError.code` values of the commerce endpoints (web i18n: errors.<code>). 402 subscription_* come from the
 * SubscriptionAccessGuard (Phase 2). `otp_delivery_failed` (502): the provider did not take the code — on signup step 1
 * it carries `details: {signupId, resendAfterSec}` (see SignupStartResponse); on a resend or find-center it has no
 * details (try again after the cooldown). `otp_not_configured` (503): delivery is off on this server.
 */
export const SAAS_ERROR_CODES = [
  'signup_closed', 'signup_rate_limited', 'signup_not_found', 'signup_bad_state', 'signup_token_invalid', 'signup_expired',
  'slug_invalid', 'slug_reserved', 'slug_taken',
  'otp_invalid', 'otp_expired', 'otp_attempts_exceeded', 'otp_resend_too_soon', 'otp_rate_limited', 'otp_budget_exhausted',
  'otp_not_configured', 'otp_delivery_failed',
  'handoff_invalid', 'lead_rate_limited', 'form_rejected',
  'plan_not_found', 'plan_not_billable', 'price_immutable',
  'subscription_not_found', 'subscription_conflict', 'subscription_override_invalid',
  'subscription_read_only', 'subscription_billing_only', 'owner_only', 'billing_unavailable',
] as const;
export type SaasErrorCode = (typeof SAAS_ERROR_CODES)[number];
