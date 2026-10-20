/**
 * Rows → the billing DTOs of @ecms/shared saas-billing.ts. The center owner sees the PDF link (secret-bearing, theirs);
 * nobody ever gets the pay link from a DTO (only «الدفع الآن» answers it), and the console never gets either link
 * (`odooUrl` is the back-office move, which needs an Odoo login).
 */
import type {
  OdooEnvironment, SaasBillingEventDto, SaasBillingOpDto, SaasInvoiceAdminDto, SaasInvoiceDto, SaasPaymentDto, SaasPendingReference,
} from '@ecms/shared';
import { env } from '../../config/env.js';
import type { saasPayments } from '../../db/platform.schema.js';
import type { InvoiceRow } from './apply.js';
import type { OpRow } from './ops.js';

/** A pending reference still blocking a new payment (not expired). */
export function activePending(inv: Pick<InvoiceRow, 'pendingReference'>, now: number = Date.now()): SaasPendingReference | null {
  const p = inv.pendingReference;
  if (!p) return null;
  if (p.expires_at && Date.parse(p.expires_at) <= now) return null;
  return { method: p.method, reference: p.reference, expiresAt: p.expires_at };
}

/** «الدفع الآن» may be offered: open, the amount checked, a link, no pending payment, billing usable. */
export function invoicePayable(inv: InvoiceRow, billingUsable: boolean): boolean {
  return billingUsable && inv.state === 'open' && inv.reconcileStatus !== 'mismatch' && !!inv.payUrl && !activePending(inv);
}

export function invoiceDto(inv: InvoiceRow, billingUsable: boolean): SaasInvoiceDto {
  return {
    ref: inv.ref, number: inv.number, odooName: inv.odooName ?? null, kind: inv.kind, state: inv.state, period: inv.period, periodStart: inv.periodStart,
    periodEnd: inv.periodEnd, amountGross: inv.expectedGross, amountTotal: inv.amountTotal ?? null, amountResidual: inv.amountResidual ?? null, currency: 'EGP',
    invoiceDate: inv.invoiceDate, dueDate: inv.dueDate, paidAt: inv.paidAt?.toISOString() ?? null, pendingReference: activePending(inv),
    cancelReason: inv.cancelReason ?? null, payable: invoicePayable(inv, billingUsable), pdfUrl: inv.state === 'pending' || inv.state === 'failed' ? null : (inv.pdfUrl ?? null),
    createdAt: inv.createdAt.toISOString(),
  };
}

/** «فتح في mediafish»: the move in Odoo's back office (an Odoo login is needed; no token). */
export function odooMoveUrl(moveId: number | null): string | null {
  const api = env().ODOO_API_URL;
  if (!moveId || !api) return null;
  try {
    return `${new URL(api).origin}/odoo/account.move/${moveId}`;
  } catch {
    return null;
  }
}

/** `order`: cart payments (B4) — the order a mirror invoice was written for (null = an invoice-mode invoice). */
export function invoiceAdminDto(inv: InvoiceRow, tenant: { slug: string; name: string }, order: { id: number; number: string } | null = null): SaasInvoiceAdminDto {
  const { pdfUrl: _pdf, payable: _payable, ...base } = invoiceDto(inv, false);
  return {
    ...base, id: inv.id, tenantId: inv.tenantId, tenantSlug: tenant.slug, tenantName: tenant.name, subscriptionId: inv.subscriptionId,
    environment: inv.environment as OdooEnvironment, odooMoveId: inv.odooMoveId ?? null, odooState: inv.odooState ?? null, odooPaymentState: inv.odooPaymentState ?? null,
    amountUntaxed: inv.amountUntaxed ?? null, amountTax: inv.amountTax ?? null, overpaidAmount: inv.overpaidAmount ?? null, offeredAt: inv.offeredAt?.toISOString() ?? null,
    lastPulledAt: inv.lastPulledAt?.toISOString() ?? null, reconcileStatus: inv.reconcileStatus ?? null, odooUrl: odooMoveUrl(inv.odooMoveId ?? null),
    createdBy: inv.createdBy, orderId: order?.id ?? null, orderNumber: order?.number ?? null,
  };
}

export function paymentDto(p: typeof saasPayments.$inferSelect): SaasPaymentDto {
  return {
    id: p.id, invoiceId: p.invoiceId, odooPaymentRef: p.odooPaymentRef, amount: p.amount, currency: 'EGP', method: p.method, providerReference: p.providerReference ?? null,
    paymentDate: p.paymentDate, createdAt: p.createdAt.toISOString(),
  };
}

export interface EventRowLike {
  id: number;
  source: SaasBillingEventDto['source'];
  type: string;
  eventId: string | null;
  receivedAt: Date;
  processedAt: Date | null;
  signatureOk: boolean | null;
  outcome: string | null;
}

export const eventDto = (e: EventRowLike): SaasBillingEventDto => ({
  id: e.id, source: e.source, type: e.type, eventId: e.eventId, receivedAt: e.receivedAt.toISOString(), processedAt: e.processedAt?.toISOString() ?? null,
  signatureOk: e.signatureOk, outcome: e.outcome,
});

export const opDto = (o: OpRow): SaasBillingOpDto => ({
  id: o.id, kind: o.kind, state: o.state, opKey: o.opKey, attempts: o.attempts, nextAttemptAt: o.nextAttemptAt?.toISOString() ?? null,
  lastError: o.lastError, createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
});
