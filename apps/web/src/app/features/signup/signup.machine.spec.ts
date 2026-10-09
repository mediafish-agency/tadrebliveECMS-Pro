import { describe, expect, it } from 'vitest';
import type { FoundCenter } from '@ecms/shared';
import { SIGNUP_FLOW_STEPS, type SignupEvent, type SignupState, initialSignupState, signupReduce, signupStepIndex } from './signup.machine';

const CENTER: FoundCenter = { slug: 'nour', nameAr: 'مركز النور', nameEn: null, url: 'https://nour.ecms.tadreb.live/admin/login' };

/** Run events from the initial state of a mode. */
const run = (mode: 'off' | 'assisted' | 'instant', ...events: SignupEvent[]): SignupState =>
  events.reduce(signupReduce, initialSignupState(mode));

describe('signup wizard state machine (§5.4)', () => {
  it('starts on «بياناتك», or on the off notice when signup is off', () => {
    expect(initialSignupState('instant')).toMatchObject({ step: 'details', flow: 'instant', signupId: null, token: null });
    expect(initialSignupState('assisted')).toMatchObject({ step: 'details', flow: 'assisted' });
    expect(initialSignupState('off')).toMatchObject({ step: 'closed' });
  });

  it('instant: details → otp → center → provision, the token kept from the code on', () => {
    const s1 = run('instant', { type: 'started', signupId: 'u1', mode: 'instant' });
    expect(s1).toMatchObject({ step: 'otp', signupId: 'u1', token: null });
    const s2 = signupReduce(s1, { type: 'verified', token: 'jwt', existing: [] });
    expect(s2).toMatchObject({ step: 'center', token: 'jwt' });
    const s3 = signupReduce(s2, { type: 'completed', status: 'provisioning' });
    expect(s3).toMatchObject({ step: 'provision', token: 'jwt', signupId: 'u1' });
  });

  it('assisted: details → center (no code) → received', () => {
    const s1 = run('assisted', { type: 'started', signupId: 'u2', mode: 'assisted' });
    expect(s1.step).toBe('center');
    expect(signupReduce(s1, { type: 'completed', status: 'awaiting_approval' }).step).toBe('received');
  });

  it('the caps switch an instant signup to assisted: the flow follows the server, the code step is skipped', () => {
    const s = run('instant', { type: 'started', signupId: 'u3', mode: 'assisted' });
    expect(s).toMatchObject({ step: 'center', flow: 'assisted' });
    expect(SIGNUP_FLOW_STEPS[s.flow]).toEqual(['details', 'center', 'received']);
  });

  it('an instant signup the server parks for approval ends on «تم استلام طلبك», not provisioning', () => {
    const s = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [] }, { type: 'completed', status: 'awaiting_approval' });
    expect(s.step).toBe('received');
  });

  it('a phone that already owns a center stops at «لديك مركز مسجّل بالفعل»; «التسجيل برقم آخر» starts over', () => {
    const s = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [CENTER] });
    expect(s).toMatchObject({ step: 'exists', existing: [CENTER] });
    // nothing moves it forward to the center step
    expect(signupReduce(s, { type: 'completed', status: 'provisioning' })).toBe(s);
    expect(signupReduce(s, { type: 'restart' })).toMatchObject({ step: 'details', signupId: null, token: null, existing: [] });
  });

  it('«تغيير الرقم» from the code step goes back to step 1 and forgets the signup', () => {
    const s = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'back' });
    expect(s).toMatchObject({ step: 'details', signupId: null });
  });

  it('«السابق» exists only where it makes sense: assisted center → details; never after the code', () => {
    const assisted = run('assisted', { type: 'started', signupId: 'u', mode: 'assisted' }, { type: 'back' });
    expect(assisted.step).toBe('details');
    const instant = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [] });
    expect(signupReduce(instant, { type: 'back' })).toBe(instant);
  });

  it('an expired signup (token or row) goes back to step 1 with the session notice and drops the token', () => {
    const s = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [] }, { type: 'expired' });
    expect(s).toMatchObject({ step: 'details', token: null, signupId: null, notice: 'session' });
    // the notice clears once step 1 is accepted again
    expect(signupReduce(s, { type: 'started', signupId: 'u2', mode: 'instant' }).notice).toBeNull();
  });

  it('signup_closed from any step ends on the off notice and forgets the token', () => {
    const s = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [] }, { type: 'closed' });
    expect(s).toMatchObject({ step: 'closed', token: null });
    // and nothing leaves it
    for (const e of [{ type: 'restart' }, { type: 'back' }, { type: 'started', signupId: 'x', mode: 'instant' }] as SignupEvent[]) {
      expect(signupReduce(s, e)).toBe(s);
    }
  });

  it('events out of order change nothing (same state object)', () => {
    const s = initialSignupState('instant');
    for (const e of [
      { type: 'verified', token: 't', existing: [] }, { type: 'completed', status: 'done' }, { type: 'back' }, { type: 'expired' }, { type: 'restart' },
    ] as SignupEvent[]) {
      expect(signupReduce(s, e), e.type).toBe(s);
    }
    const provision = run('instant', { type: 'started', signupId: 'u', mode: 'instant' }, { type: 'verified', token: 't', existing: [] }, { type: 'completed', status: 'provisioning' });
    for (const e of [{ type: 'back' }, { type: 'expired' }, { type: 'restart' }, { type: 'started', signupId: 'x', mode: 'instant' }] as SignupEvent[]) {
      expect(signupReduce(provision, e), e.type).toBe(provision);
    }
  });

  it('the stepper index follows the flow (exists shows as the code step)', () => {
    expect(signupStepIndex(initialSignupState('instant'))).toBe(0);
    const otp = run('instant', { type: 'started', signupId: 'u', mode: 'instant' });
    expect(signupStepIndex(otp)).toBe(1);
    expect(signupStepIndex(signupReduce(otp, { type: 'verified', token: 't', existing: [CENTER] }))).toBe(1);
    expect(signupStepIndex(signupReduce(otp, { type: 'verified', token: 't', existing: [] }))).toBe(2);
    const assistedCenter = run('assisted', { type: 'started', signupId: 'u', mode: 'assisted' });
    expect(signupStepIndex(assistedCenter)).toBe(1);
    expect(signupStepIndex(signupReduce(assistedCenter, { type: 'completed', status: 'awaiting_approval' }))).toBe(2);
  });
});
