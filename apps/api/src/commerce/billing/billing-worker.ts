/**
 * The billing worker: sends the `billing_ops` of the CURRENT environment to Odoo (docs/SAAS-DESIGN.md §3.6; the
 * modules/lms/lms-worker.ts pattern; docs/ODOO-ECMS-API.md v1.1 §5, §15).
 *
 *  1. CLAIM: `UPDATE … SET state = 'in_flight', lease_until = now() + 180 s, lock_token, attempts + 1 WHERE id IN
 *     (SELECT … FOR UPDATE SKIP LOCKED)` — due pending / in-doubt ops, and in-flight ones whose lease ran out (their
 *     call may have reached Odoo: they are resent with the same key). Two workers never take one op.
 *  2. The intent was persisted BEFORE the call: the op row holds the exact `data` with its key since the transaction
 *     that decided it, and the claim committed the attempt. No transaction is open during the HTTP call.
 *  3. THE CALL, under OdooService.billingSlot() (≤ SAAS_BILLING_LIMITS.maxInFlight calls in flight per process).
 *  4. THE ANSWER in one transaction that first re-locks the op `WHERE lock_token = $token` (a lease lost meanwhile =
 *     nothing is applied: the op's new holder resends the same key and Odoo replays): the result, and the invoice's
 *     new state through apply.ts.
 *
 * Answers: success → done (+ apply); an error envelope → ODOO_ERROR_ACTIONS: `pause` (credentials / configuration /
 * no Phase 2 addon: every billing call stops, a critical billing_paused alert, a ping probe every 5 minutes resumes; a
 * write answered `environment_not_configured` / `customer_ref_conflict` pauses the WRITES only — pulls, the poll and the
 * reconciliation keep reading, so money received is still applied (R1-F4); a pause answer counts as an attempt, so an op
 * whose own data pauses billing again after every healthy probe goes `dead` after SAAS_BILLING_LIMITS.maxAttempts
 * cycles instead of pausing forever; OdooService.billingReady() is false while the pause's alert is fresh: no
 * restriction while a payment may be waiting behind it),
 * `retry` (the same key later; customer_not_found / product_not_found first re-queue the upsert), `pull` (a state answer:
 * a pull is queued), `fail` (failed + alert; create_invoice → the invoice is `failed`), `unavailable` (the feature is off).
 * A transport failure of a write is IN DOUBT (a JSON-RPC error included, §1): the op is resent with the SAME key after
 * a backoff — Odoo never acts twice for one key. After SAAS_BILLING_LIMITS.maxAttempts counted attempts an op is `dead`
 * (critical alert; the console's «مزامنة» re-queues it).
 *
 * Order: create_invoice waits for the center's and the product's pending upserts; a cancel / credit / reference
 * cancellation of an invoice waits while its create_invoice is unresolved (a pull of it is dropped: the reply of the
 * create queues one when needed); while BILLING_KILL_SWITCH is on no
 * create_invoice is sent (payments, pulls and voids still are: money received is always applied).
 * Woken after the commit that queued an op (wake(), afterCommit) and by the 10 s tick (billing-jobs.ts); runNow() works
 * given ops at once for a request (checkout, «تحديث حالة الدفع») — still outside any transaction.
 *
 * Cart payments (v1.2, docs/CART-PAYMENTS-PLAN.md §B.3): create_order, cancel_order, reset_payment and pull_order
 * (= get_order) are ops too; their answers (the `order` of every reply) go through orders/order-apply.ts. Order:
 * create_order waits for the center's and the product's upserts and for an unfinished cancel_order of the same
 * subscription (Odoo keeps ONE open order per customer); the kill switch defers it. cancel / reset wait while the
 * order's create_order is unresolved; a pull of a draft is done at once. Errors map through ODOO_CART_ERROR_ACTIONS
 * (then v1.1's): `pull` answers queue a pull_order; `order_open` pulls (and, when ECMS voided it, cancels) the order Odoo
 * names. cancel_order / reset_payment (Fawry calls, ≤ 75 s) run under OdooService.paymentSlot(). init_payment is never an
 * op (the payment endpoints send it synchronously).
 */
import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ODOO_CART_ERROR_ACTIONS, ODOO_PAID_PAYMENT_STATES, SAAS_BILLING_LIMITS, SAAS_INVOICE_CANCEL_REASONS, SAAS_ORDER_CANCEL_REASONS, odooErrorAction,
  type OdooErrorAction, type OdooInvoice, type OdooOrder, type SaasBillingEventSource, type SaasInvoiceCancelReason, type SaasOrderCancelReason,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { OdooTransportError, type OdooCallResult, type OdooCallName, type OdooOutcome } from '../odoo/odoo-client.js';
import { OdooService } from '../odoo/odoo.service.js';
import { applyCreated, applyPulled, applyVoided, lockInvoice, markFailed, recordEvent, type ApplyResult } from './apply.js';
import { customerOf, customerWire, queueCustomerSync } from './customers.js';
import { currentBillingEnv } from './deployment.js';
import { customerOpKey } from './keys.js';
import { ensureOp, enqueueOrderPull, enqueuePull, rowOf, type OpRow } from './ops.js';
import { applyOrderPulled, markOrderFailed } from './orders/order-apply.js';
import { cancelOrderOpKey } from './orders/order-keys.js';
import { lockOrder, orderByRef } from './orders/order-rows.js';
import { SinkMissingError, SinkResolver } from './sink.js';

const LEASE_SEC = SAAS_BILLING_LIMITS.leaseSec;
/** seconds before the next attempt, by the number of attempts made so far (1-based) */
const BACKOFF_SEC = [5, 15, 30, 60, 300, 900, 3600, 10_800];
export const backoffSec = (attempts: number): number => BACKOFF_SEC[Math.min(Math.max(attempts, 1), BACKOFF_SEC.length) - 1]!;
/** a paused worker probes Odoo (ping) this often */
const PROBE_MS = 5 * 60_000;
/** a dependency not resolved yet: look again shortly (not an attempt) */
const DEFER_SEC = 2;
const DRAIN_BUDGET_MS = 60_000;
const DRAIN_MAX_OPS = 60;

/** The kind of every op the worker sends, as its Odoo callname (pull_invoice = get_invoice). */
const CALLNAME: Record<OpRow['kind'], OdooCallName> = {
  upsert_customer: 'upsert_customer', upsert_product: 'upsert_product', create_invoice: 'create_invoice', cancel_invoice: 'cancel_invoice',
  credit_invoice: 'credit_invoice', cancel_pending_reference: 'cancel_pending_reference', pull_invoice: 'get_invoice', send_notification: 'send_notification',
  // cart payments (v1.2): pull_order = get_order
  create_order: 'create_order', cancel_order: 'cancel_order', reset_payment: 'reset_payment', pull_order: 'get_order',
};

/** Keys of `params` that are ECMS notes, never sent (`_source` of a pull: who rang). */
const dataOf = (op: OpRow): Record<string, unknown> => Object.fromEntries(Object.entries(op.params).filter(([k]) => !k.startsWith('_')));

const isReason = (v: unknown): v is SaasInvoiceCancelReason => typeof v === 'string' && (SAAS_INVOICE_CANCEL_REASONS as readonly string[]).includes(v);
const isOrderReason = (v: unknown): v is SaasOrderCancelReason => typeof v === 'string' && (SAAS_ORDER_CANCEL_REASONS as readonly string[]).includes(v);

/** The cart's op kinds (v1.2): their replies are orders. */
const ORDER_KINDS: ReadonlySet<string> = new Set(['create_order', 'cancel_order', 'reset_payment', 'pull_order']);
const isOrderKind = (k: string): boolean => ORDER_KINDS.has(k);
/** the read kinds (a write pause lets them go on) */
const READ_KINDS = sql`('pull_invoice', 'pull_order')`;
/** v1.2 errors first (`user` never reaches an op: init_payment is not one), then v1.1's. */
const cartAction = (error: string): OdooErrorAction | 'user' => ODOO_CART_ERROR_ACTIONS[error] ?? odooErrorAction(error);

type Pre = 'go' | { defer: number } | { done: string } | { failed: string } | { dead: string };

/**
 * Pause answers caused by a WRITE's own data or Odoo's write configuration (a tax / journal Odoo computes differently,
 * an ecms_ref of another API client): reads still work, so only the writes stop. Credentials, a suspended client, a
 * disabled production environment, a missing addon stop everything.
 */
const WRITE_PAUSES: ReadonlySet<string> = new Set(['environment_not_configured', 'customer_ref_conflict']);

/** What the worker may send right now: everything, reads (pulls) only during a write pause, or nothing. */
export type WorkMode = 'all' | 'reads' | 'none';

export interface DrainResult {
  processed: number;
  paused: boolean;
}

@Injectable()
export class BillingWorker implements OnModuleDestroy {
  private readonly log = new Logger('BillingWorker');
  private current: Promise<DrainResult> | null = null;
  private again = false;
  private stopped = false;
  private pausedState: { since: number; reason: string; writesOnly: boolean } | null = null;
  private lastProbe = 0;
  /** wake() starts a drain (false: only explicit drain() / runNow() — deterministic specs) */
  autoWake = true;

  constructor(
    private readonly odoo: OdooService,
    private readonly sinks: SinkResolver,
  ) {}

  onModuleDestroy(): Promise<unknown> | void {
    this.stopped = true;
    return this.current ?? undefined;
  }

  /** The pause (credentials, configuration, no Phase 2 addon; `writesOnly`: reads go on), or null. */
  get paused(): { since: number; reason: string; writesOnly: boolean } | null {
    return this.pausedState;
  }

  /** Reads stop too (a full pause): the poll and the reconciliation skip their run. */
  get readsPaused(): boolean {
    return !!this.pausedState && !this.pausedState.writesOnly;
  }

  private mode(): WorkMode {
    return !this.pausedState ? 'all' : this.pausedState.writesOnly ? 'reads' : 'none';
  }

  /** Start a drain now (after the commit that queued an op); a drain in progress runs once more. */
  wake(): void {
    if (this.stopped || !this.autoWake) return;
    if (this.current) {
      this.again = true;
      return;
    }
    void this.drain().catch((e: unknown) => this.log.warn(`billing drain failed: ${(e as Error).message}`));
  }

  /** Work the due ops (≤ maxInFlight at a time) until none is due, the budget is spent or billing is paused. */
  drain(o: { budgetMs?: number; maxOps?: number } = {}): Promise<DrainResult> {
    if (this.current) {
      this.again = true;
      return this.current;
    }
    const run = (async (): Promise<DrainResult> => {
      let processed = 0;
      try {
        do {
          this.again = false;
          processed += await this.drainOnce(o.budgetMs ?? DRAIN_BUDGET_MS, o.maxOps ?? DRAIN_MAX_OPS);
        } while (this.again && !this.stopped && this.mode() !== 'none');
      } finally {
        this.current = null;
      }
      return { processed, paused: !!this.pausedState };
    })();
    this.current = run;
    return run;
  }

  private async drainOnce(budgetMs: number, maxOps: number): Promise<number> {
    if ((await this.checkPause()) === 'none') return 0;
    const started = Date.now();
    let processed = 0;
    while (!this.stopped && this.mode() !== 'none' && Date.now() - started < budgetMs && processed < maxOps) {
      const token = randomUUID();
      const ops = await this.claim(token, SAAS_BILLING_LIMITS.maxInFlight, undefined, this.mode() === 'reads');
      if (!ops.length) break;
      await Promise.all(ops.map((op) => this.process(op, token)));
      processed += ops.length;
    }
    return processed;
  }

  /**
   * Work these ops now, in this order, ignoring their backoff (a request is waiting: checkout, «تحديث حالة الدفع»,
   * a console action). An op another worker holds is waited for until `budgetMs`. Returns the ops as they ended up.
   */
  async runNow(ids: readonly number[], budgetMs = 25_000): Promise<OpRow[]> {
    const until = Date.now() + budgetMs;
    if ((await this.checkPause()) !== 'none') {
      for (const id of ids) {
        // the ops are given in dependency order (customer, product, invoice): one that did not get through stops the rest
        const prev = ids.indexOf(id) > 0 ? await this.opById(ids[ids.indexOf(id) - 1]!) : null;
        if (prev && prev.state !== 'done' && prev.state !== 'failed') break;
        for (;;) {
          if (this.mode() === 'none' || this.stopped) break;
          const token = randomUUID();
          const [op] = await this.claim(token, 1, id, this.mode() === 'reads');
          if (op) {
            await this.process(op, token);
            // a dependency deferral (e.g. the customer upsert held by another worker): try again within the budget
            const after = await this.opById(id);
            if (after && (after.state === 'pending' || after.state === 'in_doubt') && after.attempts < op.attempts && Date.now() < until) {
              await sleep(250);
              continue;
            }
            break;
          }
          const cur = await this.opById(id);
          if (!cur || cur.state === 'done' || cur.state === 'failed' || cur.state === 'dead' || cur.environment !== currentBillingEnv()) break;
          if (this.mode() === 'reads' && cur.kind !== 'pull_invoice' && cur.kind !== 'pull_order') break; // a write waits for the pause to lift
          if (Date.now() >= until) break;
          await sleep(200); // held by another worker
        }
      }
    }
    const out: OpRow[] = [];
    for (const id of ids) {
      const r = await this.opById(id);
      if (r) out.push(r);
    }
    return out;
  }

  /** Read one op. */
  async opById(id: number, conn: PlatformConn = platformDb()): Promise<OpRow | null> {
    const r = await conn.execute(sql`select * from billing_ops where id = ${id}`);
    return r.rows[0] ? rowOf(r.rows[0]) : null;
  }

  /* ------------------------------------------------------------------ pause */

  /**
   * Stop the billing calls (an ODOO_ERROR_ACTIONS `pause` answer) and raise the critical alert — every call, or the
   * writes only (`writesOnly`); a full pause wins over a write pause. The alert is what OdooService.billingReady() reads
   * (fresh = paused: no restriction meanwhile), in every process.
   */
  async pause(reason: string, details: Record<string, unknown> = {}, o: { writesOnly?: boolean } = {}): Promise<void> {
    const writesOnly = o.writesOnly === true;
    if (!this.pausedState || (this.pausedState.writesOnly && !writesOnly)) {
      this.pausedState = { since: this.pausedState?.since ?? Date.now(), reason, writesOnly };
      this.lastProbe = Date.now();
      this.log.warn(`billing paused${writesOnly ? ' (writes)' : ''}: ${reason}`);
    }
    await raiseOpsAlert({ kind: 'billing_paused', severity: 'critical', subject: reason, details: { ...details, writesOnly, environment: currentBillingEnv() } });
  }

  /** Lift the pause (a successful probe, or tests). */
  resume(): void {
    if (this.pausedState) this.log.log(`billing resumed after: ${this.pausedState.reason}`);
    this.pausedState = null;
  }

  /** What may run now (a due probe that passes lifts the pause). */
  private async checkPause(): Promise<WorkMode> {
    if (!this.pausedState) return 'all';
    if (Date.now() - this.lastProbe < PROBE_MS) return this.mode();
    this.lastProbe = Date.now();
    const p = await this.odoo.ping().catch(() => null);
    if (p?.ok && p.billingReady) {
      this.resume();
      return 'all';
    }
    return this.mode();
  }

  /* ------------------------------------------------------------------ claiming */

  private async claim(token: string, n: number, onlyId?: number, readsOnly = false): Promise<OpRow[]> {
    const only = sql`${onlyId === undefined ? sql`` : sql`and id = ${onlyId}`} ${readsOnly ? sql`and kind in ${READ_KINDS}` : sql``}`;
    // runNow (onlyId) ignores the backoff of a pending / in-doubt op: someone is waiting for it
    const due = onlyId === undefined ? sql`and next_attempt_at <= now()` : sql``;
    const r = await platformDb().execute(sql`
      update billing_ops o set state = 'in_flight', lease_until = now() + make_interval(secs => ${LEASE_SEC}), lock_token = ${token}::uuid,
        attempts = o.attempts + 1, updated_at = now()
      where o.id in (
        select id from billing_ops
         where environment = ${currentBillingEnv()} ${only}
           and ((state in ('pending', 'in_doubt') ${due}) or (state = 'in_flight' and lease_until < now()))
         order by next_attempt_at, id
         limit ${n}
         for update skip locked)
      returning o.*`);
    return r.rows.map(rowOf).sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() || a.id - b.id);
  }

  /* ------------------------------------------------------------------ one op */

  private async process(op: OpRow, token: string): Promise<void> {
    try {
      const pre = await this.precheck(op);
      if (pre !== 'go') {
        if ('defer' in pre) await this.retryLater(op, token, pre.defer, null, { countAttempt: false });
        else if ('done' in pre) await this.finish(op, token, 'done', { result: { skipped: pre.done } });
        else if ('dead' in pre) await this.finish(op, token, 'dead', { error: pre.dead });
        else await this.finish(op, token, 'failed', { error: pre.failed });
        return;
      }
      const client = await this.odoo.client();
      if (!client) {
        await this.retryLater(op, token, 300, 'not_configured', { countAttempt: false });
        return;
      }
      let res: OdooCallResult<unknown>;
      try {
        if (isOrderKind(op.kind)) {
          const callname = CALLNAME[op.kind] as Parameters<typeof client.cart>[0];
          // Fawry calls (cancel / reset: up to 75 s) take the payment pool, never the outbox's two slots
          const slot = op.kind === 'cancel_order' || op.kind === 'reset_payment' ? this.odoo.paymentSlot.bind(this.odoo) : this.odoo.billingSlot.bind(this.odoo);
          res = await slot(() => client.cart(callname, dataOf(op)));
        } else {
          res = await this.odoo.billingSlot(() => client.billing(CALLNAME[op.kind] as Parameters<typeof client.billing>[0], dataOf(op)));
        }
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        // a write that may have acted (a JSON-RPC error included): the SAME key again later
        await this.retryLater(op, token, backoffSec(op.attempts), `transport:${e.kind}`, { inDoubt: e.inDoubt, countAttempt: true });
        return;
      }
      if (res.outcome.kind === 'error') await this.onError(op, token, res.outcome.error, res.dryRun, res.outcome);
      else await this.onOk(op, token, res.data as never, res);
    } catch (e) {
      // a bug or a database error: never lose the op (and say loudly when the lifecycle seam is missing)
      if (e instanceof SinkMissingError) {
        await raiseOpsAlert({ kind: 'billing_paused', severity: 'critical', subject: 'payment_sink_missing', details: { op: op.kind, invoiceId: op.invoiceId } });
      }
      this.log.warn(`billing op ${op.id} (${op.kind}): ${(e as Error).message.split('\n')[0]}`);
      await this.retryLater(op, token, 60, `error:${(e as Error).name}`, { countAttempt: true }).catch(() => undefined);
    }
  }

  /** What must hold before the call (see the file comment). */
  private async precheck(op: OpRow): Promise<Pre> {
    if (op.environment !== currentBillingEnv()) return { failed: 'env_switch' };
    // a finished op's personal data is scrubbed after 30 days (billing-retention.ts): never sent as it is now
    if (op.params['scrubbed'] === true) return { failed: 'scrubbed' };
    if (op.kind === 'upsert_customer' || op.kind === 'upsert_product' || op.kind === 'send_notification') return 'go';
    if (isOrderKind(op.kind)) return this.precheckOrder(op);
    const inv = op.invoiceId ? await this.invoiceState(op.invoiceId) : null;
    if (!inv) return { failed: 'invoice_missing' };
    if (op.kind === 'create_invoice') {
      if (inv !== 'pending') return { done: `invoice_${inv}` };
      if (env().BILLING_KILL_SWITCH) return { defer: 60 };
      const waiting = await platformDb().execute(sql`
        select 1 from billing_ops w where w.environment = ${op.environment} and w.state in ('pending', 'in_flight', 'in_doubt') and w.id <> ${op.id} and (
          (w.kind = 'upsert_customer' and w.tenant_id = ${op.tenantId})
          or (w.kind = 'upsert_product' and w.subject_ref = any(${sql.param(productCodesOf(op.params))}::text[])))
        limit 1`);
      return waiting.rows.length ? { defer: DEFER_SEC } : 'go';
    }
    // create_invoice is unresolved: a pull has nothing to read yet (its reply queues one when it was a replay or an
    // existing move), the writes wait for it — in place, never a new row per wait; a create that gave up (`dead`) takes
    // the waiting write with it (dead + alert) instead of a deferral every 5 s forever: «مزامنة» re-queues both
    if (inv === 'pending') {
      if (op.kind === 'pull_invoice') return { done: 'invoice_pending' };
      const create = await platformDb().execute(sql`select state from billing_ops where invoice_id = ${op.invoiceId} and kind = 'create_invoice' order by id desc limit 1`);
      return (create.rows[0] as { state?: string } | undefined)?.state === 'dead' ? { dead: 'create_invoice_dead' } : { defer: 5 };
    }
    if (inv === 'failed') return { done: 'invoice_failed' };
    if (op.kind === 'cancel_invoice') {
      if (inv === 'cancelled' || inv === 'credited') return { done: `invoice_${inv}` };
      if (inv === 'paid') return { failed: 'invoice_paid' };
    }
    if (op.kind === 'cancel_pending_reference' && inv !== 'open') return { done: `invoice_${inv}` };
    return 'go';
  }

  /** The order ops' rules (see the file comment). */
  private async precheckOrder(op: OpRow): Promise<Pre> {
    const r = op.orderId ? await platformDb().execute(sql`select state, subscription_id, odoo_state from billing_orders where id = ${op.orderId}`) : null;
    const row = r?.rows[0] as { state: string; subscription_id: number; odoo_state: string | null } | undefined;
    if (!row) return { failed: 'order_missing' };
    const state = row.state;
    if (op.kind === 'create_order') {
      if (state !== 'draft') return { done: `order_${state}` };
      if (env().BILLING_KILL_SWITCH) return { defer: 60 };
      const waiting = await platformDb().execute(sql`
        select 1 from billing_ops w where w.environment = ${op.environment} and w.state in ('pending', 'in_flight', 'in_doubt') and w.id <> ${op.id} and (
          (w.kind = 'upsert_customer' and w.tenant_id = ${op.tenantId})
          or (w.kind = 'upsert_product' and w.subject_ref = any(${sql.param(productCodesOf(op.params))}::text[]))
          or (w.kind = 'cancel_order' and w.order_id in (select id from billing_orders where subscription_id = ${row.subscription_id} and id <> ${op.orderId})))
        limit 1`);
      return waiting.rows.length ? { defer: DEFER_SEC } : 'go';
    }
    if (state === 'draft') {
      if (op.kind === 'pull_order') return { done: 'order_draft' };
      // the create is unresolved: wait for it in place; a create that gave up takes the waiting write with it
      const create = await platformDb().execute(sql`select state from billing_ops where order_id = ${op.orderId} and kind = 'create_order' order by id desc limit 1`);
      const cs = (create.rows[0] as { state?: string } | undefined)?.state;
      if (!cs || cs === 'failed' || cs === 'done') return { done: 'order_draft' };
      return cs === 'dead' ? { dead: 'create_order_dead' } : { defer: 5 };
    }
    if (state === 'failed') return { done: 'order_failed' };
    // an order ECMS voided (locally) is still cancelled in Odoo unless Odoo already says so (an order Odoo keeps open
    // blocks the customer's next one: order_open)
    if (op.kind === 'cancel_order' && (state === 'cancelled' || state === 'expired') && (row.odoo_state === 'cancelled' || row.odoo_state === 'expired')) {
      return { done: `order_${state}` };
    }
    if (op.kind === 'reset_payment' && state !== 'awaiting_payment' && state !== 'pending') return { done: `order_${state}` };
    return 'go';
  }

  private async invoiceState(id: number): Promise<string | null> {
    const r = await platformDb().execute(sql`select state from billing_invoices where id = ${id}`);
    return (r.rows[0] as { state?: string } | undefined)?.state ?? null;
  }

  /* ------------------------------------------------------------------ answers */

  private async onOk(op: OpRow, token: string, data: never, res: OdooCallResult<unknown>): Promise<void> {
    const d = data as Record<string, unknown>;
    const deps = { sink: this.sinks };
    switch (op.kind) {
      case 'upsert_customer':
        await this.finish(op, token, 'done', { result: { partner_id: d['partner_id'], created: d['created'], replayed: res.replayed } }, async (tx) => {
          // the key's part is the first 12 hex of the sync hash (a recovery op adds `r<n>`)
          const part = op.opKey.slice(op.opKey.lastIndexOf('-') + 1).replace(/r\d+$/, '');
          await tx.execute(sql`
            update billing_customers set odoo_partner_id = ${Number(d['partner_id']) || null}, synced_at = now(), sync_error = null, updated_at = now()
             where tenant_id = ${op.tenantId} and environment = ${op.environment} and left(sync_hash, 12) = ${part}`);
        });
        return;
      case 'upsert_product':
        await this.finish(op, token, 'done', { result: { product_id: d['product_id'], created: d['created'], replayed: res.replayed } });
        return;
      case 'create_invoice': {
        const reply = data as Parameters<typeof applyCreated>[2];
        await this.finish(op, token, 'done', {
          // never the pay link (secret-bearing): it lives in billing_invoices.pay_url only
          result: {
            move_id: reply.move_id, name: reply.name, state: reply.state, payment_state: reply.payment_state, amount_total: reply.amount_total, created: reply.created,
            replayed: res.replayed, dry_run: res.dryRun,
          },
        }, async (tx) => {
          const inv = await lockInvoice(tx, op.invoiceId!);
          if (!inv) return;
          const r = await applyCreated(tx, inv, reply, { dryRun: res.dryRun });
          // an existing move (natural key / replay) or one already paid: learn its real state now
          if (r.outcome !== 'stale' && !res.dryRun && (!reply.created || res.replayed || (ODOO_PAID_PAYMENT_STATES as readonly string[]).includes(reply.payment_state))) {
            await enqueuePull(tx, { environment: inv.environment, ref: inv.ref, invoiceId: inv.id, tenantId: inv.tenantId });
          }
        });
        return;
      }
      case 'pull_invoice': {
        let applied: ApplyResult | null = null;
        await this.finish(op, token, 'done', { result: () => ({ outcome: applied?.outcome ?? null }) }, async (tx) => {
          const inv = await lockInvoice(tx, op.invoiceId!);
          if (!inv) return;
          applied = await applyPulled(tx, inv, data as OdooInvoice, deps, {
            source: (op.params['_source'] as SaasBillingEventSource | undefined) ?? 'poll', reason: await this.requestedReason(tx, inv.id),
          });
        });
        return;
      }
      case 'cancel_pending_reference':
        await this.finish(op, token, 'done', { result: { cancelled: d['cancelled'], method: d['method'] } }, async (tx) => {
          await tx.execute(sql`update billing_invoices set pending_reference = null, updated_at = now() where id = ${op.invoiceId}`);
          await this.pullAfter(tx, op);
        });
        return;
      case 'cancel_invoice':
        await this.finish(op, token, 'done', { result: { method: d['method'], state: d['state'] } }, async (tx) => {
          const inv = await lockInvoice(tx, op.invoiceId!);
          if (!inv) return;
          const reason = isReason(op.params['reason']) ? op.params['reason'] : 'admin';
          await applyVoided(tx, inv, d['method'] === 'credit_note' ? 'credited' : 'cancelled', reason, deps, { source: 'admin', eventType: 'cancel_invoice' });
          await this.pullAfter(tx, op);
        });
        return;
      case 'credit_invoice':
        await this.finish(op, token, 'done', { result: { credit_note: d['credit_note'], invoice: d['invoice'] } }, async (tx) => {
          const inv = await lockInvoice(tx, op.invoiceId!);
          if (inv?.state === 'paid') {
            // a credit on a paid invoice stays a customer credit in Odoo: the refund itself is manual (Odoo / Fawry)
            await raiseOpsAlert({ kind: 'billing_refund_manual', severity: 'critical', subject: inv.number, details: { amount: op.params['amount'] ?? null } }, tx);
          }
          await this.pullAfter(tx, op);
        });
        return;
      case 'send_notification':
        await this.finish(op, token, 'done', { result: { sent: d['sent'], channel: d['channel'], reason_code: d['reason_code'] } });
        return;
      case 'create_order':
      case 'pull_order':
      case 'cancel_order':
      case 'reset_payment': {
        const order = d['order'] as OdooOrder;
        let outcome: string | null = null;
        await this.finish(op, token, 'done', {
          // never a display, a link or card data: the order's ids and states only
          result: () => ({
            order_id: order.order_id, state: order.state, attempt_state: order.attempt?.state ?? null, created: d['created'] ?? null, outcome: d['outcome'] ?? null,
            applied: outcome, replayed: res.replayed, dry_run: res.dryRun,
          }),
        }, async (tx) => {
          const o = await lockOrder(tx, op.orderId!);
          if (!o) return;
          const source: SaasBillingEventSource = op.kind === 'pull_order' ? ((op.params['_source'] as SaasBillingEventSource | undefined) ?? 'poll') : op.kind === 'reset_payment' ? 'return' : 'admin';
          const r = await applyOrderPulled(tx, o, order, deps, { source, reason: await this.requestedOrderReason(tx, o.id), eventType: op.kind === 'pull_order' ? 'pull' : op.kind });
          outcome = r.outcome;
        });
        return;
      }
    }
  }

  /** The cancel reason ECMS asked Odoo for (its latest cancel_order op), or null (then a cancel in Odoo is `odoo`'s). */
  private async requestedOrderReason(tx: PlatformConn, orderId: number): Promise<SaasOrderCancelReason | null> {
    const r = await tx.execute(sql`select params->>'reason' as reason from billing_ops where order_id = ${orderId} and kind = 'cancel_order' order by id desc limit 1`);
    const reason = (r.rows[0] as { reason: string | null } | undefined)?.reason;
    return reason === undefined ? null : isOrderReason(reason) ? reason : 'admin';
  }

  private async pullOrderAfter(tx: PlatformConn, op: OpRow, delaySec = 0): Promise<void> {
    if (!op.orderId) return;
    await enqueueOrderPull(tx, { environment: op.environment, ref: op.subjectRef, orderId: op.orderId, tenantId: op.tenantId, delaySec });
  }

  /** The error answers of the order ops (see the file comment). */
  private async onOrderError(op: OpRow, token: string, error: string, dryRun: boolean, outcome: Extract<OdooOutcome, { kind: 'error' }> | null): Promise<void> {
    const action = cartAction(error);
    const pull = (tx: PlatformConn) => this.pullOrderAfter(tx, op);
    switch (op.kind) {
      case 'create_order':
        if (error === 'customer_not_found' || error === 'product_not_found') {
          // v1.4: Odoo names the first unknown product of the lines (data.product_code); each one of them is re-upserted
          const unknown = typeof outcome?.data['product_code'] === 'string' ? String(outcome.data['product_code']) : null;
          await this.retryLater(op, token, DEFER_SEC, error, {
            countAttempt: true,
            extra: async (tx) => {
              if (error === 'customer_not_found') return requeueLatest(tx, op, 'upsert_customer');
              for (const code of unknown && productCodesOf(op.params).includes(unknown) ? [unknown] : productCodesOf(op.params)) await requeueLatest(tx, op, 'upsert_product', code);
            },
          });
          return;
        }
        if (error === 'order_open') {
          // Odoo keeps one open order per customer: learn the other one (and close it in Odoo when ECMS voided it), then retry
          const other = typeof outcome?.data['ecms_order_ref'] === 'string' ? String(outcome.data['ecms_order_ref']) : null;
          await this.retryLater(op, token, backoffSec(op.attempts), error, {
            countAttempt: true,
            extra: async (tx) => {
              const ours = other ? await orderByRef(tx, other) : null;
              if (!ours) {
                await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `order_open_unknown:${op.subjectRef}`, details: { other: !!other } }, tx);
                return;
              }
              await enqueueOrderPull(tx, { environment: ours.environment, ref: ours.ref, orderId: ours.id, tenantId: ours.tenantId });
              if (ours.state === 'cancelled' || ours.state === 'expired') {
                const key = cancelOrderOpKey(ours.environment, ours.ref);
                await ensureOp(tx, {
                  kind: 'cancel_order', environment: ours.environment, subjectRef: ours.ref, opKey: key, tenantId: ours.tenantId, orderId: ours.id,
                  params: { idempotency_key: key, ecms_order_ref: ours.ref, reason: ours.cancelReason ?? 'admin' },
                });
              }
            },
          });
          return;
        }
        if (action === 'retry' || action === 'pull') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        // order_ref_conflict, invoice_ref_conflict, invalid_return_url, invalid_field, idempotency_key_conflict…: refused for good
        await this.finish(op, token, 'failed', { error }, async (tx) => {
          const o = await lockOrder(tx, op.orderId!);
          if (o) await markOrderFailed(tx, o, error);
        });
        return;
      case 'pull_order':
        if (error === 'order_not_found') {
          await this.finish(op, token, 'done', { result: { missing: true, dry_run: dryRun } }, async (tx) => {
            const o = await lockOrder(tx, op.orderId!);
            if (!o) return;
            await recordEvent(tx, { source: 'poll', type: 'pull', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: dryRun ? 'dry_run' : 'missing_in_odoo' });
            if (!dryRun && (o.state === 'awaiting_payment' || o.state === 'pending' || o.state === 'paid')) {
              await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `missing_in_odoo:${o.number}`, details: { ecmsState: o.state, order: true } }, tx);
            }
          });
          return;
        }
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        await this.finish(op, token, 'failed', { error });
        return;
      case 'cancel_order':
        if (action === 'retry' || error === 'request_in_progress') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true, extra: pull });
        await this.finish(op, token, 'failed', { error }, pull);
        return;
      case 'reset_payment':
        // the owner's «البدء من جديد»: a refusal is answered (they may try again: a new key); the pull tells the truth
        if (error === 'request_in_progress') return this.retryLater(op, token, DEFER_SEC, error, { countAttempt: true });
        await this.finish(op, token, error === 'order_paid' || error === 'order_closed' ? 'done' : 'failed', { error, result: { error } }, pull);
        return;
    }
  }

  private async onError(op: OpRow, token: string, error: string, dryRun: boolean, outcome: Extract<OdooOutcome, { kind: 'error' }> | null = null): Promise<void> {
    const action = isOrderKind(op.kind) ? cartAction(error) : odooErrorAction(error);
    const noAddon = error === 'unknown_call_name' || error === 'not_implemented';
    if (action === 'pause' || (noAddon && op.kind !== 'send_notification')) {
      await this.pause(noAddon ? 'billing_addon' : error, { op: op.kind }, { writesOnly: op.kind !== 'pull_invoice' && op.kind !== 'pull_order' && WRITE_PAUSES.has(error) });
      // counted: the probe lifts a pause only while the ping is healthy, so an op that pauses billing again after every
      // probe (its own data: a total Odoo computes differently…) ends `dead` after maxAttempts cycles instead of forever
      await this.retryLater(op, token, 60, error, { countAttempt: true });
      return;
    }
    if (isOrderKind(op.kind)) return this.onOrderError(op, token, error, dryRun, outcome);
    const pull = (tx: PlatformConn) => this.pullAfter(tx, op);
    switch (op.kind) {
      case 'create_invoice':
        if (action === 'retry') {
          await this.retryLater(op, token, error === 'customer_not_found' || error === 'product_not_found' ? DEFER_SEC : backoffSec(op.attempts), error, {
            countAttempt: true,
            extra: async (tx) => {
              if (error === 'customer_not_found') await requeueLatest(tx, op, 'upsert_customer');
              if (error === 'product_not_found') await requeueLatest(tx, op, 'upsert_product');
            },
          });
          return;
        }
        // invoice_ref_conflict, invalid_return_url, invalid_field, idempotency_key_conflict…: refused for good
        await this.finish(op, token, 'failed', { error }, async (tx) => {
          const inv = await lockInvoice(tx, op.invoiceId!);
          if (inv) await markFailed(tx, inv, error);
        });
        return;
      case 'pull_invoice':
        if (error === 'invoice_not_found') {
          await this.finish(op, token, 'done', { result: { missing: true, dry_run: dryRun } }, async (tx) => {
            const inv = await lockInvoice(tx, op.invoiceId!);
            if (!inv) return;
            await recordEvent(tx, { source: 'poll', type: 'pull', environment: inv.environment, invoiceRef: inv.ref, outcome: dryRun ? 'dry_run' : 'missing_in_odoo' });
            if (!dryRun && (inv.state === 'open' || inv.state === 'paid')) {
              await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `missing_in_odoo:${inv.number}`, details: { ecmsState: inv.state } }, tx);
            }
          });
          return;
        }
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        await this.finish(op, token, 'failed', { error });
        return;
      case 'cancel_pending_reference':
        if (error === 'no_pending_reference' || error === 'invoice_paid') {
          await this.finish(op, token, 'done', { result: { error } }, async (tx) => {
            if (error === 'no_pending_reference') await tx.execute(sql`update billing_invoices set pending_reference = null, updated_at = now() where id = ${op.invoiceId}`);
            await pull(tx);
          });
          return;
        }
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true, extra: pull });
        await this.finish(op, token, 'failed', { error }, pull);
        return;
      case 'cancel_invoice':
      case 'credit_invoice':
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        // invoice_paid / payment_pending / invoice_not_posted / invoice_not_found / invalid_amount: not done; the pull tells the truth
        await this.finish(op, token, 'failed', { error }, async (tx) => {
          await pull(tx);
          if (op.kind === 'cancel_invoice' && error === 'invoice_paid') await voidRefusedAlert(tx, op);
        });
        return;
      case 'upsert_customer':
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        await this.finish(op, token, 'failed', { error }, async (tx) => {
          await tx.execute(sql`update billing_customers set sync_error = ${error}, updated_at = now() where tenant_id = ${op.tenantId} and environment = ${op.environment}`);
        });
        return;
      case 'upsert_product':
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        await this.finish(op, token, 'failed', { error });
        await raiseOpsAlert({ kind: 'billing_op_dead', severity: 'critical', subject: `upsert_product:${op.subjectRef}`, details: { error } });
        return;
      case 'send_notification':
        if (action === 'retry') return this.retryLater(op, token, backoffSec(op.attempts), error, { countAttempt: true });
        await this.finish(op, token, 'failed', { error });
        if (action === 'unavailable') {
          await raiseOpsAlert({ kind: 'billing_op_dead', severity: 'warning', subject: `send_notification:${String(op.params['template_code'] ?? '')}`, details: { error } });
        }
        return;
    }
  }

  /** The cancel reason ECMS asked Odoo for (its latest cancel_invoice op), or null (then a cancel in Odoo is `odoo`'s). */
  private async requestedReason(tx: PlatformConn, invoiceId: number): Promise<SaasInvoiceCancelReason | null> {
    const r = await tx.execute(sql`select params->>'reason' as reason, kind from billing_ops
      where invoice_id = ${invoiceId} and kind in ('cancel_invoice', 'credit_invoice') order by id desc limit 1`);
    const row = r.rows[0] as { reason: string | null; kind: string } | undefined;
    if (!row) return null;
    return isReason(row.reason) ? row.reason : 'admin';
  }

  private async pullAfter(tx: PlatformConn, op: OpRow): Promise<void> {
    if (!op.invoiceId) return;
    await enqueuePull(tx, { environment: op.environment, ref: op.subjectRef, invoiceId: op.invoiceId, tenantId: op.tenantId });
  }

  /* ------------------------------------------------------------------ settling */

  /**
   * End the op (`done` / `failed`), with `extra` (apply.ts…) in the SAME transaction, only while we still hold its lease.
   * `result` may be a function evaluated after `extra` ran.
   */
  private async finish(
    op: OpRow, token: string, state: 'done' | 'failed' | 'dead',
    o: { result?: Record<string, unknown> | (() => Record<string, unknown>); error?: string | null },
    extra?: (tx: PlatformConn) => Promise<void>,
  ): Promise<boolean> {
    const held = await runInPlatformTx(async (tx) => {
      const r = await tx.execute(sql`select id from billing_ops where id = ${op.id} and lock_token = ${token}::uuid and state = 'in_flight' for update`);
      if (!r.rows.length) return false;
      if (extra) await extra(tx);
      const result = typeof o.result === 'function' ? o.result() : (o.result ?? null);
      await tx.execute(sql`
        update billing_ops set state = ${state}, result = ${result ? JSON.stringify(result) : null}::jsonb, last_error = ${o.error ?? null},
          lease_until = null, lock_token = null, updated_at = now()
         where id = ${op.id}`);
      return true;
    }, platformDb());
    if (!held) this.log.warn(`billing op ${op.id}: lease lost before the answer was applied (the next holder resends the same key)`);
    else if (state !== 'done') this.log.warn({ msg: 'billing op ended', op: op.id, kind: op.kind, state, error: o.error ?? null });
    if (held && state === 'dead') await this.deadAlert(op, o.error ?? null);
    return held;
  }

  /**
   * Try again after `delaySec`: a write keeps its key (in doubt after a transport failure); a pull ends `done` and a
   * new coalesced pull is queued (pending pulls are unique per invoice). A counted attempt past maxAttempts → `dead`.
   */
  private async retryLater(
    op: OpRow, token: string, delaySec: number, error: string | null,
    o: { inDoubt?: boolean; countAttempt: boolean; extra?: (tx: PlatformConn) => Promise<void> },
  ): Promise<void> {
    if (o.countAttempt && op.attempts >= SAAS_BILLING_LIMITS.maxAttempts) {
      await this.finish(op, token, 'dead', { error: error ?? 'max_attempts' }, o.extra);
      return;
    }
    const attempts = o.countAttempt ? op.attempts : Math.max(0, op.attempts - 1);
    const held = await runInPlatformTx(async (tx) => {
      const r = await tx.execute(sql`select id from billing_ops where id = ${op.id} and lock_token = ${token}::uuid and state = 'in_flight' for update`);
      if (!r.rows.length) return false;
      if (o.extra) await o.extra(tx);
      if (op.kind === 'pull_invoice' || op.kind === 'pull_order') {
        await tx.execute(sql`update billing_ops set state = 'done', last_error = ${error}, result = ${JSON.stringify({ retried: true })}::jsonb,
          lease_until = null, lock_token = null, updated_at = now() where id = ${op.id}`);
        if (op.kind === 'pull_order' && op.orderId) await enqueueOrderPull(tx, { environment: op.environment, ref: op.subjectRef, orderId: op.orderId, tenantId: op.tenantId, delaySec, attempts });
        else await enqueuePull(tx, { environment: op.environment, ref: op.subjectRef, invoiceId: op.invoiceId, tenantId: op.tenantId, delaySec, attempts });
        return true;
      }
      // once in doubt, a write stays in doubt until Odoo answers (the same key is resent either way)
      const state = o.inDoubt || op.lastError?.startsWith('transport:') ? 'in_doubt' : 'pending';
      await tx.execute(sql`
        update billing_ops set state = ${state}, attempts = ${attempts}, next_attempt_at = now() + make_interval(secs => ${delaySec}),
          last_error = coalesce(${error}, last_error), lease_until = null, lock_token = null, updated_at = now()
         where id = ${op.id}`);
      return true;
    }, platformDb());
    if (!held) this.log.warn(`billing op ${op.id}: lease lost before the retry was recorded`);
  }

  private async deadAlert(op: OpRow, error: string | null): Promise<void> {
    const money = op.kind === 'create_invoice' || op.kind === 'cancel_invoice' || op.kind === 'credit_invoice' || op.kind === 'pull_invoice' || isOrderKind(op.kind);
    await raiseOpsAlert({
      kind: 'billing_op_dead', severity: money ? 'critical' : 'warning', subject: `${op.kind}:${op.subjectRef}`,
      details: { opId: op.id, attempts: op.attempts, error, environment: op.environment },
    });
  }
}

/**
 * A void (the lock's, the owner's, an admin's) Odoo refused because money was received on a still-open invoice (a
 * partial payment): ECMS keeps it open and the hourly void sweep tries again — a human decides (refund it or collect the
 * rest), so say so. A fully paid one is not reported here: its pull applies the payment.
 */
async function voidRefusedAlert(tx: PlatformConn, op: OpRow): Promise<void> {
  if (!op.invoiceId) return;
  const r = await tx.execute(sql`select i.number, i.state, coalesce((select sum(p.amount) from billing_payments p where p.invoice_id = i.id), 0)::float8 as received
    from billing_invoices i where i.id = ${op.invoiceId}`);
  const row = r.rows[0] as { number: string; state: string; received: number } | undefined;
  if (!row || row.state !== 'open' || !(Number(row.received) > 0)) return;
  await raiseOpsAlert({
    kind: 'billing_refund_manual', severity: 'critical', subject: row.number,
    details: { why: 'void_refused_money_received', reason: isReason(op.params['reason']) ? op.params['reason'] : null, received: Number(row.received) },
  }, tx);
}

/**
 * create_invoice was told the customer / product is unknown in Odoo: the latest upsert of it must run (again).
 * failed / dead → re-queued under its key; done → Odoo no longer has it (an archived product, a restored database) and a
 * resend of the same key would only be replayed, so a RECOVERY op is queued with the same data under the key part
 * `<hash>r<n>`; pending / in flight → it is on its way.
 */
/** The product codes a create_order / create_invoice names: v1.4 its lines' (in order, distinct), else its `product_code`. */
export function productCodesOf(params: Record<string, unknown>): string[] {
  const lines = params['lines'];
  if (Array.isArray(lines)) return [...new Set(lines.map((l) => String((l as { product_code?: unknown }).product_code ?? '')).filter(Boolean))];
  return params['product_code'] ? [String(params['product_code'])] : [];
}

async function requeueLatest(tx: PlatformConn, op: OpRow, kind: 'upsert_customer' | 'upsert_product', productCode?: string): Promise<void> {
  const subject = kind === 'upsert_customer' ? sql`tenant_id = ${op.tenantId}` : sql`subject_ref = ${productCode ?? String(op.params['product_code'] ?? '')}`;
  const r = await tx.execute(sql`select * from billing_ops where kind = ${kind} and environment = ${op.environment} and ${subject} order by id desc limit 1 for update`);
  const latest = r.rows[0] ? rowOf(r.rows[0]) : null;
  if (latest && (latest.state === 'failed' || latest.state === 'dead')) {
    if (kind === 'upsert_customer') {
      // rebuilt from the customer's CURRENT row (its params may be scrubbed after 30 days, R1-F8): the same key when the
      // data is the same, else the current data's op
      const c = await customerOf(tx, op.tenantId!, op.environment);
      if (c?.syncHash) {
        await queueCustomerSync(tx, { ...c, syncedAt: null });
        return;
      }
    }
    await tx.execute(sql`update billing_ops set state = 'pending', attempts = 0, next_attempt_at = now(), lease_until = null, lock_token = null, updated_at = now()
      where id = ${latest.id}`);
    return;
  }
  if (latest && latest.state !== 'done') return;
  // the data: the customer's CURRENT row (a finished upsert's params are scrubbed after 30 days), the product's op
  let params: Record<string, unknown>;
  let base: string;
  let subjectRef: string;
  if (kind === 'upsert_customer') {
    const c = await customerOf(tx, op.tenantId!, op.environment);
    if (!c?.syncHash) return;
    base = customerOpKey(op.environment, c.tenantId, c.syncHash);
    params = { ...customerWire(c) };
    subjectRef = String(c.tenantId);
  } else {
    if (!latest) return;
    base = latest.opKey.replace(/r\d+$/, '');
    params = { ...latest.params };
    subjectRef = latest.subjectRef;
  }
  const n = await tx.execute(sql`select count(*)::int as n from billing_ops where op_key like ${`${base}r%`}`);
  const key = `${base}r${Number((n.rows[0] as { n: number }).n) + 1}`;
  if (key.length > 128) return;
  await tx.execute(sql`
    insert into billing_ops (kind, environment, subject_ref, op_key, tenant_id, params)
    values (${kind}, ${op.environment}, ${subjectRef}, ${key}, ${kind === 'upsert_customer' ? op.tenantId : null}, ${JSON.stringify({ ...params, idempotency_key: key })}::jsonb)
    on conflict (op_key) do nothing`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
