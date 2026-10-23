/**
 * «اشتراك المركز» end to end (integration: throw-away platform DB, two real center databases `ecms_t_a1…` dropped
 * afterwards, the fake Odoo over HTTP for the readiness ping):
 *  - the console's explicit choice (founding) and the default (a standard trial: a center created after the founding
 *    cutoff is never founding); tenants.plan stays the legacy 'trial', source 'console'; founding needs
 *    subscription:override (support: 403); a lead conversion (leadId) needs lead:update, links the lead and wins it;
 *  - founding is never invoiceable and never moves (overrides included);
 *  - GET /api/subscription: the owner only, on the center host;
 *  - the admin overrides (reason required, audited in platform_audit AND subscription_events);
 *  - plans and prices through the engine: the JSON re-checks, protected plans, one active price per period, a referenced
 *    price is immutable (an edit makes a new row), the site epoch bump, GET /api/public/saas-plans;
 *  - the lifecycle tick with billing OFF (trial end → past_due, full access; grace end blocked), then shadow (an event +
 *    an alert, access untouched) and on (read_only, tenants.access + the resolver invalidated: /api/boot says so).
 */
import { PLATFORM, centerHost, eventually, freshIp, runSlug, startHarness, tenantBySlug } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  API, SITE_SCOPE_PLATFORM, addDays, cairoToday, type BootResponse, type CenterSubscriptionView, type SaasPlansResponse, type SaasSubscriptionDetail,
} from '@ecms/shared';
import { LifecycleService } from '../../src/commerce/lifecycle/lifecycle.service.js';
import { saveOdooCredentials } from '../../src/commerce/odoo/credentials.js';
import { setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { assertInvoiceable, dueSubscriptionIds } from '../../src/commerce/subscriptions/subscriptions.service.js';
import { planByCode } from '../../src/commerce/plans/plans.service.js';
import { platformDb, withClient } from '../../src/db/platform-db.js';
import {
  leadActivities, leads, opsAlerts, platformAdmins, platformAudit, platformSettings, saasPlanPrices, saasSubscriptions, siteState, subscriptionEvents, tenants,
} from '../../src/db/platform.schema.js';
import { hashPassword } from '../../src/auth/password.js';
import { TenantsService } from '../../src/platform/tenants.service.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';
import { recordSitePurges } from '../fakes/fake-site-purge.js';

const h = await startHarness();
const odoo = await startFakeOdooServer(0);

const subOf = async (tenantId: number) => (await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)))[0]!;
const eventsOf = async (tenantId: number) => platformDb().select().from(subscriptionEvents).where(eq(subscriptionEvents.tenantId, tenantId)).orderBy(subscriptionEvents.id);
const epoch = async () => (await platformDb().select().from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM)))[0]?.epoch ?? 0;

describe.skipIf(!h.up)('plans, subscriptions and the lifecycle (integration)', () => {
  let admin: { id: number; token: string };
  const foundingSlug = runSlug('f');
  const standardSlug = runSlug('s');
  let founding = 0;
  let standard = 0;
  let ownerToken = '';
  let staffToken = '';
  const override = (tenantId: number, action: Parameters<typeof API.platform.subscriptions.action>[1], body: unknown) =>
    h.call<SaasSubscriptionDetail & { code?: string }>('POST', API.platform.subscriptions.action(tenantId, action), { token: admin.token, body });

  beforeAll(async () => {
    admin = await h.adminToken();
    setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
    await saveOdooCredentials({ publicKey: `pk_ecms_${'ab12'.repeat(8)}`, secret: 'fake-odoo-secret-value-0123456789', callbackSecret: null }, platformDb());
  });

  afterAll(async () => {
    setOdooClientOptionsForTests(null);
    await new Promise<void>((r) => odoo.server.close(() => r()));
    await h.dropAll();
  }, 120_000);

  it('the console: an explicit founding choice; no choice = a Learning-plan trial (Phase 10; never founding after the cutoff)', async () => {
    const r = await h.call<{ tenantId: number }>('POST', API.platform.tenants, {
      token: admin.token,
      body: { slug: foundingSlug, nameAr: 'مركز مؤسس', ownerName: 'مالك المركز', ownerPhone: '01022200001', ownerPassword: 'Owner-pw-2026', subscription: { planCode: 'founding' } },
    });
    expect(r.status).toBe(201);
    founding = r.body.tenantId;
    const created = await h.app.get(TenantsService).create(
      { slug: standardSlug, nameAr: 'مركز تجريبي', nameEn: null, plan: undefined, ownerName: 'مالك آخر', ownerPhone: '01022200002', ownerPassword: 'Owner-pw-2026' },
      { wait: true },
    );
    standard = created.tenantId;

    const f = await subOf(founding);
    expect(f).toMatchObject({ billingMode: 'free', state: 'active', trialEndsAt: null, period: null });
    expect((await planByCode('founding'))!.id).toBe(f.planId);
    const s = await subOf(standard);
    expect(s).toMatchObject({ billingMode: 'invoice', state: 'trialing', trialEndsAt: addDays(cairoToday(), 14) });
    expect((await planByCode('learning'))!.id).toBe(s.planId);

    const t = (await tenantBySlug(standardSlug))!;
    expect(t).toMatchObject({ plan: 'trial', source: 'console', access: 'full', signupId: null });
    const [cutoff] = await platformDb().select().from(platformSettings).where(eq(platformSettings.key, 'founding_cutoff'));
    expect(t.createdAt.getTime()).toBeGreaterThan(new Date(cutoff!.value as string).getTime());
    expect((await eventsOf(standard)).map((e) => [e.kind, e.toState, e.actor])).toEqual([['trial_started', 'trialing', 'system']]);
    expect((await eventsOf(founding)).map((e) => [e.kind, e.toState, e.actor])).toEqual([['state_changed', 'active', `admin:${admin.id}`]]);
    // an unknown plan is refused before anything is created
    const bad = await h.call<{ code: string }>('POST', API.platform.tenants, {
      token: admin.token, body: { slug: runSlug('x'), nameAr: 'مركز', ownerName: 'مالك', ownerPhone: '01022200003', subscription: { planCode: 'gold' } },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('plan_not_found');
  }, 120_000);

  it('founding is never invoiceable and never moves', async () => {
    const f = await subOf(founding);
    const plan = (await planByCode('founding'))!;
    expect(() => assertInvoiceable(f, plan)).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'plan_not_billable' }) }));
    expect(() => assertInvoiceable(f, { billable: true })).toThrow();
    // even with a past trial date planted, the tick never picks it up
    await platformDb().update(saasSubscriptions).set({ trialEndsAt: '2020-01-01' }).where(eq(saasSubscriptions.tenantId, founding));
    expect(await dueSubscriptionIds(platformDb(), cairoToday())).not.toContain(f.id);
    for (const [action, body] of [['force-state', { state: 'past_due' }], ['extend-trial', { days: 5 }], ['set-founding', { founding: true }]] as const) {
      const r = await override(founding, action, { reason: 'اختبار', ...body });
      expect(r.status, action).toBe(409);
      expect(r.body.code).toBe('subscription_override_invalid');
    }
    expect(await subOf(founding)).toMatchObject({ billingMode: 'free', state: 'active' });
  });

  it('a founding center needs subscription:override; a lead conversion (leadId) needs lead:update, links the lead and wins it', async () => {
    const [sup] = await platformDb().insert(platformAdmins).values({
      email: `a1-support-${Date.now().toString(36)}@test.local`, name: 'A1 support', role: 'support', passwordHash: await hashPassword('Platform-pw-123'),
    }).returning();
    const supportToken = await h.tokens.signAccess(sup!.id, 0, 'platform');
    const center = (tag: string, extra: Record<string, unknown> = {}) => ({
      slug: runSlug(tag), nameAr: 'مركز التحويل', ownerName: 'مالك المركز', ownerPhone: '01022200009', ownerPassword: 'Owner-pw-2026', ...extra,
    });
    const create = (token: string, body: ReturnType<typeof center>) => h.call<{ tenantId: number; code?: string; details?: Record<string, unknown> }>('POST', API.platform.tenants, { token, body });

    // support provisions centers (tenant:provision) but a founding one is a subscription override: 403 before anything exists
    const founding = center('sf', { subscription: { planCode: 'founding' } });
    const refused = await create(supportToken, founding);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'forbidden', details: { permission: 'subscription:override' } });
    expect(await tenantBySlug(founding.slug)).toBeFalsy();
    // a conversion writes the lead: support has no lead:update
    const [lead] = await platformDb().insert(leads).values({ kind: 'demo', name: 'عميل محتمل', phoneE164: '+201022200009', centerName: 'مركز التحويل' }).returning();
    const supportConvert = center('sl', { leadId: lead!.id });
    expect((await create(supportToken, supportConvert)).body).toMatchObject({ code: 'forbidden', details: { permission: 'lead:update' } });
    expect(await tenantBySlug(supportConvert.slug)).toBeFalsy();

    // an unknown lead: 422, nothing created
    const unknown = center('lu', { leadId: 999_999 });
    const missing = await create(admin.token, unknown);
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('lead_not_found');
    expect(await tenantBySlug(unknown.slug)).toBeFalsy();

    // the owner converts: leads.tenant_id + won + closed, one `status` activity by the admin, the audit names the lead
    const converts = center('lc', { leadId: lead!.id });
    const ok = await create(admin.token, converts);
    expect(ok.status).toBe(201);
    const [linked] = await platformDb().select().from(leads).where(eq(leads.id, lead!.id));
    expect(linked).toMatchObject({ tenantId: ok.body.tenantId, status: 'won' });
    expect(linked!.closedAt).toBeInstanceOf(Date);
    const acts = await platformDb().select().from(leadActivities).where(eq(leadActivities.leadId, lead!.id));
    expect(acts.map((a) => [a.kind, a.body, a.adminId])).toEqual([['status', 'won', admin.id]]);
    const [created] = await platformDb().select().from(platformAudit)
      .where(and(eq(platformAudit.action, 'tenant.created'), eq(platformAudit.tenantId, ok.body.tenantId)));
    expect(created!.details).toMatchObject({ leadId: lead!.id });
    // the same lead cannot convert into a second center (the create rolls back)
    const twice = center('l2', { leadId: lead!.id });
    const conflict = await create(admin.token, twice);
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('lead_converted');
    expect(await tenantBySlug(twice.slug)).toBeFalsy();
    await eventually(async () => ['active', 'failed'].includes((await tenantBySlug(converts.slug))?.status ?? '') || null);
  }, 120_000);

  it('GET /api/subscription: the owner on the center host; anyone else is refused', async () => {
    const t = (await tenantBySlug(standardSlug))!;
    const ownerId = await withClient(t.dbName, 'a1-test', async (c) => (await c.query<{ id: number }>('select id from users where is_owner')).rows[0]!.id);
    ownerToken = await h.centerToken(t.id, ownerId);
    const host = centerHost(standardSlug);
    const view = await h.call<CenterSubscriptionView>('GET', API.saas.subscription, { host, token: ownerToken });
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      state: 'trialing', access: 'full', billingMode: 'invoice', plan: { code: 'learning' }, daysLeft: 14, billingEnabled: false, contactWhatsApp: null,
      trialEndsAt: addDays(cairoToday(), 14),
      // Phase 10: the Learning trial's entitlements and 5 GB; a trial chooses at checkout (no mid-period change)
      planState: {
        entitlements: { learning: true, video: true, source: { learning: 'plan', video: 'plan' }, graceUntil: null }, learningGraceUntil: null, pendingPlan: null,
        nextPlan: null, addons: [], learningStorage: { usedBytes: 0, limitBytes: 5 * 1024 ** 3, baseBytes: 5 * 1024 ** 3, addonBytes: 0 },
        change: { available: false, blockedBy: 'trial' },
      },
    });
    // a staff member who is not the owner
    const staffId = await withClient(t.dbName, 'a1-test', async (c) => (await c.query<{ id: number }>(
      `insert into users (name, login, phone, password_hash) values ('موظف', '01022200009', '+201022200009', 'x') returning id`)).rows[0]!.id);
    staffToken = await h.centerToken(t.id, staffId);
    const staff = await h.call<{ code: string }>('GET', API.saas.subscription, { host, token: staffToken });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('owner_only');
    expect((await h.call('GET', API.saas.subscription, { host })).status).toBe(401);
    expect((await h.call('GET', API.saas.subscription, { host: PLATFORM, token: admin.token })).status).toBe(404);
    // a center's token does not open another center's subscription
    expect((await h.call('GET', API.saas.subscription, { host: centerHost(foundingSlug), token: ownerToken })).status).toBe(401);
  });

  it('the overrides: a reason is required; each one is audited in platform_audit and subscription_events', async () => {
    expect((await override(standard, 'extend-trial', { days: 7 })).status).toBe(422);
    expect((await h.call('POST', API.platform.subscriptions.action(standard, 'note'), { body: { reason: 'x' } })).status).toBe(401);

    const ext = await override(standard, 'extend-trial', { reason: 'طلب المالك', days: 7 });
    expect(ext.status).toBe(200);
    expect(ext.body.subscription.trialEndsAt).toBe(addDays(cairoToday(), 21));
    expect(ext.body.events[0]).toMatchObject({ kind: 'admin_override', actor: `admin:${admin.id}`, reason: 'طلب المالك', details: { action: 'extend-trial', days: 7 } });

    expect((await override(standard, 'exempt', { reason: 'أيام مجانية', exemptUntil: '2026-12-31' })).body.subscription.exemptUntil).toBe('2026-12-31');
    expect((await override(standard, 'exempt', { reason: 'تاريخ خطأ', exemptUntil: '2026-13-40' })).status).toBe(422);
    // a change at renewal needs a price for that period (the standard plan has none yet)
    expect((await override(standard, 'set-plan', { reason: 'سنوي', planCode: 'standard', period: 'year', when: 'renewal' })).status).toBe(409);
    expect((await override(standard, 'note', { reason: 'اتصل المالك بالدعم' })).body.events[0]).toMatchObject({ kind: 'note', reason: 'اتصل المالك بالدعم' });

    // founding and back: free and active, then a fresh trial — on the Learning plan (Phase 10)
    expect((await override(standard, 'set-founding', { reason: 'مركز شريك', founding: true })).body.subscription).toMatchObject({ billingMode: 'free', state: 'active', trialEndsAt: null });
    expect((await override(standard, 'set-founding', { reason: 'انتهت الشراكة', founding: false })).body.subscription).toMatchObject({ billingMode: 'invoice', state: 'trialing', trialEndsAt: addDays(cairoToday(), 14) });

    const audit = await platformDb().select().from(platformAudit).where(and(eq(platformAudit.tenantId, standard), sql`${platformAudit.action} like 'subscription.%'`)).orderBy(platformAudit.id);
    expect(audit.map((a) => a.action)).toEqual(['subscription.extend-trial', 'subscription.exempt', 'subscription.note', 'subscription.set-founding', 'subscription.set-founding']);
    expect(audit[0]!.details).toMatchObject({ reason: 'طلب المالك', from: 'trialing', to: 'trialing' });
    expect(audit.every((a) => a.adminId === admin.id || a.adminId === null)).toBe(true);
    const detail = await h.call<SaasSubscriptionDetail>('GET', API.platform.subscriptions.get(standard), { token: admin.token });
    expect(detail.body.events.map((e) => e.kind).slice(0, 2)).toEqual(['admin_override', 'admin_override']);
    expect(detail.body.subscription.plan).toMatchObject({ code: 'learning', billable: true });
    expect((await h.call('GET', API.platform.subscriptions.get(999_999), { token: admin.token })).status).toBe(404);
  });

  it('plans: the JSON is re-checked; founding / standard keep their code, billing and stay active; changes bump the site epoch', async () => {
    const standardPlan = (await planByCode('standard'))!;
    const foundingPlan = (await planByCode('founding'))!;
    const bad = await h.call<{ issues: { path: string; code: string }[] }>('POST', API.m('saas-plan'), {
      token: admin.token, body: { code: 'gold', name: { ar: '', en: 'Gold' } },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.issues[0]).toMatchObject({ path: 'name' });
    const tooMany = await h.call('POST', API.m('saas-plan'), {
      token: admin.token, body: { code: 'gold', name: { ar: 'ذهبية', en: 'Gold' }, features: Array.from({ length: 13 }, () => ({ icon: 'check', text: { ar: 'ميزة', en: 'x' } })) },
    });
    expect(tooMany.status).toBe(422);

    const before = await epoch();
    const site = await recordSitePurges(async () => epoch());
    try {
      const ok = await h.call<{ id: number }>('PATCH', API.record('saas-plan', standardPlan.id), {
        token: admin.token, body: { tagline: { ar: 'كل ما يحتاجه مركزك', en: 'All your center needs' } },
      });
      expect(ok.status).toBe(200);
      expect(await epoch()).toBeGreaterThan(before);
      // the one site epoch of cms/site-purge.ts: the purge leaves after the commit, with the committed epoch
      await site.waitFor(1);
      expect(site.seen[0]).toEqual({ scope: SITE_SCOPE_PLATFORM, epoch: await epoch(), committedEpoch: await epoch() });
    } finally {
      await site.close();
    }

    expect((await h.call<{ code: string }>('PATCH', API.record('saas-plan', standardPlan.id), { token: admin.token, body: { code: 'pro' } })).body.code).toBe('price_immutable');
    const archive = await h.call<{ code: string }>('POST', API.bulk('saas-plan'), { token: admin.token, body: { ids: [standardPlan.id], action: 'archive' } });
    expect(archive.body.code).toBe('price_immutable');
    expect((await planByCode('standard'))!.active).toBe(true);
    expect((await h.call<{ code: string }>('PATCH', API.record('saas-plan', foundingPlan.id), { token: admin.token, body: { billable: true } })).body.code).toBe('plan_not_billable');
  });

  it('prices: one active per plan and period; a referenced price is immutable (an edit inserts a new row); the public plans', async () => {
    const plan = (await planByCode('standard'))!;
    const p1 = await h.call<{ id: number }>('POST', API.m('saas-plan-price'), { token: admin.token, body: { planId: plan.id, period: 'month', amountGross: 1140 } });
    expect(p1.status).toBe(201);
    const p2 = await h.call<{ id: number }>('POST', API.m('saas-plan-price'), { token: admin.token, body: { planId: plan.id, period: 'month', amountGross: 999 } });
    expect(p2.status).toBe(201);
    const active = await platformDb().select().from(saasPlanPrices).where(and(eq(saasPlanPrices.planId, plan.id), eq(saasPlanPrices.active, true)));
    expect(active.map((p) => [p.id, p.amountGross, p.currency])).toEqual([[p2.body.id, 999, 'EGP']]);
    await h.call('POST', API.m('saas-plan-price'), { token: admin.token, body: { planId: plan.id, period: 'year', amountGross: 11400 } });

    // the subscription takes the monthly price (set-plan now): the price is referenced from here on
    const sp = await override(standard, 'set-plan', { reason: 'شهري', planCode: 'standard', period: 'month', when: 'now' });
    expect(sp.status).toBe(200);
    expect((await subOf(standard)).priceId).toBe(p2.body.id);

    const before = await epoch();
    const edit = await h.call<{ id: number; active: boolean }>('PATCH', API.record('saas-plan-price', p2.body.id), { token: admin.token, body: { amountGross: 1200 } });
    expect(edit.status).toBe(200);
    const [old] = await platformDb().select().from(saasPlanPrices).where(eq(saasPlanPrices.id, p2.body.id));
    expect(old).toMatchObject({ amountGross: 999, active: false });
    const [fresh] = await platformDb().select().from(saasPlanPrices).where(and(eq(saasPlanPrices.planId, plan.id), eq(saasPlanPrices.period, 'month'), eq(saasPlanPrices.active, true)));
    expect(fresh).toMatchObject({ amountGross: 1200, currency: 'EGP' });
    expect(fresh!.id).not.toBe(p2.body.id);
    expect((await subOf(standard)).priceId).toBe(p2.body.id); // the subscription keeps its price until an admin migrates it
    expect(await epoch()).toBeGreaterThan(before);
    // an unreferenced price is edited in place
    const inPlace = await h.call<{ amountGross: number }>('PATCH', API.record('saas-plan-price', fresh!.id), { token: admin.token, body: { amountGross: 1250 } });
    expect(inPlace.body.amountGross).toBe(1250);

    const pub = await h.call<SaasPlansResponse>('GET', API.saas.plans);
    expect(pub.status).toBe(200);
    expect(pub.headers['cache-control']).toBe('public, max-age=60');
    expect(pub.body.vatRate).toBe(0.14);
    // founding is hidden; Phase 10's migration 0018 adds the public Learning plan after it in the order
    expect(pub.body.plans.map((p) => p.code)).toEqual(['standard', 'learning']);
    expect(pub.body.plans[0]!.prices).toEqual([{ period: 'month', amountGross: 1250, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }]);
    expect(JSON.stringify(pub.body)).not.toMatch(/"id"|planId|odoo/);
    expect((await h.call('GET', API.saas.plans, { host: centerHost(standardSlug) })).status).toBe(404);
  });

  describe('the lifecycle tick', () => {
    const tick = () => h.app.get(LifecycleService).tick();
    const yesterday = () => addDays(cairoToday(), -1);

    it('billing OFF: a trial that ends moves to past_due with full access; the grace end never restricts', async () => {
      const trialEnd = yesterday();
      await platformDb().update(saasSubscriptions).set({ trialEndsAt: trialEnd, state: 'trialing' }).where(eq(saasSubscriptions.tenantId, standard));
      const r = await tick();
      expect(r).toMatchObject({ moved: 1, failed: 0 });
      expect(await subOf(standard)).toMatchObject({ state: 'past_due', graceEndsAt: addDays(trialEnd, 3) });
      expect((await tenantBySlug(standardSlug))!.access).toBe('full');
      const [last] = await platformDb().select().from(subscriptionEvents).where(eq(subscriptionEvents.tenantId, standard)).orderBy(desc(subscriptionEvents.id)).limit(1);
      expect(last).toMatchObject({ kind: 'state_changed', fromState: 'trialing', toState: 'past_due', actor: 'system', reason: 'trial_end', shadow: false });

      await platformDb().update(saasSubscriptions).set({ graceEndsAt: yesterday(), exemptUntil: null }).where(eq(saasSubscriptions.tenantId, standard));
      // enforcement off: a timer whose only move restricts is not even picked up
      expect(await dueSubscriptionIds(platformDb(), cairoToday(), { restrictions: false })).not.toContain((await subOf(standard)).id);
      expect(await dueSubscriptionIds(platformDb(), cairoToday())).toContain((await subOf(standard)).id);
      const r2 = await tick();
      expect(r2).toMatchObject({ checked: 0, moved: 0, blocked: 0 });
      expect((await subOf(standard)).state).toBe('past_due');
      // the owner's banner data: past_due, full access, no checkout while billing is off
      const view = await h.call<CenterSubscriptionView>('GET', API.saas.subscription, { host: centerHost(standardSlug), token: ownerToken });
      expect(view.body).toMatchObject({ state: 'past_due', access: 'full', billingEnabled: false });
    });

    it('shadow records what `on` would do (an event + an alert) and leaves access alone; `on` restricts', async () => {
      await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
      await putSetting('enforcement', 'shadow', platformDb());
      // billing ready = billing enabled + a fresh successful ping with portal payment
      const ping = await h.call<{ ok: boolean; billingReady: boolean }>('POST', API.platform.integrations.odooPing, { token: admin.token });
      expect(ping.body).toMatchObject({ ok: true, billingReady: true });
      // no way to pay offered yet → blocked even in shadow
      expect(await tick()).toMatchObject({ blocked: 1, shadow: 0 });
      await platformDb().update(saasSubscriptions).set({ payOfferedAt: new Date(Date.now() - 4 * 86_400_000) }).where(eq(saasSubscriptions.tenantId, standard));
      expect(await tick()).toMatchObject({ shadow: 1, moved: 0 });
      expect(await tick()).toMatchObject({ shadow: 1 }); // evaluated again, but recorded once
      const shadowEvents = (await eventsOf(standard)).filter((e) => e.kind === 'shadow_transition');
      expect(shadowEvents.map((e) => [e.fromState, e.toState, e.shadow])).toEqual([['past_due', 'read_only', true]]);
      const [alert] = await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'shadow_transition'), eq(opsAlerts.subject, `t:${standard}`)));
      expect(alert).toBeTruthy();
      expect((await subOf(standard)).state).toBe('past_due');
      expect((await tenantBySlug(standardSlug))!.access).toBe('full');

      // the center's cached record (boot) before the restriction
      const host = centerHost(standardSlug);
      expect((await h.call<BootResponse>('GET', API.boot, { host })).body.access).toBe('full');
      await putSetting('enforcement', 'on', platformDb());
      expect(await tick()).toMatchObject({ moved: 1 });
      expect(await subOf(standard)).toMatchObject({ state: 'read_only', readOnlyEndsAt: addDays(cairoToday(), 7) });
      expect((await tenantBySlug(standardSlug))!.access).toBe('read_only');
      // the resolver forgot the center after the commit: the next request sees the new access mode
      expect((await h.call<BootResponse>('GET', API.boot, { host })).body.access).toBe('read_only');

      // an admin puts it back (full access again), and the founding center was never touched
      expect((await override(standard, 'force-state', { reason: 'تم السداد خارج المنصة', state: 'active' })).body.subscription.access).toBe('full');
      expect((await tenantBySlug(standardSlug))!.access).toBe('full');
      expect(await subOf(founding)).toMatchObject({ state: 'active', billingMode: 'free' });
      await putSetting('enforcement', 'off', platformDb());
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    });
  });

  it('a plan is named by its Arabic name (a computed field): the many2one cells, filters, groups and order of prices / subscriptions, the centers list', async () => {
    const standardPlan = (await planByCode('standard'))!;
    const ar = (standardPlan.name as { ar: string }).ar;
    type M2O = { id: number; display: string };
    const search = (model: string, body: unknown) => h.call<{ records: (Record<string, unknown> & { id: number })[] }>('POST', API.search(model), { token: admin.token, body });
    const subs = await search('saas-subscription', { domain: ['tenantId', '=', standard], fields: ['planId'] });
    expect(subs.status, JSON.stringify(subs.body)).toBe(200);
    expect(subs.body.records[0]!['planId']).toEqual({ id: standardPlan.id, display: ar });
    // a many2one filter matches the display text; ordering and grouping by it work
    const byName = await search('saas-subscription', { domain: ['planId', 'ilike', ar.slice(0, 3)], fields: ['planId'], order: 'planId asc' });
    expect(byName.status, JSON.stringify(byName.body)).toBe(200);
    expect(byName.body.records.map((r) => (r['planId'] as M2O).id)).toContain(standardPlan.id);
    const groups = await h.call<{ groups: { key: unknown[]; labels: string[] }[] }>('POST', API.readGroup('saas-subscription'), { token: admin.token, body: { groupBy: ['planId'] } });
    expect(groups.status, JSON.stringify(groups.body)).toBe(200);
    expect(groups.body.groups.find((g) => g.key[0] === standardPlan.id)?.labels).toEqual([ar]);
    const prices = await search('saas-plan-price', { domain: ['planId', '=', standardPlan.id], fields: ['planId'], limit: 1 });
    expect((prices.body.records[0]?.['planId'] as M2O | undefined)?.display ?? ar).toBe(ar);
    // the picker (name_search on the plan's rec) and the centers list say the same name
    const names = await h.call<M2O[]>('POST', API.nameSearch('saas-plan'), { token: admin.token, body: { q: ar.slice(0, 3) } });
    expect(names.body.map((n) => n.display)).toContain(ar);
    const centers = await search('tenant', { domain: ['id', '=', standard], fields: ['subscriptionPlan'] });
    expect(centers.body.records[0]!['subscriptionPlan']).toBe(ar);

    // «سجل العمليات»: the action is a labelled, OPEN selection — a listed one is named, the engine's `<model>.<action>`
    // rows (the plan edits above) still filter and group by their code
    const engineRows = await search('platform-audit', { domain: ['action', '=', 'saas-plan.update'], fields: ['action'] });
    expect(engineRows.status, JSON.stringify(engineRows.body)).toBe(200);
    expect(engineRows.body.records.length).toBeGreaterThan(0);
    const actions = await h.call<{ groups: { key: unknown[]; labels: string[] }[] }>('POST', API.readGroup('platform-audit'), { token: admin.token, body: { groupBy: ['action'] } });
    expect(actions.status, JSON.stringify(actions.body)).toBe(200);
    const label = (key: string) => actions.body.groups.find((g) => g.key[0] === key)?.labels[0];
    expect(label('tenant.created')).toBe('إنشاء مركز');
    expect(label('saas-plan.update')).toBe('saas-plan.update');
  });

  it('the tenant list stays readable for the platform admin (the engine model gains the subscription columns)', async () => {
    const r = await h.call<{ status: string }[]>('GET', API.platform.tenants, { token: admin.token, ip: freshIp() });
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThanOrEqual(3);
    // founding, standard and the converted lead's center: every refused create left nothing behind
    expect(await platformDb().select({ id: tenants.id }).from(tenants)).toHaveLength(3);
  });
});
