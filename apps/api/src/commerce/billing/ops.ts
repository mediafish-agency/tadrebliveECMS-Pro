/**
 * `billing_ops`, the outbox / intent store (docs/SAAS-DESIGN.md §3.6; the modules/lms/lms-worker.ts pattern): every
 * Odoo call of billing is a row written in the transaction that decided it — its key and the exact data to send —
 * BEFORE anything is sent; the worker (billing-worker.ts) sends it after the commit. Helpers here only write rows;
 * they never call Odoo.
 *  - ensureOp()     a write op, unique by its key: an existing key is kept as is (same intent → same key → Odoo replays);
 *  - enqueuePull()  a `pull_invoice` (get_invoice), coalesced: at most ONE pending pull per (environment, invoice ref)
 *                   (billing_ops_pull_pending_uq) — a new doorbell only brings it forward;
 *  - requeueOp()    a failed / dead op back to pending with the SAME key and params (an error envelope leaves no write in
 *                   Odoo, so the same key runs again; Odoo answers 409 for other params under one key);
 *  - enqueueOrderPull()  cart payments: a `pull_order` (get_order), coalesced like enqueuePull (one pending pull per
 *                   environment and order ref, billing_ops_pull_order_pending_uq).
 */
import type { OdooEnvironment, SaasBillingEventSource, SaasBillingOpKind } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { saasBillingOps } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { pullOpKey } from './keys.js';
import { pullOrderOpKey } from './orders/order-keys.js';

export type OpRow = typeof saasBillingOps.$inferSelect;

export interface NewOp {
  kind: Exclude<SaasBillingOpKind, 'pull_invoice' | 'pull_order'>;
  environment: OdooEnvironment;
  subjectRef: string;
  opKey: string;
  tenantId?: number | null;
  invoiceId?: number | null;
  /** cart payments: the order of create_order / cancel_order / reset_payment */
  orderId?: number | null;
  /** the exact `data` sent to Odoo (with `idempotency_key` = opKey) — never card data or a phone of a payment */
  params: Record<string, unknown>;
}

/** Insert a write op unless its key exists; the row either way. */
export async function ensureOp(tx: PlatformConn, op: NewOp): Promise<{ row: OpRow; created: boolean }> {
  const [row] = await tx.insert(saasBillingOps).values({
    kind: op.kind, environment: op.environment, subjectRef: op.subjectRef, opKey: op.opKey, tenantId: op.tenantId ?? null, invoiceId: op.invoiceId ?? null,
    orderId: op.orderId ?? null, params: op.params,
  }).onConflictDoNothing({ target: saasBillingOps.opKey }).returning();
  if (row) return { row, created: true };
  const r = await tx.execute(sql`select * from billing_ops where op_key = ${op.opKey}`);
  return { row: rowOf(r.rows[0]), created: false };
}

export interface PullInput {
  environment: OdooEnvironment;
  ref: string;
  invoiceId: number | null;
  tenantId: number | null;
  /** start no sooner than this (seconds from now; default 0 = due now) */
  delaySec?: number;
  /** attempts carried over from a failed pull (the dead threshold counts across the chain) */
  attempts?: number;
  /** who rang (recorded on the applied event; an ECMS note, never sent: `_source`) */
  source?: SaasBillingEventSource;
}

/** Enqueue a pull of one invoice, coalesced with a pending one (which is brought forward when this one is sooner). */
export async function enqueuePull(tx: PlatformConn, p: PullInput): Promise<void> {
  const delay = Math.max(0, Math.round(p.delaySec ?? 0));
  await tx.execute(sql`
    insert into billing_ops (kind, environment, subject_ref, op_key, tenant_id, invoice_id, params, state, attempts, next_attempt_at)
    values ('pull_invoice', ${p.environment}, ${p.ref}, ${pullOpKey(p.environment, p.ref)}, ${p.tenantId}, ${p.invoiceId},
      ${JSON.stringify({ ecms_invoice_ref: p.ref, ...(p.source ? { _source: p.source } : {}) })}::jsonb, 'pending', ${p.attempts ?? 0}, now() + make_interval(secs => ${delay}))
    on conflict (environment, subject_ref) where kind = 'pull_invoice' and state = 'pending'
    do update set next_attempt_at = least(billing_ops.next_attempt_at, excluded.next_attempt_at),
      attempts = greatest(billing_ops.attempts, excluded.attempts), updated_at = now()`);
}

export interface OrderPullInput {
  environment: OdooEnvironment;
  ref: string;
  orderId: number;
  tenantId: number | null;
  delaySec?: number;
  attempts?: number;
  source?: SaasBillingEventSource;
}

/** Enqueue a pull of one order (get_order), coalesced with a pending one (brought forward when this one is sooner). */
export async function enqueueOrderPull(tx: PlatformConn, p: OrderPullInput): Promise<void> {
  const delay = Math.max(0, Math.round(p.delaySec ?? 0));
  await tx.execute(sql`
    insert into billing_ops (kind, environment, subject_ref, op_key, tenant_id, order_id, params, state, attempts, next_attempt_at)
    values ('pull_order', ${p.environment}, ${p.ref}, ${pullOrderOpKey(p.environment, p.ref)}, ${p.tenantId}, ${p.orderId},
      ${JSON.stringify({ ecms_order_ref: p.ref, ...(p.source ? { _source: p.source } : {}) })}::jsonb, 'pending', ${p.attempts ?? 0}, now() + make_interval(secs => ${delay}))
    on conflict (environment, subject_ref) where kind = 'pull_order' and state = 'pending'
    do update set next_attempt_at = least(billing_ops.next_attempt_at, excluded.next_attempt_at),
      attempts = greatest(billing_ops.attempts, excluded.attempts), updated_at = now()`);
}

/** A failed / dead op back to pending (same key, same params); false when it is not failed / dead. */
export async function requeueOp(tx: PlatformConn, id: number): Promise<boolean> {
  const r = await tx.execute(sql`
    update billing_ops set state = 'pending', attempts = 0, next_attempt_at = now(), lease_until = null, lock_token = null, updated_at = now()
     where id = ${id} and state in ('failed', 'dead') and kind not in ('pull_invoice', 'pull_order')`);
  return (r.rowCount ?? 0) > 0;
}

/** A row of a raw `select * from billing_ops` as the drizzle row type. */
export function rowOf(raw: unknown): OpRow {
  const r = raw as Record<string, unknown>;
  const d = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));
  return {
    id: Number(r['id']), kind: r['kind'] as OpRow['kind'], environment: r['environment'] as OdooEnvironment, subjectRef: String(r['subject_ref']),
    opKey: String(r['op_key']), tenantId: r['tenant_id'] == null ? null : Number(r['tenant_id']), invoiceId: r['invoice_id'] == null ? null : Number(r['invoice_id']),
    orderId: r['order_id'] == null ? null : Number(r['order_id']),
    params: (r['params'] ?? {}) as Record<string, unknown>, state: r['state'] as OpRow['state'], attempts: Number(r['attempts']),
    nextAttemptAt: d(r['next_attempt_at'])!, leaseUntil: d(r['lease_until']), lockToken: (r['lock_token'] as string | null) ?? null,
    lastError: (r['last_error'] as string | null) ?? null, result: (r['result'] as Record<string, unknown> | null) ?? null,
    createdAt: d(r['created_at'])!, updatedAt: d(r['updated_at'])!,
  };
}
