/**
 * «إعادة تهيئة بيانات المركز» of the center OWNER (center-wipe.ts; reset.section.ts, reset.dialog.ts; center-reset.spec.ts):
 * the dialog's pure rules — the three steps and what each needs, the failures and the step they send the owner back to.
 */
import { CENTER_RESET_LIMITS, type CenterResetErrorCode, type CenterWipeCounts } from '@ecms/shared';
import { otpDigits } from '../../signup/otp-input';

/** The counts the dialog's first step lists, in order. */
export const RESET_COUNT_KEYS = ['students', 'groups', 'staff', 'payments', 'lessons', 'videos'] as const satisfies readonly (keyof CenterWipeCounts)[];

/** warn: the counts and the two checkboxes; slug: the center's slug typed; code: the one-time code. */
export type ResetStep = 'warn' | 'slug' | 'code';

export interface ResetDraft {
  ackExport: boolean;
  ackFinal: boolean;
  slug: string;
  code: string;
}

/** May the owner leave `step` (to the next step, or — the code step — confirm)? */
export function stepReady(step: ResetStep, d: ResetDraft, slug: string): boolean {
  switch (step) {
    case 'warn': return d.ackExport && d.ackFinal;
    case 'slug': return stepReady('warn', d, slug) && !!slug && d.slug.trim() === slug;
    case 'code': return stepReady('slug', d, slug) && otpDigits(d.code, CENTER_RESET_LIMITS.codeLength).length === CENTER_RESET_LIMITS.codeLength;
  }
}

/** What a failed code request or confirm does to the dialog (CENTER_RESET_ERRORS; anything else stays on its step). */
export interface ResetFailureAction {
  /** the step to show (a slug that no longer matches: the slug step) */
  step: ResetStep | null;
  /** the code typed is cleared (a wrong / dead code) */
  clearCode: boolean;
  /** the reset cannot go on here (the owner is not the owner any more, the feature is off, a job runs, the status) */
  fatal: boolean;
}

export function resetFailureAction(code: string | null): ResetFailureAction {
  switch (code as CenterResetErrorCode | null) {
    case 'reset_confirm_mismatch': return { step: 'slug', clearCode: true, fatal: false };
    case 'reset_code_invalid':
    case 'reset_code_locked': return { step: 'code', clearCode: true, fatal: false };
    case 'owner_only':
    case 'center_reset_off':
    case 'wipe_in_progress':
    case 'tenant_bad_state': return { step: null, clearCode: false, fatal: true };
    default: return { step: null, clearCode: false, fatal: false };
  }
}

/**
 * After the 202: this tab marks the reset as its own (a 503 of a request still in flight never sends it to the sign-in
 * page), opens /reset-progress (outside the staff shell), then forgets the session locally — never a call to the server:
 * the reset ended every session, and the center answers 503 until it is done.
 */
export async function leaveForProgress(o: { mark: () => void; navigate: (url: string) => Promise<unknown>; signOut: () => void }): Promise<void> {
  o.mark();
  await o.navigate('/reset-progress');
  o.signOut();
}
