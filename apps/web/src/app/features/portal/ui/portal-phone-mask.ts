import type { MaskitoMask, MaskitoOptions, MaskitoPreprocessor } from '@maskito/core';
import { toLatinDigits } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The Egyptian mobile mask of «رقم المحمول» (typed as «010 1234 5678»; docs/DESIGN.md: never
 * `type="tel"`). The same rules as shared/ui/phone-input.ts EG_MOBILE_MASK, kept here so the login chunk does not pull
 * the staff form widget (and its form-error and engine-text modules) along with it.
 */

/** Typed / pasted text → local Egyptian digits (٠-٩ read as 0-9; +20…, 0020…, 1XXXXXXXXX → 01…). */
export function localDigits(raw: string): string {
  let s = toLatinDigits(raw).replace(/[^\d+]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  else if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (/^201[0125]/.test(s) && s.length >= 12) s = '0' + s.slice(2);
  s = s.replace(/\+/g, '');
  if (/^1[0125]/.test(s)) s = '0' + s;
  return s.slice(0, 11);
}

const D = /\d/;
const PATTERN: MaskitoMask = [/0/, /1/, /[0125]/, ' ', D, D, D, D, ' ', D, D, D, D];

/** A full number pasted or autofilled is re-typed from an empty field, so the mask groups it again. */
const normalizePaste: MaskitoPreprocessor = ({ elementState, data }, actionType) => {
  if (actionType !== 'insert') return { elementState, data };
  const clean = toLatinDigits(data).replace(/[^\d+]/g, '');
  if (clean.length <= 1 && !clean.includes('+')) return { elementState, data: clean };
  const [from, to] = elementState.selection;
  const digits = localDigits(elementState.value.slice(0, from) + clean + elementState.value.slice(to));
  return { elementState: { value: '', selection: [0, 0] }, data: digits };
};

export const PORTAL_MOBILE_MASK: MaskitoOptions = { mask: PATTERN, preprocessors: [normalizePaste] };
