/**
 * Odoo's doorbells (docs/ODOO-ECMS-API.md v1.1 §11, §10.6): a callback, a `list_events` event or the owner landing on
 * the return page says "something happened to this invoice" — never what. Each one is recorded once in
 * `billing_events` (deduped on Odoo's `event_id`: at-least-once delivery, and the poll serves the same ids) and queues
 * ONE coalesced `pull_invoice`; the state changes only when the worker applies the pulled get_invoice (apply.ts).
 * Cart payments (v1.2 §21): an order ref — or an invoice ref that is an order's PRE-CHOSEN invoice ref (the invoice
 * Odoo created at payment fires `invoice.paid` under it) — queues ONE coalesced `pull_order` instead (order-apply.ts);
 * `billing_events.order_ref` records it.
 *
 * The receiver (POST /api/public/billing/odoo-events, any host, raw body), in order:
 *   no callback secret stored → 503 billing_unavailable (Odoo retries; the poll covers the gap);
 *   the headers, the ±300 s window and the constant-time HMAC (callback.ts) → else 401 invalid_signature — nothing is
 *     recorded under the claimed event id (a forged request must not be able to burn a real one), an in-memory count
 *     raises `billing_callback_forged` (warning, then critical from the 5th within an hour);
 *   the body parses as OdooCallbackBody with the header's event id → else 400 invalid_body;
 *   another environment than ODOO_ENV → recorded `env_mismatch`, 204 (Odoo must not retry it), nothing pulled;
 *   a duplicate event id → 204; else billing_events + the pull → 204, and the worker is woken after the commit.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OdooEnvironment, SaasBillingEventSource } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { billingError } from './errors.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { saasError } from '../common/messages.js';
import { loadOdooCallbackSecret } from '../odoo/credentials.js';
import { invoiceByRef, recordEvent } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import { parseOdooCallbackBody, verifyOdooCallback, type CallbackHeaders } from './callback.js';
import { currentBillingEnv } from './deployment.js';
import { enqueueOrderPull, enqueuePull } from './ops.js';
import { orderByInvoiceRef, orderByRef } from './orders/order-rows.js';

export type DoorbellOutcome = 'queued' | 'duplicate' | 'env_mismatch' | 'unknown_invoice' | 'unknown_order';

export interface Doorbell {
  source: SaasBillingEventSource;
  /** Odoo's event id (callback / poll); null for the return page and console actions */
  eventId: string | null;
  type: string;
  environment: OdooEnvironment;
  /** null only for an order doorbell without its invoice ref */
  invoiceRef: string | null;
  /** v1.2: an order event's order ref */
  orderRef?: string | null;
  occurredAt?: Date | null;
  signatureOk?: boolean | null;
}

/** Record a doorbell and queue one coalesced pull of its invoice — or of its order (inside the caller's transaction). */
export async function ringDoorbell(tx: PlatformConn, d: Doorbell): Promise<DoorbellOutcome> {
  const env = currentBillingEnv();
  const base = {
    source: d.source, eventId: d.eventId, type: d.type, environment: d.environment, invoiceRef: d.invoiceRef, occurredAt: d.occurredAt ?? null,
    signatureOk: d.signatureOk ?? null, orderRef: d.orderRef ?? null,
  };
  if (d.environment !== env) {
    await recordEvent(tx, { ...base, outcome: 'env_mismatch' });
    return 'env_mismatch';
  }
  // an order's doorbell: its order ref, or the invoice ref ECMS chose for it (an invoice event of a cart payment)
  const order = (d.orderRef ? await orderByRef(tx, d.orderRef) : null) ?? (d.invoiceRef ? await orderByInvoiceRef(tx, d.invoiceRef) : null);
  if (order || (d.orderRef && !d.invoiceRef)) {
    const known = !!order && order.environment === env;
    const fresh = await recordEvent(tx, { ...base, orderRef: order?.ref ?? d.orderRef ?? null, outcome: known ? 'queued' : 'unknown_order' });
    if (!fresh) {
      if (!known || !d.eventId) return 'duplicate';
      const late = await tx.execute(sql`update billing_events set outcome = 'queued', processed_at = now()
        where event_id = ${d.eventId} and outcome = 'env_mismatch' and environment = ${env} returning id`);
      if (!late.rowCount) return 'duplicate';
    }
    if (!known) return 'unknown_order';
    await enqueueOrderPull(tx, { environment: env, ref: order.ref, orderId: order.id, tenantId: order.tenantId, source: d.source });
    return 'queued';
  }
  if (!d.invoiceRef) return 'unknown_invoice';
  const inv = await invoiceByRef(tx, d.invoiceRef);
  const known = !!inv && inv.environment === env;
  const fresh = await recordEvent(tx, { ...base, outcome: known ? 'queued' : 'unknown_invoice' });
  if (!fresh) {
    // an event first rung while ECMS ran the OTHER environment was recorded `env_mismatch` and never pulled: back in its
    // environment (list_events serves it again) it counts now — once (the outcome changes), never a burnt event id
    if (!known || !d.eventId) return 'duplicate';
    const late = await tx.execute(sql`update billing_events set outcome = 'queued', processed_at = now()
      where event_id = ${d.eventId} and outcome = 'env_mismatch' and environment = ${env} returning id`);
    if (!late.rowCount) return 'duplicate';
  }
  if (!known) return 'unknown_invoice';
  await enqueuePull(tx, { environment: env, ref: inv.ref, invoiceId: inv.id, tenantId: inv.tenantId, source: d.source });
  return 'queued';
}

const FORGED_WINDOW_MS = 3600_000;
const FORGED_CRITICAL = 5;
/** forged doorbells remembered for the hourly count (a flood saturates it) */
const FORGED_KEEP = 200;

const forged = () => billingError('invalid_signature');
const badBody = () => billingError('invalid_body');

@Injectable()
export class DoorbellService {
  private readonly log = new Logger('BillingDoorbell');
  private readonly forgedAt: number[] = [];
  private forgedTotal = 0;

  constructor(private readonly worker: BillingWorker) {}

  /** The receiver's body (see the file comment). Throws the HTTP error to answer; resolves for a 204. */
  async receive(headers: CallbackHeaders, rawBody: Buffer | undefined): Promise<DoorbellOutcome> {
    const secret = await loadOdooCallbackSecret(platformDb());
    if (!secret) throw saasError('billing_unavailable');
    if (!rawBody?.length) throw badBody();
    const check = verifyOdooCallback(headers, rawBody, secret);
    if (!check.ok) {
      await this.onForged(check.reason);
      throw forged();
    }
    const body = parseOdooCallbackBody(rawBody);
    if (!body || body.eventId !== check.eventId) throw badBody();
    const outcome = await runInPlatformTx(async (tx) => {
      const o = await ringDoorbell(tx, {
        source: 'callback', eventId: body.eventId, type: body.type, environment: body.environment, invoiceRef: body.invoiceRef, orderRef: body.orderRef,
        occurredAt: body.occurredAt, signatureOk: true,
      });
      await tx.execute(sql`update billing_cursor set last_callback_at = now(), updated_at = now() where id = 1`);
      if (o === 'queued') afterCommit(() => this.worker.wake());
      return o;
    }, platformDb());
    this.log.log({ msg: 'odoo doorbell', type: body.type, outcome });
    return outcome;
  }

  private async onForged(reason: string): Promise<void> {
    const now = Date.now();
    while (this.forgedAt.length && now - this.forgedAt[0]! > FORGED_WINDOW_MS) this.forgedAt.shift();
    this.forgedAt.push(now);
    // a flood never grows the window without bound (memory) nor writes an alert per request (the database): the count
    // saturates at FORGED_KEEP, the log and the alert are bumped for the first FORGED_KEEP of an hour, then every 100th
    if (this.forgedAt.length > FORGED_KEEP) this.forgedAt.shift();
    this.forgedTotal++;
    const n = this.forgedAt.length;
    if (n >= FORGED_KEEP && this.forgedTotal % 100 !== 0) return;
    this.log.warn({ msg: 'odoo doorbell refused', reason, lastHour: n });
    await raiseOpsAlert({
      kind: 'billing_callback_forged', severity: n >= FORGED_CRITICAL ? 'critical' : 'warning', subject: 'invalid_signature',
      details: { reason, lastHour: n },
    });
  }
}
