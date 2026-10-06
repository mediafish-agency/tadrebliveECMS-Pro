/**
 * Pure receipt helpers (no Angular, unit-tested in receipt-format.spec.ts): what a line adds to its description, the
 * receipt's title per payment method, and the @page rule per paper.
 */
import { round2, toLatinDigits, type ReceiptLine, type ReceiptPaper, type RefundVoucherLine } from '@ecms/shared';

/** Bidi controls Intl and our own LTR fencing put around numbers (LRM, RLM, ALM, isolates, embeddings). */
const BIDI = /[‎‏؜⁦-⁩‪-‮]/g;

/**
 * A string as compared for «already said»: bidi marks dropped, Arabic-Indic digits as Latin, spaces collapsed, lower
 * case. The server writes «رسوم شهر أكتوبر 2026», the Arabic-Indic locale formats the month «أكتوبر ٢٠٢٦».
 */
export function comparable(s: string): string {
  return toLatinDigits(s.replace(BIDI, '')).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The group and the month of a line, minus what its description already says (the server often writes both). */
export function lineExtras(line: Pick<ReceiptLine, 'description' | 'groupName'>, monthLabel: string): string {
  const said = comparable(line.description);
  const parts = [line.groupName ?? '', monthLabel].filter((x) => x.trim() && !said.includes(comparable(x)));
  return [...new Set(parts)].join(' · ');
}

/** Cash → «إيصال استلام نقدية»; any other method (Vodafone Cash, InstaPay, a transfer…) → «إيصال سداد». */
export function receiptTitleKey(method: string | null | undefined): 'payments.receipt.titleCash' | 'payments.receipt.titlePayment' {
  return method === 'cash' ? 'payments.receipt.titleCash' : 'payments.receipt.titlePayment';
}

/**
 * The @page rule of a paper. A5: the sheet, no margin (the receipt pads itself, and no margin also drops the browser's
 * URL / date header). Thermal rolls: no size at all (the printer's roll setting decides the length; a fixed length
 * feeds blank paper or splits a long receipt; `auto` is not a valid size), no margin.
 */
export function pageCss(paper: ReceiptPaper): string {
  return paper === 'a5' ? '@page { size: A5 portrait; margin: 0; }' : '@page { margin: 0; }';
}

/** Width of the printed content: the printable band of the roll (print heads cover ~72 mm of 80, ~48 of 58). */
export const THERMAL_CONTENT_MM: Record<Exclude<ReceiptPaper, 'a5'>, number> = { '80mm': 72, '58mm': 48 };

/** Shown next to «مقاس الورق». */
export const PAPER_LABEL: Record<ReceiptPaper, string> = { a5: 'A5', '80mm': '80 mm', '58mm': '58 mm' };

/** The signed amounts of a refund voucher's lines (+ credit / released, − settled / deduction / kept): the refunded amount. */
export function voucherTotal(lines: readonly Pick<RefundVoucherLine, 'amount' | 'sign'>[]): number {
  return round2(lines.reduce((s, l) => s + l.sign * l.amount, 0));
}

/** «+» or «−» before a voucher line's amount (the minus sign, not a hyphen). */
export const voucherSign = (line: Pick<RefundVoucherLine, 'sign'>): string => (line.sign < 0 ? '−' : '+');
