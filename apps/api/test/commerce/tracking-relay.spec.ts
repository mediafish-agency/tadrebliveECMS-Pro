/**
 * The tracking relay's pure parts (Phase 7, P7-B; docs/PHASE7-PLAN.md §B): each provider's exact body, the hashing
 * normalization, the event ids (determinism, opacity), the vendor cookies, the consent matrix, "GA4 never twice", the
 * channel rules, and the relay's queue with its retries and counters (a fake fetch, no DB).
 */
import '../core/test-env.js';
import { createHash, randomBytes } from 'node:crypto';
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');

import { afterEach, describe, expect, it } from 'vitest';
import {
  LEAD_EVENT_ID_RE, SERVER_EVENT_ID_RE, TRACKING_EVENTS, TRACKING_EVENT_MAP, metaPhoneForHash, normalizeEmailForHash, tiktokPhoneForHash, utmChannel,
  type TrackingEvent,
} from '@ecms/shared';
import { gaClientId, gaSessionId, vendorCookies } from '../../src/commerce/analytics/cookies.js';
import { newLeadEventId, serverEventId } from '../../src/commerce/analytics/event-ids.js';
import { hashedIds, sha256Hex } from '../../src/commerce/analytics/hash.js';
import { ga4Body, ga4Request } from '../../src/commerce/analytics/providers/ga4.js';
import { metaBody, metaRequest } from '../../src/commerce/analytics/providers/meta.js';
import { tiktokBody, tiktokRequest } from '../../src/commerce/analytics/providers/tiktok.js';
import { AnalyticsRelay, requestsFor, type RelayConfig } from '../../src/commerce/analytics/relay.js';
import { adContextOf, signupConsent, type LiveRequest } from '../../src/commerce/analytics/server-events.js';
import { trackingHealth, trackingStats } from '../../src/commerce/analytics/stats.js';
import type { RelayEvent } from '../../src/commerce/analytics/types.js';

const ORIGIN = 'https://ecms.tadreb.live';
const AT = Date.UTC(2026, 9, 17, 10, 0, 0);
const CFG: Omit<RelayConfig, 'loadedAt'> = {
  ga4: { measurementId: 'G-TEST123', apiSecret: 'ga4-secret', url: 'https://ga4.test/mp/collect', origin: ORIGIN },
  meta: { pixelId: '1234567890', token: 'meta-token-xyz', graphUrl: 'https://graph.test', version: 'v26.0', testCode: null, origin: ORIGIN },
  tiktok: { pixelId: 'C0TIKTOKPIXEL0000001', token: 'tt-token', url: 'https://tt.test/open_api/v1.3/event/track/', testCode: null, origin: ORIGIN },
};
const ALL = { analytics: true, marketing: true };
const PHONE = '+201001234567';
const EMAIL = '  Sara.Mahmoud@Example.COM ';

const ev = (o: Partial<RelayEvent> = {}): RelayEvent => ({
  name: 'page_view', eventId: 'pv.0123456789abcdef', at: AT, page: '/pricing', consent: ALL, consentVersion: 2, gaClientId: '111.222', ...o,
});

describe('hashing (the normalizations of tracking.ts, the sha256 of hash.ts)', () => {
  it('email: trimmed and lowercased; phones: Meta digits, TikTok +E.164', () => {
    expect(normalizeEmailForHash(EMAIL)).toBe('sara.mahmoud@example.com');
    expect(normalizeEmailForHash('not an email')).toBeNull();
    expect(metaPhoneForHash(PHONE)).toBe('201001234567');
    expect(tiktokPhoneForHash(PHONE)).toBe('+201001234567');
    expect(metaPhoneForHash('01001234567')).toBeNull();
    const h = hashedIds({ email: EMAIL, phoneE164: PHONE, cid: 'cid.abcdef12' });
    expect(h).toEqual({
      em: sha256Hex('sara.mahmoud@example.com'), phMeta: sha256Hex('201001234567'), phTiktok: sha256Hex('+201001234567'), externalId: sha256Hex('cid.abcdef12'),
    });
    expect(h.em).toBe(createHash('sha256').update('sara.mahmoud@example.com').digest('hex'));
    expect(Object.values(h).every((v) => /^[0-9a-f]{64}$/.test(v))).toBe(true);
    expect(hashedIds({ email: 'x', phoneE164: 'y', cid: '' })).toEqual({});
  });
});

describe('event ids', () => {
  it('server ids are an HMAC: deterministic per (kind, subject), different per kind, opaque', () => {
    const a = serverEventId('su', 'f5b6c1e2-0000-4000-8000-000000000001');
    expect(a).toMatch(SERVER_EVENT_ID_RE);
    expect(serverEventId('su', 'f5b6c1e2-0000-4000-8000-000000000001')).toBe(a);
    expect(serverEventId('tr', 'f5b6c1e2-0000-4000-8000-000000000001')).not.toBe(a);
    expect(serverEventId('su', 'f5b6c1e2-0000-4000-8000-000000000002')).not.toBe(a);
    expect(a).not.toContain('f5b6c1e2');
    expect(serverEventId('pu', 'ref')).toMatch(/^pu\./);
    expect(serverEventId('sb', '42')).toMatch(/^sb\./);
  });

  it('a lead id is random and of its own format', () => {
    const x = newLeadEventId();
    expect(x).toMatch(LEAD_EVENT_ID_RE);
    expect(newLeadEventId()).not.toBe(x);
  });
});

describe('vendor cookies', () => {
  it('GA4 client and session ids (GS1 and GS2), Meta and TikTok ids; anything malformed is ignored', () => {
    expect(gaClientId('GA1.1.1234567890.1760000000')).toBe('1234567890.1760000000');
    expect(gaClientId('GA1.2.x.y')).toBeNull();
    expect(gaSessionId('GS1.1.1760700000.3.1.1760700100.0.0.0')).toBe('1760700000');
    expect(gaSessionId('GS2.1.s1760700000$o3$g1$t1760700100$j0$l0$h0')).toBe('1760700000');
    expect(gaSessionId('GS2.1.sabc')).toBeNull();
    const c = vendorCookies({
      _ga: 'GA1.1.1234567890.1760000000', _ga_TEST123: 'GS2.1.s1760700000$o1$g0$t1760700000', _fbp: 'fb.1.1760000000000.123456789',
      _fbc: 'fb.1.1760000000000.IwAR0abc', _ttp: 'ttp_0123456789abc', _ecms_cid: '0123456789abcdef', other: 'x',
    }, 'G-TEST123');
    expect(c).toEqual({ ecmsCid: '0123456789abcdef', gaCid: '1234567890.1760000000', gaSid: '1760700000', fbp: 'fb.1.1760000000000.123456789', fbc: 'fb.1.1760000000000.IwAR0abc', ttp: 'ttp_0123456789abc' });
    expect(vendorCookies({ _fbp: 'javascript:alert(1)', _ga: '<x>', _ttp: 'a b' })).toMatchObject({ fbp: null, gaCid: null, ttp: null });
  });
});

describe('provider bodies (exact)', () => {
  it('GA4 Measurement Protocol: client and session ids, the page, the campaign, the consent; the secret only in the URL', () => {
    const e = ev({ name: 'generate_lead', eventId: 'ld.AAAAAAAAAAAAAAAAAAAAAA', page: '/demo', referrer: 'https://www.google.com/', gaSessionId: '1760700000', utm: { source: 'google', medium: 'cpc', campaign: 'p7_lead_owners_202610', gclid: 'Cj0' } });
    expect(ga4Body(e, ORIGIN)).toEqual({
      client_id: '111.222', timestamp_micros: AT * 1000, non_personalized_ads: false, consent: { ad_user_data: 'GRANTED', ad_personalization: 'GRANTED' },
      events: [{ name: 'generate_lead', params: {
        page_location: 'https://ecms.tadreb.live/demo', engagement_time_msec: 1, session_id: 1760700000, page_referrer: 'https://www.google.com/',
        campaign_source: 'google', campaign_medium: 'cpc', campaign_name: 'p7_lead_owners_202610',
      } }],
    });
    const r = ga4Request(e, CFG.ga4!)!;
    expect(r.url).toBe('https://ga4.test/mp/collect?measurement_id=G-TEST123&api_secret=ga4-secret');
    expect(JSON.stringify(r.body)).not.toContain('ga4-secret');
    // analytics only: non-personalized, consent denied
    expect(ga4Body(ev({ consent: { analytics: true, marketing: false } }), ORIGIN)).toMatchObject({ non_personalized_ads: true, consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' } });
  });

  it('GA4 purchase: transaction id, net value, EGP, one item', () => {
    const b = ga4Body(ev({ name: 'purchase', page: '/pricing', eventId: 'pu.x', transactionId: 'pu.BBBBBBBBBBBBBBBBBBBBBB', value: 1000, currency: 'EGP', period: 'month' }), ORIGIN) as { events: { name: string; params: Record<string, unknown> }[] };
    expect(b.events[0]).toEqual({ name: 'purchase', params: {
      page_location: 'https://ecms.tadreb.live/pricing', engagement_time_msec: 1, currency: 'EGP', value: 1000, transaction_id: 'pu.BBBBBBBBBBBBBBBBBBBBBB',
      items: [{ item_id: 'ecms_pro_month', item_name: 'ECMS Pro', price: 1000, quantity: 1 }],
    } });
    expect((ga4Body(ev({ name: 'sign_up', page: '/signup' }), ORIGIN) as { events: { params: Record<string, unknown> }[] }).events[0]!.params['method']).toBe('signup_wizard');
  });

  it('Meta CAPI: the browser\'s event id, hashed user data, the token in the body, never in the URL', () => {
    const e = ev({
      name: 'generate_lead', eventId: 'ld.AAAAAAAAAAAAAAAAAAAAAA', page: '/demo', fbp: 'fb.1.1760000000000.1', fbc: 'fb.1.1760000000000.IwAR', userAgent: 'UA/1', ip: '203.0.113.9',
      hashed: hashedIds({ email: EMAIL, phoneE164: PHONE, cid: 'cid.abcdef12' }),
    });
    expect(metaBody(e, { origin: ORIGIN, testCode: null })).toEqual({ data: [{
      event_name: 'Lead', event_id: 'ld.AAAAAAAAAAAAAAAAAAAAAA', event_time: AT / 1000, action_source: 'website', event_source_url: 'https://ecms.tadreb.live/demo',
      user_data: {
        em: [sha256Hex('sara.mahmoud@example.com')], ph: [sha256Hex('201001234567')], external_id: [sha256Hex('cid.abcdef12')],
        fbp: 'fb.1.1760000000000.1', fbc: 'fb.1.1760000000000.IwAR', client_user_agent: 'UA/1', client_ip_address: '203.0.113.9',
      },
    }] });
    const r = metaRequest(e, { ...CFG.meta!, testCode: 'TEST12345' })!;
    expect(r.url).toBe('https://graph.test/v26.0/1234567890/events');
    expect(r.body).toMatchObject({ test_event_code: 'TEST12345', access_token: 'meta-token-xyz' });
    expect(JSON.stringify(r.body)).not.toMatch(/sara|example\.com|201001234567|cid\.abcdef12/i);
  });

  it('Meta: Purchase with Subscribe on the first paid invoice; StartTrial with value 0', () => {
    const p = metaBody(ev({ name: 'purchase', eventId: 'pu.P', subscribeEventId: 'sb.S', value: 1000, currency: 'EGP' }), { origin: ORIGIN, testCode: null }) as { data: Record<string, unknown>[] };
    expect(p.data.map((d) => [d['event_name'], d['event_id'], d['custom_data']])).toEqual([
      ['Purchase', 'pu.P', { currency: 'EGP', value: 1000 }], ['Subscribe', 'sb.S', { currency: 'EGP', value: 1000 }],
    ]);
    const renewal = metaBody(ev({ name: 'purchase', eventId: 'pu.R', value: 1000 }), { origin: ORIGIN, testCode: null }) as { data: unknown[] };
    expect(renewal.data).toHaveLength(1);
    const trial = metaBody(ev({ name: 'trial_start', eventId: 'tr.T', value: 0, currency: 'EGP' }), { origin: ORIGIN, testCode: null }) as { data: Record<string, unknown>[] };
    expect(trial.data[0]).toMatchObject({ event_name: 'StartTrial', custom_data: { currency: 'EGP', value: 0 } });
  });

  it('TikTok Events API v1.3: event source, the event id, hashed user fields, ttp / ttclid, the Access-Token header', () => {
    const e = ev({
      name: 'contact', eventId: 'ct.0123456789abcdef', page: '/features', referrer: 'https://www.tiktok.com/', ttp: 'ttp_abcdefgh', ttclid: 'E.C.P.123',
      userAgent: 'UA/1', ip: '203.0.113.9', hashed: hashedIds({ email: EMAIL, phoneE164: PHONE, cid: 'cid.abcdef12' }),
    });
    expect(tiktokBody(e, { pixelId: CFG.tiktok!.pixelId, origin: ORIGIN, testCode: 'TEST999' })).toEqual({
      event_source: 'web', event_source_id: 'C0TIKTOKPIXEL0000001', test_event_code: 'TEST999',
      data: [{
        event: 'Contact', event_time: AT / 1000, event_id: 'ct.0123456789abcdef',
        user: { email: sha256Hex('sara.mahmoud@example.com'), phone: sha256Hex('+201001234567'), external_id: sha256Hex('cid.abcdef12'), ttp: 'ttp_abcdefgh', ttclid: 'E.C.P.123', ip: '203.0.113.9', user_agent: 'UA/1' },
        page: { url: 'https://ecms.tadreb.live/features', referrer: 'https://www.tiktok.com/' }, properties: {},
      }],
    });
    const r = tiktokRequest(e, CFG.tiktok!)!;
    expect(r.headers['Access-Token']).toBe('tt-token');
    expect(JSON.stringify(r.body)).not.toContain('tt-token');
    const purchase = tiktokBody(ev({ name: 'purchase', eventId: 'pu.P', value: 1000 }), CFG.tiktok!) as { data: { event: string; properties: unknown }[] };
    expect(purchase.data[0]).toMatchObject({ event: 'Purchase', properties: { currency: 'EGP', value: 1000, content_type: 'product', content_name: 'ECMS Pro' } });
    const trial = tiktokBody(ev({ name: 'trial_start', eventId: 'tr.T', value: 0, currency: 'EGP' }), CFG.tiktok!) as { data: { event: string; event_id: string; properties: unknown }[] };
    expect(trial.data[0]).toMatchObject({ event: 'StartTrial', event_id: 'tr.T', properties: { currency: 'EGP', value: 0 } });
  });
});

describe('the consent matrix and GA4 never twice', () => {
  const providers = (e: RelayEvent) => requestsFor(e, CFG).map((r) => r.provider);

  it('a consent given under the Phase 6 texts (version 1, or none recorded): no TikTok and no hashed identifiers — Phase 6\'s flows only (P7-Q)', () => {
    const hashed = { em: 'e'.repeat(64), ph: 'p'.repeat(64), phTiktok: 't'.repeat(64), externalId: 'x'.repeat(64) };
    for (const consentVersion of [1, undefined]) {
      const e = ev({ name: 'generate_lead', eventId: 'ld.AAAAAAAAAAAAAAAAAAAAAA', consentVersion, hashed, fbp: 'fb.1.1.1', ttp: 'ttp_x' });
      const reqs = requestsFor(e, CFG);
      expect(reqs.map((r) => r.provider), String(consentVersion)).toEqual(['ga4', 'meta']);
      const meta = JSON.stringify(reqs.find((r) => r.provider === 'meta')!.body);
      for (const h of Object.values(hashed)) expect(meta).not.toContain(h);
      expect(meta).toContain('fb.1.1.1'); // what Phase 6 sent: the browser id, the agent, the address
    }
    // the same event under the texts that name TikTok and the hashed contact data
    const v2 = requestsFor(ev({ name: 'generate_lead', eventId: 'ld.AAAAAAAAAAAAAAAAAAAAAA', hashed, fbp: 'fb.1.1.1', ttp: 'ttp_x' }), CFG);
    expect(v2.map((r) => r.provider)).toEqual(['ga4', 'meta', 'tiktok']);
    expect(JSON.stringify(v2.find((r) => r.provider === 'meta')!.body)).toContain(hashed.em);
    expect(JSON.stringify(v2.find((r) => r.provider === 'tiktok')!.body)).toContain(hashed.phTiktok);
  });

  it('no consent → nothing; analytics → GA4 only; marketing → Meta / TikTok only', () => {
    const none = { analytics: false, marketing: false };
    for (const name of TRACKING_EVENTS) expect(providers(ev({ name, consent: none })), name).toEqual([]);
    expect(providers(ev({ name: 'generate_lead', consent: { analytics: true, marketing: false } }))).toEqual(['ga4']);
    expect(providers(ev({ name: 'generate_lead', consent: { analytics: false, marketing: true }, gaClientId: null }))).toEqual(['meta', 'tiktok']);
    // GA4 without a client id: nothing to stitch to
    expect(providers(ev({ name: 'generate_lead', gaClientId: null }))).toEqual(['meta', 'tiktok']);
  });

  it('every event per the map: page_view / contact reach GA4 only without gtag; view_content never; the rest always', () => {
    const expected: Record<TrackingEvent, { gtag: string[]; noGtag: string[] }> = {
      page_view: { gtag: ['meta'], noGtag: ['ga4', 'meta'] },
      view_content: { gtag: ['meta', 'tiktok'], noGtag: ['meta', 'tiktok'] },
      contact: { gtag: ['meta', 'tiktok'], noGtag: ['ga4', 'meta', 'tiktok'] },
      generate_lead: { gtag: ['ga4', 'meta', 'tiktok'], noGtag: ['ga4', 'meta', 'tiktok'] },
      sign_up: { gtag: ['ga4', 'meta', 'tiktok'], noGtag: ['ga4', 'meta', 'tiktok'] },
      trial_start: { gtag: ['ga4', 'meta', 'tiktok'], noGtag: ['ga4', 'meta', 'tiktok'] },
      purchase: { gtag: ['ga4', 'meta', 'tiktok'], noGtag: ['ga4', 'meta', 'tiktok'] },
    };
    for (const name of TRACKING_EVENTS) {
      expect(providers(ev({ name, gtag: true })), `${name} with gtag`).toEqual(expected[name].gtag);
      expect(providers(ev({ name, gtag: false })), `${name} without gtag`).toEqual(expected[name].noGtag);
      // the browser's gtag sends exactly what the server leaves out
      const spec = TRACKING_EVENT_MAP[name];
      const serverGa4WithGtag = expected[name].gtag.includes('ga4');
      expect(!!spec.browser?.gtag && serverGa4WithGtag, `${name}: never both`).toBe(false);
    }
  });

  it('a signup\'s recorded consent: honoured 180 days, narrowed by a live cookie, an older signup by its cid', () => {
    const createdAt = new Date('2026-05-01T10:00:00Z');
    const adCtx = { consent: { v: 2, a: true, m: true, at: 1 } };
    expect(signupConsent({ adCtx, cid: 'c', createdAt }, new Date('2026-06-01T00:00:00Z'))).toEqual(ALL);
    expect(signupConsent({ adCtx, cid: 'c', createdAt }, new Date('2026-11-01T00:00:00Z'))).toEqual({ analytics: false, marketing: false });
    const live = (a: boolean, m: boolean): LiveRequest => ({ consent: { version: 2, analytics: a, marketing: m, at: 1 }, cookies: vendorCookies({}), userAgent: null, ip: null });
    expect(signupConsent({ adCtx, cid: 'c', createdAt }, new Date('2026-05-01T10:05:00Z'), live(true, false))).toEqual({ analytics: true, marketing: false });
    expect(signupConsent({ adCtx: null, cid: 'c', createdAt }, new Date('2026-05-02T00:00:00Z'))).toEqual({ analytics: true, marketing: false });
    expect(signupConsent({ adCtx: null, cid: null, createdAt }, new Date('2026-05-02T00:00:00Z'))).toEqual({ analytics: false, marketing: false });
  });

  it('the ad context keeps only what the consent allows, never an IP', () => {
    const cookies = vendorCookies({ _ga: 'GA1.1.1.2', _fbp: 'fb.1.1760000000000.1', _ttp: 'ttp_abcdefgh' });
    const base = { cookies, userAgent: 'UA/1', ip: '203.0.113.9' };
    expect(adContextOf({ ...base, consent: null }, null)).toBeNull();
    expect(adContextOf({ ...base, consent: { version: 2, analytics: true, marketing: false, at: 5 } }, null)).toEqual({ consent: { v: 2, a: true, m: false, at: 5 }, gaCid: '1.2' });
    const m = adContextOf({ ...base, consent: { version: 2, analytics: false, marketing: true, at: 5 } }, null);
    expect(m).toEqual({ consent: { v: 2, a: false, m: true, at: 5 }, fbp: 'fb.1.1760000000000.1', ttp: 'ttp_abcdefgh', ua: 'UA/1' });
    expect(JSON.stringify(m)).not.toContain('203.0.113.9');
  });
});

describe('channels', () => {
  it('click ids name their network, then the source; any other tag is other; none is direct', () => {
    expect(utmChannel(null)).toBe('direct');
    expect(utmChannel({})).toBe('direct');
    expect(utmChannel({ gclid: 'x', source: 'facebook' })).toBe('google');
    expect(utmChannel({ wbraid: 'x' })).toBe('google');
    expect(utmChannel({ fbclid: 'x' })).toBe('meta');
    expect(utmChannel({ ttclid: 'x' })).toBe('tiktok');
    expect(utmChannel({ source: 'Instagram' })).toBe('meta');
    expect(utmChannel({ source: 'tiktok', medium: 'paid_video' })).toBe('tiktok');
    expect(utmChannel({ source: 'newsletter' })).toBe('other');
    expect(utmChannel({ campaign: 'x' })).toBe('other');
  });
});

describe('the relay queue: retries and counters', () => {
  afterEach(() => trackingStats.reset());

  const relayWith = (answer: (url: string, n: number) => Response | Promise<Response>) => {
    const relay = new AnalyticsRelay();
    relay.useConfigForTests(CFG);
    relay.retryDelaysMs = [20, 40];
    const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
    relay.fetchImpl = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown>, headers: init?.headers as Record<string, string> });
      return answer(String(url), calls.length);
    };
    return { relay, calls };
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('sends each provider once, counts it, reads TikTok\'s code', async () => {
    const { relay, calls } = relayWith((url) => (url.includes('tt.test') ? Response.json({ code: 0 }) : new Response(null, { status: url.includes('ga4') ? 204 : 200 })));
    relay.enqueue(ev({ name: 'generate_lead', eventId: 'ld.AAAAAAAAAAAAAAAAAAAAAA' }));
    await relay.idle();
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['ga4.test', 'graph.test', 'tt.test']);
    expect(trackingHealth(0).providers.map((p) => [p.provider, p.sent, p.failed])).toEqual([['ga4', 1, 0], ['meta', 1, 0], ['tiktok', 1, 0]]);
    relay.onModuleDestroy();
  });

  it('a signup / purchase event is retried twice on an outage (30 s, then 5 min); a page event never; a 4xx never', async () => {
    const { relay, calls } = relayWith(() => new Response(null, { status: 503 }));
    relay.useConfigForTests({ ...CFG, ga4: null, tiktok: null });
    relay.enqueue(ev({ name: 'page_view' }));
    relay.enqueue(ev({ name: 'sign_up', eventId: 'su.AAAAAAAAAAAAAAAAAAAAAA', retry: true }));
    await relay.idle();
    expect(calls).toHaveLength(2);
    expect(relay.scheduledRetries).toBe(1);
    await wait(30);
    await relay.idle();
    await wait(60);
    await relay.idle();
    expect(calls).toHaveLength(4);
    expect(calls.slice(1).every((c) => (c.body['data'] as { event_id: string }[])[0]!.event_id === 'su.AAAAAAAAAAAAAAAAAAAAAA')).toBe(true);
    expect(trackingHealth(0).providers.find((p) => p.provider === 'meta')).toMatchObject({ sent: 0, failed: 4, retried: 2, lastStatus: 503 });
    relay.onModuleDestroy();

    const refused = relayWith(() => new Response(null, { status: 400 }));
    refused.relay.useConfigForTests({ ...CFG, ga4: null, tiktok: null });
    refused.relay.enqueue(ev({ name: 'sign_up', eventId: 'su.B', retry: true }));
    await refused.relay.idle();
    expect(refused.relay.scheduledRetries).toBe(0);
    refused.relay.onModuleDestroy();
  });

  it('a TikTok answer without code 0 is a failure; a full queue drops and counts', async () => {
    const { relay } = relayWith(() => Response.json({ code: 40001, message: 'no' }));
    relay.useConfigForTests({ ...CFG, ga4: null, meta: null });
    relay.enqueue(ev({ name: 'contact', eventId: 'ct.0123456789abcdef' }));
    await relay.idle();
    expect(trackingHealth(0).providers.find((p) => p.provider === 'tiktok')).toMatchObject({ sent: 0, failed: 1, lastStatus: 200 });
    relay.onModuleDestroy();
    const full = new AnalyticsRelay();
    full.useConfigForTests({ ga4: null, meta: null, tiktok: null });
    let accepted = 0;
    for (let i = 0; i < 600; i++) if (full.enqueue(ev())) accepted++;
    expect(accepted).toBeLessThan(600);
    expect(trackingHealth(0).dropped).toBe(600 - accepted);
    await full.idle();
    full.onModuleDestroy();
  });
});
