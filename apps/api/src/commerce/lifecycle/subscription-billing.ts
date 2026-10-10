/**
 * The lifecycle's billing side (B3; docs/SAAS-DESIGN.md §4.1–§4.4 with billing ON). It reaches B1 only through
 * commerce/billing/contracts.ts: SaasInvoiceIssuer (resolved lazily — CommerceModule never imports SaasBillingModule)
 * for renewals and voids, and READS B1's `billing_invoices` (apply.ts invoicesWhere) for the facts a restriction needs.
 * Its one write there is `offered_at` of the invoice a DELIVERED reminder offered (reminders.ts; CONTRACTS B3 row).
 *
 *  - restrictFacts()   RESTRICT_OK for one center (DueStepHooks): billing ready for it (the tick's billingReady and the
 *                      test allowlist of a production deployment on ODOO_ENV=test), a way to pay offered offeredMinDays
 *                      earlier (lifecycle.ts offeredSince), no payment under way (paymentInProgress);
 *  - afterMove()       at the lock (and at `ended`) the unpaid initial / renewal invoice is voided (`lock`: Odoo cancels or
 *                      credits it); at a cancellation the open renewal (`owner`). A pending payment refuses the void
 *                      (`payment_pending`): voidSweep() tries again later;
 *  - renew()           the renewal of one subscription: [current_period_end + 1, + one period of the next price] issued
 *                      T-7 (monthly) / T-14 (yearly), dated today, due on its first day; next_price_id applied; no
 *                      proration. Never re-issued over an invoice the accountant / an admin voided, or one Odoo refused
 *                      (`failed`): only `plan_change`, `owner`, `env_switch`, `lock` voids let a new one through;
 *  - overrideHooks()   the console overrides with billing ON: founding → its open invoices voided (`admin`); a plan
 *                      or price change now → voided (`plan_change`); next price at renewal → an open renewal of another
 *                      price voided (`plan_change`) and re-issued once Odoo confirms (onInvoiceVoided); a forced lock /
 *                      end → `lock`; a forced cancellation → `admin`. A pending payment refuses the override;
 *  - cancelHooks()     the owner's cancellation: the open renewal voided (`owner`);
 *  - checkoutPossible() a checkout would be offered now (billing ready for the center, a billable plan with a price);
 *  - forgetUnusableOffers() an offer never ages while the center cannot pay (R1-F9; the tick's first step).
 * Everything runs in the caller's runInPlatformTx() under the subscription's row lock (the lock order of every billing
 * path: subscription, then invoice); the issuer only stores ops, B1's worker calls Odoo after the commit.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { cairoToday, type LifecycleTimers, type SaasInvoiceCancelReason, type SubscriptionActor, type SubscriptionState } from '@ecms/shared';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasPlanPrices, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { invoicesWhere, type InvoiceRow } from '../billing/apply.js';
import { SAAS_INVOICE_ISSUER, type IssueInvoiceResult, type SaasInvoiceIssuer, type VoidInvoiceResult } from '../billing/contracts.js';
import { currentBillingEnv, tenantAllowedIn, testAllowlistApplies } from '../billing/deployment.js';
import { dueDateFor, saasPeriodEnd } from '../billing/period.js';
import { OdooService } from '../odoo/odoo.service.js';
import { activePrice, planById } from '../plans/plans.service.js';
import { getSetting } from '../settings/platform-settings.js';
import {
  billingEnabled, type CancelHooks, type DueStepHooks, type OverrideHooks, type SubscriptionRow,
} from '../subscriptions/subscriptions.service.js';
import { offeredSince, payOffered, paymentInProgress, renewalStart } from './lifecycle.js';

/** B1's SaasInvoiceIssuer, found lazily (null when SaasBillingModule is not loaded, e.g. commerce-only test apps). */
@Injectable()
export class InvoiceIssuerRef {
  private cached: SaasInvoiceIssuer | null = null;
  /** tests: an explicit issuer (or null = none) instead of the one in the app */
  override: SaasInvoiceIssuer | null | undefined = undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  get(): SaasInvoiceIssuer | null {
    if (this.override !== undefined) return this.override;
    if (this.cached) return this.cached;
    try {
      this.cached = this.moduleRef.get<SaasInvoiceIssuer>(SAAS_INVOICE_ISSUER, { strict: false });
    } catch {
      return null;
    }
    return this.cached;
  }
}

/** Invoices whose void lets a renewal for the same period be issued again (the others need a human). */
const REISSUABLE_VOIDS: readonly SaasInvoiceCancelReason[] = ['plan_change', 'owner', 'env_switch', 'lock'];

export type RenewOutcome =
  | { kind: 'issued'; invoiceId: number; periodStart: string; periodEnd: string; priceId: number }
  /** not due / not applicable now */
  | { kind: 'skip'; why: string }
  /** the issuer refused (IssueInvoiceResult) or could not try (IssueError) */
  | { kind: 'refused'; why: string };

export interface VoidOutcome {
  invoiceId: number;
  number: string;
  kind: string;
  result: VoidInvoiceResult;
}

@Injectable()
export class SubscriptionBilling {
  private readonly log = new Logger('Lifecycle');

  constructor(private readonly odoo: OdooService, private readonly issuers: InvoiceIssuerRef) {}

  issuer(): SaasInvoiceIssuer | null {
    return this.issuers.get();
  }

  /** The pending / open invoice of the subscription in the current environment (at most one: the partial unique index). */
  async liveInvoice(conn: PlatformConn, subscriptionId: number): Promise<InvoiceRow | null> {
    const env = currentBillingEnv();
    const [inv] = await invoicesWhere(conn, sql`subscription_id = ${subscriptionId} and environment = ${env} and state in ('pending', 'open')`, 1, sql`id desc`);
    return inv ?? null;
  }

  /** A checkout would be offered now: billing ready (incl. a fresh ping), the center may use this environment, a billable plan with an active price. */
  async checkoutPossible(conn: PlatformConn, s: Pick<SubscriptionRow, 'tenantId' | 'planId' | 'billingMode'>, now: Date = new Date(), ready?: boolean): Promise<boolean> {
    if (s.billingMode !== 'invoice') return false;
    if (!(ready ?? (await this.odoo.billingReady(conn, now)))) return false;
    if (!(await tenantAllowedIn(currentBillingEnv(), s.tenantId, conn))) return false;
    const plan = await planById(s.planId, conn);
    if (!plan?.billable) return false;
    const [p] = await conn.select({ id: saasPlanPrices.id }).from(saasPlanPrices)
      .where(and(eq(saasPlanPrices.planId, plan.id), eq(saasPlanPrices.active, true))).limit(1);
    return !!p;
  }

  /**
   * R1-F9: an offer never ages while the center cannot pay — billing switched off, the kill switch, or (a production
   * deployment on ODOO_ENV=test) a center outside billing.testTenantIds: «الدفع الآن» is not offered then, yet RESTRICT_OK
   * counts from `offered_at` / `pay_offered_at`. Every tick meanwhile forgets the live invoices' `offered_at` and the
   * trials' `pay_offered_at` of those centers, so once billing is usable again the offeredMinDays wait starts over from
   * the next delivered reminder or page view. With billing off nothing was ever offered (Phase 1): nothing matches.
   * Two single-table statements outside any row lock (never a lock-order conflict with the per-subscription steps).
   */
  async forgetUnusableOffers(billingOn: boolean, conn: PlatformConn = platformDb()): Promise<number> {
    let scope: SQL;
    if (!billingOn) scope = sql`true`;
    else if (testAllowlistApplies(currentBillingEnv())) {
      const { testTenantIds } = await getSetting('billing', conn);
      scope = sql`not (tenant_id = any(${sql.param(testTenantIds)}::int[]))`;
    } else return 0;
    const inv = await conn.execute(sql`update billing_invoices set offered_at = null
      where state in ('pending', 'open') and offered_at is not null and ${scope}`);
    const subs = await conn.execute(sql`update subscriptions set pay_offered_at = null, version = version + 1, updated_at = now()
      where pay_offered_at is not null and state in ('trialing', 'past_due') and ${scope}`);
    const n = (inv.rowCount ?? 0) + (subs.rowCount ?? 0);
    if (n) this.log.log({ msg: 'offers forgotten while billing is unusable', invoices: inv.rowCount ?? 0, trials: subs.rowCount ?? 0, billingOn });
    return n;
  }

  /** The DueStepHooks of a tick with billing ON (`billingReady` = the tick's global readiness). */
  dueHooks(lc: LifecycleTimers, billingReady: boolean): DueStepHooks {
    return {
      restrictFacts: async (tx, s, now) => {
        const allowed = billingReady && (await tenantAllowedIn(currentBillingEnv(), s.tenantId, tx));
        const live = await this.liveInvoice(tx, s.id);
        const checkout = !live && !s.currentPeriodEnd ? await this.checkoutPossible(tx, s, now, allowed) : false;
        return {
          billingReady: allowed,
          payOffered: payOffered(offeredSince(s, live, checkout), now, lc),
          paymentPending: paymentInProgress(live, now),
        };
      },
      afterMove: async (tx, s, _from, to) => {
        if (to === 'locked' || to === 'ended') return this.voidsDetails(await this.voidLive(tx, s, 'lock', 'system', ['initial', 'renewal']));
        if (to === 'cancelled') return this.voidsDetails(await this.voidLive(tx, s, 'owner', 'system', ['renewal']));
        return null;
      },
    };
  }

  private voidsDetails(v: VoidOutcome[]): Record<string, unknown> | null {
    return v.length ? { voids: v.map((x) => ({ invoiceId: x.invoiceId, number: x.number, kind: x.kind, result: x.result })) } : null;
  }

  /**
   * Void the live invoice(s) of these kinds (current environment) through the issuer. Inside the caller's transaction,
   * with the subscription locked. No issuer (billing module absent) → nothing (logged).
   */
  async voidLive(tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, reason: SaasInvoiceCancelReason, actor: string, kinds: readonly string[]): Promise<VoidOutcome[]> {
    const live = await this.liveInvoice(tx, s.id);
    if (!live || !kinds.includes(live.kind)) return [];
    const issuer = this.issuer();
    if (!issuer) {
      this.log.warn({ msg: 'invoice issuer missing: void skipped', subscriptionId: s.id, invoiceId: live.id, reason });
      return [];
    }
    const result = await issuer.void(live.id, reason, actor, tx);
    return [{ invoiceId: live.id, number: live.number, kind: live.kind, result }];
  }

  /**
   * Issue the renewal of one subscription when it is due (see the file comment). Its own short transaction: the
   * subscription locked, re-checked, then the issuer (which locks it again in the same transaction).
   */
  async renew(subscriptionId: number, now: Date = new Date(), lc?: LifecycleTimers): Promise<RenewOutcome> {
    const today = cairoToday(now);
    const issuer = this.issuer();
    if (!issuer) return { kind: 'skip', why: 'no_issuer' };
    return runInPlatformTx(async (tx): Promise<RenewOutcome> => {
      if (!(await billingEnabled(tx))) return { kind: 'skip', why: 'billing_disabled' };
      const timers = lc ?? (await getSetting('lifecycle', tx));
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      if (!s) return { kind: 'skip', why: 'not_found' };
      const start = renewalStart(s, today, timers);
      if (!start) return { kind: 'skip', why: 'not_due' };
      const env = currentBillingEnv();
      // anything for this period start that is live, paid, refused, or voided by a human blocks an automatic one
      const ex = await tx.execute(sql`
        select id, state, cancel_reason from billing_invoices
         where environment = ${env} and subscription_id = ${s.id}
           and (state in ('pending', 'open') or (period_start = ${start}::date and not (state in ('cancelled', 'credited')
             and cancel_reason = any(${sql.param([...REISSUABLE_VOIDS])}::text[]))))
         limit 1`);
      if (ex.rows.length) return { kind: 'skip', why: 'exists' };
      const priceId = s.nextPriceId ?? s.priceId ?? (s.period ? (await activePrice(s.planId, s.period, tx))?.id ?? null : null);
      if (!priceId) return { kind: 'refused', why: 'no_price' };
      const [price] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, priceId)).limit(1);
      if (!price) return { kind: 'refused', why: 'no_price' };
      const periodEnd = saasPeriodEnd(start, price.period);
      let r: IssueInvoiceResult;
      try {
        r = await issuer.issue({
          subscriptionId: s.id, kind: 'renewal', priceId: price.id, periodStart: start, periodEnd, invoiceDate: today,
          dueDate: dueDateFor('renewal', start, today), actor: 'system',
        }, tx);
      } catch (e) {
        // IssueError (details_required…): nothing stored; the next tick tries again
        const why = (e as { code?: string }).code ?? (e instanceof Error ? e.message : String(e));
        if (!(e instanceof Error) || e.name !== 'IssueError') throw e;
        return { kind: 'refused', why };
      }
      if (!r.ok) return r.reason === 'exists' ? { kind: 'skip', why: 'exists' } : { kind: 'refused', why: r.reason };
      return { kind: 'issued', invoiceId: r.invoiceId, periodStart: start, periodEnd, priceId: price.id };
    });
  }

  /** Subscriptions whose renewal may be due today (renew() decides; a cheap pre-filter for the tick). */
  async renewalCandidates(conn: PlatformConn, today: string, lc: LifecycleTimers): Promise<number[]> {
    const r = await conn.execute(sql`
      select id from subscriptions
       where billing_mode = 'invoice' and state in ('active', 'past_due', 'read_only') and current_period_end is not null
         and not cancel_at_period_end
         and current_period_end <= ${today}::date + (case when period = 'year' then ${lc.renewalLeadDaysYearly} else ${lc.renewalLeadDaysMonthly} end)::int
         and not exists (select 1 from billing_invoices i where i.subscription_id = subscriptions.id and i.environment = ${currentBillingEnv()}
           and (i.state in ('pending', 'open', 'paid', 'failed') or i.cancel_reason in ('admin', 'odoo'))
           and i.period_start = subscriptions.current_period_end + 1)
       order by id`);
    return (r.rows as { id: number }[]).map((x) => Number(x.id));
  }

  /**
   * The voids the lock / cancellation could not do (a payment was pending then): locked / ended subscriptions with a
   * live initial / renewal, cancelled or cancelling (active, cancel_at_period_end) ones with a live renewal — once no
   * payment is under way. Each in its own transaction under the row lock.
   */
  async voidSweep(now: Date = new Date()): Promise<{ checked: number; queued: number; pending: number }> {
    const out = { checked: 0, queued: 0, pending: 0 };
    if (!this.issuer()) return out;
    const env = currentBillingEnv();
    const r = await runInPlatformTx((tx) => tx.execute(sql`
      select s.id from subscriptions s join billing_invoices i on i.subscription_id = s.id
       where s.billing_mode = 'invoice' and i.environment = ${env} and i.state in ('pending', 'open')
         and ((s.state in ('locked', 'ended') and i.kind in ('initial', 'renewal'))
           or ((s.state = 'cancelled' or (s.state = 'active' and s.cancel_at_period_end)) and i.kind = 'renewal'))
       order by s.id`));
    for (const row of r.rows as { id: number }[]) {
      out.checked++;
      await runInPlatformTx(async (tx) => {
        const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, Number(row.id))).for('update');
        if (!s) return;
        const live = await this.liveInvoice(tx, s.id);
        if (!live || paymentInProgress(live, now)) {
          if (live) out.pending++;
          return;
        }
        // re-checked under the lock: a payment or «الإبقاء على الاشتراك» may have come in since the select
        const cancelling = s.state === 'cancelled' || (s.state === 'active' && s.cancelAtPeriodEnd);
        const locked = s.state === 'locked' || s.state === 'ended';
        if (!locked && !cancelling) return;
        const v = await this.voidLive(tx, s, locked ? 'lock' : 'owner', 'system', locked ? ['initial', 'renewal'] : ['renewal']);
        for (const x of v) if (x.result === 'queued') out.queued++;
        else if (x.result === 'payment_pending') out.pending++;
      });
    }
    return out;
  }

  /** The owner's cancellation: the open renewal is voided (`owner`); a pending payment leaves it (paying it keeps the subscription). */
  cancelHooks(): CancelHooks {
    return {
      voidRenewal: async (tx, s, actor) => this.voidsDetails(await this.voidLive(tx, s, 'owner', actor, ['renewal'])),
    };
  }

  /** The console overrides with billing ON (see the file comment). */
  overrideHooks(refuse: (why: string) => Error): OverrideHooks {
    const voidOrRefuse = async (tx: PlatformConn, s: SubscriptionRow, reason: SaasInvoiceCancelReason, actor: SubscriptionActor, kinds: readonly string[]) => {
      const v = await this.voidLive(tx, s, reason, actor, kinds);
      if (v.some((x) => x.result === 'payment_pending')) throw refuse('payment_pending');
      return this.voidsDetails(v);
    };
    const ALL = ['initial', 'renewal', 'reactivation', 'manual'];
    return {
      onOverride: async (tx, s, action, patch, actor) => {
        switch (action) {
          case 'set-founding':
            // founding is never invoiced: nothing it could still pay may stay open
            return patch.billingMode === 'free' ? voidOrRefuse(tx, s, 'admin', actor, ALL) : null;
          case 'set-plan': {
            if (patch.billingMode === 'free') return voidOrRefuse(tx, s, 'admin', actor, ALL);
            if (patch.nextPriceId !== undefined && patch.planId === undefined) {
              // the next price at renewal: an open renewal of another price is voided, then re-issued (onInvoiceVoided)
              const live = await this.liveInvoice(tx, s.id);
              if (live && live.kind === 'renewal' && live.priceId !== patch.nextPriceId) return voidOrRefuse(tx, s, 'plan_change', actor, ['renewal']);
              return null;
            }
            const planChanges = patch.planId !== undefined && patch.planId !== s.planId;
            const priceChanges = patch.priceId !== undefined && patch.priceId !== s.priceId;
            return planChanges || priceChanges ? voidOrRefuse(tx, s, 'plan_change', actor, ALL) : null;
          }
          case 'force-state': {
            const to = patch.state as SubscriptionState | undefined;
            if (to === 'locked' || to === 'ended') return voidOrRefuse(tx, s, 'lock', actor, ['initial', 'renewal']);
            if (to === 'cancelled') return voidOrRefuse(tx, s, 'admin', actor, ['renewal']);
            return null;
          }
          default:
            return null;
        }
      },
    };
  }
}
