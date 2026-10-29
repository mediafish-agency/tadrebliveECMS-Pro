import { describe, expect, it } from 'vitest';
import {
  INTERNAL_EAN_PREFIX, INV_ERRORS, barcodeTypeOf, canManageStock, canReturnBooks, canSeeBookSales, canSeeCosts, canSellBooks, canSellPaidBooks,
  classifyScan, eanCheckDigit, eanValid, freeItemLinkMessage, internalEan, isbn10Valid, isbn10to13, maskBuyerPhone, normalizeBarcode,
} from '../src/inventory.js';
import { SEEDED_ROLES, type PermUser } from '../src/perms.js';
import { POS_PERMS, canUsePos } from '../src/pos.js';
import { STAFF_PAYMENT_METHODS, SYSTEM_PAYMENT_METHODS, PAYMENT_METHODS } from '../src/registry/billing.js';
import { isRefundCandidate } from '../src/api.js';

const role = (key: string, extra: string[] = [], roles = [key]): PermUser => ({
  isOwner: key === 'owner', roles, perms: new Set([...SEEDED_ROLES.find((r) => r.key === key)!.permissions, ...extra]),
});

describe('EAN check digits (D8)', () => {
  it('known EAN-13 / EAN-8 / ISBN-13 vectors', () => {
    for (const c of ['4006381333931', '5901234123457', '9780306406157', '96385074', '73513537']) expect(eanValid(c), c).toBe(true);
    expect(eanCheckDigit('400638133393')).toBe(1);
    expect(eanCheckDigit('9638507')).toBe(4);
  });

  it('refuses a wrong check digit, other lengths and non-digits', () => {
    for (const c of ['4006381333932', '9780306406150', '96385075', '400638133393', '40063813339311', '978030640615X', '', 'ST00001']) {
      expect(eanValid(c), c).toBe(false);
    }
  });
});

describe('ISBN-10 → ISBN-13', () => {
  it('converts with the EAN check digit (978 prefix), hyphens and X allowed', () => {
    expect(isbn10to13('0306406152')).toBe('9780306406157');
    expect(isbn10to13('0-306-40615-2')).toBe('9780306406157');
    expect(isbn10to13('080442957X')).toBe('9780804429573');
    expect(isbn10to13('080442957x')).toBe('9780804429573');
  });

  it('refuses an ISBN-10 whose mod-11 check fails', () => {
    expect(isbn10Valid('0306406153')).toBe(false);
    expect(isbn10to13('0306406153')).toBeNull();
    expect(isbn10to13('12345')).toBeNull();
  });
});

describe('internal EAN-13 (GS1 in-store prefix 29)', () => {
  it('29 + ten digits + the check digit, always a valid EAN-13, never an ISBN / Egyptian EAN prefix', () => {
    expect(internalEan(1)).toBe('2900000000018');
    for (const n of [1, 2, 99, 12345, 9_999_999_999]) {
      const c = internalEan(n);
      expect(c, String(n)).toMatch(/^29\d{11}$/);
      expect(eanValid(c)).toBe(true);
      expect(barcodeTypeOf(c)).toBe('internal');
      expect(c.startsWith(INTERNAL_EAN_PREFIX)).toBe(true);
    }
  });

  it('refuses a counter out of range', () => {
    for (const n of [0, -1, 1.5, 10_000_000_000]) expect(() => internalEan(n), String(n)).toThrow(RangeError);
  });
});

describe('normalizeBarcode (the item hook) and barcodeTypeOf', () => {
  it('stores EAN digits without separators; UPC-A gets its 0; ISBN-10 becomes ISBN-13', () => {
    expect(normalizeBarcode(' 978-0-306-40615-7 ')).toEqual({ ok: true, code: '9780306406157', type: 'isbn' });
    expect(normalizeBarcode('0306406152')).toEqual({ ok: true, code: '9780306406157', type: 'isbn' });
    expect(normalizeBarcode('036000291452')).toEqual({ ok: true, code: '0036000291452', type: 'ean13' });
    expect(normalizeBarcode('96385074')).toEqual({ ok: true, code: '96385074', type: 'ean8' });
    expect(normalizeBarcode('2900000000018')).toEqual({ ok: true, code: '2900000000018', type: 'internal' });
    expect(normalizeBarcode('BK-ALG-2026')).toEqual({ ok: true, code: 'BK-ALG-2026', type: 'other' });
  });

  it('refuses a typo in an EAN / ISBN, an empty code, spaces inside another code, non-ASCII', () => {
    for (const c of ['9780306406150', '0306406153', '', '   ', 'كتاب', 'A B', 'x'.repeat(41)]) expect(normalizeBarcode(c).ok, c).toBe(false);
  });
});

describe('classifyScan (the POS)', () => {
  it('a checksum-valid EAN-8 / EAN-13, a UPC-A or an ISBN-10 is an item code', () => {
    expect(classifyScan('9780306406157')).toEqual({ kind: 'item', code: '9780306406157' });
    expect(classifyScan('96385074')).toEqual({ kind: 'item', code: '96385074' });
    expect(classifyScan('036000291452')).toEqual({ kind: 'item', code: '0036000291452' });
    expect(classifyScan('0306406152')).toEqual({ kind: 'item', code: '9780306406157' });
  });

  it('student codes, phones, national IDs and broken EANs are not', () => {
    for (const c of ['ST00001', '01012345678', '29901011234567', '9780306406150', '00001', '2024/15']) expect(classifyScan(c), c).toEqual({ kind: 'other' });
  });
});

describe('permissions (book:sell, book:return, stock:manage)', () => {
  it('the default roles: admin everything; secretary sells (paid too); assistant free copies only; accountant returns', () => {
    expect([canSellBooks(role('admin')), canSellPaidBooks(role('admin')), canReturnBooks(role('admin')), canManageStock(role('admin'))]).toEqual([true, true, true, true]);
    expect([canSellBooks(role('secretary')), canSellPaidBooks(role('secretary')), canReturnBooks(role('secretary')), canManageStock(role('secretary'))]).toEqual([true, true, false, false]);
    expect([canSellBooks(role('assistant')), canSellPaidBooks(role('assistant')), canReturnBooks(role('assistant'))]).toEqual([true, false, false]);
    expect([canSellBooks(role('accountant')), canReturnBooks(role('accountant')), canManageStock(role('accountant'))]).toEqual([false, true, false]);
    expect(canSellBooks(role('owner'))).toBe(true);
    expect(canSellBooks(role('teacher'))).toBe(false);
  });

  it('never a teacher-limited user, whatever the roles grant', () => {
    const t = role('teacher', ['book:sell', 'book:return', 'stock:manage', 'payment:collect']);
    expect([canSellBooks(t), canSellPaidBooks(t), canReturnBooks(t), canManageStock(t)]).toEqual([false, false, false, false]);
  });

  it('book:sell opens the reception screen (POS_PERMS)', () => {
    expect(POS_PERMS).toContain('book:sell');
    expect(canUsePos({ isOwner: false, roles: ['x'], perms: new Set(['book:sell']) })).toBe(true);
  });
});

describe('who sees the money of the books (costs, the sales report, a walk-in buyer\'s phone)', () => {
  it('costs: report:finance only (the accountant, the admin, the owner), never a teacher-limited user', () => {
    expect(['owner', 'admin', 'accountant', 'secretary', 'assistant', 'teacher'].map((k) => canSeeCosts(role(k)))).toEqual([true, true, true, false, false, false]);
    expect(canSeeCosts(role('teacher', ['report:finance']))).toBe(false);
  });

  it('the sales report: report:finance, or inv-order:read with the balances — not the assistant', () => {
    expect(['owner', 'admin', 'accountant', 'secretary', 'assistant', 'teacher'].map((k) => canSeeBookSales(role(k)))).toEqual([true, true, true, true, false, false]);
    // inv-order:read without a money-reading right: no
    expect(canSeeBookSales(role('assistant', ['inv-order:read']))).toBe(false);
    expect(canSeeBookSales(role('assistant', ['inv-order:read', 'payment:read']))).toBe(true);
    expect(canSeeBookSales(role('teacher', ['inv-order:read', 'payment:read', 'report:finance']))).toBe(false);
  });

  it('a walk-in buyer\'s phone, masked', () => {
    expect(maskBuyerPhone('01012345678')).toBe('010****5678');
    expect(maskBuyerPhone(' 010 1234 5678 ')).toBe('010****5678');
    expect(maskBuyerPhone('1234567')).toBe('****');
    expect(maskBuyerPhone(null)).toBeNull();
    expect(maskBuyerPhone('')).toBeNull();
  });

  it('the free-link refusal names the items (one / several), in both languages', () => {
    expect(INV_ERRORS.inv_free_item_link.status).toBe(409);
    expect(INV_ERRORS.inv_stock_reserved.status).toBe(409);
    const one = freeItemLinkMessage(['مذكرة الجبر']);
    expect(one.ar).toContain('الصنف المجاني «مذكرة الجبر» مرتبط');
    expect(one.en).toContain('the free item “مذكرة الجبر” is linked');
    const many = freeItemLinkMessage(['أ', 'ب']);
    expect(many.ar).toContain('الأصناف المجانية «أ»، «ب» مرتبطة');
    expect(many.en).toContain('the free items “أ”, “ب” are linked');
  });
});

describe('carrier_cod (D4) and the refund candidates (D5)', () => {
  it('carrier_cod is displayed, never selectable', () => {
    expect(PAYMENT_METHODS.map((m) => m.value)).toContain('carrier_cod');
    expect(SYSTEM_PAYMENT_METHODS).toEqual(['carrier_cod']);
    expect(STAFF_PAYMENT_METHODS.map((m) => m.value)).not.toContain('carrier_cod');
    expect(STAFF_PAYMENT_METHODS).toHaveLength(PAYMENT_METHODS.length - 1);
  });

  it('a book line charge is never a refund candidate', () => {
    const c = { kind: 'extra', state: 'paid', paidAmount: 120, periodMonth: null, dueDate: '2026-10-20' };
    expect(isRefundCandidate(c, '2026-10-27')).toBe(true);
    expect(isRefundCandidate({ ...c, bookOrderId: 7 }, '2026-10-27')).toBe(false);
  });
});
