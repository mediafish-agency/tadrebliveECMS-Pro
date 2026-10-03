import { toLatinDigits } from './digits.js';
import { GOVERNORATE_BY_NID } from './governorates.js';

export interface NationalIdInfo {
  nid: string;
  /** YYYY-MM-DD */
  birthdate: string;
  gender: 'male' | 'female';
  /** governorate key, or null when born abroad (88) / unknown */
  governorate: string | null;
}

/**
 * Egyptian national ID (14 digits): [0] century (2=19xx, 3=20xx), [1-6] YYMMDD,
 * [7-8] governorate code, [9-12] sequence (12th index: odd = male), [13] check digit (not enforced).
 */
export function parseNationalId(raw: unknown, today: Date = new Date()): NationalIdInfo | null {
  if (raw == null) return null;
  let s = toLatinDigits(String(raw)).replace(/\s|-/g, '');
  if (/^\d+\.0+$/.test(s)) s = s.split('.')[0]!; // Excel numeric
  if (!/^[23]\d{13}$/.test(s)) return null;
  const year = (s[0] === '2' ? 1900 : 2000) + Number(s.slice(1, 3));
  const month = Number(s.slice(3, 5));
  const day = Number(s.slice(5, 7));
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  if (d.getTime() > today.getTime()) return null;
  const govCode = s.slice(7, 9);
  if (govCode !== '88' && !GOVERNORATE_BY_NID[govCode]) return null;
  const gender = Number(s[12]) % 2 === 1 ? 'male' : 'female';
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    nid: s,
    birthdate: `${year}-${pad(month)}-${pad(day)}`,
    gender,
    governorate: GOVERNORATE_BY_NID[govCode] ?? null,
  };
}

export function isValidNationalId(raw: unknown): boolean {
  return parseNationalId(raw) !== null;
}
