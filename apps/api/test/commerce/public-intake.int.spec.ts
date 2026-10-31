/**
 * The public intake of the sites and the platform jobs (integration: throw-away platform DB; center rows only, no
 * center database is provisioned here):
 *  - leads: JSON and the no-JS form (303), consent, honeypot, cross-site Origin, the engine hooks (closed_at, the
 *    status activity, follow-up dates);
 *  - DB-counted limits survive a restart (a new app on the same DB): leads per ip, OTP sends per phone;
 *  - find-center: the same answer for any phone, a code only for an owner's phone, the owner's centers after verify;
 *  - collect (consent, any host, never a third party for center hosts) and RUM → web_vitals_daily;
 *  - the Odoo checks of the console (ping, test OTP: the code never stored or audited);
 *  - the metrics rollup and the retention purge.
 */
import { PLATFORM, centerHost, eventually, startHarness } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import {
  API, DEFAULT_PLATFORM_SETTINGS, LEAD_EVENT_ID_RE, addDays, cairoToday, type FindCenterStartResponse, type FindCenterVerifyResponse, type OdooPingResult,
  type OdooTestOtpResponse,
} from '@ecms/shared';
import { AnalyticsRelay } from '../../src/commerce/analytics/relay.js';
import { GA4_MP_DEFAULT_URL as GA4_URL } from '../../src/commerce/analytics/providers/ga4.js';
import { RumService } from '../../src/commerce/analytics/rum.js';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { MetricsService } from '../../src/commerce/metrics/metrics.service.js';
import { saveOdooCredentials } from '../../src/commerce/odoo/credentials.js';
import { setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { lastLoggedOtp, loggedOtps, setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { RetentionService } from '../../src/commerce/retention/retention.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { writePlatformSecret } from '../../src/commerce/settings/secrets.js';
import { platformDb } from '../../src/db/platform-db.js';
import {
  leadActivities, leads, otpChallenges, platformAudit, platformMetricsDaily, saasPlans, saasSubscriptions, signups, tenants, webVitalsDaily,
} from '../../src/db/platform.schema.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const h = await startHarness();
const odoo = await startFakeOdooServer(0);

const lead = (phone: string, extra: Record<string, unknown> = {}) => ({
  kind: 'demo', name: 'سارة محمود', phone, centerName: 'مركز الأمل', governorate: 'giza', studentsRange: '150_400', message: 'نريد عرضًا توضيحيًا',
  sourcePath: '/demo', lang: 'ar', consent: { privacy: true, marketing: false }, formToken: issueFormToken(new Date(Date.now() - 10_000)), utm: { source: 'google' },
  ...extra,
});
const leadsOf = (phoneE164: string) => platformDb().select().from(leads).where(eq(leads.phoneE164, phoneE164));

describe.skipIf(!h.up)('public intake and platform jobs (integration)', () => {
  let admin: { id: number; token: string };
  let ownerCenter = 0;

  beforeAll(async () => {
    admin = await h.adminToken();
    setOtpDeliveryModeForTests('log');
    // two centers as rows only (find-center and the metrics read the platform DB)
    const [plan] = await platformDb().select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
    const [founding] = await platformDb().select().from(saasPlans).where(eq(saasPlans.code, 'founding'));
    const rows = await platformDb().insert(tenants).values([
      { slug: 'a1owner', nameAr: 'مركز النور', nameEn: 'Al Nour', status: 'active', dbName: 'ecms_t_a1_none_1', ownerPhone: '+201033300001' },
      { slug: 'a1other', nameAr: 'مركز آخر', status: 'active', dbName: 'ecms_t_a1_none_2', ownerPhone: '+201033300099' },
    ]).returning({ id: tenants.id });
    ownerCenter = rows[0]!.id;
    await platformDb().insert(saasSubscriptions).values([
      { tenantId: rows[0]!.id, planId: plan!.id, billingMode: 'invoice', state: 'trialing', trialEndsAt: addDays(cairoToday(), 10) },
      { tenantId: rows[1]!.id, planId: founding!.id, billingMode: 'free', state: 'active' },
    ]);
  });

  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    setOdooClientOptionsForTests(null);
    await new Promise<void>((r) => odoo.server.close(() => r()));
    await h.dropAll();
  }, 120_000);

  describe('leads', () => {
    it('JSON: stored with an E.164 phone, the consent stamped, a daily-salted ip hash; the privacy consent is required', async () => {
      const r = await h.call<{ ok: boolean }>('POST', API.publicSite.leads, { body: lead('01044400001') });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true, eventId: expect.stringMatching(LEAD_EVENT_ID_RE) });
      const [row] = await leadsOf('+201044400001');
      expect(row).toMatchObject({ kind: 'demo', status: 'new', governorate: 'giza', sourcePath: '/demo', lang: 'ar', utm: { source: 'google' } });
      expect(row!.number).toMatch(/^L-\d{6}$/);
      expect(row!.consent).toMatchObject({ privacy: true, marketing: false });
      expect(typeof (row!.consent as { at?: unknown }).at).toBe('string');
      expect(row!.ipHash).toMatch(/^[0-9a-f]{64}$/);
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044400002', { consent: { privacy: false, marketing: true } }) })).status).toBe(422);
      expect((await h.call('POST', API.publicSite.leads, { body: lead('0123') })).status).toBe(422);
      // the platform host only
      expect((await h.call('POST', API.publicSite.leads, { host: centerHost('no-such-center'), body: lead('01044400003') })).status).toBe(404);
    });

    it('a bot gets the normal answer and nothing is stored; a cross-site post or a bad time trap is refused', async () => {
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044400004', { website: 'http://spam' }) })).status).toBe(200);
      expect(await leadsOf('+201044400004')).toHaveLength(0);
      const cross = await h.call<{ code: string }>('POST', API.publicSite.leads, { body: lead('01044400004'), headers: { origin: 'https://evil.example' } });
      expect(cross.status).toBe(422);
      expect(cross.body.code).toBe('form_rejected');
      expect((await h.call<{ code: string }>('POST', API.publicSite.leads, { body: lead('01044400004', { formToken: 'v1.123.abc.def' }) })).body.code).toBe('form_rejected');
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044400004'), headers: { origin: `http://${PLATFORM}` } })).status).toBe(200);
    });

    it('the no-JS form answers 303 back to its page (never off-site)', async () => {
      const form = { kind: 'contact', name: 'خالد', phone: '01044400005', privacy: 'on', sourcePath: '/contact', lang: 'ar', message: 'استفسار' };
      const r = await h.call('POST', API.publicSite.leadsForm, { form });
      expect(r.status).toBe(303);
      expect(r.headers['location']).toBe('/contact?sent=1');
      expect(await leadsOf('+201044400005')).toHaveLength(1);
      expect((await h.call('POST', API.publicSite.leadsForm, { form: { ...form, privacy: '' } })).headers['location']).toBe('/contact?error=invalid');
      expect((await h.call('POST', API.publicSite.leadsForm, { form: { ...form, sourcePath: '//evil.example/x' } })).headers['location']).toBe('/?error=invalid');
      expect((await h.call('POST', API.publicSite.leadsForm, { form: { ...form, sourcePath: 'https://evil.example/' } })).headers['location']).toBe('/?error=invalid');
      expect((await h.call('POST', API.publicSite.leadsForm, { form, headers: { origin: 'https://evil.example' } })).headers['location']).toBe('/contact?error=rejected');
    });

    it('the engine hooks: a closing status stamps closed_at and logs a status activity; a due date becomes the follow-up', async () => {
      const [row] = await leadsOf('+201044400001');
      const won = await h.call('PATCH', API.record('lead', row!.id), { token: admin.token, body: { status: 'won' } });
      expect(won.status).toBe(200);
      const [after] = await leadsOf('+201044400001');
      expect(after!.closedAt).toBeInstanceOf(Date);
      const acts = await platformDb().select().from(leadActivities).where(eq(leadActivities.leadId, row!.id));
      expect(acts.filter((a) => a.kind !== 'inbound').map((a) => [a.kind, a.body, a.adminId])).toEqual([['status', 'won', admin.id]]);
      await h.call('PATCH', API.record('lead', row!.id), { token: admin.token, body: { status: 'contacted' } });
      expect((await leadsOf('+201044400001'))[0]!.closedAt).toBeNull();
      const due = new Date(Date.now() + 2 * 86_400_000);
      const act = await h.call('POST', API.m('lead-activity'), { token: admin.token, body: { leadId: row!.id, kind: 'call', body: 'اتصال أول', dueAt: due.toISOString() } });
      expect(act.status).toBe(201);
      expect((await leadsOf('+201044400001'))[0]!.nextFollowUpAt!.getTime()).toBe(due.getTime());
    });
  });

  describe('DB-counted limits survive a restart', () => {
    it('leads: 5 an hour per ip — still refused by a freshly started app', async () => {
      const ip = '198.51.100.7';
      for (let i = 0; i < 5; i++) expect((await h.call('POST', API.publicSite.leads, { ip, body: lead(`0104450000${i}`) })).status).toBe(200);
      const sixth = await h.call<{ code: string }>('POST', API.publicSite.leads, { ip, body: lead('01044500006') });
      expect(sixth.status).toBe(429);
      expect(sixth.body.code).toBe('lead_rate_limited');
      await h.restart();
      expect((await h.call<{ code: string }>('POST', API.publicSite.leads, { ip, body: lead('01044500007') })).body.code).toBe('lead_rate_limited');
      // another ip is fine; the per-phone limit (3 a day) counts across ips
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044500007') })).status).toBe(200);
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044500007') })).status).toBe(200);
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044500007') })).status).toBe(200);
      expect((await h.call('POST', API.publicSite.leads, { body: lead('01044500007') })).status).toBe(429);
    });

    it('OTP: 3 sends per phone in 15 minutes — still refused after a restart; the code is never stored', async () => {
      const phone = '01055500001';
      for (let i = 0; i < 3; i++) expect((await h.call('POST', API.saas.findCenter.start, { body: { phone, lang: 'ar' } })).status).toBe(200);
      const fourth = await h.call<{ code: string }>('POST', API.saas.findCenter.start, { body: { phone, lang: 'ar' } });
      expect(fourth.status).toBe(429);
      expect(fourth.body.code).toBe('otp_rate_limited');
      await h.restart();
      expect((await h.call<{ code: string }>('POST', API.saas.findCenter.start, { body: { phone, lang: 'ar' } })).body.code).toBe('otp_rate_limited');
      const rows = await platformDb().select().from(otpChallenges).where(eq(otpChallenges.purpose, 'find_center'));
      expect(rows.length).toBe(3);
      expect(JSON.stringify(rows)).not.toContain('1055500001');
    });
  });

  describe('find-center', () => {
    it('the same answer for any phone; the code goes only to an owner phone; verify lists the owner\'s centers', async () => {
      const sentBefore = loggedOtps().length;
      const owner = await h.call<FindCenterStartResponse>('POST', API.saas.findCenter.start, { body: { phone: '01033300001', lang: 'ar' } });
      const stranger = await h.call<FindCenterStartResponse>('POST', API.saas.findCenter.start, { body: { phone: '01033300555', lang: 'ar' } });
      expect(owner.status).toBe(200);
      expect(stranger.status).toBe(200);
      expect({ ...owner.body, challengeId: 'x' }).toEqual({ ...stranger.body, challengeId: 'x' });
      expect(owner.body.otp).toEqual({ channel: null, resendAfterSec: 60, expiresInSec: 300 });
      const code = await eventually(async () => lastLoggedOtp('+201033300001'));
      expect(loggedOtps().slice(sentBefore).map((o) => o.phoneE164)).toEqual(['+201033300001']);
      // both challenges exist and count against the limits
      const status = async (id: string) => (await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, id)))[0]!.deliveryStatus;
      await eventually(async () => (await status(owner.body.challengeId)) === 'sent' && (await status(stranger.body.challengeId)) === 'skipped');

      const bad = await h.call<{ code: string }>('POST', API.saas.findCenter.verify, { body: { challengeId: stranger.body.challengeId, code: code! } });
      expect(bad.status).toBe(422);
      const ok = await h.call<FindCenterVerifyResponse>('POST', API.saas.findCenter.verify, { body: { challengeId: owner.body.challengeId, code: code! } });
      expect(ok.status).toBe(200);
      expect(ok.body.centers).toEqual([{ slug: 'a1owner', nameAr: 'مركز النور', nameEn: 'Al Nour', url: 'http://a1owner.ecms.localhost:4300/admin/login' }]);
      // a code is good once
      expect((await h.call('POST', API.saas.findCenter.verify, { body: { challengeId: owner.body.challengeId, code: code! } })).status).toBe(422);
    });

    it('a honeypot gets the same answer and nothing is stored; with OTP delivery off every phone gets 503', async () => {
      const before = (await platformDb().select().from(otpChallenges)).length;
      const r = await h.call<FindCenterStartResponse>('POST', API.saas.findCenter.start, { body: { phone: '01033300001', lang: 'ar', website: 'x' } });
      expect(r.status).toBe(200);
      expect((await platformDb().select().from(otpChallenges)).length).toBe(before);
      setOtpDeliveryModeForTests('off');
      for (const phone of ['01033300001', '01033300556']) {
        const off = await h.call<{ code: string }>('POST', API.saas.findCenter.start, { body: { phone, lang: 'ar' } });
        expect(off.status).toBe(503);
        expect(off.body.code).toBe('otp_not_configured');
      }
      setOtpDeliveryModeForTests('log');
    });
  });

  describe('analytics relay and RUM', () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    // the body says what site.js read from the `ecms_consent` cookie, which travels along (the server checks both)
    const collect = (consent: { analytics: boolean; marketing: boolean }, host = PLATFORM) => h.call('POST', API.publicSite.collect, {
      host, body: { event: 'page_view', page: '/pricing?utm_source=fb', consent: { version: 1, ...consent }, cid: 'cid.abc123', fbp: 'fb.1.123.456' },
      headers: { cookie: `ecms_consent=v1.${consent.analytics ? 1 : 0}${consent.marketing ? 1 : 0}.1791000000` },
    });

    beforeAll(async () => {
      await putSetting('analytics', { ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: 'G-TEST12345', pixelId: '1234567890', ga4Enabled: true, metaEnabled: true }, platformDb());
      await writePlatformSecret('ga4.api_secret', 'ga4-secret-value', platformDb());
      await writePlatformSecret('meta.capi_token', 'meta-token-value', platformDb());
    });

    const relay = () => {
      const r = h.app.get(AnalyticsRelay);
      r.reloadConfig();
      r.fetchImpl = async (url, init) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(null, { status: 204 });
      };
      return r;
    };

    it('GA4 gets the event with analytics consent, Meta with marketing consent (Phase 7: each its own bit)', async () => {
      const r = relay();
      expect((await collect({ analytics: false, marketing: false })).status).toBe(204);
      await r.idle();
      expect(sent).toHaveLength(0);
      // marketing only: Meta's PageView, never GA4 (and no analytics id at all)
      await collect({ analytics: false, marketing: true });
      await r.idle();
      expect(sent.map((s) => s.url.split('?')[0])).toEqual(['https://graph.facebook.com/v26.0/1234567890/events']);
      expect(JSON.stringify(sent[0]!.body)).not.toContain('external_id');
      await collect({ analytics: true, marketing: false });
      await r.idle();
      expect(sent.slice(1).map((s) => s.url.split('?')[0])).toEqual([GA4_URL]);
      expect(sent[1]!.body).toMatchObject({ client_id: 'cid.abc123', events: [{ name: 'page_view' }] });
      await collect({ analytics: true, marketing: true });
      await r.idle();
      expect(sent.slice(2).map((s) => s.url.split('?')[0])).toEqual([GA4_URL, 'https://graph.facebook.com/v26.0/1234567890/events']);
      expect(sent[3]!.body).toMatchObject({ data: [{ event_name: 'PageView', user_data: { fbp: 'fb.1.123.456' } }] });
    });

    it('any host, no tenant lookup: a center host (even an unknown one) answers 204 and never reaches a third party', async () => {
      const r = relay();
      const n = sent.length;
      expect((await collect({ analytics: true, marketing: true }, centerHost('no-such-center'))).status).toBe(204);
      await r.idle();
      expect(sent.length).toBe(n);
      expect((await h.call('POST', API.publicSite.collect, { body: { event: 'purchase', page: '/' } })).status).toBe(422);
    });

    it('RUM beacons become the day\'s p75 per host kind, page type and metric (the host decides the kind)', async () => {
      for (const value of [1200, 1800, 2400, 3000]) {
        expect((await h.call('POST', API.publicSite.rum, { body: { metric: 'LCP', value, pageType: 'home', hostKind: 'platform' } })).status).toBe(204);
      }
      await h.call('POST', API.publicSite.rum, { host: centerHost('a1owner'), body: { metric: 'CLS', value: 0.05, pageType: 'home', hostKind: 'platform' } });
      expect((await h.call('POST', API.publicSite.rum, { body: { metric: 'LCP', value: -1, pageType: 'home', hostKind: 'platform' } })).status).toBe(422);
      // only the closed SITE_PAGE_TYPES list: a well-formed but unknown type never becomes a row key
      expect((await h.call('POST', API.publicSite.rum, { body: { metric: 'LCP', value: 900, pageType: 'made-up-page', hostKind: 'platform' } })).status).toBe(422);
      expect(await h.app.get(RumService).flush()).toBe(2);
      const rows = await platformDb().select().from(webVitalsDaily).where(eq(webVitalsDaily.day, cairoToday()));
      expect(rows.map((r) => [r.hostKind, r.pageType, r.metric, r.p75, r.count]).sort()).toEqual([['center', 'home', 'CLS', 0.05, 1], ['platform', 'home', 'LCP', 2400, 4]]);
    });
  });

  describe('Odoo checks of the console', () => {
    it('ping: not configured until the keys are stored; then the readiness checklist, recorded for billingReady', async () => {
      const off = await h.call<OdooPingResult>('POST', API.platform.integrations.odooPing, { token: admin.token });
      expect(off.body).toMatchObject({ ok: false, error: 'not_configured', billingReady: false });
      setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
      await saveOdooCredentials({ publicKey: `pk_ecms_${'ef56'.repeat(8)}`, secret: 'fake-odoo-secret-value-0123456789', callbackSecret: null }, platformDb());
      const on = await h.call<OdooPingResult>('POST', API.platform.integrations.odooPing, { token: admin.token });
      expect(on.body).toMatchObject({
        ok: true, environment: 'test', dryRun: false, journalOk: true, taxOk: true, portalPaymentEnabled: true, billingReady: true,
        otp: { installed: true, sms: true, whatsappAr: true, whatsappEn: true }, company: { name: 'ECMS Sandbox' },
      });
      odoo.fake.env.portalPaymentEnabled = false;
      expect((await h.call<OdooPingResult>('POST', API.platform.integrations.odooPing, { token: admin.token })).body).toMatchObject({ ok: true, billingReady: false });
      odoo.fake.env.portalPaymentEnabled = true;
      const audit = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'odoo.ping'));
      expect(audit).toHaveLength(3);
      expect(JSON.stringify(audit)).not.toContain('fake-odoo-secret');
      expect((await h.call('POST', API.platform.integrations.odooPing)).status).toBe(401);
    });

    it('test OTP: one send_otp (purpose admin_test, its own key); the code is never answered, stored or audited', async () => {
      const r = await h.call<OdooTestOtpResponse>('POST', API.platform.integrations.odooTestOtp, { token: admin.token, body: { phone: '01066600001', lang: 'ar' } });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ sent: true, channel: 'sms', reasonCode: null });
      const d = odoo.fake.deliveries.at(-1)!;
      expect(d).toMatchObject({ phone: '+201066600001', purpose: 'admin_test', isResend: false });
      expect(d.key).toMatch(/^otp:test-[0-9a-f-]{36}:1$/);
      expect(d.smsText).toContain(d.code);
      const [audit] = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'odoo.test_otp'));
      expect(audit!.details).toEqual({ sent: true, channel: 'sms', reasonCode: null });
      expect(JSON.stringify(r.body)).not.toContain(d.code);
      expect((await h.call('POST', API.platform.integrations.odooTestOtp, { token: admin.token, body: { phone: '123', lang: 'ar' } })).status).toBe(422);
    });
  });

  describe('platform jobs', () => {
    it('the metrics rollup: billable state counts, founding apart, the day\'s signups', async () => {
      await platformDb().insert(signups).values({ phoneE164: '+201077700001', status: 'started', consents: { terms: true, privacy: true, marketing: false } });
      const m = await h.app.get(MetricsService).computeDay(cairoToday());
      expect(m).toMatchObject({ trialing: 1, founding: 1, paying: 0, mrr_gross: 0, mrr_net: 0, signups: 1 });
      const [row] = await platformDb().select().from(platformMetricsDaily).where(eq(platformMetricsDaily.day, cairoToday()));
      expect(row!.metrics).toMatchObject({ trialing: 1, founding: 1 });
    });

    it('the retention purge: old lost leads, closed signups, OTP challenges and handoffs go; recent ones stay', async () => {
      const old = new Date(Date.now() - 800 * 86_400_000);
      await platformDb().insert(leads).values([
        { kind: 'contact', status: 'lost', name: 'قديم', phoneE164: '+201088800001', lang: 'ar', consent: {}, closedAt: old },
        { kind: 'contact', status: 'lost', name: 'حديث', phoneE164: '+201088800002', lang: 'ar', consent: {}, closedAt: new Date() },
        { kind: 'contact', status: 'won', name: 'عميل', phoneE164: '+201088800003', lang: 'ar', consent: {}, closedAt: old },
      ]);
      await platformDb().insert(signups).values([
        { phoneE164: '+201088800004', status: 'expired', consents: {}, updatedAt: new Date(Date.now() - 100 * 86_400_000) },
        { phoneE164: '+201088800005', status: 'expired', consents: {} },
      ]);
      await platformDb().execute(sql`update otp_challenges set created_at = now() - interval '8 days' where purpose = 'find_center' and delivery_status = 'skipped'`);
      const r = await h.app.get(RetentionService).run();
      expect(r).toMatchObject({ leads: 1, signups: 1 });
      expect(r.otpChallenges).toBeGreaterThanOrEqual(1);
      expect((await platformDb().select().from(leads).where(eq(leads.phoneE164, '+201088800001')))).toHaveLength(0);
      expect((await platformDb().select().from(leads).where(and(eq(leads.status, 'lost'), eq(leads.phoneE164, '+201088800002'))))).toHaveLength(1);
      expect((await platformDb().select().from(leads).where(eq(leads.phoneE164, '+201088800003')))).toHaveLength(1);
      expect((await platformDb().select().from(signups).where(eq(signups.phoneE164, '+201088800005')))).toHaveLength(1);
      expect(ownerCenter).toBeGreaterThan(0);
    });
  });
});
