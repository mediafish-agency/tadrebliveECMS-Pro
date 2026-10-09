/**
 * «اشتراك المركز»: the center's subscription to ECMS Pro (docs/SAAS-DESIGN.md §2.1, §4). This service is the ONLY
 * writer of `subscriptions`, `subscription_events` and `tenants.access`; every write runs in runInPlatformTx() under
 * `SELECT … FOR UPDATE` of the subscription row, bumps `version`, appends an event, and — when the access mode changes
 * — invalidates the tenant resolver's cache after the commit (TenantResolver.invalidateTenant).
 *  - createSubscription()  inside TenantsService.create(), in the same transaction as the tenant row: a free plan
 *                          (founding) is `active` with no timers; a billable plan starts `trialing` (plan.trial_days);
 *  - applyDueEvent()       one lifecycle step (lifecycle/lifecycle.job.ts): the due timer event through
 *                          nextSubscriptionState() — with billing off (Phase 1) a trial ends in `past_due` with full
 *                          access and nothing restricts (enforcement off: blocked; shadow: a `shadow_transition`
 *                          event and an alert, access untouched);
 *  - override()            the admin overrides of §4.6 (audited in platform_audit and subscription_events); a forced
 *                          state that reduces access is refused while billing is off (§4.2 rule 6);
 *  - centerView() / detail()  GET /api/subscription (owner) and the console's subscription panel;
 *  - assertInvoiceable()   a free plan (founding) is never invoiced (§4.2 rule 5; Phase 2's checkout calls it).
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_FOUNDING_PLAN, SAAS_STANDARD_PLAN, accessFor, addDays, cairoToday, isAccessRestriction, nextSubscriptionState, type AccessMode,
  type CenterSubscriptionView, type LifecycleTimers, type SaasPeriod, type SaasSubscriptionDetail, type SaasSubscriptionDto,
  type SaasSubscriptionEventDto, type SubscriptionActor, type SubscriptionEventKind, type SubscriptionOverride, type SubscriptionOverrideRequest,
  type SubscriptionState, type TenantSource, type TransitionResult,
} from '@ecms/shared';
import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { TenantResolver } from '../../core/tenancy/tenant-resolver.service.js';
import { saasSubscriptions, subscriptionEvents, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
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
  async applyDueEvent(subscriptionId: number, c: TickContext, now: Date = new Date()): Promise<TransitionResult | null> {
    const today = cairoToday(now);
    let shadowAlert: { tenantId: number; from: SubscriptionState; to: SubscriptionState } | null = null;
    const result = await runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      if (!s) return null;
      const event = dueEvent(s, today);
      if (!event) return null;
      const r = nextSubscriptionState(s.state, event, {
        billingMode: s.billingMode, enforcement: c.enforcement, billingReady: c.billingReady,
        payOffered: payOffered(s.payOfferedAt, now, c.lifecycle), exemptOver: exemptOver(s.exemptUntil, today), cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      });
      if (r.kind === 'move') {
        await this.write(tx, s, { state: r.to, ...timersOnMove(s, r.to, today, c.lifecycle) });
        await writeEvent(tx, s, { kind: 'state_changed', from: r.from, to: r.to, actor: 'system', reason: event, details: { event } });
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

  /** GET API.saas.subscription (the center owner): state, dates, days left, and whether checkout is possible. */
  async centerView(tenantId: number, opts: { markPayOffered?: boolean } = {}, now: Date = new Date()): Promise<CenterSubscriptionView> {
    const s = await this.byTenant(tenantId);
    if (!s) throw saasError('subscription_not_found');
    const plan = (await planById(s.planId))!;
    const { billing, brand } = await getSettings(['billing', 'brand']);
    const billingOn = billing.enabled && !env().BILLING_KILL_SWITCH;
    // a subscribe-page view offers a way to pay (RESTRICT_OK) — only once paying is actually possible
    if (opts.markPayOffered && billingOn && s.billingMode === 'invoice' && !s.payOfferedAt && (s.state === 'trialing' || s.state === 'past_due')) {
      await runInPlatformTx(async (tx) => {
        await tx.update(saasSubscriptions).set({ payOfferedAt: now, version: sql`${saasSubscriptions.version} + 1`, updatedAt: now })
          .where(and(eq(saasSubscriptions.id, s.id), sql`${saasSubscriptions.payOfferedAt} is null`));
      });
    }
    return {
      state: s.state, access: accessFor(s.state), plan: { code: plan.code, name: plan.name }, billingMode: s.billingMode, period: s.period,
      trialEndsAt: s.trialEndsAt, currentPeriodEnd: s.currentPeriodEnd, graceEndsAt: s.graceEndsAt, readOnlyEndsAt: s.readOnlyEndsAt,
      lockedEndsAt: s.lockedEndsAt, cancelAtPeriodEnd: s.cancelAtPeriodEnd, daysLeft: daysLeft(s, cairoToday(now)), billingEnabled: billingOn,
      contactWhatsApp: brand.salesWhatsApp,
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
  async override(tenantId: number, action: SubscriptionOverride, body: SubscriptionOverrideRequest, adminId: number): Promise<SaasSubscriptionDetail> {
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
