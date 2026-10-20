/** Pure pieces of «نسيت كلمة المرور؟» (forgot-password.page.ts; forgot-password.helpers.spec.ts). */
import type { HttpErrorResponse } from '@angular/common/http';

/** «1:05» — the resend countdown (no counted noun: rule 10 of docs/ARABIC-STYLE.md). */
export const countdownText = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/**
 * The server's error code of a failed call (OWNER_RESET_ERRORS, `validation`), and the tries left of a wrong code.
 */
export function resetFailure(e: unknown): { code: string | null; attemptsLeft: number | null; retryAfterSec: number | null; status: number } {
  const err = e as HttpErrorResponse;
  const body = (err?.error ?? null) as { code?: unknown; details?: { attemptsLeft?: unknown; retryAfterSec?: unknown } } | null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return { code: typeof body?.code === 'string' ? body.code : null, attemptsLeft: n(body?.details?.attemptsLeft), retryAfterSec: n(body?.details?.retryAfterSec), status: err?.status ?? 0 };
}
