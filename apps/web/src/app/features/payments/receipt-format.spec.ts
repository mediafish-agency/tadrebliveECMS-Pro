import { describe, expect, it } from 'vitest';
import { PAYMENT_METHODS, RECEIPT_PAPERS } from '@ecms/shared';
import { comparable, lineExtras, pageCss, receiptTitleKey } from './receipt-format';

const LRM = '‎';
const RLM = '‏';
const LRI = '⁦';
const PDI = '⁩';

describe('lineExtras: the month is never printed twice', () => {
  const line = { description: 'رسوم شهر أكتوبر 2026 — رياضيات الثالث الثانوي', groupName: 'رياضيات الثالث الثانوي' };

  it('drops a month the description already says, in Arabic-Indic or Latin digits', () => {
    expect(lineExtras(line, 'أكتوبر ٢٠٢٦')).toBe('');
    expect(lineExtras(line, 'أكتوبر 2026')).toBe('');
    expect(lineExtras({ ...line, description: 'رسوم شهر أكتوبر ٢٠٢٦' }, 'أكتوبر 2026')).toBe('رياضيات الثالث الثانوي');
  });

  it('ignores bidi marks and isolates around the numbers', () => {
    expect(lineExtras(line, `أكتوبر ${RLM}٢٠٢٦${RLM}`)).toBe('');
    expect(lineExtras(line, `${LRI}أكتوبر ${LRM}٢٠٢٦${PDI}`)).toBe('');
  });

  it('works in English (case-insensitive)', () => {
    expect(lineExtras({ description: 'Monthly fee October 2026 — Math S3', groupName: 'Math S3' }, 'October 2026')).toBe('');
    expect(lineExtras({ description: 'MONTHLY FEE OCTOBER 2026', groupName: null }, 'October 2026')).toBe('');
  });

  it('keeps what the description does not say', () => {
    expect(lineExtras({ description: 'القسط رقم 2', groupName: 'فيزياء' }, 'نوفمبر ٢٠٢٦')).toBe('فيزياء · نوفمبر ٢٠٢٦');
    expect(lineExtras({ description: 'رسوم شهر أكتوبر 2026', groupName: null }, 'نوفمبر 2026')).toBe('نوفمبر 2026');
    expect(lineExtras({ description: 'رصيد مقدّم للطالب', groupName: null }, '')).toBe('');
  });

  it('comparable(): digits, marks, spaces and case', () => {
    expect(comparable(` ${RLM}أكتوبر   ٢٠٢٦ `)).toBe('أكتوبر 2026');
    expect(comparable('October 2026')).toBe('october 2026');
  });
});

describe('receiptTitleKey', () => {
  it('cash is «إيصال استلام نقدية», every other method «إيصال سداد»', () => {
    expect(receiptTitleKey('cash')).toBe('payments.receipt.titleCash');
    for (const m of PAYMENT_METHODS.map((x) => x.value).filter((v) => v !== 'cash')) expect(receiptTitleKey(m), m).toBe('payments.receipt.titlePayment');
    expect(receiptTitleKey(null)).toBe('payments.receipt.titlePayment');
  });
});

describe('pageCss', () => {
  it('A5 is the sheet with no margin; rolls have no size (the printer decides the length) and no margin', () => {
    expect(pageCss('a5')).toBe('@page { size: A5 portrait; margin: 0; }');
    expect(pageCss('80mm')).toBe('@page { margin: 0; }');
    expect(pageCss('58mm')).toBe('@page { margin: 0; }');
  });

  it('never uses `auto` (an invalid page size Chrome drops)', () => {
    for (const p of RECEIPT_PAPERS) expect(pageCss(p)).not.toMatch(/auto/);
  });
});
