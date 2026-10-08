/**
 * «اشتراك المركز» lifecycle (docs/SAAS-DESIGN.md §4.1 / §4.2): the transition table and the safety rules, checked
 * exhaustively over every state × event × guard combination against an oracle that restates the design literally.
 */
import { describe, expect, it } from 'vitest';
import {
  ACCESS_MODES, DEFAULT_LIFECYCLE, ENFORCEMENT_MODES, SUBSCRIPTION_EVENTS, SUBSCRIPTION_STATES, accessFor, isAccessRestriction, nextSubscriptionState,
  otpSendKey, saasMonthlyGross, saasNetOf, saasYearlySavingPct, handoffAudience,
  type EnforcementMode, type SubscriptionEvent, type SubscriptionState, type TransitionContext, type TransitionResult,
} from '../src/commerce.js';
import { DEFAULT_PLATFORM_SETTINGS } from '../src/platform-settings.js';

const BOOLS = [false, true] as const;

/** Every guard combination (billing mode, enforcement, readiness, pay offer, exemption, cancel flag). */
function* contexts(): Generator<TransitionContext> {
  for (const billingMode of ['free', 'invoice'] as const)
    for (const enforcement of ENFORCEMENT_MODES)
      for (const billingReady of BOOLS)
        for (const payOffered of BOOLS)
          for (const exemptOver of BOOLS)
            for (const cancelAtPeriodEnd of BOOLS) yield { billingMode, enforcement, billingReady, payOffered, exemptOver, cancelAtPeriodEnd };
}

/** §4.1, written out by hand: the state an event leads to before the safety rules (undefined = not applicable). */
function designTarget(s: SubscriptionState, e: SubscriptionEvent, cancel: boolean): SubscriptionState | undefined {
  if (e === 'paid') return s === 'active' ? undefined : 'active'; // paid on active only extends the period
  if (s === 'trialing' && e === 'trial_end') return 'past_due';
  if (s === 'active' && e === 'period_end') return cancel ? 'cancelled' : 'past_due';
  if (s === 'past_due' && e === 'grace_end') return 'read_only';
  if (s === 'read_only' && e === 'read_only_end') return 'locked';
  if (s === 'cancelled' && e === 'read_only_end') return 'ended';
  if (s === 'locked' && e === 'locked_end') return 'ended';
  return undefined;
}

/** §4.2: what must hold for a move that reduces access. */
function oracle(s: SubscriptionState, e: SubscriptionEvent, c: TransitionContext): TransitionResult {
  if (c.billingMode === 'free') return { kind: 'none', from: s }; // founding: always active, no timers
  const to = designTarget(s, e, !!c.cancelAtPeriodEnd);
  if (!to) return { kind: 'none', from: s };
  const restricts = ['read_only', 'cancelled'].includes(to) && accessFor(s) === 'full'
    || ['locked', 'ended'].includes(to) && accessFor(s) !== 'billing_only';
  if (!restricts) return { kind: 'move', from: s, to };
  if (c.enforcement === 'off') return { kind: 'blocked', from: s, to, reason: 'enforcement_off' };
  if (!c.billingReady) return { kind: 'blocked', from: s, to, reason: 'billing_not_ready' };
  const restrictOkTarget = to === 'read_only' || to === 'locked';
  if (restrictOkTarget && !c.payOffered) return { kind: 'blocked', from: s, to, reason: 'no_way_to_pay' };
  if (!c.exemptOver) return { kind: 'blocked', from: s, to, reason: 'exempt' };
  return c.enforcement === 'on' ? { kind: 'move', from: s, to } : { kind: 'shadow', from: s, to };
}

describe('accessFor (§4.3)', () => {
  it('maps every state to its access mode', () => {
    expect(Object.fromEntries(SUBSCRIPTION_STATES.map((s) => [s, accessFor(s)]))).toEqual({
      trialing: 'full', active: 'full', past_due: 'full', read_only: 'read_only', cancelled: 'read_only', locked: 'billing_only', ended: 'billing_only',
    });
    for (const s of SUBSCRIPTION_STATES) expect(ACCESS_MODES).toContain(accessFor(s));
  });

  it('orders access modes full > read_only > billing_only', () => {
    expect(isAccessRestriction('full', 'read_only')).toBe(true);
    expect(isAccessRestriction('read_only', 'billing_only')).toBe(true);
    expect(isAccessRestriction('full', 'billing_only')).toBe(true);
    expect(isAccessRestriction('billing_only', 'full')).toBe(false);
    expect(isAccessRestriction('read_only', 'read_only')).toBe(false);
  });
});

describe('nextSubscriptionState (§4.1 table + §4.2 safety rules)', () => {
  it('matches the design for every state × event × guard combination', () => {
    let n = 0;
    for (const s of SUBSCRIPTION_STATES)
      for (const e of SUBSCRIPTION_EVENTS)
        for (const c of contexts()) {
          expect(nextSubscriptionState(s, e, c), `${s} + ${e} ${JSON.stringify(c)}`).toEqual(oracle(s, e, c));
          n++;
        }
    expect(n).toBe(7 * 6 * 96);
  });

  const on: TransitionContext = { billingMode: 'invoice', enforcement: 'on', billingReady: true, payOffered: true, exemptOver: true };

  it('the happy paths', () => {
    expect(nextSubscriptionState('trialing', 'paid', on)).toEqual({ kind: 'move', from: 'trialing', to: 'active' });
    expect(nextSubscriptionState('trialing', 'trial_end', on)).toEqual({ kind: 'move', from: 'trialing', to: 'past_due' });
    expect(nextSubscriptionState('active', 'period_end', on)).toEqual({ kind: 'move', from: 'active', to: 'past_due' });
    expect(nextSubscriptionState('past_due', 'grace_end', on)).toEqual({ kind: 'move', from: 'past_due', to: 'read_only' });
    expect(nextSubscriptionState('read_only', 'read_only_end', on)).toEqual({ kind: 'move', from: 'read_only', to: 'locked' });
    expect(nextSubscriptionState('locked', 'locked_end', on)).toEqual({ kind: 'move', from: 'locked', to: 'ended' });
    expect(nextSubscriptionState('locked', 'paid', on)).toEqual({ kind: 'move', from: 'locked', to: 'active' }); // reactivation
    expect(nextSubscriptionState('active', 'period_end', { ...on, cancelAtPeriodEnd: true })).toEqual({ kind: 'move', from: 'active', to: 'cancelled' });
    expect(nextSubscriptionState('cancelled', 'read_only_end', on)).toEqual({ kind: 'move', from: 'cancelled', to: 'ended' });
  });

  it('a payment on an active subscription changes no state (it only extends the period)', () => {
    expect(nextSubscriptionState('active', 'paid', on)).toEqual({ kind: 'none', from: 'active' });
  });

  it('a founding (free) subscription never moves', () => {
    for (const s of SUBSCRIPTION_STATES) for (const e of SUBSCRIPTION_EVENTS) {
      expect(nextSubscriptionState(s, e, { ...on, billingMode: 'free' }).kind).toBe('none');
    }
  });

  it('billing off (Phase 1): a trial ends in past_due with full access, and nothing restricts', () => {
    const phase1: TransitionContext = { billingMode: 'invoice', enforcement: 'off', billingReady: false, payOffered: false, exemptOver: true };
    expect(nextSubscriptionState('trialing', 'trial_end', phase1)).toEqual({ kind: 'move', from: 'trialing', to: 'past_due' });
    expect(nextSubscriptionState('past_due', 'grace_end', phase1)).toEqual({ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'enforcement_off' });
  });

  it('shadow mode records what `on` would do, and leaves the state alone', () => {
    expect(nextSubscriptionState('past_due', 'grace_end', { ...on, enforcement: 'shadow' })).toEqual({ kind: 'shadow', from: 'past_due', to: 'read_only' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...on, enforcement: 'shadow', payOffered: false }))
      .toEqual({ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' });
  });

  it('no restriction without a way to pay, while exempt, or before billing is ready', () => {
    expect(nextSubscriptionState('read_only', 'read_only_end', { ...on, payOffered: false })).toMatchObject({ kind: 'blocked', reason: 'no_way_to_pay' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...on, exemptOver: false })).toMatchObject({ kind: 'blocked', reason: 'exempt' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...on, billingReady: false })).toMatchObject({ kind: 'blocked', reason: 'billing_not_ready' });
    // a cancellation is the owner's choice: no pay offer needed, but enforcement and billing still are
    expect(nextSubscriptionState('active', 'period_end', { ...on, payOffered: false, cancelAtPeriodEnd: true })).toMatchObject({ kind: 'move', to: 'cancelled' });
    expect(nextSubscriptionState('active', 'period_end', { ...on, enforcement: 'off', cancelAtPeriodEnd: true })).toMatchObject({ kind: 'blocked', reason: 'enforcement_off' });
  });

  it('never reduces access unless enforcement is on (property)', () => {
    for (const s of SUBSCRIPTION_STATES) for (const e of SUBSCRIPTION_EVENTS) for (const c of contexts()) {
      const r = nextSubscriptionState(s, e, c);
      if (r.kind !== 'move') continue;
      if (isAccessRestriction(accessFor(r.from), accessFor(r.to))) {
        expect(c.enforcement, `${s} + ${e}`).toBe<EnforcementMode>('on');
        expect(c.billingReady && c.exemptOver).toBe(true);
        if (r.to === 'read_only' || r.to === 'locked') expect(c.payOffered).toBe(true);
      }
    }
  });
});

describe('lifecycle defaults and money helpers', () => {
  it('timers follow decision 4 and match platform_settings.lifecycle', () => {
    expect(DEFAULT_LIFECYCLE).toMatchObject({ trialDays: 14, trialGraceDays: 3, paidGraceDays: 7, readOnlyDays: 7, lockedDays: 30, renewalLeadDaysMonthly: 7, renewalLeadDaysYearly: 14, offeredMinDays: 3 });
    expect(DEFAULT_PLATFORM_SETTINGS.lifecycle).toEqual(DEFAULT_LIFECYCLE);
    expect(Object.isFrozen(DEFAULT_LIFECYCLE)).toBe(true);
  });

  it('net of VAT-included prices (§3.4 examples) and the yearly saving', () => {
    expect(saasNetOf(1140)).toBe(1000);
    expect(saasNetOf(999)).toBe(876.32);
    expect(saasYearlySavingPct(500, 5000)).toBe(17);
    expect(saasYearlySavingPct(500, 6000)).toBe(0);
    expect(saasYearlySavingPct(null, 6000)).toBe(0);
    expect(saasMonthlyGross(1200, 'year')).toBe(100);
    expect(saasMonthlyGross(150, 'month')).toBe(150);
  });

  it('OTP send keys change with every resend; handoff audiences are per center', () => {
    expect(otpSendKey('c1', 1)).toBe('otp:c1:1');
    expect(otpSendKey('c1', 2)).not.toBe(otpSendKey('c1', 1));
    expect(handoffAudience(7)).toBe('handoff:t:7');
  });
});
