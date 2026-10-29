import { describe, expect, it } from 'vitest';
import { voidBodyKey } from './void-text';

describe('the void dialog says where the money goes', () => {
  it('a vendor payment from «جاري المالك» says it goes back there, not to a treasury (review fix 8)', () => {
    expect(voidBodyKey({ kind: 'vendor-payment', pending: false, ownerSide: true })).toBe('accounting.vendorDoc.voidPaymentOwnerBody');
    expect(voidBodyKey({ kind: 'vendor-payment', pending: false, ownerSide: false })).toBe('accounting.vendorDoc.voidPaymentBody');
  });

  it('the others as before', () => {
    expect(voidBodyKey({ kind: 'vendor-bill', pending: false })).toBe('accounting.vendorDoc.voidBillBody');
    expect(voidBodyKey({ kind: 'expense', pending: true })).toBe('accounting.doc.voidPendingBody');
    expect(voidBodyKey({ kind: 'income', pending: false })).toBe('accounting.doc.voidBody');
  });
});
