/**
 * The tracking relay end to end (Phase 7, P7-B; docs/PHASE7-PLAN.md §B and gate 5; integration: a throw-away platform
 * DB, one real center database `ecms_t_p7b_…`, the fake ad networks over HTTP — GA4 MP and TikTok on fake-ads, Meta
 * CAPI on the fake Meta Graph):
 *  - a lead answers its `ld.` id and the server sends generate_lead with THAT id: GA4 (with `_ga`'s client and session
 *    ids) with analytics consent, Meta / TikTok with marketing consent and only the hashed phone / email — the raw
 *    phone and email never leave; the first touch is kept only with analytics consent;
 *  - collect: GA4 only when the page's gtag did not load (never twice), the browser's event id to Meta / TikTok,
 *    view_content / contact by the map, a Phase 6 `generate_lead` dropped;
 *  - signup: start keeps the consented ad context (never the IP), complete sends sign_up, the center's activation
 *    trial_start, both with deterministic ids; nothing without consent;
 *  - purchase: only a PRODUCTION invoice of a center that came from a signup; net of VAT; Subscribe on the first paid
 *    invoice only;
 *  - the test codes go along; the CSP report endpoint counts; /admin/health shows the counters.
 */
import { ads, meta } from './tracking-fakes.js';
import { eventually, startHarness } from './harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  API, DEFAULT_PLATFORM_SETTINGS, LEAD_EVENT_ID_RE, type LeadResponse, type PlatformSettingDto, type PlatformSettings, type SignupStartResponse, type SignupStatusResponse,
} from '@ecms/shared';
import { serverEventId } from '../../src/commerce/analytics/event-ids.js';
import { sha256Hex } from '../../src/commerce/analytics/hash.js';
import { AnalyticsRelay } from '../../src/commerce/analytics/relay.js';
import { ServerEvents } from '../../src/commerce/analytics/server-events.js';
import { trackingHealth, trackingStats } from '../../src/commerce/analytics/stats.js';
import type { PaidInvoiceFacts } from '../../src/commerce/billing/contracts.js';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { LifecyclePaymentSink } from '../../src/commerce/lifecycle/payment-sink.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { runWithContext, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { PlatformSettingsService } from '../../src/platform/settings/platform-settings.service.js';
import { writePlatformSecret } from '../../src/commerce/settings/secrets.js';
import { platformDb } from '../../src/db/platform-db.js';
import { leads, saasInvoices, saasPlanPrices, saasPlans, saasSubscriptions, signups, tenants } from '../../src/db/platform.schema.js';
import type { FakeAdsCall } from '../fakes/fake-ads.js';
import type { FakeMetaCapiCall } from '../fakes/fake-meta-graph.js';

const h = await startHarness();

const GA4_ID = 'G-P7BTEST1';
const PIXEL = '1234567890';
const TIKTOK = 'C0P7BTIKTOKPIXEL0001';
const GA = 'GA1.1.1234567890.1760000000';
const GA_STREAM = `_ga_${GA4_ID.slice(2)}`;
const FBP = 'fb.1.1760000000000.987654321';
const TTP = 'ttp_0123456789abcdefgh';
const CID = 'cid0123456789abcdef';
const cookies = (consent: string, extra = true) => [
  `ecms_consent=${consent}`, ...(extra ? [`_ga=${GA}`, `${GA_STREAM}=GS2.1.s1760700000$o1$g0$t1760700000`, `_fbp=${FBP}`, `_ttp=${TTP}`, `_ecms_cid=${CID}`] : []),
].join('; ');
const ALL = 'v2.11.1792000000';
const ANALYTICS = 'v2.10.1792000000';
const MARKETING = 'v2.01.1792000000';
const UA = 'Mozilla/5.0 (P7B test)';

const formToken = () => issueFormToken(new Date(Date.now() - 10_000));
const lead = (phone: string, extra: Record<string, unknown> = {}) => ({
  kind: 'demo', name: 'سارة محمود', phone, email: 'Sara.P7B@Example.com', centerName: 'مركز الأمل', governorate: 'giza', studentsRange: '150_400',
  sourcePath: '/demo', lang: 'ar', consent: { privacy: true, marketing: true }, formToken: formToken(),
  utm: { source: 'facebook', medium: 'paid_social', campaign: 'p7_lead_owners_202610', fbclid: 'IwAR0p7b' },
  utmFirst: { source: 'google', medium: 'cpc', gclid: 'Cj0first', landing: '/', at: '2026-10-01T10:00:00.000Z' }, ...extra,
});

const relay = () => h.app.get(AnalyticsRelay);
const ga4 = async (): Promise<FakeAdsCall[]> => ads.fake.events('ga4');
const tiktok = async (): Promise<FakeAdsCall[]> => ads.fake.events('tiktok');
const capi = (): FakeMetaCapiCall[] => meta.fake.capi;
const ga4Names = async () => (await ga4()).map((c) => (c.body['events'] as { name: string }[])[0]!.name);
const capiEvents = () => capi().flatMap((c) => c.data.map((d) => ({ name: d['event_name'] as string, id: d['event_id'] as string, user: d['user_data'] as Record<string, unknown>, custom: d['custom_data'] })));
const ttEvents = async () => (await tiktok()).flatMap((c) => (c.body['data'] as Record<string, unknown>[]).map((d) => ({ name: d['event'] as string, id: d['event_id'] as string, user: d['user'] as Record<string, unknown> })));
/** every byte that left for any network */
const outbound = async () => JSON.stringify([...(await ga4()).map((c) => c.body), ...capi().map((c) => c.data), ...(await tiktok()).map((c) => c.body)]);

describe.skipIf(!h.up)('tracking relay (integration)', () => {
  let admin: { id: number; token: string };

  beforeAll(async () => {
    admin = await h.adminToken();
    setOtpDeliveryModeForTests('off');
    await putSetting('analytics', {
      ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: GA4_ID, ga4Enabled: true, pixelId: PIXEL, metaEnabled: true, tiktokPixelId: TIKTOK, tiktokEnabled: true,
    }, platformDb());
    await writePlatformSecret('ga4.api_secret', 'ga4-secret-p7b', platformDb());
    await writePlatformSecret('meta.capi_token', 'meta-token-p7b', platformDb());
    await writePlatformSecret('tiktok.events_token', 'tiktok-token-p7b', platformDb());
    relay().reloadConfig();
  });

  beforeEach(() => {
    ads.fake.reset();
    meta.fake.reset();
  });

  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    await ads.close();
    await meta.close();
    await h.dropAll();
  }, 120_000);

  describe('leads', () => {
    it('answers the lead\'s id; generate_lead goes to GA4, Meta and TikTok with THAT id, hashed ph / em only', async () => {
      const r = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500001'), headers: { cookie: cookies(ALL), 'user-agent': UA } });
      expect(r.status).toBe(200);
      expect(r.body.eventId).toMatch(LEAD_EVENT_ID_RE);
      await relay().idle();
      const [row] = await platformDb().select().from(leads).where(eq(leads.eventId, r.body.eventId));
      expect(row).toMatchObject({ phoneE164: '+201055500001', utmFirst: { source: 'google', gclid: 'Cj0first', landing: '/' } });

      const g = await ga4();
      expect(g).toHaveLength(1);
      expect(g[0]!.query).toMatchObject({ measurement_id: GA4_ID, api_secret: '***-p7b' });
      expect(g[0]!.body).toMatchObject({ client_id: '1234567890.1760000000', non_personalized_ads: false, events: [{ name: 'generate_lead', params: { session_id: 1760700000, page_location: 'http://ecms.localhost:4300/demo', campaign_source: 'facebook' } }] });

      const m = capiEvents();
      expect(m).toEqual([expect.objectContaining({ name: 'Lead', id: r.body.eventId })]);
      expect(m[0]!.user).toEqual({
        em: [sha256Hex('sara.p7b@example.com')], ph: [sha256Hex('201055500001')], external_id: [sha256Hex(CID)], fbp: FBP, client_user_agent: UA,
        client_ip_address: expect.any(String),
      });
      expect(capi()[0]!.token).toBe('***-p7b');

      const t = await ttEvents();
      expect(t).toEqual([expect.objectContaining({ name: 'Lead', id: r.body.eventId })]);
      expect(t[0]!.user).toMatchObject({ email: sha256Hex('sara.p7b@example.com'), phone: sha256Hex('+201055500001'), external_id: sha256Hex(CID), ttp: TTP });
      expect((await tiktok())[0]!.token).toBe('***-p7b');

      // never the raw phone or email, in any spelling
      const out = await outbound();
      for (const raw of ['01055500001', '201055500001', '+201055500001', 'Sara.P7B', 'sara.p7b@example.com', 'سارة', 'مركز الأمل']) expect(out, raw).not.toContain(raw);
    });

    it('R5: a choice stored under the version-1 texts keeps Phase 6\'s flows — GA4 and Meta without hashed ids, no TikTok; version 2 adds them', async () => {
      const v1 = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500009'), headers: { cookie: cookies('v1.11.1792000000'), 'user-agent': UA } });
      expect(v1.status).toBe(200);
      await relay().idle();
      expect(await ga4Names()).toEqual(['generate_lead']);
      expect(capiEvents().map((e) => [e.name, e.id])).toEqual([['Lead', v1.body.eventId]]);
      expect(capiEvents()[0]!.user).toEqual({ fbp: FBP, client_user_agent: UA, client_ip_address: expect.any(String) });
      expect(await tiktok()).toHaveLength(0);
      const out = await outbound();
      for (const h256 of [sha256Hex('sara.p7b@example.com'), sha256Hex('201055500009'), sha256Hex('+201055500009'), sha256Hex(CID)]) expect(out).not.toContain(h256);

      ads.fake.reset();
      meta.fake.reset();
      const v2 = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500010'), headers: { cookie: cookies(ALL), 'user-agent': UA } });
      await relay().idle();
      expect(capiEvents()[0]!.user).toMatchObject({ em: [sha256Hex('sara.p7b@example.com')], ph: [sha256Hex('201055500010')], external_id: [sha256Hex(CID)] });
      expect((await ttEvents()).map((e) => [e.name, e.id])).toEqual([['Lead', v2.body.eventId]]);
    });

    it('analytics only → GA4 only, the first touch kept; marketing only → Meta / TikTok only, no first touch; no consent → nothing', async () => {
      const a = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500002'), headers: { cookie: cookies(ANALYTICS) } });
      await relay().idle();
      expect(await ga4Names()).toEqual(['generate_lead']);
      expect(capi()).toHaveLength(0);
      expect(await tiktok()).toHaveLength(0);
      expect((await platformDb().select().from(leads).where(eq(leads.eventId, a.body.eventId)))[0]!.utmFirst).toMatchObject({ source: 'google' });

      ads.fake.reset();
      const m = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500003'), headers: { cookie: cookies(MARKETING) } });
      await relay().idle();
      expect(await ga4()).toHaveLength(0);
      expect(capiEvents().map((e) => [e.name, e.id])).toEqual([['Lead', m.body.eventId]]);
      // `_ecms_cid` is an analytics id: no external_id without analytics consent
      expect(capiEvents()[0]!.user['external_id']).toBeUndefined();
      expect((await ttEvents()).map((e) => e.name)).toEqual(['Lead']);
      expect((await platformDb().select().from(leads).where(eq(leads.eventId, m.body.eventId)))[0]!.utmFirst).toBeNull();

      ads.fake.reset();
      meta.fake.reset();
      const none = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500004') });
      expect(none.body.eventId).toMatch(LEAD_EVENT_ID_RE);
      await relay().idle();
      expect(await outbound()).toBe('[]');
    });

    it('the no-JS form post sends the same server event; a honeypot answers an id and sends nothing', async () => {
      const f = lead('01055500005');
      const r = await h.call('POST', API.publicSite.leadsForm, {
        headers: { cookie: cookies(ALL) },
        form: { kind: 'demo', name: 'سارة محمود', phone: '01055500005', sourcePath: '/demo', lang: 'ar', privacy: 'on', formToken: f.formToken, utm_source: 'tiktok', ttclid: 'E.C.P.p7b' },
      });
      expect(r.status).toBe(303);
      await relay().idle();
      expect(await ga4Names()).toEqual(['generate_lead']);
      expect((await ttEvents())[0]!.user['ttclid']).toBe('E.C.P.p7b');
      const [row] = await platformDb().select().from(leads).where(eq(leads.phoneE164, '+201055500005'));
      expect(row!.eventId).toMatch(LEAD_EVENT_ID_RE);
      expect(row!.utm).toMatchObject({ source: 'tiktok', ttclid: 'E.C.P.p7b' });

      ads.fake.reset();
      meta.fake.reset();
      const bot = await h.call<LeadResponse>('POST', API.publicSite.leads, { body: lead('01055500006', { website: 'http://spam' }), headers: { cookie: cookies(ALL) } });
      expect(bot.body).toEqual({ ok: true, eventId: expect.stringMatching(LEAD_EVENT_ID_RE) });
      await relay().idle();
      expect(await outbound()).toBe('[]');
    });
  });

  describe('collect', () => {
    const collect = (body: Record<string, unknown>, consent = ALL) => h.call('POST', API.publicSite.collect, {
      headers: { cookie: cookies(consent), 'user-agent': UA },
      body: { page: '/pricing', consent: { version: 2, analytics: consent[3] === '1', marketing: consent[4] === '1' }, ...body },
    });

    it('the console\'s switch reaches the relay at its next event, not a minute later (P7-Q: the cached configuration is dropped on save)', async () => {
      const owner: AuthUser = { id: admin.id, name: 'المالك', kind: 'platform', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 };
      const console = new PlatformSettingsService();
      const asOwner = <T>(fn: () => Promise<T>) => runWithContext({ kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost', user: owner }, fn);
      const cur = await asOwner(() => console.get('analytics'));
      const on = cur.value as PlatformSettings['analytics'];
      await collect({ event: 'contact', eventId: 'ct.2222222222222222' });
      await relay().idle();
      expect(capiEvents().map((e) => e.id)).toEqual(['ct.2222222222222222']); // the configuration is cached now
      meta.fake.reset();
      const off = await asOwner(() => console.put('analytics', { value: { ...on, metaEnabled: false }, version: cur.version }));
      try {
        await collect({ event: 'contact', eventId: 'ct.3333333333333333' });
        await relay().idle();
        expect(capi()).toHaveLength(0);
      } finally {
        await asOwner(() => console.put('analytics', { value: on, version: off.version }));
      }
      await collect({ event: 'contact', eventId: 'ct.4444444444444444' });
      await relay().idle();
      expect(capiEvents().map((e) => e.id)).toEqual(['ct.4444444444444444']);
      // a vendor's token saved through the console: the relay reads it at its next event too
      meta.fake.reset();
      await asOwner(() => console.putSecret('meta.capi_token', { value: 'meta-token-rotated-p7q' }));
      await collect({ event: 'contact', eventId: 'ct.5555555555555555' });
      await relay().idle();
      expect(capi()[0]!.token).toBe('***-p7q');
      await asOwner(() => console.putSecret('meta.capi_token', { value: 'meta-token-p7b' }));
    });

    it('page_view: with the page\'s gtag no GA4 from here (never twice); Meta gets the browser\'s id; TikTok none', async () => {
      await collect({ event: 'page_view', eventId: 'pv.0123456789abcdef', gtag: true });
      await relay().idle();
      expect(await ga4()).toHaveLength(0);
      expect(capiEvents().map((e) => [e.name, e.id])).toEqual([['PageView', 'pv.0123456789abcdef']]);
      expect(await tiktok()).toHaveLength(0);
      await collect({ event: 'page_view', eventId: 'pv.fedcba9876543210', gtag: false });
      await relay().idle();
      expect(await ga4Names()).toEqual(['page_view']);
    });

    it('view_content → Meta and TikTok ViewContent (the page type), never GA4; contact → whatsapp_click without gtag', async () => {
      await collect({ event: 'view_content', eventId: 'vc.0123456789abcdef', pageType: 'pricing' });
      await relay().idle();
      expect(await ga4()).toHaveLength(0);
      expect(capiEvents()).toEqual([expect.objectContaining({ name: 'ViewContent', id: 'vc.0123456789abcdef', custom: { content_name: 'pricing' } })]);
      expect((await ttEvents()).map((e) => [e.name, e.id])).toEqual([['ViewContent', 'vc.0123456789abcdef']]);
      ads.fake.reset();
      meta.fake.reset();
      await collect({ event: 'contact', eventId: 'ct.0123456789abcdef', gtag: false });
      await relay().idle();
      expect(await ga4Names()).toEqual(['whatsapp_click']);
      expect(capiEvents().map((e) => e.name)).toEqual(['Contact']);
      expect((await ttEvents()).map((e) => e.name)).toEqual(['Contact']);
    });

    it('a Phase 6 page\'s generate_lead is accepted and dropped (the lead endpoint sent it); a bad event id is refused', async () => {
      expect((await collect({ event: 'generate_lead' })).status).toBe(204);
      await relay().idle();
      expect(await outbound()).toBe('[]');
      expect((await collect({ event: 'page_view', eventId: 'pv.NOT-HEX' })).status).toBe(422);
    });

    it('the test codes go along while set', async () => {
      await putSetting('analytics', {
        ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: GA4_ID, ga4Enabled: true, pixelId: PIXEL, metaEnabled: true, tiktokPixelId: TIKTOK, tiktokEnabled: true,
        testCodes: { meta: 'TEST12345', tiktok: 'TEST67890' },
      }, platformDb());
      relay().reloadConfig();
      try {
        await collect({ event: 'contact', eventId: 'ct.1111111111111111' });
        await relay().idle();
        expect(capi()[0]!.testEventCode).toBe('TEST12345');
        expect((await tiktok())[0]!.body['test_event_code']).toBe('TEST67890');
      } finally {
        await putSetting('analytics', {
          ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: GA4_ID, ga4Enabled: true, pixelId: PIXEL, metaEnabled: true, tiktokPixelId: TIKTOK, tiktokEnabled: true,
        }, platformDb());
        relay().reloadConfig();
      }
    });
  });

  describe('signup', () => {
    const startBody = (phone: string) => ({
      ownerName: 'أحمد سامي', phone, consents: { terms: true, privacy: true, marketing: true }, planCode: 'standard', period: 'month', cid: CID, lang: 'ar',
      formToken: formToken(), utm: { source: 'google', medium: 'cpc', gclid: 'Cj0signup' }, utmFirst: { source: 'facebook', fbclid: 'IwARfirst', landing: '/' },
    });
    const completeBody = (slug: string) => ({ centerNameAr: 'مركز التتبع', slug, governorate: 'cairo', studentsRange: '50_150', password: 'Owner-pw-2026' });

    beforeAll(async () => {
      await putSetting('signup', { mode: 'assisted', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('start keeps the consented ad context (never the IP); complete sends sign_up, the activation trial_start', async () => {
      const s = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01055500010'), headers: { cookie: cookies(ALL), 'user-agent': UA } });
      expect(s.status).toBe(200);
      const [row] = await platformDb().select().from(signups).where(eq(signups.publicId, s.body.signupId));
      expect(row!.adCtx).toEqual({ consent: { v: 2, a: true, m: true, at: 1792000000 }, gaCid: '1234567890.1760000000', gaSid: '1760700000', fbp: FBP, ttp: TTP, ua: UA });
      expect(JSON.stringify(row!.adCtx)).not.toMatch(/198\.18|127\.0\.0\.1/);
      expect(row!.utmFirst).toMatchObject({ source: 'facebook', fbclid: 'IwARfirst' });
      await relay().idle();
      expect(await outbound()).toBe('[]');

      // the assisted complete needs a few seconds after start (its own time trap)
      await platformDb().update(signups).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(signups.id, row!.id));
      const slug = `p7bsu${Date.now().toString(36)}`;
      const c = await h.call<SignupStatusResponse>('POST', API.saas.signup.complete(s.body.signupId), { body: completeBody(slug), headers: { cookie: cookies(ALL), 'user-agent': UA } });
      expect(c.status).toBe(200);
      await relay().idle();
      const su = serverEventId('su', s.body.signupId);
      expect(await ga4Names()).toEqual(['sign_up']);
      expect((await ga4())[0]!.body).toMatchObject({ client_id: '1234567890.1760000000', events: [{ params: { session_id: 1760700000, campaign_source: 'google' } }] });
      expect(capiEvents().map((e) => [e.name, e.id])).toEqual([['CompleteRegistration', su]]);
      expect(capiEvents()[0]!.user).toMatchObject({ ph: [sha256Hex('201055500010')], external_id: [sha256Hex(CID)], fbp: FBP, client_user_agent: UA, client_ip_address: expect.any(String) });
      expect((await ttEvents()).map((e) => [e.name, e.id])).toEqual([['CompleteRegistration', su]]);
      // a repeated complete answers the status and sends nothing
      ads.fake.reset();
      meta.fake.reset();
      await h.call('POST', API.saas.signup.complete(s.body.signupId), { body: completeBody(slug), headers: { cookie: cookies(ALL) } });
      await relay().idle();
      expect(await outbound()).toBe('[]');

      // approval provisions the center: trial_start (StartTrial, value 0: Meta and TikTok) with the start's ad context, no IP
      const approved = await h.call<SignupStatusResponse>('POST', API.platform.signups.action(row!.id, 'approve'), { token: admin.token, body: {} });
      expect(approved.status).toBe(200);
      await eventually(async () => (await platformDb().select().from(signups).where(eq(signups.id, row!.id)))[0]!.status === 'done', 90_000);
      await eventually(async () => capi().length > 0, 10_000);
      await relay().idle();
      const tr = serverEventId('tr', s.body.signupId);
      expect(await ga4Names()).toEqual(['trial_start']);
      expect(capiEvents()).toEqual([expect.objectContaining({ name: 'StartTrial', id: tr, custom: { currency: 'EGP', value: 0 } })]);
      expect(capiEvents()[0]!.user['client_ip_address']).toBeUndefined();
      expect(capiEvents()[0]!.user['client_user_agent']).toBe(UA);
      // TikTok's StartTrial (P7-Q) with the same id, no IP either
      expect(await ttEvents()).toEqual([expect.objectContaining({ name: 'StartTrial', id: tr })]);
      expect((await ttEvents())[0]!.user['ip']).toBeUndefined();
      expect(((await tiktok())[0]!.body['data'] as { properties: unknown }[])[0]!.properties).toEqual({ currency: 'EGP', value: 0 });
    }, 120_000);

    it('a signup without a consent cookie keeps no ad context and sends nothing', async () => {
      const s = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01055500011') });
      const [row] = await platformDb().select().from(signups).where(eq(signups.publicId, s.body.signupId));
      expect(row).toMatchObject({ adCtx: null, utmFirst: null, cid: null });
      await platformDb().update(signups).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(signups.id, row!.id));
      await h.call('POST', API.saas.signup.complete(s.body.signupId), { body: completeBody(`p7bno${Date.now().toString(36)}`) });
      await relay().idle();
      expect(await outbound()).toBe('[]');
    });
  });

  describe('purchase (production only, net of VAT, Subscribe once)', () => {
    let sink: LifecyclePaymentSink;
    let facts: (n: number, environment: 'test' | 'production') => Promise<PaidInvoiceFacts>;

    beforeAll(async () => {
      // the subscription side is B3's (its own specs): here only the tracking hook after an applied payment
      sink = new LifecyclePaymentSink(
        { applyPaid: async () => ({ kind: 'applied' }) } as never, { remind: () => undefined } as never, h.app.get(ServerEvents),
      );
      const [s] = await platformDb().insert(signups).values({
        phoneE164: '+201055500020', status: 'done', consents: {}, cid: CID, utm: { source: 'tiktok', ttclid: 'E.C.P.buy' },
        adCtx: { consent: { v: 2, a: true, m: true, at: 1792000000 }, gaCid: '1234567890.1760000000', fbp: FBP, ttp: TTP, ua: UA },
      }).returning();
      const slug = `p7bpay${Date.now().toString(36)}`;
      const [t] = await platformDb().insert(tenants).values({ slug, nameAr: 'مركز الدفع', status: 'active', dbName: `ecms_t_p7b_none_${slug}`, source: 'signup', signupId: s!.id }).returning();
      const [plan] = await platformDb().select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
      let [price] = await platformDb().select().from(saasPlanPrices).where(eq(saasPlanPrices.planId, plan!.id));
      price ??= (await platformDb().insert(saasPlanPrices).values({ planId: plan!.id, period: 'month', amountGross: 1140 }).returning())[0]!;
      const [sub] = await platformDb().insert(saasSubscriptions).values({ tenantId: t!.id, planId: plan!.id, billingMode: 'invoice', state: 'active', priceId: price.id, period: 'month' }).returning();
      facts = async (n, environment) => {
        const [inv] = await platformDb().insert(saasInvoices).values({
          number: `P7B-${slug}-${n}-${environment}`, tenantId: t!.id, subscriptionId: sub!.id, kind: n === 1 ? 'initial' : 'renewal', planId: plan!.id, priceId: price.id,
          period: 'month', periodStart: `2026-1${n}-01`, periodEnd: `2026-1${n}-28`, expectedGross: 1140, environment, invoiceDate: '2026-10-17', dueDate: '2026-10-17',
          state: 'paid', amountTotal: 1140, amountUntaxed: 1000,
        }).returning();
        return {
          invoiceId: inv!.id, ref: inv!.ref, tenantId: t!.id, subscriptionId: sub!.id, kind: inv!.kind, environment, priceId: price.id, period: 'month',
          periodStart: inv!.periodStart, periodEnd: inv!.periodEnd, amountTotal: 1140, paidAt: new Date(),
        };
      };
    });

    it('a test-environment invoice never reaches an ad network', async () => {
      await sink.onInvoicePaid(await facts(0, 'test'), platformDb());
      await new Promise((r) => setTimeout(r, 300));
      await relay().idle();
      expect(await outbound()).toBe('[]');
    });

    it('the first production invoice: Purchase + Subscribe (net 1000 EGP); a renewal: Purchase only', async () => {
      const first = await facts(1, 'production');
      await sink.onInvoicePaid(first, platformDb());
      await eventually(async () => capi().length > 0, 10_000);
      await relay().idle();
      const pu = serverEventId('pu', first.ref);
      expect(capiEvents().map((e) => [e.name, e.id, e.custom])).toEqual([
        ['Purchase', pu, { currency: 'EGP', value: 1000 }], ['Subscribe', serverEventId('sb', String(first.subscriptionId)), { currency: 'EGP', value: 1000 }],
      ]);
      expect((await ga4())[0]!.body).toMatchObject({ events: [{ name: 'purchase', params: { transaction_id: pu, value: 1000, currency: 'EGP' } }] });
      expect((await ttEvents()).map((e) => [e.name, e.id, e.user['ttclid']])).toEqual([['Purchase', pu, 'E.C.P.buy']]);
      // no internal id or reference leaves
      const out = await outbound();
      expect(out).not.toContain(first.ref);
      expect(out).not.toContain(`P7B-`);

      ads.fake.reset();
      meta.fake.reset();
      const renewal = await facts(2, 'production');
      await sink.onInvoicePaid(renewal, platformDb());
      await eventually(async () => capi().length > 0, 10_000);
      await relay().idle();
      expect(capiEvents().map((e) => e.name)).toEqual(['Purchase']);
    });
  });

  describe('CSP reports and the health page', () => {
    it('counts a report by directive and blocked origin (report-uri and the Reporting API), never its URLs', async () => {
      trackingStats.reset();
      const raw = (body: string, type: string) => new Promise<number>((resolve, reject) => {
        void import('node:http').then(({ request }) => {
          const req = request({ host: '127.0.0.1', port: (h.app.getHttpServer().address() as { port: number }).port, method: 'POST', path: '/api/public/csp-report', headers: { host: 'ecms.localhost', 'content-type': type } }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
          });
          req.on('error', reject);
          req.end(body);
        });
      });
      expect(await raw(JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src-elem', 'blocked-uri': 'https://evil.example/x.js?token=1', 'document-uri': 'https://ecms.tadreb.live/?phone=1' } }), 'application/csp-report')).toBe(204);
      expect(await raw(JSON.stringify([{ type: 'csp-violation', body: { effectiveDirective: 'connect-src', blockedURL: 'https://analytics.tiktok.com/api/v2/pixel' } }]), 'application/reports+json')).toBe(204);
      expect(await raw('not json', 'application/csp-report')).toBe(204);
      // GET API.platform.health is the console module's (its own specs); its `tracking` block is this view
      const tracking = trackingHealth();
      expect(tracking.csp).toEqual({ reports: 2, other: 0, top: expect.arrayContaining([{ key: 'script-src-elem https://evil.example', count: 1 }, { key: 'connect-src https://analytics.tiktok.com', count: 1 }]) });
      expect(JSON.stringify(tracking)).not.toMatch(/token=|phone=/);
      expect(tracking.providers.map((p) => p.provider)).toEqual(['ga4', 'meta', 'tiktok']);
    });
  });
});
