/**
 * Pure rules of the center-detail «اشتراك المركز» panel (docs/SAAS-DESIGN.md §4.6): which overrides a staff member is
 * offered for a subscription, how timeline events read, the days left. The API (A1) enforces all of it again; this
 * only keeps the console from offering what would be refused. Unit-tested in subscription-view.spec.ts.
 */
import {
  SAAS_SUBSCRIPTION_OVERRIDES_P10, SUBSCRIPTION_EVENTS, SUBSCRIPTION_STATES, saasRenewalAddonQuantities,
  type ApiError, type L, type SaasConsolePlanState, type SaasSubscriptionDto, type SaasSubscriptionEventDto, type SubscriptionOverride,
  type SubscriptionState,
} from '@ecms/shared';

/**
 * The console's overrides: A1's list and Phase 10's `learning-grace` (SAAS_SUBSCRIPTION_OVERRIDES_P10; B1 widens
 * SUBSCRIPTION_OVERRIDES with it — this union then stays the same type, so nothing here changes with that merge).
 */
export type ConsoleOverride = SubscriptionOverride | (typeof SAAS_SUBSCRIPTION_OVERRIDES_P10)[number];

export interface OverrideAction {
  action: ConsoleOverride;
  icon: string;
  /** shown but disabled, with the reason key (platform.subscription.why.*) */
  disabledWhy: string | null;
}

/** The permission an override needs (platform-perms.ts): extending a trial is also support's; the rest is accounting / owner. */
export function overridePerm(action: ConsoleOverride): string {
  return action === 'extend-trial' ? 'subscription:extend_trial' : 'subscription:override';
}

const ICONS: Record<ConsoleOverride, string> = {
  'extend-trial': 'calendar-plus',
  exempt: 'gift',
  'set-founding': 'award',
  'set-plan': 'badge-percent',
  'learning-grace': 'book-open-check',
  'force-state': 'git-branch',
  note: 'sticky-note',
};

/**
 * A1's rule for «تمديد الفترة التجريبية» (subscriptions.service.ts override 'extend-trial'): a running trial is
 * extended; a trial that ended unpaid — any state but active / cancelled without a paid period (no currentPeriodEnd):
 * past_due, read_only, locked, ended — starts again as trialing; anything else is refused (409 not_a_trial).
 */
export function trialExtendable(sub: Pick<SaasSubscriptionDto, 'state' | 'currentPeriodEnd'>): boolean {
  return sub.state === 'trialing' || (sub.state !== 'active' && sub.state !== 'cancelled' && !sub.currentPeriodEnd);
}

/**
 * The override buttons for `sub`, in display order, for a member whose permissions are `can`. An action the member
 * may not run is left out; one that does not apply to this subscription is shown disabled with the reason.
 * Phase 10: «استمرار التعلّم» (`learning-grace`) is offered once the API answers the plan state (B1 serves both); a
 * founding center needs none (its plan includes «التعلّم»).
 */
export function overrideActions(sub: Pick<SaasSubscriptionDto, 'state' | 'billingMode' | 'currentPeriodEnd' | 'planState'>, can: (perm: string) => boolean): OverrideAction[] {
  const free = sub.billingMode === 'free';
  const ps = sub.planState;
  const why = (action: ConsoleOverride): string | null => {
    switch (action) {
      case 'extend-trial':
        if (free) return 'founding';
        return trialExtendable(sub) ? null : 'notTrial';
      case 'exempt':
      case 'set-plan':
      case 'learning-grace':
      case 'force-state':
        return free ? 'founding' : null;
      default:
        return null;
    }
  };
  const order: ConsoleOverride[] = ['extend-trial', 'exempt', 'set-plan', ...(ps ? (['learning-grace'] as const) : []), 'set-founding', 'force-state', 'note'];
  return order
    .filter((a) => can(overridePerm(a)))
    .map((action) => ({ action, icon: ICONS[action], disabledWhy: why(action) }));
}

/** States a forced move may target (never the current one). The API refuses what §4.1 does not allow. */
export function forceStateTargets(current: SubscriptionState): SubscriptionState[] {
  return SUBSCRIPTION_STATES.filter((s) => s !== current);
}

/** Whole days from `today` to the end date (inclusive end, Cairo dates); null without an end; negative when past. */
export function daysLeft(end: string | null | undefined, today: string): number | null {
  if (!end) return null;
  const a = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${end.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** The date the panel counts down to, by state: the trial end, the grace end, the read-only end, the lock end. */
export function countdownTarget(sub: SaasSubscriptionDto): { key: 'trial' | 'grace' | 'readOnly' | 'locked' | 'period'; date: string } | null {
  if (sub.billingMode === 'free') return null;
  switch (sub.state) {
    case 'trialing': return sub.trialEndsAt ? { key: 'trial', date: sub.trialEndsAt } : null;
    case 'past_due': return sub.graceEndsAt ? { key: 'grace', date: sub.graceEndsAt } : null;
    case 'read_only': case 'cancelled': return sub.readOnlyEndsAt ? { key: 'readOnly', date: sub.readOnlyEndsAt } : null;
    case 'locked': return sub.lockedEndsAt ? { key: 'locked', date: sub.lockedEndsAt } : null;
    case 'active': return sub.currentPeriodEnd ? { key: 'period', date: sub.currentPeriodEnd } : null;
    default: return null;
  }
}

export type ActorKind = 'system' | 'odoo' | 'admin' | 'owner' | 'other';

/** `subscription_events.actor`: system | odoo | admin:<id> | owner:<userId>. */
export function actorOf(actor: string): { kind: ActorKind; id: number | null } {
  if (actor === 'system' || actor === 'odoo') return { kind: actor, id: null };
  const m = /^(admin|owner):(\d+)$/.exec(actor);
  return m ? { kind: m[1] as 'admin' | 'owner', id: Number(m[2]) } : { kind: 'other', id: null };
}

const EVENT_ICONS: Record<string, string> = {
  trial_started: 'play', invoice_issued: 'receipt-text', paid: 'banknote', period_extended: 'calendar-plus', state_changed: 'arrow-right-left',
  shadow_transition: 'eye', admin_override: 'shield-user', reminder_sent: 'bell', backfill_founding: 'award', env_switch_cancel: 'circle-x', note: 'sticky-note',
};

export function eventIcon(e: Pick<SaasSubscriptionEventDto, 'kind'>): string {
  return EVENT_ICONS[e.kind] ?? 'circle-dot';
}

/** Event kinds with their own label (platform.subscription.events.*); others show the raw kind. */
export const KNOWN_EVENT_KINDS: ReadonlySet<string> = new Set(Object.keys(EVENT_ICONS));

/**
 * The reason of an event the API wrote itself (not a staff member's free text): A1 records `created` on the first event
 * (whoever created the center), the lifecycle event (`trial_end`, `grace_end`…) on a state change the tick made, and
 * migration 0002 an English sentence on `backfill_founding`. Those read as platform.subscription.reasons.<key>; null =
 * show the reason as written (an override's or a note's reason is always the staff member's own words).
 */
export function eventReasonKey(e: Pick<SaasSubscriptionEventDto, 'kind' | 'actor' | 'reason' | 'fromState'>): string | null {
  if (!e.reason || e.kind === 'admin_override') return null;
  // Phase 10: the notes the platform writes itself (migration 0018: plan_migrated, learning_grace; B1's rollover:
  // plan_changed, addons_changed) — a staff member's note is always their own words
  if (e.kind === 'note') return e.actor === 'system' && (SYSTEM_NOTE_REASONS as readonly string[]).includes(e.reason) ? e.reason : null;
  if (e.reason === 'created' && !e.fromState && (e.kind === 'trial_started' || e.kind === 'state_changed')) return 'created';
  if (e.actor !== 'system') return null;
  if (e.kind === 'backfill_founding') return 'backfill';
  return (SUBSCRIPTION_EVENTS as readonly string[]).includes(e.reason) ? e.reason : null;
}

/** The notes the platform writes itself (Phase 10), read as platform.subscription.reasons.<reason>. */
export const SYSTEM_NOTE_REASONS = ['plan_migrated', 'learning_grace', 'plan_changed', 'addons_changed'] as const;

/** The override an `admin_override` event recorded (details.action), when it names a known one. */
export function overrideOfEvent(e: Pick<SaasSubscriptionEventDto, 'kind' | 'details'>): ConsoleOverride | null {
  if (e.kind !== 'admin_override') return null;
  const a = e.details?.['action'];
  return typeof a === 'string' && Object.prototype.hasOwnProperty.call(ICONS, a) ? (a as ConsoleOverride) : null;
}

/**
 * Why A1 refused an override (409 `subscription_override_invalid`, `details.why`) — the reasons the console explains
 * in its own words (platform.subscription.refused.*). `billing_off`: while billing is off nothing may reduce a center's
 * access (§4.2 rule 6), not even a forced state.
 */
export const OVERRIDE_REFUSALS = [
  'billing_off', 'free_plan', 'not_a_trial', 'already_founding', 'not_founding', 'renewal_needs_price', 'same_state', 'when', 'days',
  // Phase 2 (B3, billing ON): an override that must void an open invoice while a payment is pending on it; a plan change
  // «at the renewal» that names another plan (only the period of the same plan changes there — an API before Phase 10)
  'payment_pending', 'renewal_same_plan',
  // review #4: set-plan «now» with another period while a paid period runs (the period type changes at the renewal)
  'period_at_renewal',
] as const;
export type OverrideRefusal = (typeof OVERRIDE_REFUSALS)[number];

/** The explained reason of a refused override, or null (another error: the API's own message is shown). */
export function overrideRefusal(err: unknown): OverrideRefusal | null {
  const body = ((err as { error?: unknown } | null)?.error ?? null) as Partial<ApiError> | null;
  if (body?.code !== 'subscription_override_invalid') return null;
  const why = body.details?.['why'];
  return typeof why === 'string' && (OVERRIDE_REFUSALS as readonly string[]).includes(why) ? (why as OverrideRefusal) : null;
}

/* ------------------------------------------------------------------ Phase 10: the plan state */

/** One pack row of the panel: in force now, what the next renewal bills, and what a paid later period brings. */
export interface PackRow {
  code: string;
  name: L;
  quantity: number;
  /** the quantity the next renewal bills (next ?? pending ?? quantity) */
  renewal: number;
  /** paid for the period starting on `pendingFrom` (null = none) */
  pending: number | null;
  pendingFrom: string | null;
}

/** The packs the panel lists (a row whose every quantity is 0 / null is history: left out). */
export function packRows(ps: Pick<SaasConsolePlanState, 'addons'> | null | undefined): PackRow[] {
  if (!ps) return [];
  const renewal = saasRenewalAddonQuantities(ps.addons);
  return ps.addons
    .map((a) => ({ code: a.code, name: a.name, quantity: a.quantity, renewal: renewal[a.code] ?? a.quantity, pending: a.pendingQuantity, pendingFrom: a.pendingFrom }))
    .filter((r) => r.quantity > 0 || r.renewal > 0 || (r.pending ?? 0) > 0);
}

/** «استمرار التعلّم» (the grace) as the panel words it: running through its last day, ended, or none. */
export function graceStatus(ps: Pick<SaasConsolePlanState, 'learningGraceUntil'> | null | undefined, today: string): { key: 'running' | 'ended'; date: string } | null {
  const until = ps?.learningGraceUntil;
  if (!until) return null;
  return { key: today <= until ? 'running' : 'ended', date: until };
}

/** The learning storage meter: used of the limit (0–100 %, capped), and whether the center is over it. */
export function storageMeter(ps: Pick<SaasConsolePlanState, 'learningStorage'> | null | undefined): { pct: number; over: boolean } | null {
  const st = ps?.learningStorage;
  if (!st || !(st.limitBytes > 0)) return null;
  const pct = Math.min(100, Math.round((st.usedBytes / st.limitBytes) * 100));
  return { pct, over: st.usedBytes > st.limitBytes };
}
