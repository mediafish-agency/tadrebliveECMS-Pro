/**
 * The lifecycle tick (every 15 minutes, commerce/jobs.ts; docs/SAAS-DESIGN.md §4). Idempotent and restart-safe:
 * every step re-derives what is due from the database, each subscription in its own short platform transaction
 * under `SELECT … FOR UPDATE`, and no transaction is ever open across an Odoo call (the issuer only stores ops; B1's
 * worker sends them after the commit). The rules come from platform_settings at the start of the tick:
 *  - `enforcement` (off | shadow | on); `billingReady` = billing enabled, no kill switch, and a successful Odoo ping
 *    within 24 h (OdooService.billingReady; B1's hourly ping keeps it fresh); the lifecycle timers.
 *
 * Steps:
 *  0. offers (R1-F9) — while billing is off / the kill switch is on / a center is outside the test allowlist, its offers
 *     (`offered_at`, a trial's `pay_offered_at`) are forgotten: an offer never ages while it cannot be paid;
 *  1. timers — every billable subscription with a due timer goes through SubscriptionsService.applyDueEvent() (at most
 *     4 steps per tick, a subscription that was down for several windows catches up one step at a time). With billing
 *     ON the DueStepHooks decide a restriction per center (RESTRICT_OK: billing ready for it, an offer ≥ offeredMinDays
 *     old, no payment under way; shadow = an event + an alert only) and void the unpaid invoice at the lock.
 *  2. renewals (billing ON) — T-7 / T-14 (SubscriptionBilling.renew): an invoice in invoice mode, a local draft ORDER
 *     in cart mode (`billing.mode`; no Odoo call: create_order goes out when the owner opens its checkout).
 *  3. voids (billing ON, hourly) — what a lock / cancellation could not void because a payment was pending.
 *  4. reminders (billing ON) — §4.5 (reminders.ts).
 * Phase 10 (docs/CONTRACTS.md «Phase 10 — step 0» rule 2): every tick also rolls over the paid pending periods whose
 * first day has come (plan / packs; SubscriptionsService.rolloverDue) and records the graces that ended (an entitlement
 * edge: graceEdge) — billing on or off, both cheap; with billing ON it voids the unpaid `change` orders whose Cairo day
 * is over (`repriced`, SubscriptionBilling.repricedSweep).
 * With billing OFF (Phase 1 in production) only step 1 runs, exactly as live: a trial that ends moves to `past_due`
 * (full access, the banner) and nothing is ever restricted — the grace end would be `blocked` (enforcement off), so the
 * tick does not even pick those timers up until enforcement is shadow / on.
 */
import { Injectable, Logger } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { platformDb } from '../../db/platform-db.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { OdooService } from '../odoo/odoo.service.js';
import { getSettings } from '../settings/platform-settings.js';
import { SubscriptionsService, billingEnabled, dueSubscriptionIds, type TickContext } from '../subscriptions/subscriptions.service.js';
import { runActivationNudges } from './activation-nudges.js';
import { SubscriptionReminders } from './reminders.js';
import { SubscriptionBilling } from './subscription-billing.js';

export interface LifecycleTickResult {
  checked: number;
  moved: number;
  shadow: number;
  blocked: number;
  failed: number;
  /** billing ON only (renewal invoices issued, or renewal orders offered in cart mode) */
  renewals: number;
  voids: number;
  reminders: number;
  /** Phase 10: pending periods rolled over, graces ended, change orders voided as repriced */
  rollovers: number;
  graces: number;
  repriced: number;
}

const MAX_STEPS = 4;

/** An error as a log line without a query's bound parameters (a DrizzleQueryError carries them: the owner's phone…). */
const errText = (e: unknown): string => (e instanceof Error ? loggableError(e).msg : String(e));
const VOID_SWEEP_MS = 3_600_000;

@Injectable()
export class LifecycleService {
  private readonly log = new Logger('Lifecycle');
  private running: Promise<LifecycleTickResult> | null = null;
  private lastVoidSweep = 0;

  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly odoo: OdooService,
    private readonly billing: SubscriptionBilling,
    private readonly reminders: SubscriptionReminders,
  ) {}

  /** One tick (never overlapping itself). */
  tick(now: Date = new Date()): Promise<LifecycleTickResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The rules the tick applies right now (+ whether billing is on: enabled and no kill switch). */
  async context(now: Date = new Date()): Promise<TickContext & { billingOn: boolean }> {
    const { lifecycle, enforcement } = await getSettings(['lifecycle', 'enforcement'], platformDb());
    return { lifecycle, enforcement, billingReady: await this.odoo.billingReady(platformDb(), now), billingOn: await billingEnabled(platformDb()) };
  }

  private async run(now: Date): Promise<LifecycleTickResult> {
    const out: LifecycleTickResult = { checked: 0, moved: 0, shadow: 0, blocked: 0, failed: 0, renewals: 0, voids: 0, reminders: 0, rollovers: 0, graces: 0, repriced: 0 };
    const ctx = await this.context(now);
    const today = cairoToday(now);
    const hooks = ctx.billingOn ? this.billing.dueHooks(ctx.lifecycle, ctx.billingReady) : undefined;

    // 0. offers never age while they cannot be paid
    try {
      await this.billing.forgetUnusableOffers(ctx.billingOn);
    } catch (e) {
      out.failed++;
      this.log.warn({ msg: 'offers not forgotten', err: errText(e) });
    }

    // 0b. Phase 10: what a paid period buys applies on its first day; a grace that ended is an entitlement edge. Each row
    // on its own (review #10): a row that fails is logged and alerted, the others go on, and it is tried again next tick.
    // The grace's done-mark is its `learning_grace_ended` event (keyed by the date): no look-back window — an edge the
    // tick missed for days (down, or failing) is still recorded, once.
    const eachRow = async (at: 'rollover' | 'grace', ids: number[], step: (id: number) => Promise<boolean>): Promise<number> => {
      let n = 0;
      for (const id of ids) {
        try {
          if (await step(id)) n++;
        } catch (e) {
          out.failed++;
          this.log.warn({ msg: `${at} failed`, subscriptionId: id, err: errText(e) });
          await raiseOpsAlert({ kind: 'lifecycle_failed', severity: 'critical', subject: `${at}:${id}`, details: { at, error: errText(e).slice(0, 300) } })
            .catch(() => undefined);
        }
      }
      return n;
    };
    try {
      // review 2: never a free (founding) subscription's — it is never invoiced, so a pending period left on it never starts
      const due = await platformDb().execute(sql`select id from subscriptions where pending_from is not null and pending_from <= ${today}::date
        and billing_mode <> 'free' order by id limit 1000`);
      out.rollovers += await eachRow('rollover', (due.rows as { id: number }[]).map((r) => Number(r.id)), (id) => this.subscriptions.rolloverDue(id, now));
      const ended = await platformDb().execute(sql`select s.id from subscriptions s where s.learning_grace_until < ${today}::date
          and not exists (select 1 from subscription_events e where e.subscription_id = s.id and e.kind = 'note' and e.reason = 'learning_grace_ended'
            and e.details->>'until' = s.learning_grace_until::text)
        order by s.id limit 1000`);
      out.graces += await eachRow('grace', (ended.rows as { id: number }[]).map((r) => Number(r.id)), (id) => this.subscriptions.graceEdge(id, now));
    } catch (e) {
      out.failed++;
      this.log.warn({ msg: 'pending rollover failed', err: errText(e) });
    }

    // 1. timers
    const ids = await dueSubscriptionIds(platformDb(), today, { restrictions: ctx.enforcement !== 'off' });
    for (const id of ids) {
      out.checked++;
      try {
        for (let step = 0; step < MAX_STEPS; step++) {
          const r = await this.subscriptions.applyDueEvent(id, ctx, now, hooks);
          if (!r) break;
          if (r.kind === 'move') out.moved++;
          else if (r.kind === 'shadow') out.shadow++;
          else if (r.kind === 'blocked') out.blocked++;
          if (r.kind !== 'move') break;
        }
      } catch (e) {
        out.failed++;
        this.log.warn({ msg: 'lifecycle step failed', subscriptionId: id, err: errText(e) });
      }
    }

    if (ctx.billingOn) {
      // 2. renewals
      for (const id of await this.billing.renewalCandidates(platformDb(), today, ctx.lifecycle)) {
        try {
          const r = await this.billing.renew(id, now, ctx.lifecycle);
          if (r.kind === 'issued' || r.kind === 'offered') out.renewals++;
          else if (r.kind === 'refused') this.log.warn({ msg: 'renewal not issued', subscriptionId: id, why: r.why });
        } catch (e) {
          out.failed++;
          this.log.warn({ msg: 'renewal failed', subscriptionId: id, err: errText(e) });
        }
      }
      // 3. voids a pending payment held back (hourly: a queued cancel needs no second request)
      if (now.getTime() - this.lastVoidSweep >= VOID_SWEEP_MS) {
        try {
          out.voids = (await this.billing.voidSweep(now)).queued;
          this.lastVoidSweep = now.getTime();
        } catch (e) {
          out.failed++;
          this.log.warn({ msg: 'void sweep failed', err: errText(e) });
        }
      }
      // 3b. Phase 10: unpaid change orders past their day
      try {
        out.repriced = await this.billing.repricedSweep(now);
      } catch (e) {
        out.failed++;
        this.log.warn({ msg: 'repriced sweep failed', err: errText(e) });
      }
      // 4. reminders
      const rem = await this.reminders.run(now);
      out.reminders = rem.sent;
      out.failed += rem.failed;
      // 5. the getting-started messages to new trials (their own switch, off by default)
      try {
        out.reminders += await runActivationNudges(this.billing.issuer(), now);
      } catch (e) {
        out.failed++;
        this.log.warn({ msg: 'activation nudges failed', err: errText(e) });
      }
    }
    if (out.moved || out.shadow || out.failed || out.renewals || out.voids || out.reminders || out.rollovers || out.graces || out.repriced) this.log.log({ msg: 'lifecycle tick', ...out });
    return out;
  }
}
