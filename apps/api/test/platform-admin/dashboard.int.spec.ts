/**
 * The /admin dashboard, badges and alert acknowledgement over HTTP, on a throw-away platform DB seeded with known
 * subscriptions, prices, events, signups, leads, Web Vitals, daily metrics and alerts (skipped without the local
 * Postgres). Every KPI is checked against the hand-computed figure, then what each role sees.
 */
import { startConsole, type ConsoleHarness } from './console-harness.js';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API, PLATFORM_KPI_KEYS, addDays, cairoToday, saasNetOf,
  type PlatformAlertAckResponse, type PlatformBadges, type PlatformDashboardDto, type PlatformKpiKey, type SubscriptionState,
} from '@ecms/shared';
import { platformDb } from '../../src/db/platform-db.js';
import {
  authHandoffs, leads, opsAlerts, platformAudit, platformMetricsDaily, saasAddons, saasInvoices, saasPayments, saasPlanPrices, saasPlans, saasSubscriptionAddons,
  saasSubscriptions, signups, subscriptionEvents, tenants, webVitalsDaily,
} from '../../src/db/platform.schema.js';

const h: ConsoleHarness | null = await startConsole();
const today = cairoToday();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const tag = Date.now().toString(36);

let seq = 0;
async function center(): Promise<number> {
  const n = ++seq;
  const [t] = await platformDb().insert(tenants).values({ slug: `a3dash${n}${tag}`, nameAr: `مركز ${n}`, dbName: `ecms_t_a3dash${n}_${tag}`, status: 'active' }).returning();
  return t!.id;
}

interface SubSeed {
  state: SubscriptionState;
  mode?: 'free' | 'invoice';
  price?: number | null;
  plan?: number;
  trialEndsAt?: string | null;
}

const kpiOf = (d: PlatformDashboardDto, key: PlatformKpiKey) => d.kpis.find((k) => k.key === key)!;

describe.skipIf(!h)('platform dashboard (integration)', () => {
  let monthly = 0;
  let yearly = 0;
  let standard = 0;
  let founding = 0;
  let warningAlert = 0;
  const tenantOf: Record<string, number> = {};

  const sub = async (name: string, s: SubSeed): Promise<{ tenantId: number; id: number }> => {
    const tenantId = await center();
    tenantOf[name] = tenantId;
    const [row] = await platformDb().insert(saasSubscriptions).values({
      tenantId, planId: s.plan ?? standard, billingMode: s.mode ?? 'invoice', priceId: s.price ?? null, state: s.state, trialEndsAt: s.trialEndsAt ?? null,
      period: s.price === yearly ? 'year' : s.price === monthly ? 'month' : null,
    }).returning();
    return { tenantId, id: row!.id };
  };
  const event = (s: { tenantId: number; id: number }, kind: string, at: Date, extra: Partial<typeof subscriptionEvents.$inferInsert> = {}) =>
    platformDb().insert(subscriptionEvents).values({ subscriptionId: s.id, tenantId: s.tenantId, kind, at, ...extra });

  beforeAll(async () => {
    const db = platformDb();
    [{ id: standard }] = (await db.select({ id: saasPlans.id }).from(saasPlans).where(eq(saasPlans.code, 'standard'))) as [{ id: number }];
    [{ id: founding }] = (await db.select({ id: saasPlans.id }).from(saasPlans).where(eq(saasPlans.code, 'founding'))) as [{ id: number }];
    [{ id: monthly }] = (await db.insert(saasPlanPrices).values({ planId: standard, period: 'month', amountGross: 1140 }).returning({ id: saasPlanPrices.id })) as [{ id: number }];
    [{ id: yearly }] = (await db.insert(saasPlanPrices).values({ planId: standard, period: 'year', amountGross: 11400 }).returning({ id: saasPlanPrices.id })) as [{ id: number }];

    // paying: 1140 + 950 (yearly ÷ 12) + 1140 + 950 = 4180 a month
    await sub('paying_monthly', { state: 'active', price: monthly });
    await sub('past_due_yearly', { state: 'past_due', price: yearly });
    const converted30 = await sub('converted_30', { state: 'active', price: monthly, trialEndsAt: addDays(today, -10) });
    await event(converted30, 'trial_started', daysAgo(24));
    await event(converted30, 'paid', daysAgo(12));
    const converted90 = await sub('converted_90', { state: 'active', price: yearly, trialEndsAt: addDays(today, -45) });
    await event(converted90, 'paid', daysAgo(50));
    await event(converted90, 'paid', daysAgo(5)); // a renewal: the conversion still dates from the FIRST payment (90d, not 30d)
    // not paying
    await sub('founding', { state: 'active', mode: 'free', plan: founding });
    await sub('trial_soon', { state: 'trialing', trialEndsAt: addDays(today, 3) });
    await sub('trial_later', { state: 'trialing', trialEndsAt: addDays(today, 20) });
    await sub('trial_lapsed_5d', { state: 'trialing', trialEndsAt: addDays(today, -5) }); // in its grace days, unpaid
    await sub('trial_lapsed_60d', { state: 'read_only', trialEndsAt: addDays(today, -60) });
    await sub('trial_lapsed_80d', { state: 'locked', trialEndsAt: addDays(today, -80) });
    const churned = await sub('churned', { state: 'cancelled', price: monthly });
    await event(churned, 'state_changed', daysAgo(5), { fromState: 'active', toState: 'cancelled' });
    const shadow = await sub('shadow', { state: 'active', price: null });
    await event(shadow, 'shadow_transition', daysAgo(3), { fromState: 'active', toState: 'read_only', shadow: true });
    await event(shadow, 'state_changed', daysAgo(3), { fromState: 'active', toState: 'read_only', shadow: true });
    const oldChurn = await sub('old_churn', { state: 'ended', price: monthly });
    await event(oldChurn, 'state_changed', daysAgo(45), { fromState: 'active', toState: 'ended' });

    // the funnel: 6 signups in the last 30 days (+1 older)
    const signup = async (status: typeof signups.$inferInsert['status'], extra: Partial<typeof signups.$inferInsert> = {}) =>
      (await db.insert(signups).values({ status, phoneE164: '+201000000000', ...extra }).returning({ id: signups.id }))[0]!.id;
    await signup('started');
    await signup('otp_sent');
    await signup('verified', { verifiedAt: daysAgo(1) });
    await signup('awaiting_approval', { verifiedAt: daysAgo(1) });
    const s5 = await signup('done', { verifiedAt: daysAgo(2), tenantId: tenantOf['trial_soon'] });
    await db.insert(authHandoffs).values({ jtiHash: `a3-${tag}-1`, tenantId: tenantOf['trial_soon']!, userLogin: '01000000000', signupId: s5, expiresAt: daysAgo(2), usedAt: daysAgo(2) });
    await signup('done', { verifiedAt: daysAgo(20), tenantId: tenantOf['converted_30'] });
    await signup('done', { verifiedAt: daysAgo(40), createdAt: daysAgo(40), tenantId: tenantOf['converted_90'] });

    await db.insert(leads).values([
      { kind: 'demo', name: 'عميل 1' }, { kind: 'contact', name: 'عميل 2' },
      { kind: 'demo', name: 'عميل 3', status: 'contacted' }, { kind: 'pricing', name: 'عميل 4', status: 'won' },
    ]);

    await db.insert(webVitalsDaily).values([
      { day: addDays(today, -1), hostKind: 'platform', pageType: 'home', metric: 'LCP', p75: 2000, count: 10 },
      { day: addDays(today, -2), hostKind: 'platform', pageType: 'pricing', metric: 'LCP', p75: 2600, count: 30 },
      { day: addDays(today, -1), hostKind: 'platform', pageType: 'home', metric: 'INP', p75: 150.4, count: 40 },
      { day: addDays(today, -1), hostKind: 'platform', pageType: 'home', metric: 'CLS', p75: 0.0512, count: 40 },
      { day: addDays(today, -1), hostKind: 'center', pageType: 'home', metric: 'LCP', p75: 9999, count: 500 },
      { day: addDays(today, -40), hostKind: 'platform', pageType: 'home', metric: 'LCP', p75: 9000, count: 500 },
    ]);

    await db.insert(platformMetricsDaily).values([
      { day: addDays(today, -30), metrics: { mrr_gross: 3000, mrr_net: 2631.58, arr: 36000, paying: 5, trialing: 2 } },
      { day: addDays(today, -1), metrics: { mrr_gross: 4180, paying: 4, bogus: 7 } as Record<string, number> },
      { day: addDays(today, -100), metrics: { mrr_gross: 1 } },
    ]);

    const alert = async (kind: string, severity: 'info' | 'warning' | 'critical', lastAt: Date, ackedAt: Date | null = null) =>
      (await db.insert(opsAlerts).values({ kind, severity, subject: tag, lastAt, firstAt: lastAt, ackedAt, details: { n: 1 } }).returning({ id: opsAlerts.id }))[0]!.id;
    warningAlert = await alert('otp_budget', 'warning', daysAgo(0.05));
    await alert('provisioning_failed', 'critical', daysAgo(2));
    await alert('purge_failed', 'info', daysAgo(0.01));
    await alert('reserved_slug_collision', 'critical', daysAgo(1), daysAgo(0.5));
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  }, 60_000);

  const dashboard = async (role: keyof ConsoleHarness['staff'] = 'owner') => {
    const r = await h!.call<PlatformDashboardDto>('GET', '/api/platform/dashboard', { token: h!.staff[role].token });
    expect(r.status, r.raw).toBe(200);
    return r.body;
  };

  it('computes every KPI from the live tables, with the 30-day-ago value for the trend', async () => {
    const d = await dashboard();
    expect(d.kpis.map((k) => k.key)).toEqual([...PLATFORM_KPI_KEYS]);
    const value = (k: PlatformKpiKey) => kpiOf(d, k).value;
    expect(value('mrr_gross')).toBe(4180);
    expect(value('mrr_net')).toBe(saasNetOf(4180));
    expect(value('mrr_net')).toBe(3666.67);
    expect(value('arr')).toBe(50160);
    expect(value('paying_centers')).toBe(4);
    expect(value('trials')).toBe(3);
    expect(value('trials_ending_7d')).toBe(1);
    expect(value('conversion_30d')).toBe(50); // paid 12 days ago vs ended 5 days ago unpaid
    expect(value('conversion_90d')).toBe(40); // 2 paid vs 3 ended unpaid (5, 60, 80 days ago)
    expect(value('churn_30d')).toBe(20); // 1 left (the shadow one does not count) ÷ 5 paying 30 days ago
    expect(value('collected_month')).toBeNull();
    expect(value('outstanding')).toBeNull();
    expect(kpiOf(d, 'mrr_gross')).toEqual({ key: 'mrr_gross', unit: 'egp', value: 4180, previous: 3000 });
    expect(kpiOf(d, 'paying_centers').previous).toBe(5);
    expect(kpiOf(d, 'trials').previous).toBe(2);
    expect(kpiOf(d, 'conversion_30d')).toMatchObject({ unit: 'pct', previous: null });
    expect(kpiOf(d, 'trials_ending_7d').unit).toBe('count');
    expect(Date.parse(d.computedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('collected this month / outstanding: null while billing was never used; then the current environment\'s payments and open invoices', async () => {
    const db = platformDb();
    const s = (await db.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantOf['paying_monthly']!)))[0]!;
    const env = process.env.ODOO_ENV === 'production' ? 'production' : 'test';
    const invoice = async (n: number, state: 'open' | 'paid', residual: number | null, environment: string = env) =>
      (await db.insert(saasInvoices).values({
        number: `SUB-2026-8${tag.slice(-3)}${n}`.slice(0, 15), tenantId: s.tenantId, subscriptionId: s.id, kind: 'renewal', planId: standard, priceId: monthly,
        period: 'month', periodStart: addDays(today, n * 40), periodEnd: addDays(today, n * 40 + 29), expectedGross: 1140, state, environment: environment as 'test',
        invoiceDate: today, dueDate: addDays(today, n * 40), amountResidual: residual,
      }).returning({ id: saasInvoices.id }))[0]!.id;
    const paid = await invoice(1, 'paid', 0);
    await db.insert(saasPayments).values([
      { invoiceId: paid, odooPaymentRef: `P-${tag}-1`, amount: 1140, method: 'card', paymentDate: today },
      { invoiceId: paid, odooPaymentRef: `P-${tag}-0`, amount: 99, method: 'bank', paymentDate: addDays(today, -40) }, // an earlier month
    ]);
    await invoice(2, 'open', 570);
    await invoice(3, 'open', 1140, env === 'test' ? 'production' : 'test'); // the other environment: not counted
    const value = async (k: PlatformKpiKey) => kpiOf(await dashboard(), k).value;
    expect(await value('collected_month')).toBe(1140);
    expect(await value('outstanding')).toBe(570);
    expect(kpiOf(await dashboard(), 'collected_month').unit).toBe('egp');
  });

  it('the funnel, the leads by status, the Web Vitals p75, the 90-day series and the open alerts', async () => {
    const d = await dashboard();
    expect(d.funnel).toEqual({
      days: 30,
      steps: [{ step: 'started', count: 6 }, { step: 'verified', count: 4 }, { step: 'provisioned', count: 2 }, { step: 'first_login', count: 1 }, { step: 'paid', count: 1 }],
    });
    expect(d.leadsByStatus).toEqual([
      { status: 'new', count: 2 }, { status: 'contacted', count: 1 }, { status: 'demo_scheduled', count: 0 }, { status: 'qualified', count: 0 },
      { status: 'won', count: 1 }, { status: 'lost', count: 0 }, { status: 'spam', count: 0 },
    ]);
    expect(d.webVitals).toEqual({ lcpMs: 2450, inpMs: 150, cls: 0.051, samples: 40 }); // (2000×10 + 2600×30) ÷ 40
    expect(d.series).toEqual([
      { day: addDays(today, -30), metrics: { mrr_gross: 3000, mrr_net: 2631.58, paying: 5, trialing: 2 } },
      { day: addDays(today, -1), metrics: { mrr_gross: 4180, paying: 4 } },
    ]);
    // open only (the acked one is gone), critical first, then by the latest occurrence
    expect(d.alerts.map((a) => [a.kind, a.severity])).toEqual([['provisioning_failed', 'critical'], ['otp_budget', 'warning'], ['purge_failed', 'info']]);
    expect(d.alerts[0]).toMatchObject({ subject: tag, count: 1, details: { n: 1 }, firstAt: expect.any(String), lastAt: expect.any(String) });
  });

  it('badges count new leads, signups awaiting approval and open alerts', async () => {
    const r = await h!.call<PlatformBadges>('GET', '/api/platform/badges', { token: h!.staff.owner.token });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ leadsNew: 2, signupsAwaiting: 1, alertsOpen: 3 });
  });

  it('each role sees only what it may read', async () => {
    const content = await dashboard('content');
    expect(content.kpis.every((k) => k.value === null && k.previous === null)).toBe(true);
    expect(content.series).toEqual([]);
    expect(content.funnel.steps).toEqual([]);
    expect(content.alerts).toEqual([]);
    expect(content.leadsByStatus.find((l) => l.status === 'new')?.count).toBe(2); // content reads leads
    expect(content.webVitals.lcpMs).toBe(2450);

    const sales = await dashboard('sales');
    expect(kpiOf(sales, 'mrr_gross').value).toBe(4180);
    expect(sales.funnel.steps).toHaveLength(5);
    expect(sales.alerts).toEqual([]);

    const support = await dashboard('support');
    expect(support.leadsByStatus).toEqual([]);
    expect(support.alerts).toHaveLength(3);

    const badges = async (role: keyof ConsoleHarness['staff']) => (await h!.call<PlatformBadges>('GET', '/api/platform/badges', { token: h!.staff[role].token })).body;
    expect(await badges('content')).toEqual({ leadsNew: 2, signupsAwaiting: 0, alertsOpen: 0 });
    expect(await badges('sales')).toEqual({ leadsNew: 2, signupsAwaiting: 1, alertsOpen: 0 });
    expect(await badges('accounting')).toEqual({ leadsNew: 0, signupsAwaiting: 0, alertsOpen: 3 });
  });

  it('acknowledging an alert closes it once, is audited, and leaves the next occurrence free to open a new one', async () => {
    const r = await h!.call<PlatformAlertAckResponse>('POST', API.platform.opsAlertAck(warningAlert), { token: h!.staff.accounting.token });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: warningAlert, kind: 'otp_budget', ackedBy: h!.staff.accounting.id, ackedAt: expect.any(String) });
    const audits = () => platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'ops_alert.acked')).orderBy(desc(platformAudit.id));
    expect((await audits())[0]).toMatchObject({ adminId: h!.staff.accounting.id, details: { alertId: warningAlert, kind: 'otp_budget', subject: tag } });

    const again = await h!.call<PlatformAlertAckResponse>('POST', API.platform.opsAlertAck(warningAlert), { token: h!.staff.owner.token });
    expect(again.status).toBe(200);
    expect(again.body.ackedBy).toBe(h!.staff.accounting.id);
    expect(await audits()).toHaveLength(1);
    expect((await h!.call<PlatformBadges>('GET', '/api/platform/badges', { token: h!.staff.owner.token })).body.alertsOpen).toBe(2);
    expect((await dashboard()).alerts.map((a) => a.id)).not.toContain(warningAlert);

    // the same kind + subject can open again (the partial unique index only covers open alerts)
    await platformDb().execute(sql`insert into ops_alerts (kind, severity, subject) values ('otp_budget', 'warning', ${tag})`);
    expect((await h!.call<PlatformBadges>('GET', '/api/platform/badges', { token: h!.staff.owner.token })).body.alertsOpen).toBe(3);

    const missing = await h!.call<{ code: string }>('POST', '/api/platform/ops-alerts/999999/ack', { token: h!.staff.owner.token });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('alert_not_found');
    expect((await h!.call('POST', '/api/platform/ops-alerts/abc/ack', { token: h!.staff.owner.token })).status).toBe(404);
  });

  it('Phase 10: the live MRR counts the packs in force at the add-on\'s price for the period, as the daily rollup', async () => {
    const db = platformDb();
    const [addon] = await db.select().from(saasAddons).where(eq(saasAddons.code, 'learning_storage_5gb'));
    const subOf = async (name: string) => (await db.select({ id: saasSubscriptions.id }).from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantOf[name]!)))[0]!.id;
    const added = await db.insert(saasSubscriptionAddons).values([
      { subscriptionId: await subOf('paying_monthly'), tenantId: tenantOf['paying_monthly']!, addonId: addon!.id, quantity: 2 }, // + 2 × 150 a month
      { subscriptionId: await subOf('past_due_yearly'), tenantId: tenantOf['past_due_yearly']!, addonId: addon!.id, quantity: 1 }, // + 1,500 ÷ 12 = 125
      { subscriptionId: await subOf('trial_soon'), tenantId: tenantOf['trial_soon']!, addonId: addon!.id, quantity: 3 }, // a trial pays nothing
    ]).returning({ id: saasSubscriptionAddons.id });
    try {
      expect(kpiOf(await dashboard(), 'mrr_gross').value).toBe(4180 + 300 + 125);
    } finally {
      await db.delete(saasSubscriptionAddons).where(inArray(saasSubscriptionAddons.id, added.map((r) => r.id)));
    }
    expect(kpiOf(await dashboard(), 'mrr_gross').value).toBe(4180);
  });
});
