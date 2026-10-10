/**
 * The sign-in's code step and the «الأمان» page share how a typed code is cleaned (A4). Pure, unit-tested in
 * totp-input.spec.ts. The server normalizes again (auth/totp.ts parseSecondFactor): this only keeps the field tidy.
 */

/** The six-digit field: Arabic-Indic / Persian digits → Latin, everything else dropped, at most 6 digits. */
export function cleanTotpInput(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .slice(0, 6);
}

/** A complete six-digit code (the field submits itself once it holds one). */
export const isTotpCode = (v: string): boolean => /^\d{6}$/.test(v);

/** A recovery code as typed (`xxxx-xxxx`, any case, spaces / a dash allowed): 8 letters or digits once cleaned. */
export const isRecoveryCode = (v: string): boolean => /^[a-z0-9]{8}$/i.test(v.replace(/[\s-]/g, ''));

/** 401 `totp_required` from POST API.auth.login: the password was right and the account has two-step verification. */
export const isTotpRequired = (e: unknown): boolean => {
  const r = e as { status?: number; error?: { code?: unknown } | null } | null;
  return r?.status === 401 && r.error?.code === 'totp_required';
};
