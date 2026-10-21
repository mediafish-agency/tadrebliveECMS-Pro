import { describe, expect, it } from 'vitest';
import { PLATFORM_KPI_KEYS, SAAS_ORDER_RECONCILE_FINDINGS, SAAS_RECONCILE_MISMATCHES, type PlatformAlertItem, type PlatformKpi } from '@ecms/shared';
import { decodeJson } from '../../../engine/domain/url-state';
import {
  KPI_GROUPS, KPI_META, KPI_SECOND_LINE, addDays, alertFromRecord, alertSubjectLink, alertSubjectText, fallbackDashboard, funnelRows, kpiByKey, kpiDelta,
  kpiGroups, kpiTone, leadStatusRows, niceMax, orderedKpis, plotGeometry, seriesPoints, sortAlerts, vitalRating,
} from './dashboard-figures';

const kpi = (key: PlatformKpi['key'], value: number | null, previous: number | null = null): PlatformKpi => ({ key, unit: KPI_META[key].unit, value, previous });
const alert = (over: Partial<PlatformAlertItem>): PlatformAlertItem => ({
  id: 1, kind: 'otp_budget', severity: 'warning', subject: 'signup', firstAt: '2026-10-09T08:00:00Z', lastAt: '2026-10-09T09:00:00Z', count: 1, details: {}, ...over,
});

describe('KPI tiles', () => {
  it('two rows of five: money, then centers and conversion; every KPI key is a tile or a second line, once', () => {
    expect(KPI_GROUPS.map((g) => g.keys.length)).toEqual([5, 5]);
    const shown = [...KPI_GROUPS.flatMap((g) => g.keys), ...Object.values(KPI_SECOND_LINE)];
    expect([...shown].sort()).toEqual([...PLATFORM_KPI_KEYS].sort());
    for (const g of KPI_GROUPS) for (const k of g.keys) expect(KPI_META[k].group).toBe(g.key);
  });

  it('kpiGroups fills a missing KPI with «unknown» (null) and keeps the row order', () => {
    const rows = kpiGroups([kpi('outstanding', 2280), kpi('mrr_gross', 14820)]);
    expect(rows.map((r) => r.key)).toEqual(['revenue', 'centers']);
    expect(rows[0]!.kpis.map((k) => [k.key, k.value])).toEqual([['mrr_gross', 14820], ['mrr_net', null], ['arr', null], ['collected_month', null], ['outstanding', 2280]]);
    expect(kpiByKey([kpi('conversion_90d', 41.2)]).get('conversion_90d')!.value).toBe(41.2);
    expect(orderedKpis(null)).toHaveLength(PLATFORM_KPI_KEYS.length);
  });

  it('the trend: % against 30 days earlier, one decimal; unknown or a zero base → none', () => {
    expect(kpiDelta(120, 100)).toBe(20);
    expect(kpiDelta(90, 120)).toBe(-25);
    expect(kpiDelta(1, 3)).toBe(-66.7);
    expect(kpiDelta(5, 0)).toBeNull();
    expect(kpiDelta(null, 3)).toBeNull();
    expect(kpiDelta(3, null)).toBeNull();
  });

  it('red only for money owed; amber for trials about to end and churn; charcoal otherwise and for zero / unknown', () => {
    expect(kpiTone(kpi('outstanding', 2280))).toBe('bad');
    expect(kpiTone(kpi('outstanding', 0))).toBe('primary');
    expect(kpiTone(kpi('trials_ending_7d', 3))).toBe('warn');
    expect(kpiTone(kpi('churn_30d', 2.1))).toBe('warn');
    expect(kpiTone(kpi('mrr_gross', 14820))).toBe('primary');
    expect(kpiTone(kpi('collected_month', null))).toBe('primary');
  });
});

describe('the 90-day series', () => {
  it('oldest first; a day without the measure counts 0', () => {
    const pts = seriesPoints([{ day: '2026-10-02', metrics: { paying: 4 } }, { day: '2026-10-01', metrics: {} }], 'paying');
    expect(pts).toEqual([{ day: '2026-10-01', value: 0 }, { day: '2026-10-02', value: 4 }]);
    expect(seriesPoints(null, 'paying')).toEqual([]);
  });

  it('a clean axis maximum', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(12)).toBe(20);
    expect(niceMax(15130)).toBe(20000);
    expect(niceMax(2400)).toBe(2500);
  });

  it('the line runs across the box, the baseline at the bottom', () => {
    const g = plotGeometry([{ day: 'a', value: 0 }, { day: 'b', value: 5 }, { day: 'c', value: 10 }], 300, 100);
    expect(g.max).toBe(10);
    expect(g.xy).toEqual([{ x: 0, y: 100 }, { x: 150, y: 50 }, { x: 300, y: 0 }]);
    expect(g.line).toBe('M0 100 L150 50 L300 0');
    expect(g.area.endsWith('L300 100 L0 100 Z')).toBe(true);
    expect(plotGeometry([], 300, 100).line).toBe('');
    expect(plotGeometry([{ day: 'a', value: 3 }], 300, 100).xy[0]!.x).toBe(150);
  });
});

describe('funnel and leads', () => {
  it('the funnel in step order with bar lengths (% of the widest) and the share of the previous step', () => {
    const rows = funnelRows({ days: 30, steps: [{ step: 'verified', count: 40 }, { step: 'started', count: 80 }, { step: 'paid', count: 0 }] });
    expect(rows.map((r) => r.step)).toEqual(['started', 'verified', 'provisioned', 'first_login', 'paid']);
    expect(rows.map((r) => r.pct)).toEqual([100, 50, 0, 0, 0]);
    expect(rows.map((r) => r.fromPrevious)).toEqual([null, 50, 0, null, null]);
  });

  it('leads by status in pipeline order, zero rows kept', () => {
    const rows = leadStatusRows([{ status: 'won', count: 2 }, { status: 'new', count: 8 }]);
    expect(rows.map((r) => r.status)).toEqual(['new', 'contacted', 'demo_scheduled', 'qualified', 'won', 'lost', 'spam']);
    expect(rows.find((r) => r.status === 'won')!.pct).toBe(25);
    expect(rows.find((r) => r.status === 'lost')!.pct).toBe(0);
  });
});

describe('Web Vitals ratings (p75 thresholds)', () => {
  it('good / needs improvement / poor / unknown', () => {
    expect(vitalRating('lcp', 2500)).toBe('good');
    expect(vitalRating('lcp', 3000)).toBe('needs');
    expect(vitalRating('lcp', 4001)).toBe('poor');
    expect(vitalRating('inp', 230)).toBe('needs');
    expect(vitalRating('cls', 0.04)).toBe('good');
    expect(vitalRating('cls', null)).toBe('unknown');
  });
});

describe('alerts', () => {
  it('critical first, then the most recent', () => {
    const sorted = sortAlerts([
      alert({ id: 1, severity: 'info', lastAt: '2026-10-09T10:00:00Z' }),
      alert({ id: 2, severity: 'critical', lastAt: '2026-10-01T10:00:00Z' }),
      alert({ id: 3, severity: 'warning', lastAt: '2026-10-08T10:00:00Z' }),
      alert({ id: 4, severity: 'warning', lastAt: '2026-10-09T10:00:00Z' }),
    ]);
    expect(sorted.map((a) => a.id)).toEqual([2, 4, 3, 1]);
  });

  it('an ops-alert engine record as an alert item (unknown severity → info)', () => {
    expect(alertFromRecord({ id: 7, kind: 'otp_budget', severity: 'loud', subject: 'signup', lastAt: '2026-10-09T09:00:00Z', count: '3' })).toEqual({
      id: 7, kind: 'otp_budget', severity: 'info', subject: 'signup', firstAt: '2026-10-09T09:00:00Z', lastAt: '2026-10-09T09:00:00Z', count: 3, details: {},
    });
  });

  it('a subject reads as a center number or an OTP purpose; slugs and codes stay as they are', () => {
    expect(alertSubjectText('t:9')).toEqual({ key: 'platform.alerts.center', params: { id: '9' } });
    expect(alertSubjectText('find_center')).toEqual({ key: 'platform.alerts.purposes.find_center', params: {} });
    expect(alertSubjectText('admin')).toBeNull();
  });

  it('the subjects the API raises read in words: a billing system error, the platform site, a scheduled page or post', () => {
    expect(alertSubjectText('odoo:timeout', 'otp_failure_rate')).toEqual({ key: 'platform.settings.odoo.errors.timeout', params: {} });
    expect(alertSubjectText('platform', 'purge_failed')).toEqual({ key: 'platform.alerts.subjects.platform', params: {} });
    // a center whose slug happens to be «platform» is not the platform site
    expect(alertSubjectText('platform', 'reserved_slug_collision')).toBeNull();
    expect(alertSubjectText('page:4', 'cms_publish_failed')).toEqual({ key: 'platform.alerts.subjects.page', params: { id: '4' } });
    expect(alertSubjectText('post:12', 'cms_publish_failed')).toEqual({ key: 'platform.alerts.subjects.post', params: { id: '12' } });
    expect(alertSubjectText('page:4', 'purge_failed')).toBeNull();
  });

  it('a billing system code never shows alone: an unknown error after its label, a finding in words and its number', () => {
    expect(alertSubjectText('odoo:something_new')).toEqual({ key: 'platform.alerts.subjects.odoo', params: {}, ref: 'something_new' });
    expect(alertSubjectText('missing_in_odoo:INV-2026-0003', 'billing_reconcile'))
      .toEqual({ key: 'platform.billing.reconcile.kinds.missing_in_odoo', params: {}, ref: 'INV-2026-0003' });
    expect(alertSubjectText('ecms_paid_odoo_unpaid:INV-2026-0004', 'billing_reconcile'))
      .toEqual({ key: 'platform.billing.reconcile.kinds.ecms_paid_odoo_unpaid', params: {}, ref: 'INV-2026-0004' });
    expect(alertSubjectText('order_void_in_odoo:ORD-2026-0001', 'billing_reconcile'))
      .toEqual({ key: 'platform.billing.reconcile.orderKinds.order_void_in_odoo', params: {}, ref: 'ORD-2026-0001' });
    expect(alertSubjectText('odoo_open_ecms_void:ORD-2026-0002', 'billing_reconcile'))
      .toEqual({ key: 'platform.billing.reconcile.orderKinds.odoo_open_ecms_void', params: {}, ref: 'ORD-2026-0002' });
    // only billing_reconcile subjects are findings; an unknown head stays as it is
    expect(alertSubjectText('missing_in_odoo:INV-2026-0003', 'billing_paused')).toBeNull();
    expect(alertSubjectText('order_brand_new:7', 'billing_reconcile')).toBeNull();
    // the billing system's other open order (billing-worker.ts create_order), an order's finding in the orders' words
    expect(alertSubjectText('order_open_unknown:7', 'billing_reconcile')).toEqual({ key: 'platform.alerts.subjects.orderOpenUnknown', params: {}, ref: '7' });
    expect(alertSubjectText('missing_in_odoo:ORD-2026-000001', 'billing_reconcile'))
      .toEqual({ key: 'platform.billing.reconcile.orderKinds.missing_in_odoo', params: {}, ref: 'ORD-2026-000001' });
    expect(alertSubjectText('ecms_paid_odoo_unpaid:x1', 'billing_reconcile', { order: true }))
      .toEqual({ key: 'platform.billing.reconcile.orderKinds.ecms_paid_odoo_unpaid', params: {}, ref: 'x1' });
  });

  it('every key a subject can read as exists in both languages', async () => {
    const { readFileSync } = await import('node:fs');
    const keys = [
      'platform.alerts.subjects.odoo',
      ...SAAS_RECONCILE_MISMATCHES.map((k) => `platform.billing.reconcile.kinds.${k}`),
      ...[...SAAS_ORDER_RECONCILE_FINDINGS, 'odoo_open_ecms_void'].map((k) => `platform.billing.reconcile.orderKinds.${k}`),
    ];
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as unknown;
      for (const k of keys) {
        const v = k.split('.').slice(1).reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], texts);
        expect(v, `${lang}: ${k}`).toEqual(expect.any(String));
      }
    }
  });

  it('a subject links to its center: t:<id> → the center page, a slug → the centers list searched for it', () => {
    expect(alertSubjectLink(alert({ kind: 'shadow_transition', subject: 't:9' }))).toEqual({ link: '/m/tenant/9', query: null });
    const slug = alertSubjectLink(alert({ kind: 'reserved_slug_collision', subject: 'admin' }))!;
    expect(slug.link).toBe('/m/tenant');
    expect(decodeJson(slug.query!['q'])).toEqual([{ kind: 'field', field: 'slug', values: [{ value: 'admin', label: 'admin', op: '=' }] }]);
    expect(alertSubjectLink(alert({ kind: 'otp_budget', subject: 'signup' }))).toBeNull();
    expect(alertSubjectLink(alert({ kind: 'tenant_without_subscription', subject: '' }))).toBeNull();
  });
});

describe('fallbackDashboard: what the engine answers while GET API.platform.dashboard is missing', () => {
  it('trials, paying centers, trials ending, leads by status and alerts; money and conversion stay unknown', () => {
    const d = fallbackDashboard({
      subscriptionsByState: [{ key: ['trialing'], count: 4 }, { key: ['active'], count: 9 }],
      paying: 6, trialsEnding7d: 2,
      leadsByStatus: [{ key: ['new'], count: 3 }, { key: ['bogus'], count: 1 }],
      alerts: [alert({ id: 1, severity: 'info' }), alert({ id: 2, severity: 'critical' })],
      now: '2026-10-09T09:00:00Z',
    });
    const by = Object.fromEntries(d.kpis.map((k) => [k.key, k.value]));
    expect(by).toMatchObject({ trials: 4, paying_centers: 6, trials_ending_7d: 2, mrr_gross: null, conversion_30d: null, outstanding: null });
    expect(d.leadsByStatus).toEqual([{ status: 'new', count: 3 }]);
    expect(d.alerts.map((a) => a.id)).toEqual([2, 1]);
    expect(d.series).toEqual([]);
    expect(d.webVitals.samples).toBe(0);
  });

  it('addDays on Cairo calendar dates', () => {
    expect(addDays('2026-10-09', 7)).toBe('2026-10-16');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
