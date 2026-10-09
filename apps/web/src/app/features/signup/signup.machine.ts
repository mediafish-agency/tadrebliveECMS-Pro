/**
 * The /signup wizard's steps as a pure state machine (docs/SAAS-DESIGN.md §5.4; no Angular, unit-tested in
 * signup.machine.spec.ts). SignupStore feeds it the API's answers; the page renders `state.step`.
 *
 *  instant:  details «بياناتك» → otp «تأكيد الرقم» → center «بيانات مركزك» → provision «تجهيز مركزك»
 *  assisted: details «بياناتك» → center «بيانات مركزك» → received «تم استلام الطلب» (no code; an admin approves)
 *  off:      closed (the CTA goes to /demo)
 *
 * Side exits: `exists` (the verified phone already owns a center: one trial per phone), and a signup session that
 * expired or vanished goes back to `details` (the form keeps what was typed; a new code is sent).
 */
import type { FoundCenter, SignupMode, SignupStatus } from '@ecms/shared';

export type SignupFlow = Exclude<SignupMode, 'off'>;
export type SignupStep = 'details' | 'otp' | 'center' | 'provision' | 'received' | 'exists' | 'closed';

export interface SignupState {
  step: SignupStep;
  /** the flow this signup runs in: the configured mode until `start` answers (the caps may switch instant → assisted) */
  flow: SignupFlow;
  /** `signups.public_id` once step 1 was accepted */
  signupId: string | null;
  /** the 30-minute `signup` JWT (instant, after the code): kept in memory only, never in storage */
  token: string | null;
  /** «لديك مركز مسجّل بالفعل»: the centers the verified phone owns */
  existing: FoundCenter[];
  /** why the wizard went back to step 1 (an expired signup session), shown there once */
  notice: 'session' | null;
}

export type SignupEvent =
  /** signup is off (the configured mode, or `signup_closed` from any call) */
  | { type: 'closed' }
  /** step 1 accepted: instant → the code step; assisted → the center step */
  | { type: 'started'; signupId: string; mode: SignupFlow }
  /** the code was right: the token, and the centers the phone already owns */
  | { type: 'verified'; token: string; existing: FoundCenter[] }
  /** step 3 accepted: instant → provisioning; assisted (or an instant signup the server parked) → received */
  | { type: 'completed'; status: SignupStatus }
  /** «تغيير الرقم» / «السابق»: back one step where that makes sense */
  | { type: 'back' }
  /** the signup token or the signup itself expired (signup_token_invalid, signup_expired, signup_not_found) */
  | { type: 'expired' }
  /** start over from step 1 (e.g. another number after «لديك مركز مسجّل بالفعل») */
  | { type: 'restart' };

/** The steps of a flow, in order (the stepper's labels). */
export const SIGNUP_FLOW_STEPS: Record<SignupFlow, readonly SignupStep[]> = {
  instant: ['details', 'otp', 'center', 'provision'],
  assisted: ['details', 'center', 'received'],
};

export function initialSignupState(mode: SignupMode): SignupState {
  return {
    step: mode === 'off' ? 'closed' : 'details',
    flow: mode === 'assisted' ? 'assisted' : 'instant',
    signupId: null,
    token: null,
    existing: [],
    notice: null,
  };
}

const fresh = (s: SignupState, notice: SignupState['notice'] = null): SignupState => ({
  ...s, step: 'details', signupId: null, token: null, existing: [], notice,
});

/** The next state; an event that does not apply to the current step leaves the state as it is (same object). */
export function signupReduce(s: SignupState, e: SignupEvent): SignupState {
  if (e.type === 'closed') return s.step === 'closed' ? s : { ...s, step: 'closed', token: null };
  if (s.step === 'closed') return s;
  switch (e.type) {
    case 'started':
      if (s.step !== 'details') return s;
      return { ...s, flow: e.mode, signupId: e.signupId, token: null, existing: [], notice: null, step: e.mode === 'instant' ? 'otp' : 'center' };
    case 'verified':
      if (s.step !== 'otp') return s;
      return { ...s, token: e.token, existing: e.existing, step: e.existing.length ? 'exists' : 'center' };
    case 'completed':
      if (s.step !== 'center') return s;
      // provisioning starts only for an instant signup; anything else waits for an admin
      return { ...s, step: s.flow === 'instant' && e.status !== 'awaiting_approval' ? 'provision' : 'received' };
    case 'back':
      if (s.step === 'otp') return fresh(s);
      // assisted: «السابق» from the center step keeps the signup (step 1 is sent again only if it changes)
      if (s.step === 'center' && s.flow === 'assisted') return { ...s, step: 'details' };
      return s;
    case 'expired':
      return s.step === 'otp' || s.step === 'center' ? fresh(s, 'session') : s;
    case 'restart':
      return s.step === 'exists' || s.step === 'received' ? fresh(s) : s;
  }
}

/** 0-based position of the state's step in its flow, for the stepper (`exists` shows as the code step). */
export function signupStepIndex(s: SignupState): number {
  const steps = SIGNUP_FLOW_STEPS[s.flow];
  const step = s.step === 'exists' ? 'otp' : s.step;
  const i = steps.indexOf(step);
  return i < 0 ? 0 : i;
}
