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
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_FOUNDING_PLAN, SAAS_STANDARD_PLAN, accessFor, addDays, cairoToday, isAccessRestriction, nextSubscriptionState, type AccessMode,
  type CenterSubscriptionView, type LifecycleTimers, type RestrictBlock, type SaasCancelSubscriptionRequest, type SaasPeriod, type SaasSubscriptionDetail,
  type SaasSubscriptionDto, type SaasSubscriptionEventDto, type SubscriptionActor, type SubscriptionEventKind, type SubscriptionOverride,
  type SubscriptionOverrideRequest, type SubscriptionState, type TenantSource, type TransitionResult,
} from '@ecms/shared';
import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { TenantResolver } from '../../core/tenancy/tenant-resolver.service.js';
import { saasPlanPrices, saasSubscriptions, subscriptionEvents, tenants } from '../../db/platform.schema.js';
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

export type SubscriptionRow = typeof saasSubscriptions.$inferSelect;
type Patch = Partial<Omit<SubscriptionRow, 'id' | 'tenantId' | 'createdAt' | 'version'>>;

export interface CreateSubscriptionInput {
  tenantId: number;
  /** default `standard` (a center created without an explicit choice gets a standard trial) */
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

/** The owner's cancellation's billing side: void the open renewal (`owner`), same transaction. */
export interface CancelHooks {
  voidRenewal(tx: PlatformConn, s: SubscriptionRow, actor: SubscriptionActor): Promise<Record<string, unknown> | null>;
}

/** The outcome of applyPaid() (the sink raises the alerts and sends the notifications after the commit). */
export type PaidOutcome =
  | { kind: 'applied'; tenantId: number; from: SubscriptionState; to: SubscriptionState; extended: boolean; reactivated: boolean }
  /** this invoice was already applied (the `paid` event exists): nothing changed */
  | { kind: 'duplicate' }
  /** a free (founding) subscription: never invoiced, so the money is recorded and a human refunds it */
  | { kind: 'free_plan'; tenantId: number }
  /** the invoice covers no day after the current period end: recorded, nothing extended or moved */
  | { kind: 'no_extension'; tenantId: number };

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
  const code = i.planCode || SAAS_STANDARD_PLAN;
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
    tenantId: number, opts: { offerCheckout?: (s: SubscriptionRow) => Promise<boolean> } = {}, now: Date = new Date(),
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
      subscription: subscriptionDto(s, plan),
      events: events.map((e): SaasSubscriptionEventDto => ({
        id: e.id, at: e.at.toISOString(), kind: e.kind, fromState: e.fromState, toState: e.toState, actor: e.actor, reason: e.reason, shadow: e.shadow,
        details: e.details,
      })),
    };
  }

  /**
   * An admin override (§4.6). The caller checked the permission (`subscription:extend_trial` for extend-trial,
   * `subscription:override` otherwise) and the body (a reason is required). 409 subscription_override_invalid when the
   * action makes no sense in the current state; a free (founding) subscription only ever is `active`.
   */
  async override(
    tenantId: number, action: SubscriptionOverride, body: SubscriptionOverrideRequest, adminId: number, hooks?: OverrideHooks,
  ): Promise<SaasSubscriptionDetail> {
    const actor: SubscriptionActor = `admin:${adminId}`;
    const today = cairoToday();
    const invalid = (why: string) => saasError('subscription_override_invalid', { action, why });
    const audit = await runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).for('update');
      if (!s) throw saasError('subscription_not_found');
      const lc = await getSetting('lifecycle', tx);
      let patch: Patch = {};
      const details: Record<string, unknown> = { action };

      const toFree = (plan: PlanRow): Patch => ({
        planId: plan.id, billingMode: 'free', state: 'active', period: null, priceId: null, nextPriceId: null, trialEndsAt: null, currentPeriodStart: null,
        currentPeriodEnd: null, cancelAtPeriodEnd: false, payOfferedAt: null, ...CLEARED_TIMERS,
      });
      const toTrial = (plan: PlanRow, period: SaasPeriod | null): Patch => ({
        planId: plan.id, billingMode: 'invoice', state: 'trialing', period, priceId: null, nextPriceId: null, trialEndsAt: addDays(today, plan.trialDays),
        currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, ...CLEARED_TIMERS,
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
            patch = toFree(await plan(SAAS_FOUNDING_PLAN));
          } else {
            if (s.billingMode !== 'free') throw invalid('not_founding');
            patch = toTrial(await plan(SAAS_STANDARD_PLAN), null);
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
            patch = toFree(p);
          } else {
            const price = period ? await activePrice(p.id, period, tx) : null;
            if (when === 'renewal') {
              if (s.billingMode !== 'invoice' || !period || !price) throw invalid('renewal_needs_price');
              // at the renewal only the period (price) of the SAME plan changes: the renewal is issued for the subscription's
              // plan (the issuer refuses another plan's price), so another plan would never renew — that change is «now»
              if (p.id !== s.planId) throw invalid('renewal_same_plan');
              patch = { nextPriceId: price.id };
            } else if (s.billingMode === 'free') {
              patch = toTrial(p, period);
            } else {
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
        case 'note':
          break;
      }

      const before = s.state;
      // billing ON: what the new plan / state must not leave payable is voided first (a pending payment refuses the override)
      const billing = hooks && action !== 'note' && action !== 'exempt' ? await hooks.onOverride(tx, s, action, patch, actor) : null;
      if (billing) details['billing'] = billing;
      if (Object.keys(patch).length) await this.write(tx, s, patch);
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
   *    invoice, next_price_id cleared once it is the one paid;
   *  - events `paid` (+ `period_extended`, `state_changed`); tenants.access + the resolver invalidated after the commit.
   */
  async applyPaid(tx: PlatformConn, f: PaidInvoiceFacts, invoiceNo: string | null): Promise<PaidOutcome> {
    const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, f.subscriptionId)).for('update');
    if (!s) throw new Error(`subscription ${f.subscriptionId} not found for paid invoice ${f.invoiceId}`);
    if (s.tenantId !== f.tenantId) throw new Error(`paid invoice ${f.invoiceId}: tenant ${f.tenantId} does not own subscription ${s.id}`);
    const seen = await tx.execute(sql`select 1 from subscription_events where tenant_id = ${s.tenantId} and subscription_id = ${s.id}
      and kind = 'paid' and details->>'invoiceId' = ${String(f.invoiceId)} limit 1`);
    if (seen.rows.length) return { kind: 'duplicate' };
    // cart payments: the mirror invoice of a paid order is unique per order, so the dedupe stays on `invoiceId`; the order rides along
    const paid = {
      invoiceId: f.invoiceId, number: invoiceNo, kind: f.kind, amount: f.amountTotal, environment: f.environment, period: f.period,
      periodStart: f.periodStart, periodEnd: f.periodEnd, ...(f.orderId ? { orderId: f.orderId } : {}),
    };
    if (s.billingMode === 'free') {
      await writeEvent(tx, s, { kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: f.kind, details: { ...paid, applied: false, why: 'free_plan' } });
      return { kind: 'free_plan', tenantId: s.tenantId };
    }
    const extended = !s.currentPeriodEnd || f.periodEnd > s.currentPeriodEnd;
    if (!extended) {
      await writeEvent(tx, s, { kind: 'paid', from: s.state, to: s.state, actor: 'odoo', reason: f.kind, details: { ...paid, applied: false, why: 'no_extension' } });
      return { kind: 'no_extension', tenantId: s.tenantId };
    }
    const r = nextSubscriptionState(s.state, 'paid', { billingMode: s.billingMode, enforcement: 'on', billingReady: true, payOffered: true, exemptOver: true });
    const to: SubscriptionState = r.kind === 'move' ? r.to : s.state;
    const reactivated = accessFor(s.state) !== 'full';
    const patch: Patch = {
      priceId: f.priceId, period: f.period, cancelAtPeriodEnd: false, currentPeriodStart: f.periodStart, currentPeriodEnd: f.periodEnd,
      ...(s.nextPriceId === f.priceId ? { nextPriceId: null } : {}),
      ...(r.kind === 'move' ? { state: r.to, ...CLEARED_TIMERS } : {}),
    };
    await this.write(tx, s, patch);
    await writeEvent(tx, s, { kind: 'paid', from: s.state, to, actor: 'odoo', reason: f.kind, details: { ...paid, applied: true, reactivated } });
    await writeEvent(tx, s, {
      kind: 'period_extended', from: s.state, to, actor: 'odoo', reason: f.kind,
      details: { invoiceId: f.invoiceId, from: s.currentPeriodEnd, to: f.periodEnd, periodStart: f.periodStart, ...(f.orderId ? { orderId: f.orderId } : {}) },
    });
    if (r.kind === 'move') await writeEvent(tx, s, { kind: 'state_changed', from: s.state, to, actor: 'odoo', reason: 'paid', details: { invoiceId: f.invoiceId } });
    return { kind: 'applied', tenantId: s.tenantId, from: s.state, to, extended, reactivated };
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

  /** Update a locked row (version + 1); a state change sets the tenant's access mode (a no-op when it is already right). */
  private async write(tx: PlatformConn, s: SubscriptionRow, patch: Patch): Promise<void> {
    await tx.update(saasSubscriptions).set({ ...patch, version: sql`${saasSubscriptions.version} + 1`, updatedAt: new Date() }).where(eq(saasSubscriptions.id, s.id));
    if (patch.state) await setTenantAccess(tx, s.tenantId, accessFor(patch.state), this.resolver);
  }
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
