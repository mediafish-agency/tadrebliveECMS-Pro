/** Human text for receipt lines (pure): «شهرية أكتوبر 2026 — رياضيات تالتة ثانوي». */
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
  monthly: { ar: (s) => `شهرية ${monthLabel(s.periodMonth ?? s.dueDate, 'ar')}`, en: (s) => `Monthly fee ${monthLabel(s.periodMonth ?? s.dueDate, 'en')}` },
  session: { ar: (s) => `حصة ${dmy(s.dueDate)}`, en: (s) => `Session ${dmy(s.dueDate)}` },
  installment: { ar: (s) => `القسط رقم ${s.seqNo}`, en: (s) => `Installment #${s.seqNo}` },
  full: { ar: () => 'الكورس كامل', en: () => 'Full course' },
  registration: { ar: () => 'رسوم الاشتراك', en: () => 'Registration fee' },
  opening: { ar: () => 'رصيد سابق', en: () => 'Opening balance' },
  extra: { ar: (s) => s.note || 'مصروفات إضافية', en: (s) => s.note || 'Extra charge' },
};

export function describeLine(s: LineSource, lang: Lang): string {
  const base = (KIND_TEXT[s.kind]?.[lang] ?? (() => s.kind))(s);
  return s.groupName ? `${base} — ${s.groupName}` : base;
}

export const CREDIT_LINE: Record<Lang, string> = { ar: 'رصيد مقدّم للطالب', en: 'Advance credit' };
export const VOID_LINE: Record<Lang, string> = { ar: 'إيصال ملغي', en: 'Voided receipt' };
