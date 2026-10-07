import { toLatinDigits } from '@ecms/shared';

/**
 * Typed text → the cleaned text an input should show and its number: Arabic-Indic digits and thousands separators are
 * accepted (type=number inputs reject ٠-٩ on most mobile keyboards), one leading minus and one decimal point are kept
 * (`integer`: digits and minus only). `value` is null for an empty / unfinished text ('', '-', '.'). Pure (no DOM): the
 * attendance sheet's score boxes use it too.
 */
export function parseNumberText(raw: string, integer = false): { text: string; value: number | null } {
  let s = toLatinDigits(raw).replace(/[,،]/g, '').replace(integer ? /[^\d-]/g : /[^\d.-]/g, '');
  s = s.replace(/(?!^)-/g, '');
  const dot = s.indexOf('.');
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  const n = s === '' || s === '-' || s === '.' || s === '-.' ? null : Number(s);
  return { text: s, value: n === null || Number.isNaN(n) ? null : n };
}
