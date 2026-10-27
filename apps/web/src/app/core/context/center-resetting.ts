/**
 * A center whose data is being reset or deleted (center-wipe.ts): its hosts answer 503 `tenant_resetting` while the
 * job runs, and `tenant_reset_failed` when it stopped after the drop (until the console resumes it). Every staff tab of
 * the center then shows the boot error (features/auth/boot-error.ts), signed out locally (the reset ends every session),
 * and asks for the boot again by itself: every few seconds while resetting, every minute after a failure.
 */
export const RESETTING_CODES = ['tenant_resetting', 'tenant_reset_failed'] as const;
export type ResettingCode = (typeof RESETTING_CODES)[number];

export const isResettingCode = (code: unknown): code is ResettingCode => (RESETTING_CODES as readonly unknown[]).includes(code);

/** How long a resetting center's tab waits before asking for the boot again. */
export const resettingRetryMs = (code: ResettingCode): number => (code === 'tenant_resetting' ? 5_000 : 60_000);

/** The gate's code of a failed call (the 503 body's `code`), or null. */
export function resettingCodeOf(e: unknown): ResettingCode | null {
  const err = e as { status?: number; error?: { code?: unknown } } | null;
  const code = err?.error?.code;
  return err?.status === 503 && isResettingCode(code) ? code : null;
}

let ownReset = false;
/**
 * This tab started the owner's own reset (reset.section.ts) and waits on /reset-progress: a 503 of a request still in
 * flight then never sends it to the sign-in page (api.interceptor.ts). Cleared once the center answers again.
 */
export function markOwnReset(on = true): void {
  ownReset = on;
}
export const ownResetPending = (): boolean => ownReset;
