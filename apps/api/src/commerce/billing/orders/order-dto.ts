/**
 * Order rows → the cart DTOs of @ecms/shared saas-orders.ts. Never card data, a phone, a display or a link with a token
 * other than the mirror invoice's PDF (the owner's, like the invoice DTO).
 */
import type { SaasOrderAttemptDto, SaasOrderDto } from '@ecms/shared';
import { invoiceDto } from '../dto.js';
import type { InvoiceRow } from '../apply.js';
import { attemptLive, orderPaymentInProgress, type OrderRow } from './order-rows.js';

export function attemptDto(o: Pick<OrderRow, 'attempt'>): SaasOrderAttemptDto | null {
  const a = o.attempt;
  if (!a) return null;
  return {
    n: a.n, method: a.method, state: a.state, reference: a.reference, expiresAt: a.expires_at, error: a.error, needsCvv: a.needs_cvv === true, tokenId: a.token_id,
    startedAt: a.started_at,
  };
}

/** A payment may be started now (billing usable, awaiting payment, the amount checked, nothing live). */
export function orderPayable(o: OrderRow, billingUsable: boolean, now: number = Date.now()): boolean {
  return billingUsable && o.state === 'awaiting_payment' && o.reconcileStatus !== 'mismatch' && !attemptLive(o.attempt, now);
}

export function orderDto(o: OrderRow, billingUsable: boolean, mirror: InvoiceRow | null = null, now: number = Date.now()): SaasOrderDto {
  return {
    ref: o.ref, number: o.number, kind: o.kind, state: o.state, period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, dueDate: o.dueDate,
    amountGross: o.expectedGross, amountUntaxed: o.amountUntaxed ?? null, amountTax: o.amountTax ?? null, currency: 'EGP', method: o.method ?? null,
    attemptNo: o.attemptNo, attempt: attemptDto(o), payable: orderPayable(o, billingUsable, now),
    paymentInProgress: (o.state === 'awaiting_payment' || o.state === 'pending') && (attemptLive(o.attempt, now) || orderPaymentInProgress(o, now)),
    expiresAt: o.expiresAt?.toISOString() ?? null, paidAt: o.paidAt?.toISOString() ?? null, cancelReason: o.cancelReason ?? null,
    invoice: mirror ? invoiceDto(mirror, false) : null, createdAt: o.createdAt.toISOString(),
  };
}
