/**
 * «اشتراك المركز»: the center's subscription to ECMS Pro (docs/SAAS-DESIGN.md §2.1, §4). This service is the ONLY
 * writer of `subscriptions`, `subscription_events` and `tenants.access`; every write runs in runInPlatformTx() under
 * `SELECT … FOR UPDATE` of the subscription row, bumps `version`, appends an event, and — when the access mode changes
 * — invalidates the tenant resolver's cache after the commit (TenantResolver.invalidateTenant).
 *  - createSubscription()  inside TenantsService.create(), in the same transaction as the tenant row: a free plan
 *                          (founding) is `active` with no timers; a billable plan starts `trialing` (plan.trial_days);
 *  - applyDueEvent()       one lifecycle step (lifecycle/lifecycle.service.ts): the due timer event through
 *                          nextSubscriptionState() — with billing off (Phase 1) a trial ends in `past_due` with full
 *                          access and nothing restricts (enforcement off: blocked; shadow: a `shadow_transition`
 *                          event and an alert, access untouched). With billing ON the lifecycle passes DueStepHooks
 *                          (lifecycle/subscription-billing.ts): RESTRICT_OK per center (billing ready for it, the
 *                          offer of the open invoice / the trial, no payment under way) and the voids at the lock;
 *  - applyPaid()           a paid invoice (B3's SubscriptionPaymentSink, inside B1's apply transaction): → active,
 *                          the period extended monotonically (greatest), exactly once per invoice (the `paid` event);
 *                          cart payments: a paid order arrives as its MIRROR invoice (unique per order), `orderId` in the
 *                          event details;
 *  - invoiceVoided()       an open invoice (cart mode: a live order) was voided: the trial's pay offer is forgotten (a NEW
 *                          offer is needed);
 *  - setCancelAtPeriodEnd() POST /api/subscription/cancel (the owner): cancel at the period end, or keep;
 *  - override()            the admin overrides of §4.6 (audited in platform_audit and subscription_events); a forced
 *                          state that reduces access is refused while billing is off (§4.2 rule 6); OverrideHooks
 *                          (billing ON) void what the new plan / state must not leave payable;
 *  - centerView() / detail()  GET /api/subscription (owner) and the console's subscription panel;
 *  - assertInvoiceable()   a free plan (founding) is never invoiced (§4.2 rule 5; Phase 2's checkout calls it).
 *
 * Phase 10 «باقتان ومساحة إضافية» (docs/CONTRACTS.md «Phase 10 — step 0» rules 2, 4, 5; plan-state.ts):
 *  - a new trial is on SAAS_TRIAL_PLAN (the Learning plan); «إلغاء التأسيس» starts one too;
 *  - applyPaid() reads the document's LINES: a period document applies the plan line's plan and the packs on its FIRST
 *    DAY — at once when it starts today or earlier, else as the PENDING plan / packs (pending_plan_id / pending_from /
 *    pending_quantity on every pack row; the tick rolls them over that day); a `change` applies its plan / packs at once,
 *    re-points next_price_id to the new plan, clears the next pack choices and NEVER extends the period;
 *  - rolloverDue() / graceEdge(): the tick's pending rollover and the grace's end (an entitlement edge);
 *  - renewalChoice(): PUT API.saas.subscriptionBilling.renewal — the next renewal's plan, period and packs;
 *  - the console: `learning-grace`, set-plan at the renewal for another plan, planState in detail();
 *  - review 2 (F1): any applied period document consumes the renewal choice (next_price_id cleared); set-founding /
 *    set-plan «now» are refused while a paid period is pending (`renewal_paid`) and take the packs the new plan cannot
 *    hold to 0; undoing a downgrade at the renewal restores the packs held; a non-public add-on is never chosen by code
 *    beyond the packs held; support extends a running trial only, up to SUPPORT_TRIAL_MAX_DAYS in all (`trial_cap`);
 *    a `change` paid on a subscription no longer `active` is recorded, not applied; no rollover on a free subscription;
 *  - after every subscription change the center's limits cache is bumped and its site marked dirty on a «التعلّم» edge.
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_ADDON_LIMITS, SAAS_FOUNDING_PLAN, SAAS_PLAN_ERRORS, SAAS_TRIAL_PLAN, accessFor, addDays, cairoToday, isAccessRestriction, nextSubscriptionState,
  saasRenewalAddonQuantities, type AccessMode, type SaasCenterPlanState, type SaasRenewalChoiceRequest, type SaasRenewalBlock,
  type CenterSubscriptionView, type LifecycleTimers, type RestrictBlock, type SaasCancelSubscriptionRequest, type SaasPeriod, type SaasSubscriptionDetail,
  type SaasSubscriptionDto, type SaasSubscriptionEventDto, type SubscriptionActor, type SubscriptionEventKind, type SubscriptionOverride,
  type SubscriptionOverrideRequest, type SubscriptionState, type TenantSource, type TransitionResult,
} from '@ecms/shared';
import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { TenantResolver } from '../../core/tenancy/tenant-resolver.service.js';
import { saasPlanPrices, saasSubscriptions, subscriptionEvents, tenants } from '../../db/platform.schema.js';
import { tableError } from '../../core/http/errors.js';
import { SAAS_LEARNING_GRACE_MAX_DAYS } from '@ecms/shared';
import { addonCatalog, addonQuantitiesOf, planAllowsAddon, storedLines } from '../billing/lines.js';
import type { PlatformConn } from '../../db/types.js';
import type { PaidInvoiceFacts, VoidedInvoiceFacts } from '../billing/contracts.js';
import { currentBillingEnv } from '../billing/deployment.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { platformAuditLog } from '../../platform/audit.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { saasError } from '../common/messages.js';
import { daysLeft, dueEvent, exemptOver, payOffered, timersOnMove } from '../lifecycle/lifecycle.js';
import { activePrice, planByCode, planById, type PlanRow } from '../plans/plans.service.js';
import { getSetting, getSettings, platformConn } from '../settings/platform-settings.js';
import { addonStates, afterPlanChange, entitlementsOf, learningByPlan, planStateOf, rolloverPending, upsertAddonRow, type AddonState } from './plan-state.js';

export type SubscriptionRow = typeof saasSubscriptions.$inferSelect;
type Patch = Partial<Omit<SubscriptionRow, 'id' | 'tenantId' | 'createdAt' | 'version'>>;

export interface CreateSubscriptionInput {
  tenantId: number;
  /** default SAAS_TRIAL_PLAN (Phase 10: a center created without an explicit choice gets a Learning-plan trial) */
  planCode?: string | null;
  /** the period the signup chose (kept on the trial; the price is picked at checkout) */
  periodPref?: SaasPeriod | null;
  source: TenantSource;
  actor: SubscriptionActor;
}

/** What the lifecycle tick knows besides the row (§4.2 RESTRICT_OK). */
export interface TickContext {
  enforcement: 'off' | 'shadow' | 'on';
  billingReady: boolean;
  lifecycle: LifecycleTimers;
}

/**
 * What the lifecycle adds to a due step when billing is ON (lifecycle/subscription-billing.ts). Without hooks
 * applyDueEvent() applies the Phase 1 rules exactly (billing off: as live).
 */
export interface DueStepHooks {
  /**
   * RESTRICT_OK beyond the tick's settings, for THIS center (asked only when the due move would reduce access):
   * billing ready for it (the tick's billingReady and the test-tenant allowlist), a way to pay offered offeredMinDays
   * earlier (lifecycle.ts offeredSince), and whether a payment is under way (a live Pay-at-Fawry reference, a recent
   * «الدفع الآن» click) — a restriction then waits.
   */
  restrictFacts(tx: PlatformConn, s: SubscriptionRow, now: Date): Promise<{ billingReady: boolean; payOffered: boolean; paymentPending: boolean }>;
  /** After a move was written, in the same transaction (the voids at the lock / a cancellation); returns details for the event. */
  afterMove(tx: PlatformConn, s: SubscriptionRow, from: SubscriptionState, to: SubscriptionState): Promise<Record<string, unknown> | null>;
}

/** A due step's outcome: nextSubscriptionState()'s, or blocked because a payment is under way. */
export type DueStepResult = TransitionResult | { kind: 'blocked'; from: SubscriptionState; to: SubscriptionState; reason: RestrictBlock | 'payment_pending' };

/** The admin overrides' billing side (billing ON): called with the computed patch before it is written, same transaction. */
export interface OverrideHooks {
  onOverride(tx: PlatformConn, s: SubscriptionRow, action: SubscriptionOverride, patch: Partial<SubscriptionRow>, actor: SubscriptionActor): Promise<Record<string, unknown> | null>;
}

/** How an override is asked for (the controller decides from the console member's role). */
export interface OverrideOptions {
  /**
   * review 2: `extend-trial` by a role without TOTP (support): only a RUNNING trial, and only while it stays within
   * SUPPORT_TRIAL_MAX_DAYS from its start — beyond that, or reviving a lapsed never-paid trial, needs accounting or the
   * owner (TOTP_REQUIRED_ROLES); refused `trial_cap`
   */
  trialCap?: boolean;
}

/** review 2: the longest trial support may give (the plan's 14 days + 30): days from the trial's start to its end. */
export const SUPPORT_TRIAL_MAX_DAYS = 44;

/** The owner's cancellation's billing side: void the open renewal (`owner`), same transaction. */
export interface CancelHooks {
  voidRenewal(tx: PlatformConn, s: SubscriptionRow, actor: SubscriptionActor): Promise<Record<string, unknown> | null>;
}

/** The renewal choice's billing side (lifecycle/subscription-billing.ts renewalHooks; billing ON). */
export interface RenewalHooks {
  /** packs may be renewed: cart mode and mediafish takes lines (read BEFORE the transaction) */
  packsSellable: boolean;
  /**
   * The live renewal (order / invoice) bills other lines than `expected`: voided (`plan_change`; re-offered once the
   * void lands). Throws when a payment is under way on it (the caller maps it to `payment_in_progress`).
   */
  voidStaleRenewal(tx: PlatformConn, s: SubscriptionRow, expected: { priceId: number; addons: Record<string, number> }, actor: SubscriptionActor): Promise<Record<string, unknown> | null>;
}

/** 409 renewal_choice_blocked {why} (Phase 10's error table). */
export const renewalBlocked = (why: SaasRenewalBlock) => tableError(SAAS_PLAN_ERRORS, 'renewal_choice_blocked', { why });

/** The outcome of applyPaid() (the sink raises the alerts and sends the notifications after the commit). */
export type PaidOutcome =
  | { kind: 'applied'; tenantId: number; from: SubscriptionState; to: SubscriptionState; extended: boolean; reactivated: boolean }
  /** this invoice was already applied (the `paid` event exists): nothing changed */
  | { kind: 'duplicate' }
  /** a free (founding) subscription: never invoiced, so the money is recorded and a human refunds it */
  | { kind: 'free_plan'; tenantId: number }
  /** the invoice covers no day after the current period end: recorded, nothing extended or moved */
  | { kind: 'no_extension'; tenantId: number }
  /**
   * Phase 10 (the review): paid, recorded, NOT applied — the sink raises billing_refund_manual with `why`:
   * `renewal_paid` a period after the one already paid and pending (review #1: it would overwrite that pending plan and
   * packs); a `change` that no longer fits (review #6) — `change_stale` (the period it prorated is not the one in force,
   * or the plan / packs changed since the order was made), `change_in_force` (its upgrade is already in force: paid twice),
   * `change_not_active` (review 2: the subscription is no longer `active` — an override or the lifecycle moved it).
   */
  | { kind: 'not_applied'; tenantId: number; why: 'renewal_paid' | 'change_stale' | 'change_in_force' | 'change_not_active' };

const CLEARED_TIMERS = { graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null } as const;

/** The subscription DTO of the console (center-detail «الاشتراك» panel). */
export function subscriptionDto(s: SubscriptionRow, plan: Pick<PlanRow, 'code' | 'name' | 'billable'>): SaasSubscriptionDto {
  return {
    id: s.id, tenantId: s.tenantId, plan: { code: plan.code, name: plan.name, billable: plan.billable }, billingMode: s.billingMode, state: s.state,
    access: accessFor(s.state), period: s.period, trialEndsAt: s.trialEndsAt, currentPeriodStart: s.currentPeriodStart, currentPeriodEnd: s.currentPeriodEnd,
    graceEndsAt: s.graceEndsAt, readOnlyEndsAt: s.readOnlyEndsAt, lockedEndsAt: s.lockedEndsAt, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    exemptUntil: s.exemptUntil, payOfferedAt: s.payOfferedAt?.toISOString() ?? null, version: s.version,
  };
}


/** A paid, running period that is not set to cancel yet (the owner may cancel at its end). */
export const cancellable = (s: Pick<SubscriptionRow, 'billingMode' | 'state' | 'currentPeriodEnd' | 'cancelAtPeriodEnd'>, today: string): boolean =>
  s.billingMode === 'invoice' && s.state === 'active' && !!s.currentPeriodEnd && s.currentPeriodEnd >= today && !s.cancelAtPeriodEnd;

export interface EventInput {
  kind: SubscriptionEventKind;
  from: SubscriptionState | null;
  to: SubscriptionState | null;
  actor: SubscriptionActor;
  reason?: string | null;
  shadow?: boolean;
  /** never personal data */
  details?: Record<string, unknown>;
}

/** Append one event (subscription_events is append-only). */
export async function writeEvent(tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, e: EventInput): Promise<void> {
  await tx.insert(subscriptionEvents).values({
    subscriptionId: s.id, tenantId: s.tenantId, kind: e.kind, fromState: e.from, toState: e.to, actor: e.actor, reason: e.reason ?? null,
    shadow: e.shadow ?? false, details: e.details ?? {},
  });
}

/**
 * `tenants.access` = `access` (the only writer); after the commit the resolver forgets the center so the new mode
 * applies on its next request. Returns whether it changed.
 */
export async function setTenantAccess(tx: PlatformConn, tenantId: number, access: AccessMode, resolver: Pick<TenantResolver, 'invalidateTenant'>): Promise<boolean> {
  const r = await tx.update(tenants).set({ access, updatedAt: new Date() }).where(and(eq(tenants.id, tenantId), ne(tenants.access, access))).returning({ id: tenants.id });
  if (!r.length) return false;
  afterCommit(() => resolver.invalidateTenant(tenantId));
  return true;
}

/**
 * The subscription of a new center, inside the caller's transaction (TenantsService.create). Idempotent per tenant.
 * Throws 422 plan_not_found for an unknown or archived plan.
 */
export async function createSubscription(tx: PlatformConn, i: CreateSubscriptionInput, resolver: Pick<TenantResolver, 'invalidateTenant'>, today: string = cairoToday()): Promise<SubscriptionRow> {
  const code = i.planCode || SAAS_TRIAL_PLAN;
  const plan = await planByCode(code, tx);
  if (!plan || !plan.active) throw saasError('plan_not_found', { planCode: code });
  const free = !plan.billable;
  const [row] = await tx.insert(saasSubscriptions).values({
    tenantId: i.tenantId, planId: plan.id, billingMode: free ? 'free' : 'invoice', state: free ? 'active' : 'trialing',
    trialEndsAt: free ? null : addDays(today, plan.trialDays), period: free ? null : (i.periodPref ?? null),
  }).onConflictDoNothing({ target: saasSubscriptions.tenantId }).returning();
  if (!row) {
    const [existing] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, i.tenantId));
    return existing!;
  }
  await writeEvent(tx, row, {
    kind: free ? 'state_changed' : 'trial_started', from: null, to: row.state, actor: i.actor, reason: 'created',
    details: { plan: plan.code, source: i.source, ...(free ? {} : { trialDays: plan.trialDays, trialEndsAt: row.trialEndsAt }) },
  });
  await setTenantAccess(tx, i.tenantId, accessFor(row.state), resolver);
  return row;
}

/** `tenants.limits` of a center (the planState's storage base). */
async function tenantLimitsOf(conn: PlatformConn, tenantId: number): Promise<unknown> {
  const [t] = await conn.select({ limits: tenants.limits }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return t?.limits ?? null;
}

/** Billing is on: enabled in platform_settings and no BILLING_KILL_SWITCH (Phase 1 in production: off). */
export async function billingEnabled(conn: PlatformConn = platformConn()): Promise<boolean> {
  return !env().BILLING_KILL_SWITCH && (await getSetting('billing', conn)).enabled;
}

/** Phase 2's checkout guard (§4.2 rule 5): a free plan / founding center is never invoiced. */
export function assertInvoiceable(s: Pick<SubscriptionRow, 'billingMode'>, plan: Pick<PlanRow, 'billable'>): void {
  if (s.billingMode === 'free' || !plan.billable) throw saasError('plan_not_billable');
}

/**
 * Candidates of the lifecycle tick: billable subscriptions with a timer due today. `restrictions: false` (enforcement
 * off) leaves out the timers whose only move reduces access (grace end → read_only, read-only end → locked / ended):
 * they would be blocked anyway, every 15 minutes, for every unpaid trial while billing is off.
 */
export async function dueSubscriptionIds(conn: PlatformConn, today: string, opts: { restrictions?: boolean } = {}): Promise<number[]> {
  const restricting = opts.restrictions === false ? sql`false` : sql`true`;
  const r = await conn.execute(sql`
    select id from subscriptions where billing_mode = 'invoice' and (
      (state = 'trialing' and trial_ends_at <= ${today}::date)
      or (state = 'active' and current_period_end < ${today}::date)
      or (${restricting} and state = 'past_due' and grace_ends_at <= ${today}::date)
      or (${restricting} and state in ('read_only', 'cancelled') and read_only_ends_at <= ${today}::date)
      or (state = 'locked' and locked_ends_at <= ${today}::date))
    order by id`);
  return (r.rows as { id: number }[]).map((x) => Number(x.id));
}

@Injectable()
export class SubscriptionsService {
  constructor(private readonly resolver: TenantResolver) {}

  /** createSubscription() bound to this service's resolver (TenantsService.create). */
  create(tx: PlatformConn, i: CreateSubscriptionInput): Promise<SubscriptionRow> {
    return createSubscription(tx, i, this.resolver);
  }

  async byTenant(tenantId: number, conn: PlatformConn = platformConn()): Promise<SubscriptionRow | null> {
    const [s] = await conn.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    return s ?? null;
  }

  /**
   * One lifecycle step of a subscription: its due timer event (if any) through nextSubscriptionState().
   * move → state, timers, event, access; shadow → one `shadow_transition` event per target (+ an alert); blocked /
   * none → nothing (the next tick tries again).
   */
  async applyDueEvent(subscriptionId: number, c: TickContext, now: Date = new Date(), hooks?: DueStepHooks): Promise<DueStepResult | null> {
    const today = cairoToday(now);
    let shadowAlert: { tenantId: number; from: SubscriptionState; to: SubscriptionState } | null = null;
    const result = await runInPlatformTx(async (tx): Promise<DueStepResult | null> => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      if (!s) return null;
      const event = dueEvent(s, today);
      if (!event) return null;
      const base = {
        billingMode: s.billingMode, enforcement: c.enforcement, exemptOver: exemptOver(s.exemptUntil, today), cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      };
      let r: DueStepResult = nextSubscriptionState(s.state, event, { ...base, billingReady: c.billingReady, payOffered: payOffered(s.payOfferedAt, now, c.lifecycle) });
      // billing ON: a due restriction is decided with THIS center's facts (asked only then: no queries for the rest)
      if (hooks && c.enforcement !== 'off' && r.kind !== 'none' && isAccessRestriction(accessFor(r.from), accessFor(r.to))) {
        const f = await hooks.restrictFacts(tx, s, now);
        r = nextSubscriptionState(s.state, event, { ...base, billingReady: f.billingReady, payOffered: f.payOffered });
        if (f.paymentPending && (r.kind === 'move' || r.kind === 'shadow')) r = { kind: 'blocked', from: r.from, to: r.to, reason: 'payment_pending' };
      }
      if (r.kind === 'move') {
        await this.write(tx, s, { state: r.to, ...timersOnMove(s, r.to, today, c.lifecycle) });
        const extra = hooks ? await hooks.afterMove(tx, s, r.from, r.to) : null;
        await writeEvent(tx, s, { kind: 'state_changed', from: r.from, to: r.to, actor: 'system', reason: event, details: { event, ...extra } });
        // re-review N7: a state move may change the center's standing (what its entitlements and site show): the limits
        // dropped and the site marked for a refresh, as after a plan change
        afterPlanChange(s.tenantId, true);
      } else if (r.kind === 'shadow') {
        const seen = await tx.select({ id: subscriptionEvents.id }).from(subscriptionEvents).where(and(
          eq(subscriptionEvents.subscriptionId, s.id), eq(subscriptionEvents.kind, 'shadow_transition'), eq(subscriptionEvents.toState, r.to),
          gte(subscriptionEvents.at, s.updatedAt))).limit(1);
        if (!seen.length) {
          await writeEvent(tx, s, { kind: 'shadow_transition', from: r.from, to: r.to, actor: 'system', reason: event, shadow: true, details: { event } });
          shadowAlert = { tenantId: s.tenantId, from: r.from, to: r.to };
        }
      }
      return r;
    });
    if (shadowAlert) {
      const a: { tenantId: number; from: SubscriptionState; to: SubscriptionState } = shadowAlert;
      await raiseOpsAlert({ kind: 'shadow_transition', severity: 'info', subject: `t:${a.tenantId}`, details: { from: a.from, to: a.to } });
    }
    return result;
  }

  /**
   * GET API.saas.subscription (the center owner): state, dates, days left, whether billing is on — and B3's billing
   * state (CenterSubscriptionView's currentPeriodStart, nextPeriod, cancellable: always set here). `offerCheckout` (the
   * owner's page view, billing ON): when it says a checkout is possible right now, a lapsed or running trial's `pay_offered_at` is set (a way to pay was offered, RESTRICT_OK).
   */
  async centerView(
    tenantId: number,
    opts: {
      offerCheckout?: (s: SubscriptionRow) => Promise<boolean>;
      /** Phase 10: whether «ترقية الباقة / إضافة مساحة» may be offered (lifecycle/subscription-billing.ts changeState) */
      change?: (s: SubscriptionRow) => Promise<SaasCenterPlanState['change']>;
    } = {},
    now: Date = new Date(),
  ): Promise<CenterSubscriptionView> {
    let s = await this.byTenant(tenantId);
    if (!s) throw saasError('subscription_not_found');
    const plan = (await planById(s.planId))!;
    const { billing, brand } = await getSettings(['billing', 'brand']);
    const billingOn = billing.enabled && !env().BILLING_KILL_SWITCH;
    // a subscribe-page view offers a way to pay (RESTRICT_OK) — only once paying is actually possible
    if (opts.offerCheckout && billingOn && s.billingMode === 'invoice' && !s.payOfferedAt && (s.state === 'trialing' || s.state === 'past_due')
      && !s.currentPeriodEnd && (await opts.offerCheckout(s))) {
      await runInPlatformTx(async (tx) => {
        await tx.update(saasSubscriptions).set({ payOfferedAt: now, version: sql`${saasSubscriptions.version} + 1`, updatedAt: now })
          .where(and(eq(saasSubscriptions.id, s!.id), sql`${saasSubscriptions.payOfferedAt} is null`));
      });
      s = { ...s, payOfferedAt: now };
    }
    let nextPeriod: SaasPeriod | null = null;
    if (s.nextPriceId && s.nextPriceId !== s.priceId) {
      const [p] = await platformConn().select({ period: saasPlanPrices.period }).from(saasPlanPrices).where(eq(saasPlanPrices.id, s.nextPriceId)).limit(1);
      nextPeriod = p?.period ?? null;
    }
    // cart payments: the banner words a payment as an order (no invoice exists before it is paid), with its amount
    let cartOrder: CenterSubscriptionView['cartOrder'] = null;
    if (billing.mode === 'cart') {
      const r = await platformConn().execute(sql`
        select number, expected_gross::float8 as amount, due_date::text as due from billing_orders
         where subscription_id = ${s.id} and environment = ${currentBillingEnv()} and state in ('draft', 'awaiting_payment', 'pending')
         order by id desc limit 1`);
      const o = r.rows[0] as { number: string; amount: number; due: string } | undefined;
      cartOrder = o ? { number: o.number, amountGross: Number(o.amount), dueDate: o.due } : null;
    }
    return {
      state: s.state, access: accessFor(s.state), plan: { code: plan.code, name: plan.name }, billingMode: s.billingMode, period: s.period,
      trialEndsAt: s.trialEndsAt, currentPeriodEnd: s.currentPeriodEnd, graceEndsAt: s.graceEndsAt, readOnlyEndsAt: s.readOnlyEndsAt,
      lockedEndsAt: s.lockedEndsAt, cancelAtPeriodEnd: s.cancelAtPeriodEnd, daysLeft: daysLeft(s, cairoToday(now)), billingEnabled: billingOn,
      contactWhatsApp: brand.salesWhatsApp,
      currentPeriodStart: s.currentPeriodStart, nextPeriod, cancellable: cancellable(s, cairoToday(now)),
      mode: billing.mode, cartOrder,
      planState: {
        ...(await planStateOf(platformConn(), s, await tenantLimitsOf(platformConn(), tenantId), cairoToday(now), { byPlan: await learningByPlan() })),
        change: opts.change ? await opts.change(s) : { available: false, blockedBy: null },
      },
    };
  }

  /** GET API.platform.subscriptions.get(tenantId): the subscription and its newest 200 events. */
  async detail(tenantId: number, conn: PlatformConn = platformConn()): Promise<SaasSubscriptionDetail> {
    const s = await this.byTenant(tenantId, conn);
    if (!s) throw saasError('subscription_not_found');
    const plan = (await planById(s.planId, conn))!;
    const events = await conn.select().from(subscriptionEvents).where(eq(subscriptionEvents.subscriptionId, s.id))
      .orderBy(desc(subscriptionEvents.at), desc(subscriptionEvents.id)).limit(200);
    return {
      subscription: { ...subscriptionDto(s, plan), planState: await planStateOf(conn, s, await tenantLimitsOf(conn, tenantId)) },
      events: events.map((e): SaasSubscriptionEventDto => ({
        id: e.id, at: e.at.toISOString(), kind: e.kind, fromState: e.fromState, toState: e.toState, actor: e.actor, reason: e.reason, shadow: e.shadow,
        details: e.details,
      })),
    };
  }

  /**
   * An admin override (§4.6). The caller checked the permission (`subscription:extend_trial` for extend-trial,
   * `subscription:override` otherwise) and the body (a reason is required). 409 subscription_override_invalid when the
   * action makes no sense in the current state; a free (founding) subscription only ever is `active`. Review 2: a pending
   * period whose day has come is rolled over first; set-founding and set-plan «now» are refused (`renewal_paid`) while
   * a paid period is still pending; a «now» move takes the packs the new plan cannot hold to 0 (`packsRemoved` on the
   * event); `opts.trialCap` (support) limits extend-trial (`trial_cap`).
   */
  async override(
    tenantId: number, action: SubscriptionOverride, body: SubscriptionOverrideRequest, adminId: number, hooks?: OverrideHooks,
    opts: OverrideOptions = {},
  ): Promise<SaasSubscriptionDetail> {
    const actor: SubscriptionActor = `admin:${adminId}`;
    const today = cairoToday();
    const invalid = (why: string) => saasError('subscription_override_invalid', { action, why });
    const audit = await runInPlatformTx(async (tx) => {
      const [locked] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
      if (!locked) throw saasError('subscription_not_found');
      // review 2: a pending period whose first day has come is in force first (the tick may not have run yet), so a
      // `pending_from` still set below is a paid period that starts LATER
      const entRolled = await entitlementsOf(tx, { ...locked, pendingPlanId: null, pendingFrom: null }, today);
      const rolled = locked.billingMode === 'free' ? null : await this.rollover(tx, locked, today);
      const s = rolled?.row ?? locked;
      if (rolled?.rolled) afterPlanChange(s.tenantId, entRolled.learning !== (await entitlementsOf(tx, s, today)).learning);
      const lc = await getSetting('lifecycle', tx);
      let patch: Patch = {};
      const details: Record<string, unknown> = { action };
      const entBefore = await entitlementsOf(tx, s, today);
      /** pack rows written after the patch (set-plan at the renewal for a plan without their entitlement) */
      let packsNext: { addonId: number; code: string }[] = [];
      /** pack rows whose forced 0 is undone (set-plan at the renewal back to a plan that holds them; re-review N1) */
      let packsBack: { addonId: number; code: string }[] = [];
      /** the plan a «now» move puts in force (set-founding, set-plan «now»): the packs it cannot hold go to 0 (review 2) */
      let movedTo: PlanRow | null = null;
      // review 2: what a paid pending period buys is never overwritten by an override «now» (it would come back at its
      // first day: the rollover puts the paid plan in force, on a founding center too) — the console changes the renewal
      // after it, or waits for that day
      const notWhilePending = () => {
        if (s.pendingFrom) throw invalid('renewal_paid');
      };

      const toFree = (plan: PlanRow): Patch => ({
        planId: plan.id, billingMode: 'free', state: 'active', period: null, priceId: null, nextPriceId: null, trialEndsAt: null, currentPeriodStart: null,
        currentPeriodEnd: null, cancelAtPeriodEnd: false, payOfferedAt: null, pendingPlanId: null, pendingFrom: null, ...CLEARED_TIMERS,
      });
      const toTrial = (plan: PlanRow, period: SaasPeriod | null): Patch => ({
        planId: plan.id, billingMode: 'invoice', state: 'trialing', period, priceId: null, nextPriceId: null, trialEndsAt: addDays(today, plan.trialDays),
        currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, pendingPlanId: null, pendingFrom: null, ...CLEARED_TIMERS,
      });
      const plan = async (code: string): Promise<PlanRow> => {
        const p = await planByCode(code, tx);
        if (!p || !p.active) throw saasError('plan_not_found', { planCode: code });
        return p;
      };

      switch (action) {
        case 'extend-trial': {
          const days = body.days ?? 0;
          if (!Number.isInteger(days) || days < 1 || days > 90) throw invalid('days');
          if (s.billingMode === 'free') throw invalid('free_plan');
          if (s.state === 'trialing') patch = { trialEndsAt: addDays(s.trialEndsAt && s.trialEndsAt > today ? s.trialEndsAt : today, days) };
          else if (s.state !== 'active' && s.state !== 'cancelled' && !s.currentPeriodEnd) patch = { state: 'trialing', trialEndsAt: addDays(today, days), ...CLEARED_TIMERS };
          else throw invalid('not_a_trial');
          if (opts.trialCap) {
            // review 2: support (a role without TOTP) extends a RUNNING trial only, while it stays within
            // SUPPORT_TRIAL_MAX_DAYS in all; a lapsed never-paid trial and anything longer need accounting or the owner
            const running = s.state === 'trialing' && !!s.trialEndsAt && s.trialEndsAt > today;
            if (!running || patch.trialEndsAt! > addDays(await trialStartOf(tx, s), SUPPORT_TRIAL_MAX_DAYS)) throw invalid('trial_cap');
            details['trialCap'] = SUPPORT_TRIAL_MAX_DAYS;
          }
          details['days'] = days;
          break;
        }
        case 'exempt': {
          const until = body.exemptUntil ?? null;
          if (until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw invalid('exemptUntil');
          patch = { exemptUntil: until };
          details['exemptUntil'] = until;
          break;
        }
        case 'set-founding': {
          if (typeof body.founding !== 'boolean') throw invalid('founding');
          if (body.founding) {
            if (s.billingMode === 'free') throw invalid('already_founding');
            notWhilePending();
            movedTo = await plan(SAAS_FOUNDING_PLAN);
            patch = toFree(movedTo);
          } else {
            if (s.billingMode !== 'free') throw invalid('not_founding');
            // Phase 10: a new trial is on the Learning plan (decision 5)
            movedTo = await plan(SAAS_TRIAL_PLAN);
            patch = toTrial(movedTo, null);
          }
          details['founding'] = body.founding;
          break;
        }
        case 'set-plan': {
          if (!body.planCode) throw invalid('planCode');
          const p = await plan(body.planCode);
          const when = body.when ?? 'now';
          const period = body.period ?? null;
          if (!p.billable) {
            if (when !== 'now') throw invalid('when');
            notWhilePending();
            movedTo = p;
            patch = toFree(p);
          } else {
            const price = period ? await activePrice(p.id, period, tx) : null;
            if (when === 'renewal') {
              if (s.billingMode !== 'invoice' || !period || !price) throw invalid('renewal_needs_price');
              // Phase 10: another plan's price is allowed — the renewal bills the price's plan; the packs that plan cannot
              // hold are not renewed (next_quantity 0; nothing is taken from the period already paid)
              patch = { nextPriceId: price.id };
              const rows = await addonStates(tx, s.id);
              packsNext = rows
                .filter((r) => (r.quantity > 0 || (r.pendingQuantity ?? 0) > 0 || (r.nextQuantity ?? 0) > 0) && !planAllowsAddon(p, { requiresEntitlement: r.requires }))
                .map((r) => ({ addonId: r.addonId, code: r.code }));
              // re-review N1: back to a plan that holds them, the packs a renewal plan without them FORCED to 0 renew again
              // (next_quantity null: the packs held); a 0 the owner chose on a plan holding them is kept
              const [bp] = s.nextPriceId ?? s.priceId ? await tx.select({ planId: saasPlanPrices.planId }).from(saasPlanPrices).where(eq(saasPlanPrices.id, (s.nextPriceId ?? s.priceId)!)).limit(1) : [];
              const basePlan = await planById(bp?.planId ?? s.pendingPlanId ?? s.planId, tx);
              packsBack = rows
                .filter((r) => r.nextQuantity === 0 && basePlan && !planAllowsAddon(basePlan, { requiresEntitlement: r.requires }) && planAllowsAddon(p, { requiresEntitlement: r.requires }))
                .map((r) => ({ addonId: r.addonId, code: r.code }));
            } else if (s.billingMode === 'free') {
              movedTo = p;
              patch = toTrial(p, period);
            } else {
              notWhilePending();
              // review #4: a running paid period keeps its period type — its dates are one month / one year, and the
              // proration divides the price by them; the switch happens at the renewal (when 'renewal')
              if (period && s.currentPeriodEnd && s.currentPeriodEnd >= today && period !== s.period) throw invalid('period_at_renewal');
              movedTo = p;
              patch = { planId: p.id, period: period ?? s.period, priceId: price?.id ?? (p.id === s.planId && !period ? s.priceId : null), nextPriceId: null };
            }
          }
          Object.assign(details, { planCode: p.code, period, when });
          break;
        }
        case 'force-state': {
          const to = body.state;
          if (!to) throw invalid('state');
          if (to === s.state) throw invalid('same_state');
          if (s.billingMode === 'free' && to !== 'active') throw invalid('free_plan');
          // §4.2 rule 6: while billing is off nothing restricts a center (no way to pay) — not even an admin's force
          if (isAccessRestriction(accessFor(s.state), accessFor(to)) && !(await billingEnabled(tx))) throw invalid('billing_off');
          patch = { state: to, ...forcedTimers(s, to, today, lc) };
          details['state'] = to;
          break;
        }
        case 'learning-grace': {
          // Phase 10 (decision 6): the last day a Basic center keeps «التعلّم» (inclusive), or null to end it now
          const until = body.learningGraceUntil;
          if (until === undefined) throw invalid('learningGraceUntil');
          if (until !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < today)) throw tableError(SAAS_PLAN_ERRORS, 'learning_grace_invalid');
          // the second review (security LOW 5, F2): at most SAAS_LEARNING_GRACE_MAX_DAYS (92) from today
          const max = addDays(today, SAAS_LEARNING_GRACE_MAX_DAYS);
          if (until !== null && until > max) throw tableError(SAAS_PLAN_ERRORS, 'learning_grace_too_far', { max });
          if (s.billingMode === 'free') throw invalid('free_plan');
          patch = { learningGraceUntil: until };
          Object.assign(details, { learningGraceUntil: until, before: s.learningGraceUntil ?? null });
          break;
        }
        case 'note':
          break;
      }

      const before = s.state;
      // billing ON: what the new plan / state must not leave payable is voided first (a pending payment refuses the override)
      const billing = hooks && action !== 'note' && action !== 'exempt' ? await hooks.onOverride(tx, s, action, patch, actor) : null;
      if (billing) details['billing'] = billing;
      if (Object.keys(patch).length) await this.write(tx, s, patch);
      for (const r of packsNext) await upsertAddonRow(tx, s, r.addonId, { nextQuantity: 0 });
      if (packsNext.length) details['packsNotRenewed'] = packsNext.map((r) => r.code);
      for (const r of packsBack) await upsertAddonRow(tx, s, r.addonId, { nextQuantity: null });
      if (packsBack.length) details['packsRenewedAgain'] = packsBack.map((r) => r.code);
      if (movedTo) {
        // review 2: the plan put in force «now» cannot hold these packs (they need its entitlement; founding has its fixed
        // storage, raised in «الحدود»): in force, paid ahead and chosen → 0. The days already paid for them are not
        // refunded here — the event names them (packsRemoved: code → the quantity in force) for the refund by hand
        const removed: Record<string, number> = {};
        for (const r of await addonStates(tx, s.id)) {
          const held = r.quantity > 0 || (r.pendingQuantity ?? 0) > 0 || (r.nextQuantity ?? 0) > 0;
          if (!held || planAllowsAddon(movedTo, { requiresEntitlement: r.requires })) continue;
          await upsertAddonRow(tx, s, r.addonId, { quantity: 0, nextQuantity: null, pendingQuantity: null });
          removed[r.code] = r.quantity;
        }
        if (Object.keys(removed).length) details['packsRemoved'] = removed;
      }
      if (action !== 'note' && action !== 'exempt') {
        const entAfter = await entitlementsOf(tx, { ...s, ...patch }, today);
        // re-review N7: a state moved by the override (force-state, a revived trial, founding) is an edge too
        afterPlanChange(s.tenantId, entBefore.learning !== entAfter.learning || (patch.state !== undefined && patch.state !== s.state));
      }
      const after = (patch.state ?? s.state) as SubscriptionState;
      await writeEvent(tx, s, {
        kind: action === 'note' ? 'note' : 'admin_override', from: before, to: after, actor, reason: body.reason, details,
      });
      return { action: `subscription.${action}`, details: { ...details, reason: body.reason, from: before, to: after } };
    });
    await platformAuditLog(audit.action, tenantId, audit.details);
    return this.detail(tenantId);
  }

  /**
   * A paid invoice (SubscriptionPaymentSink.onInvoicePaid, inside B1's apply transaction, right after its exactly-once
   * `UPDATE billing_invoices … WHERE state = 'open'`). Under the subscription's row lock:
   *  - exactly once per invoice: a second call for the same invoice finds its `paid` event and changes nothing;
   *  - founding (free): never invoiced — the money is recorded (`paid` event, applied: false), nothing moves;
   *  - the period as invoiced (fixed at issue: a trial paid during the trial from its end + 1, a renewal from the period
   *    end + 1, a reactivation from its issue date), MONOTONIC: current_period_end = greatest(current, invoice end);
   *    an invoice that adds no day after the current end changes nothing (recorded; the sink raises an alert);
   *  - trialing / past_due / read_only / locked / cancelled / ended → active (nextSubscriptionState 'paid'), timers
   *    cleared, a cancellation at the period end withdrawn (the owner paid for another period); price / period of the
   *    invoice; next_price_id cleared (review 2: any applied period document consumes the renewal choice, whatever plan
   *    it paid — as setPeriodPacks clears the packs' next choices);
   *  - events `paid` (+ `period_extended`, `state_changed`); tenants.access + the resolver invalidated after the commit.
   */
  async applyPaid(tx: PlatformConn, f: PaidInvoiceFacts, invoiceNo: string | null): Promise<PaidOutcome> {
    const [locked] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, f.subscriptionId)).for('update');
    if (!locked) throw new Error(`subscription ${f.subscriptionId} not found for paid invoice ${f.invoiceId}`);
    if (locked.tenantId !== f.tenantId) throw new Error(`paid invoice ${f.invoiceId}: tenant ${f.tenantId} does not own subscription ${locked.id}`);
    const seen = await tx.execute(sql`select 1 from subscription_events where tenant_id = ${locked.tenantId} and subscription_id = ${locked.id}
      and kind = 'paid' and details->>'invoiceId' = ${String(f.invoiceId)} limit 1`);
    if (seen.rows.length) return { kind: 'duplicate' };
    // cart payments: the mirror invoice of a paid order is unique per order, so the dedupe stays on `invoiceId`; the order rides along
    const paid = {
      invoiceId: f.invoiceId, number: invoiceNo, kind: f.kind, amount: f.amountTotal, environment: f.environment, period: f.period,
      periodStart: f.periodStart, periodEnd: f.periodEnd, ...(f.orderId ? { orderId: f.orderId } : {}),
    };
    if (locked.billingMode === 'free') {
      await writeEvent(tx, locked, { kind: 'paid', from: locked.state, to: locked.state, actor: 'odoo', reason: f.kind, details: { ...paid, applied: false, why: 'free_plan' } });
      return { kind: 'free_plan', tenantId: locked.tenantId };
    }
    // Phase 10: a pending period whose first day has come is in force first (the tick may not have run yet)
    const today = cairoToday();
    const entBefore = await entitlementsOf(tx, { ...locked, pendingPlanId: null, pendingFrom: null }, today);
    const s = (await this.rollover(tx, locked, today)).row;
    // the document's lines: its plan line's plan, the packs it bills (a document of an earlier release: its price's plan, none)
    const lines = f.lines ?? (await storedLines(tx, f.orderId ? { orderId: f.orderId } : { invoiceId: f.invoiceId }));
    const planLine = lines.find((l) => l.kind === 'plan') ?? null;
    const [price] = await tx.select({ planId: saasPlanPrices.planId }).from(saasPlanPrices).where(eq(saasPlanPrices.id, f.priceId)).limit(1);
    const paidPlanId = planLine?.planId ?? price?.planId ?? s.planId;
    const packs = addonQuantitiesOf(lines);
    if (f.kind === 'change') return this.applyChange(tx, s, f, paid, paidPlanId, packs, entBefore, today, !!planLine);
    // review #1: a period after the next period already paid never overwrites its pending plan / packs (v1 sells one
    // period ahead: the issuers refuse such a document; one paid anyway is recorded and refunded by hand)
    if (s.pendingFrom && f.periodStart > s.pendingFrom) {
      await writeEvent(tx, s, { kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: f.kind, details: { ...paid, applied: false, why: 'renewal_paid', pendingFrom: s.pendingFrom } });
      return { kind: 'not_applied', tenantId: s.tenantId, why: 'renewal_paid' };
    }

    const extended = !s.currentPeriodEnd || f.periodEnd > s.currentPeriodEnd;
    if (!extended) {
      await writeEvent(tx, s, { kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: f.kind, details: { ...paid, applied: false, why: 'no_extension' } });
      return { kind: 'no_extension', tenantId: s.tenantId };
    }
    const r = nextSubscriptionState(s.state, 'paid', { billingMode: s.billingMode, enforcement: 'on', billingReady: true, payOffered: true, exemptOver: true });
    const to: SubscriptionState = r.kind === 'move' ? r.to : s.state;
    const reactivated = accessFor(s.state) !== 'full';
    // what the period buys applies on its first day: now, or as the pending plan / packs (D13; a trial paid early keeps
    // the Learning trial until its end, a renewal paid early the plan in force until the renewal's first day)
    const startsNow = f.periodStart <= today;
    const patch: Patch = {
      priceId: f.priceId, period: f.period, cancelAtPeriodEnd: false, currentPeriodStart: f.periodStart, currentPeriodEnd: f.periodEnd, nextPriceId: null,
      ...(r.kind === 'move' ? { state: r.to, ...CLEARED_TIMERS } : {}),
      ...(startsNow ? { planId: paidPlanId, pendingPlanId: null, pendingFrom: null } : { pendingPlanId: paidPlanId, pendingFrom: f.periodStart }),
    };
    await this.write(tx, s, patch);
    const addons = await this.setPeriodPacks(tx, s, packs, startsNow);
    await writeEvent(tx, s, { kind: 'paid', from: s.state, to, actor: 'odoo', reason: f.kind, details: { ...paid, applied: true, reactivated, ...(lines.length ? { addons: packs } : {}) } });
    await writeEvent(tx, s, {
      kind: 'period_extended', from: s.state, to, actor: 'odoo', reason: f.kind,
      details: { invoiceId: f.invoiceId, from: s.currentPeriodEnd, to: f.periodEnd, periodStart: f.periodStart, ...(f.orderId ? { orderId: f.orderId } : {}) },
    });
    if (r.kind === 'move') await writeEvent(tx, s, { kind: 'state_changed', from: s.state, to, actor: 'odoo', reason: 'paid', details: { invoiceId: f.invoiceId } });
    if (startsNow && paidPlanId !== s.planId) {
      const [a, b] = await Promise.all([planById(s.planId, tx), planById(paidPlanId, tx)]);
      await writeEvent(tx, s, { kind: 'note', from: to, to, actor: 'odoo', reason: 'plan_changed', details: { from: a?.code ?? null, to: b?.code ?? null, invoiceId: f.invoiceId, source: f.kind } });
    }
    if (startsNow && Object.keys(addons).length) {
      await writeEvent(tx, s, { kind: 'note', from: to, to, actor: 'odoo', reason: 'addons_changed', details: { addons, invoiceId: f.invoiceId, source: f.kind } });
    }
    const entAfter = await entitlementsOf(tx, { ...s, ...patch }, today);
    // re-review N7: a payment that moves the state (a trial or a lapsed center becoming active) is an edge too
    afterPlanChange(s.tenantId, entBefore.learning !== entAfter.learning || to !== s.state);
    return { kind: 'applied', tenantId: s.tenantId, from: s.state, to, extended, reactivated };
  }

  /**
   * The packs a paid PERIOD document bills (`packs`: code → quantity; a pack row it does not name → 0): in force now
   * (`quantity`), or pending from the period's first day (`pending_quantity` on EVERY row: one uniform rollover). The
   * next-renewal choices it consumed are cleared. Returns the in-force changes (code → [before, after]).
   */
  private async setPeriodPacks(tx: PlatformConn, s: SubscriptionRow, packs: Record<string, number>, startsNow: boolean): Promise<Record<string, [number, number]>> {
    const rows = await addonStates(tx, s.id);
    const catalog = Object.keys(packs).some((c) => !rows.some((r) => r.code === c)) ? await addonCatalog(tx) : null;
    const changes: Record<string, [number, number]> = {};
    const targets: { addonId: number; code: string; row: AddonState | null }[] = rows.map((r) => ({ addonId: r.addonId, code: r.code, row: r }));
    for (const code of Object.keys(packs)) {
      if (targets.some((t) => t.code === code)) continue;
      const e = catalog?.get(code);
      if (e) targets.push({ addonId: e.addon.id, code, row: null });
    }
    for (const t of targets) {
      const q = packs[t.code] ?? 0;
      if (!t.row && q <= 0) continue;
      if (startsNow) {
        if ((t.row?.quantity ?? 0) !== q) changes[t.code] = [t.row?.quantity ?? 0, q];
        await upsertAddonRow(tx, s, t.addonId, { quantity: q, pendingQuantity: null, nextQuantity: null });
      } else {
        await upsertAddonRow(tx, s, t.addonId, { pendingQuantity: q, nextQuantity: null });
      }
    }
    return changes;
  }

  /**
   * A paid `change` (an upgrade and / or packs bought mid-period; rule 4): the plan after the change and its price at
   * once, the packs ADDED to those in force, next_price_id re-pointed to the new plan's price of the scheduled period
   * (none: the renewal keeps the current period — `renewalPeriodKept` on the event), the renewal quantities of the packs
   * it bought cleared (the others kept: review #11) — and the period NEVER extended (it covered days already paid).
   * Review #6: applied only while it still fits what it was quoted against (changeMisfit) — else recorded, not applied.
   */
  private async applyChange(
    tx: PlatformConn, s: SubscriptionRow, f: PaidInvoiceFacts, paid: Record<string, unknown>, planId: number, added: Record<string, number>,
    entBefore: { learning: boolean }, today: string, upgrade: boolean,
  ): Promise<PaidOutcome> {
    const misfit = await changeMisfit(tx, s, f, planId, upgrade);
    if (misfit) {
      await writeEvent(tx, s, { kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: 'change', details: { ...paid, applied: false, why: misfit } });
      return { kind: 'not_applied', tenantId: s.tenantId, why: misfit };
    }
    const rows = await addonStates(tx, s.id);
    const catalog = Object.keys(added).length ? await addonCatalog(tx) : null;
    const planChanged = planId !== s.planId;
    const patch: Patch = { planId, priceId: f.priceId };
    let renewalPeriodKept: SaasPeriod | null = null;
    if (planChanged && s.nextPriceId) {
      const [np] = await tx.select({ period: saasPlanPrices.period }).from(saasPlanPrices).where(eq(saasPlanPrices.id, s.nextPriceId)).limit(1);
      const repl = np ? await activePrice(planId, np.period, tx) : null;
      patch.nextPriceId = repl && repl.id !== f.priceId ? repl.id : null;
      // the new plan is not sold for the period chosen for the renewal: it renews for the current one (f.period)
      if (np && !repl) renewalPeriodKept = f.period;
    }
    await this.write(tx, s, patch);
    const changes: Record<string, [number, number]> = {};
    for (const [code, q] of Object.entries(added)) {
      if (!(q > 0)) continue;
      const row = rows.find((r) => r.code === code);
      const addonId = row?.addonId ?? catalog?.get(code)?.addon.id;
      if (!addonId) throw new Error(`paid change ${f.invoiceId}: unknown add-on ${code}`);
      const after = Math.min(SAAS_ADDON_LIMITS.maxLineQuantity, (row?.quantity ?? 0) + q);
      changes[code] = [row?.quantity ?? 0, after];
      await upsertAddonRow(tx, s, addonId, { quantity: after });
    }
    // review #11: only the packs bought here drop their renewal choice (the renewal bills them as now in force)
    const bought = Object.entries(added).filter(([, q]) => q > 0).map(([code]) => rows.find((r) => r.code === code)?.addonId ?? catalog?.get(code)?.addon.id).filter((id): id is number => !!id);
    if (bought.length) {
      await tx.execute(sql`update subscription_addons set next_quantity = null, updated_at = now() where subscription_id = ${s.id} and next_quantity is not null
        and addon_id = any(${sql.param(bought)}::int[])`);
    }
    await writeEvent(tx, s, {
      kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: 'change',
      details: { ...paid, applied: true, reactivated: false, added, ...(renewalPeriodKept ? { renewalPeriodKept } : {}) },
    });
    if (planChanged) {
      const [a, b] = await Promise.all([planById(s.planId, tx), planById(planId, tx)]);
      await writeEvent(tx, s, { kind: 'note', from: s.state, to: s.state, actor: 'odoo', reason: 'plan_changed', details: { from: a?.code ?? null, to: b?.code ?? null, invoiceId: f.invoiceId, source: 'change' } });
    }
    if (Object.keys(changes).length) {
      await writeEvent(tx, s, { kind: 'note', from: s.state, to: s.state, actor: 'odoo', reason: 'addons_changed', details: { addons: changes, invoiceId: f.invoiceId, source: 'change' } });
    }
    const entAfter = await entitlementsOf(tx, { ...s, ...patch }, today);
    afterPlanChange(s.tenantId, entBefore.learning !== entAfter.learning);
    return { kind: 'applied', tenantId: s.tenantId, from: s.state, to: s.state, extended: false, reactivated: false };
  }

  /** The pending rollover of a locked row (plan-state.ts rolloverPending with this service's writer). */
  private rollover(tx: PlatformConn, s: SubscriptionRow, today: string) {
    return rolloverPending(tx, s, today, (p) => this.write(tx, s, p), (e) => writeEvent(tx, s, {
      kind: 'note', from: s.state, to: s.state, actor: 'system', reason: e.reason, details: e.details,
    }));
  }

  /**
   * The lifecycle tick's rollover of one subscription whose pending period starts today or earlier (D13): its own
   * transaction under the row lock; the limits bumped and the site marked dirty on a «التعلّم» edge. True when it rolled.
   */
  async rolloverDue(subscriptionId: number, now: Date = new Date()): Promise<boolean> {
    const today = cairoToday(now);
    return runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      // review 2: a free (founding) subscription is never invoiced — a pending period left on it is never rolled over
      if (!s || s.billingMode === 'free' || !s.pendingFrom || s.pendingFrom > today) return false;
      // the entitlements as they were before the pending period's first day (the edge is that day)
      const before = await entitlementsOf(tx, { ...s, pendingPlanId: null, pendingFrom: null }, addDays(s.pendingFrom, -1));
      const r = await this.rollover(tx, s, today);
      if (!r.rolled) return false;
      const after = await entitlementsOf(tx, r.row, today);
      afterPlanChange(s.tenantId, before.learning !== after.learning);
      return true;
    });
  }

  /**
   * The grace's end (decision 6): the day after `learning_grace_until` is an entitlement edge — recorded ONCE per grace
   * (`note` learning_grace_ended {until}), the limits bumped and the site marked dirty when «التعلّم» stops. The tick
   * calls it for the graces that ended in the last 7 days.
   */
  async graceEdge(subscriptionId: number, now: Date = new Date()): Promise<boolean> {
    const today = cairoToday(now);
    return runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      const until = s?.learningGraceUntil ?? null;
      if (!s || !until || until >= today) return false;
      const seen = await tx.execute(sql`select 1 from subscription_events where subscription_id = ${s.id} and kind = 'note' and reason = 'learning_grace_ended'
        and details->>'until' = ${until} limit 1`);
      if (seen.rows.length) return false;
      const before = await entitlementsOf(tx, s, until);
      const after = await entitlementsOf(tx, s, today);
      await writeEvent(tx, s, { kind: 'note', from: s.state, to: s.state, actor: 'system', reason: 'learning_grace_ended', details: { until, learning: after.learning } });
      afterPlanChange(s.tenantId, before.learning !== after.learning);
      return true;
    });
  }

  /**
   * PUT API.saas.subscriptionBilling.renewal (the owner; rule 5): the NEXT renewal's plan, period and packs —
   * `next_price_id` (another plan's price allowed: the renewal bills the price's plan) and the packs' `next_quantity`
   * (a plan without the pack's entitlement → 0; review 2: back to the packs held when a plan choice that forced 0 is
   * undone; a non-public add-on never above the packs held → 404 addon_not_found). Refused (409 renewal_choice_blocked {why}) for a trial (it chooses at
   * checkout), founding, a cancelled / cancelling / ended subscription or one without a paid period, a missing price,
   * a payment in progress on the renewal; packs only in cart mode with mediafish taking lines (409 lines_unsupported).
   * An unpaid renewal of other lines is voided (`plan_change`) and offered again.
   */
  async renewalChoice(tenantId: number, userId: number, req: SaasRenewalChoiceRequest, hooks?: RenewalHooks): Promise<void> {
    const actor: SubscriptionActor = `owner:${userId}`;
    const today = cairoToday();
    await runInPlatformTx(async (tx) => {
      const [locked] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
      if (!locked) throw saasError('subscription_not_found');
      if (locked.billingMode === 'free') throw renewalBlocked('free_plan');
      const entBefore = await entitlementsOf(tx, { ...locked, pendingPlanId: null, pendingFrom: null }, today);
      const rolled = await this.rollover(tx, locked, today);
      const s = rolled.row;
      if (rolled.rolled) afterPlanChange(s.tenantId, entBefore.learning !== (await entitlementsOf(tx, s, today)).learning);
      if (s.state === 'trialing' || !s.currentPeriodEnd || s.cancelAtPeriodEnd || !['active', 'past_due', 'read_only'].includes(s.state)) throw renewalBlocked('not_renewing');
      // the renewal's base: the plan and period it would bill now
      const basePriceId = s.nextPriceId ?? s.priceId;
      const [basePrice] = basePriceId ? await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, basePriceId)).limit(1) : [];
      const basePlan = await planById(basePrice?.planId ?? s.pendingPlanId ?? s.planId, tx);
      let plan = basePlan;
      if (req.planCode && req.planCode !== basePlan?.code) {
        const p = await planByCode(req.planCode, tx);
        if (!p || !p.active || !p.isPublic || !p.billable) throw tableError(SAAS_PLAN_ERRORS, 'plan_not_available', { planCode: req.planCode });
        plan = p;
      }
      if (!plan || !plan.billable) throw renewalBlocked('price_not_set');
      const period: SaasPeriod = req.period ?? basePrice?.period ?? s.period ?? 'month';
      const price = basePrice && basePrice.planId === plan.id && basePrice.period === period ? basePrice : await activePrice(plan.id, period, tx);
      if (!price) throw renewalBlocked('price_not_set');
      // the packs: the current renewal quantities, then the request's whole quantities
      const rows = await addonStates(tx, s.id);
      const catalog = await addonCatalog(tx);
      const want: Record<string, number> = { ...saasRenewalAddonQuantities(rows) };
      // review 2: a pack's renewal choice an earlier plan choice FORCED to 0 (the renewal's plan could not hold it) is
      // restored — the packs held renew again — when the plan chosen now holds it and the request does not name it
      for (const r of rows) {
        const e = catalog.get(r.code);
        if (r.nextQuantity !== 0 || !e || (req.addons && r.code in req.addons)) continue;
        if (basePlan && !planAllowsAddon(basePlan, e.addon) && planAllowsAddon(plan, e.addon)) want[r.code] = r.pendingQuantity ?? r.quantity;
      }
      for (const [code, q] of Object.entries(req.addons ?? {})) {
        const e = catalog.get(code);
        if (!e || !e.addon.active) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
        // review 2: a non-public add-on is never sold by code — the packs of it a center holds may keep renewing, never more
        const row = rows.find((r) => r.code === code);
        if (!e.addon.isPublic && q > (row ? (row.pendingQuantity ?? row.quantity) : 0)) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
        if (!Number.isInteger(q) || q < 0) throw tableError(SAAS_PLAN_ERRORS, 'addon_quantity_invalid', { addon: code, max: e.addon.maxQuantity });
        // the contract's renewal blocks (SAAS_RENEWAL_BLOCKS): above the add-on's max, a plan without its entitlement
        if (q > e.addon.maxQuantity) throw tableError(SAAS_PLAN_ERRORS, 'renewal_choice_blocked', { why: 'addon_max', addon: code, max: e.addon.maxQuantity });
        if (q > 0 && !planAllowsAddon(plan, e.addon)) throw tableError(SAAS_PLAN_ERRORS, 'renewal_choice_blocked', { why: 'addon_needs_plan', addon: code, requires: e.addon.requiresEntitlement });
        want[code] = q;
      }
      for (const [code, e] of catalog) {
        if ((want[code] ?? 0) > 0 && !planAllowsAddon(plan, e.addon)) want[code] = 0;
        if ((want[code] ?? 0) > 0 && !e.prices.some((p) => p.period === period)) throw renewalBlocked('price_not_set');
      }
      const packs = Object.fromEntries(Object.entries(want).filter(([, q]) => q > 0));
      if (Object.keys(packs).length && !hooks?.packsSellable) throw tableError(SAAS_PLAN_ERRORS, 'lines_unsupported');
      // a live renewal of other lines is voided (a payment under way refuses the choice)
      let billing: Record<string, unknown> | null = null;
      if (hooks) {
        try {
          billing = await hooks.voidStaleRenewal(tx, s, { priceId: price.id, addons: packs }, actor);
        } catch (e) {
          if ((e as { why?: string }).why === 'payment_in_progress') throw renewalBlocked('payment_in_progress');
          throw e;
        }
      }
      await this.write(tx, s, { nextPriceId: price.id === s.priceId ? null : price.id });
      for (const [code, e] of catalog) {
        const row = rows.find((r) => r.code === code);
        const q = want[code] ?? 0;
        const base = row ? (row.pendingQuantity ?? row.quantity) : 0;
        if (!row && q <= 0) continue;
        await upsertAddonRow(tx, s, e.addon.id, { nextQuantity: q === base ? null : q });
      }
      await writeEvent(tx, s, {
        kind: 'note', from: s.state, to: s.state, actor, reason: 'renewal_choice',
        details: { planCode: plan.code, period, priceId: price.id, addons: packs, ...(billing ? { billing } : {}) },
      });
    });
  }

  /**
   * An open invoice — or, in cart mode, a live order (`invoiceId` null, `orderId` set) — was voided
   * (SubscriptionPaymentSink.onInvoiceVoided; inside the voiding transaction). Never moves a state. The offer it carried
   * is gone with it (offered_at lives on the invoice / order); a trial's `pay_offered_at` is forgotten too, so a
   * restriction needs a NEW offer at least offeredMinDays old. Returns the locked row (null when gone).
   */
  async invoiceVoided(tx: PlatformConn, f: VoidedInvoiceFacts): Promise<SubscriptionRow | null> {
    const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, f.subscriptionId)).for('update');
    if (!s) return null;
    if (s.payOfferedAt) {
      await this.write(tx, s, { payOfferedAt: null });
      await writeEvent(tx, s, {
        kind: 'note', from: s.state, to: s.state, actor: 'system', reason: 'pay_offer_forgotten',
        details: { invoiceId: f.invoiceId, kind: f.kind, cancelReason: f.reason, payOfferedAt: s.payOfferedAt.toISOString(), ...(f.orderId ? { orderId: f.orderId } : {}) },
      });
    }
    return s;
  }

  /**
   * POST API.saas.subscriptionBilling.cancel (the owner): `cancel: true` → cancel at the end of the running paid period
   * (active only; the open renewal is voided, reason `owner`); `cancel: false` → keep it (only before the period
   * ended; the renewal is issued again by the lifecycle). Idempotent. 409 subscription_override_invalid otherwise.
   */
  async setCancelAtPeriodEnd(tenantId: number, userId: number, req: SaasCancelSubscriptionRequest, hooks?: CancelHooks): Promise<void> {
    const actor: SubscriptionActor = `owner:${userId}`;
    const today = cairoToday();
    const invalid = (why: string) => saasError('subscription_override_invalid', { action: 'cancel', why });
    await runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
      if (!s) throw saasError('subscription_not_found');
      if (s.billingMode === 'free') throw invalid('free_plan');
      const feedback = req.reason?.trim().slice(0, 500) || null;
      if (req.cancel) {
        if (s.cancelAtPeriodEnd && s.state === 'active') return;
        if (!cancellable(s, today)) throw invalid(s.state === 'active' ? 'no_paid_period' : 'not_active');
        const billing = hooks ? await hooks.voidRenewal(tx, s, actor) : null;
        await this.write(tx, s, { cancelAtPeriodEnd: true });
        await writeEvent(tx, s, {
          kind: 'note', from: s.state, to: s.state, actor, reason: 'cancel_at_period_end',
          details: { cancel: true, periodEnd: s.currentPeriodEnd, ...(feedback ? { feedback } : {}), ...(billing ? { billing } : {}) },
        });
      } else {
        if (!s.cancelAtPeriodEnd) return;
        if (s.state !== 'active') throw invalid('already_cancelled');
        await this.write(tx, s, { cancelAtPeriodEnd: false });
        await writeEvent(tx, s, { kind: 'note', from: s.state, to: s.state, actor, reason: 'cancel_withdrawn', details: { cancel: false } });
      }
    });
  }

  /** A delivered trial reminder offered a checkout (lifecycle/reminders.ts): `pay_offered_at` set once (RESTRICT_OK). `s` is locked. */
  async markPayOffered(tx: PlatformConn, s: SubscriptionRow, at: Date): Promise<boolean> {
    if (s.payOfferedAt) return false;
    await this.write(tx, s, { payOfferedAt: at });
    return true;
  }

  /**
   * «حذف المركز» (center-wipe.ts; platform/wipe/wipe-billing.ts, after the voids, in the same transaction): the subscription
   * ENDS — free and founding ones too —, its timers, a paid pending period, the next price and a cancellation at the period
   * end cleared, one `state_changed` event (reason `center_deleted`), the center's access following. The row and its events
   * are kept (the invoices name them). null when the center has no subscription; nothing changes when it is ended already.
   */
  async endForDeletion(tx: PlatformConn, tenantId: number, actor: SubscriptionActor): Promise<{ from: SubscriptionState } | null> {
    const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
    if (!s) return null;
    if (s.state === 'ended') return { from: 'ended' };
    await this.write(tx, s, {
      state: 'ended', cancelAtPeriodEnd: false, nextPriceId: null, pendingPlanId: null, pendingFrom: null, payOfferedAt: null, ...CLEARED_TIMERS,
    });
    await writeEvent(tx, s, { kind: 'state_changed', from: s.state, to: 'ended', actor, reason: 'center_deleted', details: { billingMode: s.billingMode } });
    return { from: s.state };
  }

  /** Update a locked row (version + 1); a state change sets the tenant's access mode (a no-op when it is already right). */
  private async write(tx: PlatformConn, s: SubscriptionRow, patch: Patch): Promise<void> {
    await tx.update(saasSubscriptions).set({ ...patch, version: sql`${saasSubscriptions.version} + 1`, updatedAt: new Date() }).where(eq(saasSubscriptions.id, s.id));
    if (patch.state) await setTenantAccess(tx, s.tenantId, accessFor(patch.state), this.resolver);
  }
}

/**
 * The Cairo day the subscription's current trial began: its `trial_started` event, or the override that started a new
 * trial (set-founding false / set-plan from founding: into `trialing` from another state) — else the row's creation day.
 * A revival by `extend-trial` is not a new start (the cap counts the whole trial).
 */
async function trialStartOf(tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'createdAt'>): Promise<string> {
  const r = await tx.execute(sql`select max(at) as at from subscription_events where subscription_id = ${s.id} and to_state = 'trialing'
    and (kind = 'trial_started' or (kind = 'admin_override' and from_state is distinct from 'trialing' and details->>'action' in ('set-founding', 'set-plan')))`);
  const at = (r.rows[0] as { at: Date | string | null } | undefined)?.at ?? null;
  return cairoToday(at ? new Date(at) : s.createdAt);
}

/** The timers of a state forced by an admin (its window starts today). */
function forcedTimers(s: SubscriptionRow, to: SubscriptionState, today: string, lc: LifecycleTimers): Patch {
  switch (to) {
    case 'trialing': return { trialEndsAt: s.trialEndsAt && s.trialEndsAt > today ? s.trialEndsAt : addDays(today, lc.trialDays), ...CLEARED_TIMERS };
    case 'active': return { ...CLEARED_TIMERS };
    case 'past_due': return { graceEndsAt: addDays(today, s.currentPeriodEnd ? lc.paidGraceDays : lc.trialGraceDays), readOnlyEndsAt: null, lockedEndsAt: null };
    case 'read_only': return { readOnlyEndsAt: addDays(today, lc.readOnlyDays), lockedEndsAt: null };
    case 'cancelled': return { readOnlyEndsAt: addDays(today, lc.cancelledReadOnlyDays), lockedEndsAt: null };
    case 'locked': return { lockedEndsAt: addDays(today, lc.lockedDays) };
    case 'ended': return {};
  }
}

/**
 * Review #6: why a paid `change` no longer fits the subscription (null = it does) — the money is then recorded and
 * refunded by hand, never applied: `change_stale` — the period it prorated is not the one in force (a renewal began, the
 * period moved), or the plan / packs changed since the order was made (another change applied, a rollover, the
 * console's set-plan); `change_in_force` — its upgrade is the plan already in force (the same upgrade paid twice);
 * `change_not_active` (review 2) — the subscription is no longer `active` (a forced state, the lifecycle).
 */
async function changeMisfit(tx: PlatformConn, s: SubscriptionRow, f: PaidInvoiceFacts, planId: number, upgrade: boolean): Promise<'change_stale' | 'change_in_force' | 'change_not_active' | null> {
  // review 2: a change upgrades a RUNNING paid period — never a cancelled / locked / lapsed one (the money is refunded by hand)
  if (s.state !== 'active') return 'change_not_active';
  if (!s.currentPeriodStart || !s.currentPeriodEnd || f.periodEnd !== s.currentPeriodEnd || f.periodStart < s.currentPeriodStart) return 'change_stale';
  if (upgrade && planId === s.planId) return 'change_in_force';
  if (f.orderId) {
    const moved = await tx.execute(sql`
      select 1 from subscription_events e join billing_orders o on o.id = ${f.orderId}
       where e.subscription_id = ${s.id} and e.at > o.created_at
         and ((e.kind = 'note' and e.reason in ('plan_changed', 'addons_changed')) or (e.kind = 'admin_override' and e.details->>'action' in ('set-plan', 'set-founding')))
       limit 1`);
    if (moved.rows.length) return 'change_stale';
  }
  return null;
}
