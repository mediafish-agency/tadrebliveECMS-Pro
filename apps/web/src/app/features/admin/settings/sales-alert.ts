/**
 * «تنبيه المبيعات» (platform setting `sales`, @ecms/shared sales.ts) — the form's pure rules (no Angular), shared by the
 * section and its spec: the phone as typed (an Egyptian mobile in its local form 01…, any other number in E.164) to the
 * stored E.164, the stored phone as the form shows it, and the value a save sends (switching the alert on needs a phone).
 */
import { e164ToLocal, isSalesPhone, normalizeEgMobile, toLatinDigits, type PlatformSettings } from '@ecms/shared';

export type SalesAlertSetting = PlatformSettings['sales'];
export type SalesPhoneError = 'required' | 'invalid';

export interface SalesAlertFormValue {
  enabled: boolean;
  phone: string;
  /** the getting-started messages to the owners of new trials */
  nudges: boolean;
}

/** The typed phone → E.164 (null when empty), or why it is refused. Separators and Arabic-Indic digits are fine. */
export function salesPhoneOf(raw: string): { phone: string | null; error: SalesPhoneError | null } {
  const s = toLatinDigits(raw ?? '').replace(/[\s\-().]/g, '');
  if (!s) return { phone: null, error: null };
  const eg = normalizeEgMobile(s);
  if (eg) return { phone: eg, error: null };
  return isSalesPhone(s) ? { phone: s, error: null } : { phone: null, error: 'invalid' };
}

/** A stored phone as the form shows it: an Egyptian mobile in its local form (01…), any other as stored. */
export const salesPhoneShown = (phone: string | null | undefined): string => (!phone ? '' : phone.startsWith('+20') ? e164ToLocal(phone) : phone);

/** The setting as the form edits it. */
export const salesAlertToForm = (v: SalesAlertSetting): SalesAlertFormValue => ({
  enabled: v.trialAlert.enabled, phone: salesPhoneShown(v.trialAlert.phone), nudges: v.activationNudges.enabled,
});

/** The value a save sends, or the phone's error (on without a phone: `required`). */
export function salesAlertFromForm(f: SalesAlertFormValue): { value: SalesAlertSetting; error: null } | { value: null; error: SalesPhoneError } {
  const p = salesPhoneOf(f.phone);
  if (p.error) return { value: null, error: p.error };
  if (f.enabled && !p.phone) return { value: null, error: 'required' };
  return { value: { trialAlert: { enabled: f.enabled, phone: p.phone }, activationNudges: { enabled: f.nudges } }, error: null };
}
