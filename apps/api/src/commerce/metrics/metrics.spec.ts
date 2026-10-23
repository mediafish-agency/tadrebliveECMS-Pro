/**
 * Phase 10 — the MRR counts the packs in force (docs/PHASE10-PLANS-PLAN.md §3.6 flow 12): a pack's price per period
 * with its subscription's plan price (a yearly one ÷ 12), only for the paying subscriptions; `mrr_addons` is the packs'
 * part of `mrr_gross` and `packs` the packs in force. Without packs every figure is the one before Phase 10.
 */
import { describe, expect, it } from 'vitest';
import { dailyMetrics, mrrAddonsOf, mrrOf, type MetricSubscription } from './metrics.js';

const sub = (o: Partial<MetricSubscription>): MetricSubscription => ({ state: 'active', billingMode: 'invoice', amountGross: 1640, period: 'month', ...o });
const day = { signups: 0, conversions: 0, churned: 0, collected: 0 };

describe('platform metrics with packs (Phase 10)', () => {
  it('a monthly Learning plan with 2 packs counts 1,640 + 2 × 150; a yearly one with a pack (16,400 + 1,500) ÷ 12', () => {
    const subs = [
      sub({ addonsGross: 300, packs: 2 }), // 1,640 + 300 a month
      sub({ amountGross: 16400, period: 'year', addonsGross: 1500, packs: 1 }), // 1,366.67 + 125 a month
    ];
    expect(mrrAddonsOf(subs)).toEqual({ gross: 425, packs: 3 });
    const m = mrrOf(subs);
    expect(m.gross).toBe(3431.67);
    expect(m.net).toBe(3010.24);
  });

  it('packs of a trial, a read-only, a founding center or a subscription without a price count nothing', () => {
    const subs = [
      sub({ state: 'trialing', addonsGross: 150, packs: 1 }),
      sub({ state: 'read_only', addonsGross: 150, packs: 1 }),
      sub({ billingMode: 'free', amountGross: null, period: null, addonsGross: 150, packs: 1 }),
      sub({ amountGross: null, addonsGross: 150, packs: 1 }),
    ];
    expect(mrrAddonsOf(subs)).toEqual({ gross: 0, packs: 0 });
    expect(mrrOf(subs)).toEqual({ gross: 0, net: 0 });
  });

  it('without packs every figure is the one before Phase 10 (the shape of mrrOf too)', () => {
    const subs = [sub({ amountGross: 1140 }), sub({ state: 'past_due', amountGross: 11400, period: 'year' })];
    expect(mrrOf(subs)).toEqual({ gross: 2090, net: 1833.33 });
    expect(mrrAddonsOf(subs)).toEqual({ gross: 0, packs: 0 });
  });

  it('a day row: mrr_gross with the packs, mrr_addons their part, packs the count; ARR = 12 ×', () => {
    const row = dailyMetrics([sub({ addonsGross: 450, packs: 3 }), sub({ amountGross: 1140 }), sub({ state: 'trialing' })], day);
    expect(row).toMatchObject({ mrr_gross: 1640 + 450 + 1140, mrr_addons: 450, packs: 3, arr: (1640 + 450 + 1140) * 12, paying: 2, trialing: 1 });
  });
});
