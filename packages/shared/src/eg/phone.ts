import { toLatinDigits } from './digits.js';

/** 010 Vodafone, 011 e&, 012 Orange, 015 WE. */
export const EG_MOBILE_RE = /^01[0125]\d{8}$/;
/** Cairo/Giza (02) 8 digits, Alexandria (03) 7 digits, other governorate codes 7 digits. */
export const EG_LANDLINE_RE =
  /^0(2\d{8}|3\d{7}|(13|15|40|45|46|47|48|50|55|57|62|64|65|66|68|69|82|84|86|88|92|93|95|96|97)\d{7})$/;

/** Strip formatting and country code, return the local form (01XXXXXXXXX / 0XXXXXXXX) or null. */
export function toLocalEgPhone(raw: unknown): string | null {
  if (raw == null) return null;
  let s = toLatinDigits(String(raw)).trim();
  if (!s) return null;
  s = s.replace(/[^\d+]/g, '');
  s = s.replace(/^\+/, '').replace(/^00/, '');
  if (/^20\d{9,10}$/.test(s)) s = '0' + s.slice(2);
  // Excel often drops the leading zero of mobiles
  if (/^1[0125]\d{8}$/.test(s)) s = '0' + s;
  return s;
}

/** Normalize an Egyptian MOBILE to E.164 (+201XXXXXXXXX) or null if invalid. */
export function normalizeEgMobile(raw: unknown): string | null {
  const s = toLocalEgPhone(raw);
  return s && EG_MOBILE_RE.test(s) ? '+2' + s : null;
}

/** Normalize an Egyptian mobile OR landline to E.164, or null if invalid. */
export function normalizeEgPhone(raw: unknown): string | null {
  const s = toLocalEgPhone(raw);
  return s && (EG_MOBILE_RE.test(s) || EG_LANDLINE_RE.test(s)) ? '+2' + s : null;
}

export function isEgMobile(raw: unknown): boolean {
  return normalizeEgMobile(raw) !== null;
}

/** E.164 or local → local digits (01012345678). */
export function e164ToLocal(e164: string | null | undefined): string {
  if (!e164) return '';
  const s = toLatinDigits(e164).replace(/[^\d]/g, '');
  return s.startsWith('20') ? '0' + s.slice(2) : s;
}

/** Display format: mobiles `010 1234 5678`, Cairo landline `02 2345 6789`, others `040 333 4444`. */
export function formatEgPhone(value: string | null | undefined): string {
  const s = e164ToLocal(value);
  if (!s) return '';
  if (EG_MOBILE_RE.test(s)) return `${s.slice(0, 3)} ${s.slice(3, 7)} ${s.slice(7)}`;
  if (/^02\d{8}$/.test(s)) return `${s.slice(0, 2)} ${s.slice(2, 6)} ${s.slice(6)}`;
  if (/^03\d{7}$/.test(s)) return `${s.slice(0, 2)} ${s.slice(2, 5)} ${s.slice(5)}`;
  if (/^0\d{9}$/.test(s)) return `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`;
  return s;
}

/** wa.me link target (digits only, no plus). */
export function whatsappNumber(e164: string | null | undefined): string {
  return (e164 ?? '').replace(/[^\d]/g, '');
}
