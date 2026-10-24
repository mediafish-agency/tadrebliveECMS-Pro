/**
 * Phase 10 «باقتان ومساحة إضافية» on «اشتراك المركز» (docs/PHASE10-PLANS-PLAN.md §3.6 flows 1–10; the contract's
 * DTOs in @ecms/shared saas-plans.ts): which plans and packs the checkout offers and its live total, what the owner may
 * change now (an upgrade / packs, prorated — «ترقية الباقة» / «زيادة المساحة») or at the renewal («تغيير الباقة عند
 * التجديد»: a downgrade, fewer packs, the period), why not (`SaasChangeBlock`, `renewal_paid` with the day it becomes
 * possible), the statements of the «باقتك» card (pending choices, the renewal's plan, the grace, the storage) and the
 * learning pages' upsell target. Pure; unit-tested in plans.view.spec.ts. Every amount is piastre-exact (saasLineAmount).
 *
 * An API without Phase 10 (no `checkout.plans`, no `planState`) keeps the page of Phase 9 exactly: every function
 * answers «nothing to offer» for it.
 */
import {
  SAAS_CHANGE_BLOCKS, SAAS_LEARNING_PLAN, SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_RENEWAL_BLOCKS, SAAS_STORAGE_ADDON, addDays, fromPiastres,
  saasLineAmount, saasPlanInStanding, saasRenewalAddonQuantities, toPiastres,
  type CenterSubscriptionView, type L, type PlanEntitlementKey, type SaasCenterBillingView, type SaasCenterPlanState, type SaasChangeBlock, type SaasChangeQuote,
  type SaasChangeRequest, type SaasCheckoutAddonOption, type SaasCheckoutPlanOption, type SaasLineDto, type SaasPeriod, type SaasRenewalChoiceRequest,
} from '@ecms/shared';

/* ------------------------------------------------------------------ the checkout: plans, packs, the live total */

/** The plans the checkout offers (public, billable, priced: B1's `checkout.plans`); [] = an API of Phase 9 (no plan step). */
export function checkoutPlans(b: Pick<SaasCenterBillingView, 'checkout'> | null): SaasCheckoutPlanOption[] {
  return (b?.checkout.plans ?? []).filter((p) => p.prices.some((x) => x.amountGross > 0));
}

/**
 * The plan selected first: `prefer` (the open order's plan when its period is being changed), else the signup's choice
 * (`preferred`), else the plan in force (a trial: the Learning plan), else the first one.
 */
export function initialPlan(plans: readonly SaasCheckoutPlanOption[], prefer?: string | null): string | null {
  const has = (code: string | null | undefined) => (code && plans.some((p) => p.code === code) ? code : null);
  return has(prefer) ?? plans.find((p) => p.preferred)?.code ?? plans.find((p) => p.current)?.code ?? plans[0]?.code ?? null;
}

export const planPrice = (plan: Pick<SaasCheckoutPlanOption, 'prices'> | null | undefined, period: SaasPeriod | null): number | null =>
  (period && plan?.prices.find((p) => p.period === period)?.amountGross) || null;

/** Whether a plan includes an entitlement (a missing one = no). */
export const planIncludes = (plan: { entitlements?: { learning: boolean; video: boolean } | null } | null | undefined, key: PlanEntitlementKey): boolean =>
  !!plan?.entitlements?.[key];

/** The storage pack's catalog entry, if the billing view offers it. */
export const storageAddon = (b: Pick<SaasCenterBillingView, 'checkout'> | null): SaasCheckoutAddonOption | null =>
  b?.checkout.addons?.find((a) => a.code === SAAS_STORAGE_ADDON) ?? null;

export const addonPrice = (a: Pick<SaasCheckoutAddonOption, 'prices'> | null | undefined, period: SaasPeriod | null): number | null =>
  (period && a?.prices.find((p) => p.period === period)?.amountGross) || null;

/**
 * Packs are sold with the chosen plan when: cart mode, mediafish takes order lines (`linesSupported`), the plan includes
 * what the pack requires (the Learning plan) and the pack has a price for the period. Otherwise the checkout is the plan
 * alone (one line — a v1.3 mediafish, invoice mode: decision D15).
 */
export function packsOffered(
  b: Pick<SaasCenterBillingView, 'checkout' | 'mode'> | null, plan: SaasCheckoutPlanOption | null | undefined, period: SaasPeriod | null,
): SaasCheckoutAddonOption | null {
  const a = storageAddon(b);
  if (!a || !plan || b?.mode !== 'cart' || b.checkout.linesSupported !== true) return null;
  if (a.requires && !planIncludes(plan, a.requires)) return null;
  return addonPrice(a, period) ? a : null;
}

/** A pack count kept within [min, max] (whole packs). */
export const clampPacks = (n: unknown, max: number, min = 0): number => {
  const v = Math.trunc(Number(n));
  return Number.isFinite(v) ? Math.min(Math.max(v, min), Math.max(min, max)) : min;
};

export interface CheckoutLine {
  kind: 'plan' | 'addon';
  code: string;
  name: L;
  quantity: number;
  unitGross: number;
  amountGross: number;
}
export interface CheckoutSummary {
  lines: CheckoutLine[];
  totalGross: number | null;
}

/** The checkout's live total: the plan's price for the period + packs × the pack's price (VAT included, piastre-exact). */
export function checkoutSummary(o: {
  plan: SaasCheckoutPlanOption | null | undefined; period: SaasPeriod | null; packs: number; addon: SaasCheckoutAddonOption | null;
}): CheckoutSummary {
  const price = planPrice(o.plan, o.period);
  if (!o.plan || price === null) return { lines: [], totalGross: null };
  const lines: CheckoutLine[] = [{ kind: 'plan', code: o.plan.code, name: o.plan.name, quantity: 1, unitGross: price, amountGross: price }];
  const unit = addonPrice(o.addon, o.period);
  if (o.addon && unit && o.packs > 0) lines.push({ kind: 'addon', code: o.addon.code, name: o.addon.name, quantity: o.packs, unitGross: unit, amountGross: saasLineAmount(unit, o.packs) });
  return { lines, totalGross: fromPiastres(lines.reduce((s, l) => s + toPiastres(l.amountGross), 0)) };
}

/** The packs of an order's lines (the open order whose period is being changed keeps its packs). */
export const orderPacks = (lines: readonly Pick<SaasLineDto, 'kind' | 'code' | 'quantity'>[] | undefined): number | null => {
  const l = lines?.find((x) => x.kind === 'addon' && x.code === SAAS_STORAGE_ADDON);
  return lines ? (l?.quantity ?? 0) : null;
};

/* ------------------------------------------------------------------ the plan in force («باقتك») */

/** The in-force packs of the storage add-on. */
export const packsInForce = (ps: Pick<SaasCenterPlanState, 'addons'> | null | undefined): number =>
  ps?.addons.find((a) => a.code === SAAS_STORAGE_ADDON)?.quantity ?? 0;

export interface StorageFacts {
  usedBytes: number;
  limitBytes: number;
  baseBytes: number;
  addonBytes: number;
  packs: number;
  /** used ÷ limit, 0–1+ (1 = full) */
  ratio: number;
  /** the meter's tone: ok < 90 %, warn from 90 %, full at 100 % */
  level: 'ok' | 'warn' | 'full';
}

/** The learning storage of the «باقتك» card (null while the center has no «التعلّم» and no files). */
export function storageFacts(ps: SaasCenterPlanState | null | undefined): StorageFacts | null {
  const s = ps?.learningStorage;
  if (!s) return null;
  const ratio = s.limitBytes > 0 ? s.usedBytes / s.limitBytes : s.usedBytes > 0 ? 1 : 0;
  return { ...s, packs: packsInForce(ps), ratio, level: ratio >= 1 ? 'full' : ratio >= 0.9 ? 'warn' : 'ok' };
}

/** The first day of a period already paid for (`renewal_paid`): the pending plan's, else a pack's, else the period row's start when it is still to come. */
export function renewalPaidFrom(v: Pick<CenterSubscriptionView, 'planState' | 'currentPeriodStart'>, today: string): string | null {
  const ps = v.planState;
  const from = ps?.pendingPlan?.from ?? ps?.addons.map((a) => a.pendingFrom).filter((d): d is string => !!d).sort()[0] ?? null;
  if (from) return from;
  const start = v.currentPeriodStart ?? null;
  return start && start > today ? start : null;
}

/** Change blocks the card explains (the others are the checkout's / payment panel's business, or say nothing new). */
const EXPLAINED_BLOCKS: ReadonlySet<SaasChangeBlock> = new Set([
  'free_plan', 'renewal_paid', 'cancel_scheduled', 'cart_required', 'lines_unsupported', 'billing_unavailable', 'payment_in_progress', 'addon_max', 'price_not_set',
]);

export interface PlanActions {
  /** «ترقية إلى باقة التعلّم» now (prorated) */
  upgrade: boolean;
  /** «زيادة المساحة» now (prorated packs) */
  storage: boolean;
  /** «تغيير الباقة عند التجديد» */
  renewal: boolean;
  /** why a change is not possible now (null: possible, or nothing worth saying); `date` for `renewal_paid` */
  blocked: { why: SaasChangeBlock; date: string | null } | null;
}

/**
 * What the «باقتك» card offers. A change (upgrade / packs) needs planState.change.available; the upgrade is offered on
 * a plan without «التعلّم» when the Learning plan is for sale; packs on a plan with it while below the maximum. The
 * renewal choice: a paid, active subscription that renews (not founding, not cancelling, billing on).
 */
export function planActions(v: CenterSubscriptionView, b: Pick<SaasCenterBillingView, 'checkout' | 'mode'> | null, today: string): PlanActions {
  const ps = v.planState;
  const none: PlanActions = { upgrade: false, storage: false, renewal: false, blocked: null };
  if (!ps) return none;
  if (v.billingMode === 'free') return { ...none, blocked: { why: 'free_plan', date: null } };
  const plans = checkoutPlans(b);
  const current = v.plan.code;
  const learningForSale = plans.some((p) => p.code === SAAS_LEARNING_PLAN) || current === SAAS_LEARNING_PLAN;
  const onLearning = current === SAAS_LEARNING_PLAN || (plans.find((p) => p.code === current)?.entitlements.learning ?? false);
  const addon = storageAddon(b);
  const max = addon?.maxQuantity ?? 0;
  const packs = packsInForce(ps);
  const renewal = v.billingEnabled && v.state === 'active' && !v.cancelAtPeriodEnd && !!v.currentPeriodEnd;
  if (ps.change.available) {
    const storage = onLearning && !!addon && packs < max;
    return {
      upgrade: !onLearning && learningForSale, storage, renewal,
      blocked: onLearning && addon && packs >= max ? { why: 'addon_max', date: null } : null,
    };
  }
  const why = ps.change.blockedBy;
  if (!why || !EXPLAINED_BLOCKS.has(why) || (v.state !== 'active' && why !== 'free_plan')) return { ...none, renewal };
  return { ...none, renewal, blocked: { why, date: why === 'renewal_paid' ? renewalPaidFrom(v, today) : null } };
}

export interface PlanNote {
  key: string;
  tone: 'info' | 'ok' | 'warn' | 'bad';
  icon: string;
  /** Cairo dates the text names ({{date}}) */
  params: Record<string, string>;
  /** the plan the text names ({{plan}}) */
  plan?: L;
  /** a count the text names with its Arabic counted form (packs) — `plans.packs.<form>` */
  packs?: number;
}

/** The day a renewal starts (the paid period's last day + 1). */
export const renewalStart = (v: Pick<CenterSubscriptionView, 'currentPeriodEnd'>): string | null => (v.currentPeriodEnd ? addDays(v.currentPeriodEnd, 1) : null);

/**
 * The statements of the «باقتك» card, in this order: a paid choice that starts later (a trial paid early, a renewal paid
 * early), the plan / packs the renewal will bill when they differ, «التعلّم» kept by the grace (or ended with it), the
 * storage when it is full.
 */
export function planNotes(v: CenterSubscriptionView, plans: readonly SaasCheckoutPlanOption[], today: string): PlanNote[] {
  const ps = v.planState;
  if (!ps) return [];
  const out: PlanNote[] = [];
  const learningOf = (code: string) => code === SAAS_LEARNING_PLAN || code === 'founding' || (plans.find((p) => p.code === code)?.entitlements.learning ?? false);
  const pending = ps.pendingPlan && ps.pendingPlan.from > today ? ps.pendingPlan : null;
  if (pending) {
    out.push({
      key: v.state === 'trialing' ? 'subscription.plans.notes.pendingTrial' : 'subscription.plans.notes.pending', tone: 'info', icon: '@tui.calendar-check',
      params: { date: pending.from }, plan: pending.name,
    });
  }
  for (const a of ps.addons) {
    if (a.pendingQuantity === null || !a.pendingFrom || a.pendingFrom <= today || a.pendingQuantity === a.quantity) continue;
    out.push({ key: 'subscription.plans.notes.pendingPacks', tone: 'info', icon: '@tui.hard-drive', params: { date: a.pendingFrom }, packs: a.pendingQuantity });
  }
  const start = renewalStart(v);
  const renews = v.state === 'active' && !v.cancelAtPeriodEnd && !!start && !pending;
  if (renews && ps.nextPlan && ps.nextPlan.code !== v.plan.code) {
    const stops = learningOf(v.plan.code) && !learningOf(ps.nextPlan.code);
    out.push({
      key: stops ? 'subscription.plans.notes.nextPlanStops' : 'subscription.plans.notes.nextPlan', tone: stops ? 'warn' : 'info', icon: '@tui.repeat',
      params: { date: start! }, plan: ps.nextPlan.name,
    });
  }
  if (renews) {
    for (const a of ps.addons) {
      if (a.nextQuantity === null || a.nextQuantity === a.quantity) continue;
      out.push({
        key: a.nextQuantity < a.quantity ? 'subscription.plans.notes.packsLeaving' : 'subscription.plans.notes.packsComing', tone: 'info', icon: '@tui.hard-drive',
        params: { date: start! }, packs: a.nextQuantity,
      });
    }
  }
  const grace = ps.entitlements.source.learning === 'grace' ? ps.entitlements.graceUntil : null;
  const chosen = ps.nextPlan?.code === SAAS_LEARNING_PLAN || pending?.code === SAAS_LEARNING_PLAN;
  // no paid period yet (a trial — the «حسب الباقة» switch's notice to a trial on the Basic plan —, a lapsed one): the plan
  // is chosen at the checkout, not «at the renewal»
  const subscribes = !v.currentPeriodEnd;
  if (grace) {
    const key = chosen ? 'subscription.plans.notes.graceChosen' : subscribes ? 'subscription.plans.notes.graceTrial' : 'subscription.plans.notes.grace';
    out.push({ key, tone: chosen ? 'ok' : 'warn', icon: '@tui.graduation-cap', params: { date: grace } });
  } else if (ps.learningByPlan === false) {
    // the platform does not decide «التعلّم» by plan yet (F2): a running grace is the day it stays AT LEAST until — never
    // announced as a stop; an ended one is not reported by the API
    if (ps.learningGraceUntil && ps.learningGraceUntil >= today && !ps.entitlements.learning && !chosen) {
      const key = subscribes ? 'subscription.plans.notes.graceAtLeastTrial' : 'subscription.plans.notes.graceAtLeast';
      out.push({ key, tone: 'info', icon: '@tui.graduation-cap', params: { date: ps.learningGraceUntil } });
    }
  } else if (ps.learningGraceUntil && ps.learningGraceUntil < today && !ps.entitlements.learning) {
    out.push({ key: 'subscription.plans.notes.graceEnded', tone: 'info', icon: '@tui.graduation-cap', params: { date: ps.learningGraceUntil } });
  }
  const s = storageFacts(ps);
  if (s?.level === 'full') out.push({ key: 'subscription.plans.notes.storageFull', tone: 'bad', icon: '@tui.hard-drive', params: {} });
  return out;
}

/* ------------------------------------------------------------------ a change now (prorated): the dialog */

export type ChangeKind = 'upgrade' | 'storage';

export interface ChangeDraft {
  planCode: string;
  packs: number;
}

/**
 * The dialog's first choice: the upgrade keeps the packs (none on Basic); «زيادة المساحة» starts at one more pack. The
 * second review (F2 item 6): the upgrade asked from a storage refusal (`morePacks`: «ترقية إلى باقة التعلّم وزيادة
 * المساحة») starts at one more pack too — the Learning plan's 5 GB alone are the Basic center's 5 GB: no room freed.
 */
export function changeDraftOf(v: CenterSubscriptionView, kind: ChangeKind, max: number, o: { morePacks?: boolean } = {}): ChangeDraft {
  const packs = packsInForce(v.planState);
  if (kind === 'upgrade') return { planCode: SAAS_LEARNING_PLAN, packs: o.morePacks ? clampPacks(packs + 1, max, packs) : packs };
  return { planCode: v.plan.code, packs: clampPacks(packs + 1, max, packs) };
}

/**
 * A change the owner asked for that costs nothing for the days left (B1 refuses it as `nothing_to_change`: a price
 * difference that rounds to 0.00 for the remaining days, or equal prices) — the dialog then says so and offers
 * «تغيير الباقة عند التجديد» instead. A quote that is `nothing_to_change` because the choice IS what is in force
 * (the packs set back to those in force) is not one.
 */
export function zeroTotalChange(q: Pick<SaasChangeQuote, 'available' | 'blockedBy'> | null, d: ChangeDraft, v: Pick<CenterSubscriptionView, 'plan' | 'planState'>): boolean {
  if (!q || q.available || q.blockedBy !== 'nothing_to_change') return false;
  return d.planCode !== v.plan.code || d.packs > packsInForce(v.planState);
}

/** The request of change/quote and change: the plan and the WHOLE pack quantity (the contract's SaasChangeRequest). */
export const changeRequest = (d: ChangeDraft, expectedGross?: number): SaasChangeRequest => ({
  planCode: d.planCode, addons: { [SAAS_STORAGE_ADDON]: d.packs }, ...(expectedGross === undefined ? {} : { expectedGross }),
});

/** The quote's `change_quote_changed` answer: the fresh quote B1 puts in the 409's details, if any. */
export function changedQuote(err: unknown): SaasChangeQuote | null {
  const body = (err as { error?: { code?: unknown; details?: { quote?: unknown } } } | null)?.error;
  if (body?.code !== 'change_quote_changed') return null;
  const q = body.details?.quote as SaasChangeQuote | undefined;
  return q && typeof q === 'object' && Array.isArray(q.lines) && typeof q.totalGross === 'number' ? q : null;
}

/* ------------------------------------------------------------------ the renewal choice */

export interface RenewalDraft {
  planCode: string;
  period: SaasPeriod;
  packs: number;
}

/**
 * What the next renewal bills now: the scheduled plan / period / packs, else those of the period paid ahead (a pending
 * plan: what the renewal after it bills — review 2), else those in force.
 */
export function renewalDraftOf(v: CenterSubscriptionView): RenewalDraft {
  const packs = saasRenewalAddonQuantities(v.planState?.addons ?? [])[SAAS_STORAGE_ADDON] ?? 0;
  return { planCode: v.planState?.nextPlan?.code ?? v.planState?.pendingPlan?.code ?? v.plan.code, period: v.nextPeriod ?? v.period ?? 'month', packs };
}

/**
 * The draft after the owner picks `planCode` in «تغيير الباقة عند التجديد» (re-review N1). Back from a plan that cannot
 * hold the storage packs (Basic) to one that can, a draft of 0 packs — the earlier plan's forced 0, never the owner's
 * own count — proposes the packs the center holds (those of its latest paid period: pending ?? in force), so the
 * request names them and the renewal bills them again. Any other switch keeps the draft's packs.
 */
export function renewalDraftForPlan(
  v: CenterSubscriptionView, d: RenewalDraft, planCode: string, plans: readonly SaasCheckoutPlanOption[], addon: SaasCheckoutAddonOption | null,
): RenewalDraft {
  const next = { ...d, planCode };
  if (!addon?.requires || d.packs > 0) return next;
  const from = plans.find((p) => p.code === d.planCode);
  const to = plans.find((p) => p.code === planCode);
  if (planIncludes(from, addon.requires) || !planIncludes(to, addon.requires)) return next;
  const row = v.planState?.addons.find((r) => r.code === addon.code);
  const held = row ? (row.pendingQuantity ?? row.quantity) : 0;
  return { ...next, packs: Math.max(0, Math.min(held, addon.maxQuantity)) };
}

/** The PUT renewal body: the plan, the period, the packs (0 on a plan without the pack's entitlement). */
export function renewalRequest(d: RenewalDraft, plans: readonly SaasCheckoutPlanOption[], addon: SaasCheckoutAddonOption | null): SaasRenewalChoiceRequest {
  const plan = plans.find((p) => p.code === d.planCode);
  const packs = addon?.requires && !planIncludes(plan, addon.requires) ? 0 : d.packs;
  return { planCode: d.planCode, period: d.period, addons: { [SAAS_STORAGE_ADDON]: packs } };
}

export const sameRenewal = (a: RenewalDraft, b: RenewalDraft): boolean => a.planCode === b.planCode && a.period === b.period && a.packs === b.packs;

export interface RenewalWarnings {
  /** the renewal's plan has no «التعلّم» while the plan in force has it: it stops for staff and learners from `from` */
  learningStops: boolean;
  /** the files counted now exceed the renewal's limit: nothing is deleted, uploads are refused until they fit */
  overLimit: { usedBytes: number; limitBytes: number } | null;
}

/** The renewal choice's warnings (shown before «حفظ»: decision 7, «nothing is ever deleted»). */
export function renewalWarnings(v: CenterSubscriptionView, d: RenewalDraft, plans: readonly SaasCheckoutPlanOption[], addon: SaasCheckoutAddonOption | null): RenewalWarnings {
  const ps = v.planState;
  const target = plans.find((p) => p.code === d.planCode);
  const learningNow = !!ps?.entitlements.learning && ps.entitlements.source.learning !== 'none';
  const targetLearning = d.planCode === SAAS_LEARNING_PLAN || planIncludes(target, 'learning');
  const learningStops = learningNow && !targetLearning;
  let overLimit: RenewalWarnings['overLimit'] = null;
  const s = ps?.learningStorage;
  if (s && targetLearning && s.usedBytes > 0) {
    const base = v.plan.code === d.planCode ? s.baseBytes : (target?.includedStorageBytes ?? SAAS_LEARNING_PLAN_STORAGE_BYTES);
    const limit = base + d.packs * (addon?.unitValue ?? 0);
    if (s.usedBytes > limit) overLimit = { usedBytes: s.usedBytes, limitBytes: limit };
  }
  return { learningStops, overLimit };
}

/** The renewal's price for a draft (plan + packs for its period), VAT included; null when a price is missing. */
export function renewalTotal(d: RenewalDraft, plans: readonly SaasCheckoutPlanOption[], addon: SaasCheckoutAddonOption | null): number | null {
  const plan = plans.find((p) => p.code === d.planCode);
  const sum = checkoutSummary({ plan, period: d.period, packs: addon?.requires && !planIncludes(plan, addon.requires) ? 0 : d.packs, addon });
  return sum.totalGross;
}

/* ------------------------------------------------------------------ the learning pages' upsell */

/**
 * Where «زيادة المساحة» leads (the learning overview, the media page, an upload refused with 409 learn_quota_exceeded):
 *  - storage         the change dialog with one more pack (`/subscription?change=storage`)
 *  - upgrade         the upgrade dialog (`?change=upgrade`): a Basic center in its grace
 *  - upgradeStorage  the upgrade dialog with one more pack (`?change=upgrade-storage`; the second review, F2 item 6): from
 *                    a storage refusal or a full meter on Basic / in the grace — the upgrade alone frees no room
 *  - checkout        the subscription page's checkout (a trial chooses the plan and packs there — packs bought during the
 *                    trial apply from its end, D13 —; a center out of standing, e.g. a lapsed never-paid trial, too)
 *  - contact         founding (packs are not sold: the platform raises the limit) — text only
 *  - page            the subscription page (an API without Phase 10, or nothing more precise)
 */
export type StorageUpsell = 'storage' | 'upgrade' | 'upgradeStorage' | 'checkout' | 'contact' | 'page';

/** The subscription is out of standing (saasPlanInStanding): its plan and packs do not apply — the checkout again. */
const outOfStanding = (v: CenterSubscriptionView): boolean =>
  !saasPlanInStanding({ state: v.state, billingMode: v.billingMode, paidPeriod: !!v.currentPeriodEnd });

export function storageUpsell(v: CenterSubscriptionView | null): StorageUpsell {
  if (!v) return 'page';
  if (v.billingMode === 'free') return 'contact';
  if (v.state === 'trialing' || outOfStanding(v)) return 'checkout';
  if (!v.planState) return 'page';
  return v.plan.code === SAAS_LEARNING_PLAN || v.planState.entitlements.source.learning === 'plan' ? 'storage' : 'upgrade';
}

/** The 409's `upsell` (B2) refined by the owner's view when it is loaded — a refusal: the upgrade comes with a pack. */
export function quotaUpsellTarget(upsell: unknown, v: CenterSubscriptionView | null): StorageUpsell {
  if (upsell === 'contact') return 'contact';
  if (v && (v.state === 'trialing' || outOfStanding(v))) return 'checkout';
  if (upsell === 'addon') return 'storage';
  if (upsell === 'upgrade') return 'upgradeStorage';
  const t = storageUpsell(v);
  return t === 'upgrade' ? 'upgradeStorage' : t;
}

/** The subscription page's query for an upsell target (`?change=`), null = the page itself. */
export const upsellQuery = (t: StorageUpsell): { change: 'storage' | 'upgrade' | 'upgrade-storage' } | null =>
  (t === 'storage' ? { change: 'storage' } : t === 'upgrade' ? { change: 'upgrade' } : t === 'upgradeStorage' ? { change: 'upgrade-storage' } : null);

/** `?change=` of the subscription page (the learning pages' «زيادة المساحة», the grace banner's «اختيار الباقة»). */
export type PageIntent = ChangeKind | 'renewal' | 'upgradeStorage';
export const pageIntent = (q: string | null): PageIntent | null =>
  (q === 'storage' || q === 'upgrade' || q === 'renewal' ? q : q === 'upgrade-storage' ? 'upgradeStorage' : null);

/* ------------------------------------------------------------------ refusals of the Phase 10 endpoints */

const isChangeBlock = (w: unknown): w is SaasChangeBlock => typeof w === 'string' && (SAAS_CHANGE_BLOCKS as readonly string[]).includes(w);
const isRenewalBlock = (w: unknown): w is (typeof SAAS_RENEWAL_BLOCKS)[number] => typeof w === 'string' && (SAAS_RENEWAL_BLOCKS as readonly string[]).includes(w);

/** The page's own key for a refusal of change / change/quote / renewal / a checkout with a plan (SAAS_PLAN_ERRORS), or null. */
export function planErrorKey(err: unknown): string | null {
  const body = (err as { error?: { code?: unknown; details?: Record<string, unknown> } } | null)?.error;
  const code = typeof body?.code === 'string' ? body.code : null;
  const why = body?.details?.['why'];
  switch (code) {
    case 'plan_change_blocked': return isChangeBlock(why) ? `subscription.plans.blocked.${why}` : 'subscription.errors.plan_change_blocked';
    case 'renewal_choice_blocked': return isRenewalBlock(why) ? `subscription.plans.renewalBlocked.${why}` : 'subscription.errors.renewal_choice_blocked';
    case 'change_quote_changed': case 'plan_not_available': case 'addon_not_found': case 'addon_needs_learning_plan': case 'addon_quantity_invalid':
    case 'lines_unsupported': case 'change_order_stale':
      return `subscription.errors.${code}`;
    default:
      return null;
  }
}
