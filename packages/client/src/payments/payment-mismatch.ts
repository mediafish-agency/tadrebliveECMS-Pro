import type { ApiError } from '@ecms/shared';

/** 409 idempotency_mismatch: this key already recorded a payment with other details (e.g. a lost response, then an edit). */
export interface PaymentMismatch {
  receiptNo: string | null;
  /** request fields that differ from the recorded payment */
  fields: string[];
}

/** The 409 idempotency_mismatch body as a PaymentMismatch, or null for any other error. */
export function paymentMismatch(e: unknown): PaymentMismatch | null {
  const body = (e as { error?: ApiError } | null | undefined)?.error;
  if (body?.code !== 'idempotency_mismatch') return null;
  const d = body.details ?? {};
  return {
    receiptNo: typeof d['receiptNo'] === 'string' && d['receiptNo'] ? d['receiptNo'] : null,
    fields: Array.isArray(d['fields']) ? d['fields'].map(String) : [],
  };
}
