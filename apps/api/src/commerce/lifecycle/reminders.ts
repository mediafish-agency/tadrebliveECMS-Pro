/**
 * Subscription reminders (docs/SAAS-DESIGN.md §4.5; the plan is reminder-plan.ts). Billing ON only — with billing off
 * nothing is sent (Phase 1 as live), except the receipt of a payment that still arrives (`paid` / `reactivated`).
 *
 * One reminder = (1) the in-app `subscription.*` notification to the owner(s) in the center's database (owner-notify.ts;
 * dedupe key `sub:<key>`), then (2) ONE short platform transaction under the subscription's row lock that records it
 * (`subscription_events` kind `reminder_sent`, details {key, kind, inApp, whatsapp, offer}; never a phone or a
 * reference number), queues the WhatsApp / SMS copy through B1's SaasInvoiceIssuer.queueNotification (Phase 2b; op
 * dedupe `<tenantId>.<kind>.<Cairo date>`; false = in-app only), and — only when the in-app copy was DELIVERED — records
 * the offer it carried: `billing_invoices.offered_at` of the open invoice it is about (still open and payable), in cart
 * mode `billing_orders.offered_at` of the live order it is about (still live and payable), or a trial's
 * `subscriptions.pay_offered_at` (a checkout still possible). That offer is what RESTRICT_OK waits 3 days for: a
 * WhatsApp message whose delivery is not confirmed never counts. A center whose database cannot be reached gets nothing
 * recorded (tried again at the next tick); one without an active owner is recorded `inApp: false` (no offer).
 * Cart mode (docs/CART-PAYMENTS-PLAN.md §B.6): the live offer is the order (reminder-plan.ts: keyed `o<id>`, the kind
 * `subscription.renewal_due`), its reference the Pay-at-Fawry reference of its live attempt.
 */
import { Injectable, Logger } from '@nestjs/common';
import { cairoToday, type Lang } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasPlanPrices, saasSubscriptions, tenants } from '../../db/platform.schema.js';
import { planById } from '../plans/plans.service.js';
import { learningByPlan } from '../subscriptions/plan-state.js';
import { readPlanEntitlements, addDays, saasPlanInStanding, type L } from '@ecms/shared';
import type { PlatformConn } from '../../db/types.js';
import { activePending } from '../billing/dto.js';
import { customerOf } from '../billing/customers.js';
import { currentBillingEnv } from '../billing/deployment.js';
import { OdooService } from '../odoo/odoo.service.js';
import { billingEnabled, SubscriptionsService, writeEvent, type SubscriptionRow } from '../subscriptions/subscriptions.service.js';
import { invoiceOfferable, orderOffer, orderOfferable, paymentInProgress } from './lifecycle.js';
import { notifyOwners } from './owner-notify.js';
import { dueReminders, reminderTemplateCode, reminderWireParams, type ReminderOffer, type ReminderPaid, type ReminderPlans, type ReminderSpec } from './reminder-plan.js';
import { SubscriptionBilling, type LiveOffer } from './subscription-billing.js';

export interface RemindRun {
  checked: number;
  sent: number;
  failed: number;
}

/** How long after a payment its `paid` / `reactivated` reminder may still go out (catch-up after a crash). */
const PAID_LOOKBACK_DAYS = 3;
const RECEIPT_KINDS = new Set(['subscription.paid', 'subscription.reactivated']);

@Injectable()
export class SubscriptionReminders {
  private readonly log = new Logger('Lifecycle');

  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly billing: SubscriptionBilling,
    private readonly odoo: OdooService,
  ) {}

  /** Every candidate (the tick; billing ON). */
  async run(now: Date = new Date()): Promise<RemindRun> {
    const out: RemindRun = { checked: 0, sent: 0, failed: 0 };
    if (!(await billingEnabled(platformDb()))) return out;
    const ready = await this.odoo.billingReady(platformDb(), now);
    for (const id of await this.candidates(platformDb(), cairoToday(now))) {
      out.checked++;
      try {
        out.sent += await this.forSubscription(id, now, ready);
      } catch (e) {
        out.failed++;
        this.log.warn({ msg: 'subscription reminders failed', subscriptionId: id, err: e instanceof Error ? loggableError(e).msg : String(e) });
      }
    }
    return out;
  }

  /** Subscriptions that may have a reminder due (dueReminders decides). */
  async candidates(conn: PlatformConn, today: string): Promise<number[]> {
    const r = await conn.execute(sql`
      select s.id from subscriptions s join tenants t on t.id = s.tenant_id
       where s.billing_mode = 'invoice' and t.status = 'active' and (
         (s.state = 'trialing' and s.trial_ends_at <= ${today}::date + 7)
         or s.state in ('past_due', 'read_only', 'locked', 'cancelled')
         or exists (select 1 from billing_invoices i where i.subscription_id = s.id and i.environment = ${currentBillingEnv()} and i.state = 'open')
         or exists (select 1 from billing_orders o where o.subscription_id = s.id and o.environment = ${currentBillingEnv()}
           and o.state in ('draft', 'awaiting_payment', 'pending'))
         or exists (select 1 from subscription_events e where e.tenant_id = s.tenant_id and e.subscription_id = s.id and e.kind = 'paid'
           and e.at > now() - make_interval(days => ${PAID_LOOKBACK_DAYS}))
         -- Phase 10: plan / pack notes, a grace ending, a renewal choice or a paid pending period
         or exists (select 1 from subscription_events e where e.tenant_id = s.tenant_id and e.subscription_id = s.id and e.kind = 'note'
           and e.reason in ('plan_changed', 'addons_changed') and e.at > now() - make_interval(days => ${PAID_LOOKBACK_DAYS}))
         or (s.learning_grace_until is not null and s.learning_grace_until >= ${today}::date and s.learning_grace_until <= ${today}::date + 14)
         or s.next_price_id is not null or s.pending_plan_id is not null)
       order by s.id`);
    return (r.rows as { id: number }[]).map((x) => Number(x.id));
  }

  /** The reminders of one subscription that are due and not sent yet; answers how many went out. */
  async forSubscription(subscriptionId: number, now: Date = new Date(), ready?: boolean): Promise<number> {
    const conn = platformDb();
    const today = cairoToday(now);
    const [s] = await conn.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).limit(1);
    if (!s || s.billingMode !== 'invoice') return 0;
    const [t] = await conn.select().from(tenants).where(eq(tenants.id, s.tenantId)).limit(1);
    if (!t || t.status !== 'active') return 0;
    const billingOn = await billingEnabled(conn);
    const live = await this.billing.liveOffer(conn, s.id);
    const checkout = !live && !s.currentPeriodEnd ? await this.billing.checkoutPossible(conn, s, now, ready) : false;
    let specs = dueReminders({
      sub: s, live: live ? reminderOffer(live, now) : null, paid: await this.recentPaid(conn, s), checkoutPossible: checkout, plans: await this.plans(conn, s, today),
    }, today);
    if (!billingOn) specs = specs.filter((x) => RECEIPT_KINDS.has(x.kind));
    if (!specs.length) return 0;
    const sent = await this.sentKeys(conn, s, specs.map((x) => x.key));
    let n = 0;
    for (const spec of specs) {
      if (sent.has(spec.key)) continue;
      const delivery = await notifyOwners(t, { kind: spec.kind, params: spec.params, dedupeKey: `sub:${spec.key}`, ref: { subscriptionId: s.id, key: spec.key } });
      if (delivery === 'error') continue;
      if (await this.record(s.id, spec, delivery === 'no_owner' ? null : delivery.at, now, t)) n++;
    }
    return n;
  }

  /** Phase 10: the plan side of the reminders (reminder-plan.ts ReminderPlans). */
  private async plans(conn: PlatformConn, s: SubscriptionRow, _today: string): Promise<ReminderPlans> {
    const inForce = await planById(s.planId, conn);
    let renewal = s.pendingPlanId ? await planById(s.pendingPlanId, conn) : null;
    if (!renewal) {
      const pid = s.nextPriceId ?? s.priceId;
      const [p] = pid ? await conn.select({ planId: saasPlanPrices.planId }).from(saasPlanPrices).where(eq(saasPlanPrices.id, pid)).limit(1) : [];
      renewal = p ? await planById(p.planId, conn) : inForce;
    }
    const r = await conn.execute(sql`select id, reason, details from subscription_events where tenant_id = ${s.tenantId} and subscription_id = ${s.id}
      and kind = 'note' and reason in ('plan_changed', 'addons_changed') and at > now() - make_interval(days => ${PAID_LOOKBACK_DAYS}) order by id`);
    const changes: { key: string; plan: L | null; addonsAfter: number | null }[] = [];
    for (const row of r.rows as { id: number; reason: string; details: Record<string, unknown> }[]) {
      const d = row.details ?? {};
      const key = typeof d['invoiceId'] === 'number' ? String(d['invoiceId']) : `e${row.id}`;
      if (row.reason === 'plan_changed' && d['source'] === 'change' && typeof d['to'] === 'string') {
        const [p] = (await conn.execute(sql`select name from plans where code = ${d['to']}`)).rows as { name: L }[];
        if (p) changes.push({ key, plan: p.name, addonsAfter: null });
      }
      if (row.reason === 'addons_changed' && d['addons'] && typeof d['addons'] === 'object') {
        const grown = Object.values(d['addons'] as Record<string, [number, number]>).filter((x) => Array.isArray(x) && x[1] > x[0]);
        if (grown.length) changes.push({ key, plan: null, addonsAfter: grown.reduce((n, x) => n + x[1], 0) });
      }
    }
    // F2: out of standing (a lapsed never-paid trial…) the plan in force gives nothing, and nothing is chosen for a next
    // period but a paid pending plan — its grace (the «حسب الباقة» switch's notice) is announced like a Basic center's
    const standing = saasPlanInStanding({ state: s.state, billingMode: s.billingMode, paidPeriod: !!s.currentPeriodEnd });
    return {
      planLearning: standing && readPlanEntitlements(inForce?.entitlements).learning,
      renewalLearning: (standing || !!s.pendingPlanId) && readPlanEntitlements(renewal?.entitlements).learning,
      renewalPlan: renewal?.code ?? null, renewalStart: s.pendingFrom ?? (s.currentPeriodEnd ? addDays(s.currentPeriodEnd, 1) : null),
      graceUntil: s.learningGraceUntil ?? null, changes, byPlan: await learningByPlan(),
    };
  }

  /** The `paid` events of the last days (applied ones only). */
  private async recentPaid(conn: PlatformConn, s: SubscriptionRow): Promise<ReminderPaid[]> {
    const r = await conn.execute(sql`select details from subscription_events where tenant_id = ${s.tenantId} and subscription_id = ${s.id}
      and kind = 'paid' and at > now() - make_interval(days => ${PAID_LOOKBACK_DAYS}) order by id`);
    const out: ReminderPaid[] = [];
    for (const row of r.rows as { details: Record<string, unknown> }[]) {
      const d = row.details ?? {};
      if (d['applied'] !== true || typeof d['invoiceId'] !== 'number' || typeof d['periodEnd'] !== 'string') continue;
      out.push({
        invoiceId: d['invoiceId'], number: typeof d['number'] === 'string' ? d['number'] : null, amount: Number(d['amount'] ?? 0), periodEnd: d['periodEnd'],
        reactivated: d['reactivated'] === true,
      });
    }
    return out;
  }

  private async sentKeys(conn: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, keys: string[]): Promise<Set<string>> {
    const r = await conn.execute(sql`select details->>'key' as key from subscription_events where tenant_id = ${s.tenantId} and subscription_id = ${s.id}
      and kind = 'reminder_sent' and details->>'key' = any(${sql.param(keys)}::text[])`);
    return new Set((r.rows as { key: string }[]).map((x) => x.key));
  }

  /** The platform side of one reminder (see the file comment). false when another run recorded it first. */
  private async record(subscriptionId: number, spec: ReminderSpec, deliveredAt: Date | null, now: Date, t: typeof tenants.$inferSelect): Promise<boolean> {
    return runInPlatformTx(async (tx) => {
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      if (!s) return false;
      if ((await this.sentKeys(tx, s, [spec.key])).size) return false;
      let offer: 'invoice' | 'order' | 'trial' | null = null;
      if (deliveredAt && spec.offer === 'invoice' && spec.invoiceId) {
        const live = await this.billing.liveInvoice(tx, s.id);
        if (live && live.id === spec.invoiceId && invoiceOfferable(live)) {
          await tx.execute(sql`update billing_invoices set offered_at = ${deliveredAt} where id = ${live.id} and state = 'open' and offered_at is null`);
          offer = 'invoice';
        }
      } else if (deliveredAt && spec.offer === 'order' && spec.orderId) {
        // cart mode: the order the reminder named, still live and payable — offered_at is written on the order
        const live = await this.billing.liveOrder(tx, s.id);
        if (live && live.id === spec.orderId && orderOfferable(live)) {
          await tx.execute(sql`update billing_orders set offered_at = ${deliveredAt}, updated_at = now()
            where id = ${live.id} and state in ('draft', 'awaiting_payment', 'pending') and offered_at is null`);
          offer = 'order';
        }
      } else if (deliveredAt && spec.offer === 'trial' && !s.currentPeriodEnd && (s.state === 'trialing' || s.state === 'past_due')) {
        if (!(await this.billing.liveOffer(tx, s.id)) && (await this.billing.checkoutPossible(tx, s, now))) {
          await this.subscriptions.markPayOffered(tx, s, deliveredAt);
          offer = 'trial';
        }
      }
      const whatsapp = await this.queueWhatsApp(tx, s, spec, t, now);
      await writeEvent(tx, s, {
        kind: 'reminder_sent', from: s.state, to: s.state, actor: 'system', reason: spec.kind,
        details: {
          key: spec.key, kind: spec.kind, inApp: !!deliveredAt, whatsapp, offer, ...(spec.invoiceId ? { invoiceId: spec.invoiceId } : {}),
          ...(spec.orderId ? { orderId: spec.orderId } : {}),
        },
      });
      return true;
    });
  }

  /** The WhatsApp / SMS copy (Phase 2b), in a savepoint: a failure here never loses the in-app record. */
  private async queueWhatsApp(tx: PlatformConn, s: SubscriptionRow, spec: ReminderSpec, t: typeof tenants.$inferSelect, now: Date): Promise<boolean> {
    const issuer = this.billing.issuer();
    if (!issuer) return false;
    try {
      return await tx.transaction(async (sp) => {
        const conn = sp as unknown as PlatformConn;
        const customer = await customerOf(conn, s.tenantId, currentBillingEnv());
        const phone = customer?.phoneE164 ?? t.ownerPhone;
        if (!phone) return false;
        const lang: Lang = customer?.lang === 'en' ? 'en' : 'ar';
        return issuer.queueNotification({
          tenantId: s.tenantId, phone, templateCode: reminderTemplateCode(spec.kind), lang,
          params: reminderWireParams(spec, lang === 'en' ? (t.nameEn ?? t.nameAr) : t.nameAr, lang),
          dedupeKey: `${s.tenantId}.${spec.kind}.${cairoToday(now)}`,
        }, conn);
      });
    } catch (e) {
      this.log.warn({ msg: 'subscription reminder: WhatsApp not queued', subscriptionId: s.id, kind: spec.kind, err: e instanceof Error ? loggableError(e).msg : String(e) });
      return false;
    }
  }
}

/** The live offer (an invoice, or in cart mode an order) as the reminder plan needs it. */
export function reminderOffer(live: LiveOffer, now: Date): ReminderOffer {
  if (live.source === 'invoice') {
    const i = live.invoice;
    const p = activePending(i, now.getTime());
    return {
      id: i.id, number: i.number, kind: i.kind, state: i.state, amount: i.expectedGross, invoiceDate: i.invoiceDate, dueDate: i.dueDate,
      offerable: invoiceOfferable(i) && !p, reference: p?.reference ? { reference: p.reference, expiresAt: p.expiresAt } : null,
    };
  }
  const o = live.order;
  const a = o.attempt;
  // the owner pays a Pay-at-Fawry reference at an outlet: worth a reminder (a wallet / myFawry reference is shown on its page)
  const ref = a && a.method === 'pay_at_fawry' && a.reference && (a.state === 'pending' || a.state === 'draft') && (!a.expires_at || Date.parse(a.expires_at) > now.getTime())
    ? { reference: a.reference, expiresAt: a.expires_at } : null;
  return {
    source: 'order', id: o.id, number: o.number, kind: o.kind, state: o.state, amount: o.expectedGross, invoiceDate: cairoToday(o.createdAt), dueDate: o.dueDate,
    offerable: orderOfferable(o) && !paymentInProgress(orderOffer(o), now), reference: ref,
  };
}
