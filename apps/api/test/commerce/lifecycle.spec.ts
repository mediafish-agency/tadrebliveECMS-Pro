/**
 * The lifecycle's date rules (commerce/lifecycle/lifecycle.ts) together with the shared state table
 * (nextSubscriptionState): which timer is due, the windows a move opens, the days left, and the billing-OFF semantics of
 * Phase 1 (§4.2 rule 6: a trial ends in past_due with full access; nothing restricts while enforcement is off; shadow
 * only records).
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LIFECYCLE, accessFor, nextSubscriptionState, type TransitionContext } from '@ecms/shared';
import { daysBetween, daysLeft, dueEvent, exemptOver, payOffered, timersOnMove, type LifecycleDates } from '../../src/commerce/lifecycle/lifecycle.js';

const base: LifecycleDates = {
  state: 'trialing', billingMode: 'invoice', trialEndsAt: '2026-10-22', currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null,
};
const LC = DEFAULT_LIFECYCLE;

describe('due timer events', () => {
  it('a trial is over ON trial_ends_at (start + 14 days)', () => {
    expect(dueEvent(base, '2026-10-21')).toBeNull();
    expect(dueEvent(base, '2026-10-22')).toBe('trial_end');
    expect(dueEvent(base, '2026-11-30')).toBe('trial_end');
  });

  it('a paid period ends the day AFTER current_period_end (inclusive end)', () => {
    const s: LifecycleDates = { ...base, state: 'active', trialEndsAt: null, currentPeriodEnd: '2026-11-30' };
    expect(dueEvent(s, '2026-11-30')).toBeNull();
    expect(dueEvent(s, '2026-12-01')).toBe('period_end');
  });

  it('grace, read-only and locked windows; founding has none', () => {
    expect(dueEvent({ ...base, state: 'past_due', graceEndsAt: '2026-10-25' }, '2026-10-25')).toBe('grace_end');
    expect(dueEvent({ ...base, state: 'read_only', readOnlyEndsAt: '2026-11-01' }, '2026-11-01')).toBe('read_only_end');
    expect(dueEvent({ ...base, state: 'cancelled', readOnlyEndsAt: '2026-11-01' }, '2026-11-01')).toBe('read_only_end');
    expect(dueEvent({ ...base, state: 'locked', lockedEndsAt: '2026-12-01' }, '2026-12-01')).toBe('locked_end');
    expect(dueEvent({ ...base, state: 'ended' }, '2030-01-01')).toBeNull();
    expect(dueEvent({ ...base, billingMode: 'free', state: 'active' }, '2030-01-01')).toBeNull();
    expect(dueEvent({ ...base, billingMode: 'free' }, '2030-01-01')).toBeNull();
  });
});

describe('windows opened by a move', () => {
  it('grace after a trial is anchored on the scheduled trial end (a late tick never lengthens it)', () => {
    expect(timersOnMove(base, 'past_due', '2026-10-24', LC)).toEqual({ graceEndsAt: '2026-10-25' });
    const paid: LifecycleDates = { ...base, state: 'active', currentPeriodEnd: '2026-11-30' };
    expect(timersOnMove(paid, 'past_due', '2026-12-01', LC)).toEqual({ graceEndsAt: '2026-12-08' });
  });

  it('restrictions start on the day of the move', () => {
    expect(timersOnMove({ ...base, state: 'past_due' }, 'read_only', '2026-10-26', LC)).toEqual({ readOnlyEndsAt: '2026-11-02' });
    expect(timersOnMove({ ...base, state: 'read_only' }, 'locked', '2026-11-02', LC)).toEqual({ lockedEndsAt: '2026-12-02' });
    expect(timersOnMove({ ...base, state: 'active' }, 'cancelled', '2026-12-01', LC)).toEqual({ readOnlyEndsAt: '2026-12-31' });
    expect(timersOnMove({ ...base, state: 'locked' }, 'ended', '2026-12-02', LC)).toEqual({});
  });

  it('days left of the running window, never negative', () => {
    expect(daysBetween('2026-10-08', '2026-10-22')).toBe(14);
    expect(daysLeft(base, '2026-10-08')).toBe(14);
    expect(daysLeft(base, '2026-10-30')).toBe(0);
    expect(daysLeft({ ...base, state: 'past_due', graceEndsAt: '2026-10-25' }, '2026-10-23')).toBe(2);
    expect(daysLeft({ ...base, state: 'active' }, '2026-10-23')).toBeNull();
    expect(daysLeft({ ...base, billingMode: 'free', state: 'active' }, '2026-10-23')).toBeNull();
  });

  it('a way to pay offered 3 days ago; exempt until a date', () => {
    const now = new Date('2026-10-20T12:00:00Z');
    expect(payOffered(null, now, LC)).toBe(false);
    expect(payOffered(new Date('2026-10-18T12:00:00Z'), now, LC)).toBe(false);
    expect(payOffered(new Date('2026-10-17T12:00:00Z'), now, LC)).toBe(true);
    expect(exemptOver(null, '2026-10-20')).toBe(true);
    expect(exemptOver('2026-10-20', '2026-10-20')).toBe(false);
    expect(exemptOver('2026-10-19', '2026-10-20')).toBe(true);
  });
});

describe('billing OFF semantics through the shared state table', () => {
  const off: TransitionContext = { billingMode: 'invoice', enforcement: 'off', billingReady: false, payOffered: false, exemptOver: true };

  it('a trial that ends moves to past_due with FULL access (the banner, no restriction)', () => {
    const r = nextSubscriptionState('trialing', 'trial_end', off);
    expect(r).toEqual({ kind: 'move', from: 'trialing', to: 'past_due' });
    expect(accessFor('past_due')).toBe('full');
  });

  it('the grace end never restricts while enforcement is off: blocked, retried by later ticks', () => {
    expect(nextSubscriptionState('past_due', 'grace_end', off)).toEqual({ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'enforcement_off' });
  });

  it('shadow records what `on` would do; `on` needs billing ready AND a way to pay offered', () => {
    const ready = { ...off, billingReady: true, payOffered: true };
    expect(nextSubscriptionState('past_due', 'grace_end', { ...ready, enforcement: 'shadow' })).toEqual({ kind: 'shadow', from: 'past_due', to: 'read_only' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...ready, enforcement: 'on' })).toEqual({ kind: 'move', from: 'past_due', to: 'read_only' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...off, enforcement: 'on' })).toMatchObject({ kind: 'blocked', reason: 'billing_not_ready' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...ready, enforcement: 'on', payOffered: false })).toMatchObject({ kind: 'blocked', reason: 'no_way_to_pay' });
    expect(nextSubscriptionState('past_due', 'grace_end', { ...ready, enforcement: 'on', exemptOver: false })).toMatchObject({ kind: 'blocked', reason: 'exempt' });
  });

  it('a founding (free) subscription never moves', () => {
    expect(nextSubscriptionState('active', 'period_end', { ...off, billingMode: 'free', enforcement: 'on', billingReady: true, payOffered: true })).toEqual({ kind: 'none', from: 'active' });
  });
});
