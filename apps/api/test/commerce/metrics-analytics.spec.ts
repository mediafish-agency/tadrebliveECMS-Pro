/**
 * Pure parts of the dashboard metrics (MRR gross / net ÷ 1.14, yearly ÷ 12) and of the analytics relay and Web Vitals
 * intake (GA4 / Meta bodies, p75, the count-weighted merge, the bounded reservoir).
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { dailyMetrics, mrrOf, type MetricSubscription } from '../../src/commerce/metrics/metrics.js';
import { ga4Body, metaBody, type RelayEvent } from '../../src/commerce/analytics/relay.js';
import { RUM_MAX_KEYS, RUM_RESERVOIR, RumService, mergeP75, p75 } from '../../src/commerce/analytics/rum.js';

const sub = (o: Partial<MetricSubscription>): MetricSubscription => ({ state: 'active', billingMode: 'invoice', amountGross: 1140, period: 'month', ...o });

describe('platform metrics', () => {
  it('MRR: active and past_due billable subscriptions with a price; yearly ÷ 12; net = gross ÷ 1.14', () => {
    const subs = [
      sub({}), // 1140 / month
      sub({ state: 'past_due', amountGross: 11400, period: 'year' }), // 950 / month
      sub({ state: 'trialing' }), // a trial pays nothing yet
      sub({ state: 'read_only' }),
      sub({ amountGross: null }), // no price yet
      sub({ billingMode: 'free', amountGross: null, period: null }), // founding
    ];
    const m = mrrOf(subs);
    expect(m.gross).toBe(2090);
    expect(m.net).toBe(1833.33);
    expect(mrrOf([sub({ amountGross: 999 })])).toEqual({ gross: 999, net: 876.32 });
    expect(mrrOf([])).toEqual({ gross: 0, net: 0 });
  });

  it('a day row: ARR, state counts over billable subscriptions, founding apart', () => {
    const row = dailyMetrics([sub({}), sub({ state: 'trialing' }), sub({ state: 'trialing' }), sub({ state: 'past_due' }), sub({ billingMode: 'free', state: 'active' })],
      { signups: 3, conversions: 1, churned: 0, collected: 0 });
    expect(row).toMatchObject({ mrr_gross: 2280, mrr_net: 2000, arr: 27360, paying: 1, trialing: 2, past_due: 1, founding: 1, signups: 3, conversions: 1 });
  });
});

describe('analytics relay bodies', () => {
  const e: RelayEvent = {
    name: 'page_view', cid: 'cid.123456', page: '/pricing?plan=standard', referrer: 'https://google.com/', utm: { source: 'fb', campaign: 'launch' },
    marketing: false, at: Date.UTC(2026, 9, 8, 10, 0, 0),
  };

  it('GA4 Measurement Protocol: the cid, an absolute page, the utm as campaign params, no personal data', () => {
    const b = ga4Body(e) as { client_id: string; non_personalized_ads: boolean; events: { name: string; params: Record<string, unknown> }[] };
    expect(b.client_id).toBe('cid.123456');
    expect(b.non_personalized_ads).toBe(true);
    expect(b.events[0]!.name).toBe('page_view');
    expect(b.events[0]!.params).toMatchObject({ page_location: 'http://ecms.localhost:4300/pricing?plan=standard', page_referrer: 'https://google.com/', campaign_source: 'fb', campaign_name: 'launch' });
    expect(JSON.stringify(b)).not.toMatch(/ip|user_agent/);
  });

  it('Meta CAPI: mapped event names, the dedupe id, user data only as given', () => {
    const b = metaBody({ ...e, name: 'sign_up', marketing: true, fbp: 'fb.1.1.2', eventId: 'signup:x', userAgent: 'UA', ip: '203.0.113.9' }) as { data: Record<string, unknown>[] };
    expect(b.data[0]).toMatchObject({ event_name: 'StartTrial', event_id: 'signup:x', action_source: 'website', user_data: { fbp: 'fb.1.1.2', client_user_agent: 'UA', client_ip_address: '203.0.113.9' } });
    expect((metaBody({ ...e, name: 'generate_lead' }) as { data: { event_name: string }[] }).data[0]!.event_name).toBe('Lead');
  });
});

describe('Web Vitals aggregation', () => {
  it('p75 (nearest rank) and a count-weighted merge', () => {
    expect(p75([])).toBe(0);
    expect(p75([100])).toBe(100);
    expect(p75([400, 100, 300, 200])).toBe(300);
    expect(p75(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(75);
    expect(mergeP75(null, { p75: 2000, count: 10 })).toEqual({ p75: 2000, count: 10 });
    expect(mergeP75({ p75: 1000, count: 30 }, { p75: 2000, count: 10 })).toEqual({ p75: 1250, count: 40 });
  });

  it('the reservoir and the number of keys are bounded', () => {
    const rum = new RumService();
    for (let i = 0; i < RUM_RESERVOIR * 3; i++) rum.record({ metric: 'LCP', value: 1000 + (i % 100), pageType: 'home' }, 'platform');
    const buckets = (rum as unknown as { buckets: Map<string, { values: number[]; seen: number }> }).buckets;
    const b = [...buckets.values()][0]!;
    expect(b.values.length).toBe(RUM_RESERVOIR);
    expect(b.seen).toBe(RUM_RESERVOIR * 3);
    for (let i = 0; i < RUM_MAX_KEYS + 50; i++) rum.record({ metric: 'CLS', value: 0.1, pageType: `p-${i}` }, 'center');
    expect(buckets.size).toBe(RUM_MAX_KEYS);
    expect(rum.record({ metric: 'INP', value: 100, pageType: 'one-too-many' }, 'platform')).toBe(false);
    // values are capped: CLS (unitless) at 10, times at 60 s
    const fresh = new RumService();
    fresh.record({ metric: 'INP', value: 999_999, pageType: 'home' }, 'platform');
    fresh.record({ metric: 'CLS', value: 99, pageType: 'home' }, 'platform');
    const values = [...(fresh as unknown as { buckets: Map<string, { values: number[] }> }).buckets.values()].map((x) => x.values[0]);
    expect(values).toEqual([60_000, 10]);
  });
});
