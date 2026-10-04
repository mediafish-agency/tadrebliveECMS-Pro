import { describe, expect, it } from 'vitest';
import { paymentMismatch } from './payment-mismatch';

describe('409 idempotency_mismatch is recognised for the receive-payment dialog', () => {
  it('reads the recorded receipt number and the fields that differ', () => {
    const e = { status: 409, error: { statusCode: 409, code: 'idempotency_mismatch', details: { fields: ['amount', 'method'], receiptNo: 'RC-2026-000017' } } };
    expect(paymentMismatch(e)).toEqual({ receiptNo: 'RC-2026-000017', fields: ['amount', 'method'] });
  });

  it('tolerates a body without details', () => {
    expect(paymentMismatch({ error: { statusCode: 409, code: 'idempotency_mismatch' } })).toEqual({ receiptNo: null, fields: [] });
  });

  it('ignores every other error (they are toasted)', () => {
    expect(paymentMismatch({ error: { statusCode: 409, code: 'idempotency_conflict' } })).toBeNull();
    expect(paymentMismatch({ status: 0 })).toBeNull();
    expect(paymentMismatch(null)).toBeNull();
  });
});
