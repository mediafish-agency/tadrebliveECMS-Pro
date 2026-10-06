/** Human text for receipt lines (pure): «رسوم شهر أكتوبر 2026 — رياضيات الثالث الثانوي». */
import type { Lang } from '@ecms/shared';
import { parseYmd } from './dates.js';

const MONTHS: Record<Lang, readonly string[]> = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

export function monthLabel(date: string, lang: Lang): string {
  const { y, m } = parseYmd(date);
  return `${MONTHS[lang][m - 1]} ${y}`;
}

const dmy = (date: string) => {
  const { y, m, d } = parseYmd(date);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
};

export interface LineSource {
  kind: string;
  seqNo: number;
  periodMonth: string | null;
  dueDate: string;
  groupName: string | null;
  note?: string | null;
}

const KIND_TEXT: Record<string, Record<Lang, (s: LineSource) => string>> = {
  monthly: { ar: (s) => `رسوم شهر ${monthLabel(s.periodMonth ?? s.dueDate, 'ar')}`, en: (s) => `Monthly fee ${monthLabel(s.periodMonth ?? s.dueDate, 'en')}` },
  session: { ar: (s) => `حصة ${dmy(s.dueDate)}`, en: (s) => `Session ${dmy(s.dueDate)}` },
  installment: { ar: (s) => `القسط رقم ${s.seqNo}`, en: (s) => `Installment #${s.seqNo}` },
  full: { ar: () => 'الدورة كاملة', en: () => 'Full course' },
  registration: { ar: () => 'رسوم التسجيل', en: () => 'Registration fee' },
  opening: { ar: () => 'رصيد سابق', en: () => 'Opening balance' },
  extra: {
    ar: (s) => s.note || 'رسوم إضافية',
    en: (s) => (s.note === DEDUCTION_NOTE ? 'Deduction on refund' : s.note || 'Extra charge'),
  },
};

export function describeLine(s: LineSource, lang: Lang): string {
  const base = (KIND_TEXT[s.kind]?.[lang] ?? (() => s.kind))(s);
  return s.groupName ? `${base} — ${s.groupName}` : base;
}

export const CREDIT_LINE: Record<Lang, string> = { ar: 'رصيد مقدّم للطالب', en: 'Advance credit' };
export const VOID_LINE: Record<Lang, string> = { ar: 'إيصال ملغى', en: 'Voided receipt' };
/** A payment receipt whose credit a refund drew from: the lines still add up to the amount. */
export const REFUNDED_LINE: Record<Lang, string> = { ar: 'مبلغ مُسترد', en: 'Refunded' };

/**
 * Note of the «مبلغ مستقطع» charge a refund records for what the center keeps (kind 'extra', paid from the credit).
 * Stored on the installment and shown as its description: keep it byte-identical.
 */
export const DEDUCTION_NOTE = 'مبلغ مستقطع عند الاسترداد';

/** Lines of a refund voucher («إيصال استرداد»), built from the refund's stored breakdown. */
export const REFUND_LINE = {
  credit: { ar: 'من رصيد الطالب', en: "From the student's credit" },
  released: { ar: (what: string) => `إلغاء: ${what}`, en: (what: string) => `Cancelled: ${what}` },
  settled: { ar: (what: string) => `سداد مستحق على الطالب: ${what}`, en: (what: string) => `Dues settled: ${what}` },
  deduction: { ar: 'مبلغ مستقطع', en: 'Deduction kept by the center' },
  kept: { ar: 'يبقى رصيدًا للطالب', en: "Kept as the student's credit" },
} as const;
