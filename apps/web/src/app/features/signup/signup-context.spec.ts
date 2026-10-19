import { describe, expect, it } from 'vitest';
import { isCenterUrl, readAnalyticsCid, readFirstTouch, readPlanChoice, readSessionUtm, readUtm, sitePath, withLoginPhone } from './signup-context';

const q = (s: string) => new URLSearchParams(s);

describe('readPlanChoice: ?plan=&period= of the pricing CTA', () => {
  it('keeps a well-formed plan code and a known period', () => {
    expect(readPlanChoice(q('plan=standard&period=year'))).toEqual({ planCode: 'standard', period: 'year' });
    expect(readPlanChoice(q('plan=STANDARD&period=Month'))).toEqual({ planCode: 'standard', period: 'month' });
  });
  it('drops anything else', () => {
    expect(readPlanChoice(q('plan=<script>&period=weekly'))).toEqual({});
    expect(readPlanChoice(q(''))).toEqual({});
  });
});

describe('readUtm: the campaign tags of the landing URL', () => {
  it('maps utm_* and the click ids', () => {
    expect(readUtm(q('utm_source=facebook&utm_medium=cpc&utm_campaign=launch&utm_term=x&utm_content=y&gclid=G1&fbclid=F1'))).toEqual({
      source: 'facebook', medium: 'cpc', campaign: 'launch', term: 'x', content: 'y', gclid: 'G1', fbclid: 'F1',
    });
  });
  it('undefined when there is none; blanks and control characters dropped; long values cut', () => {
    expect(readUtm(q('plan=standard'))).toBeUndefined();
    expect(readUtm(q('utm_source=%20%20'))).toBeUndefined();
    expect(readUtm(q('utm_source=a%00b%0Ac'))).toEqual({ source: 'abc' });
    expect(readUtm(q(`utm_campaign=${'x'.repeat(500)}`))?.campaign).toHaveLength(200);
  });
});

describe('readAnalyticsCid: _ecms_cid only with analytics consent', () => {
  const CID = '_ecms_cid=3f2c9a1e-77b4-4d1e-9c2a-1b2c3d4e5f60';
  it('the id when the consent cookie says analytics', () => {
    expect(readAnalyticsCid(`ecms_consent=v1.10.1760000000; ${CID}`)).toBe('3f2c9a1e-77b4-4d1e-9c2a-1b2c3d4e5f60');
    expect(readAnalyticsCid(`${CID}; other=1; ecms_consent=v3.11.1760000000`)).toBe('3f2c9a1e-77b4-4d1e-9c2a-1b2c3d4e5f60');
  });
  it('null without consent, with analytics refused, or with a malformed id', () => {
    expect(readAnalyticsCid(CID)).toBeNull();
    expect(readAnalyticsCid(`ecms_consent=v1.01.1760000000; ${CID}`)).toBeNull();
    expect(readAnalyticsCid('ecms_consent=v1.10.1760000000; _ecms_cid=<bad>')).toBeNull();
    expect(readAnalyticsCid('ecms_consent=v1.10.1760000000')).toBeNull();
    expect(readAnalyticsCid('')).toBeNull();
  });
});

describe('isCenterUrl: links the wizard may open by a full page load', () => {
  it('https on a center host of this platform', () => {
    expect(isCenterUrl('https://nour.ecms.tadreb.live/admin/login#handoff=x', 'ecms.tadreb.live', 'https:')).toBe(true);
    expect(isCenterUrl('https://nour.ecms.tadreb.live:8443/admin/login', 'ecms.tadreb.live', 'https:')).toBe(true);
  });
  it('http only when the page itself is http (local development)', () => {
    expect(isCenterUrl('http://nour.ecms.localhost:4300/admin/login', 'ecms.localhost', 'http:')).toBe(true);
    expect(isCenterUrl('http://nour.ecms.tadreb.live/admin/login', 'ecms.tadreb.live', 'https:')).toBe(false);
  });
  it('refuses other sites, the platform host itself, script and relative URLs, credentials', () => {
    for (const url of [
      'https://evil.example/admin/login', 'https://nour.ecms.tadreb.live.evil.example/', 'https://ecms.tadreb.live/admin', 'https://a.b.ecms.tadreb.live/',
      'javascript:alert(1)', '//nour.ecms.tadreb.live/', '/admin/login', 'https://user:pw@nour.ecms.tadreb.live/', '', null, undefined,
    ]) {
      expect(isCenterUrl(url, 'ecms.tadreb.live', 'https:'), String(url)).toBe(false);
    }
  });
  it('the label must be a center slug (SLUG_RE) that is not reserved: never www (the platform alias), api, admin…', () => {
    for (const label of ['www', 'api', 'admin', 'ab', '1nour', 'nour_center']) {
      expect(isCenterUrl(`https://${label}.ecms.tadreb.live/admin/login#handoff=a.b.c`, 'ecms.tadreb.live', 'https:'), label).toBe(false);
    }
    expect(isCenterUrl('https://demo.ecms.tadreb.live/admin/login', 'ecms.tadreb.live', 'https:')).toBe(true);
  });
});

describe('sitePath: public-site links in the wizard\'s language', () => {
  it('Arabic at the root, English under /en', () => {
    expect(sitePath('/legal/terms', 'ar')).toBe('/legal/terms');
    expect(sitePath('/legal/terms', 'en')).toBe('/en/legal/terms');
    expect(sitePath('/', 'en')).toBe('/en');
    expect(sitePath('/', 'ar')).toBe('/');
  });
});

describe('withLoginPhone: the owner’s mobile rides in the fragment (never a query string)', () => {
  it('adds &phone= to the #handoff fragment, #phone= to a plain sign-in link', () => {
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c', '+201012345678')).toBe(
      'https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c&phone=01012345678',
    );
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login', '+201012345678')).toBe('https://nour.ecms.tadreb.live/admin/login#phone=01012345678');
  });
  it('carries the wizard\'s language too (the center\'s sign-in page shows it at once)', () => {
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c', '+201012345678', 'en')).toBe(
      'https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c&phone=01012345678&lang=en',
    );
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login', null, 'ar')).toBe('https://nour.ecms.tadreb.live/admin/login#lang=ar');
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login', '+201012345678', 'fr' as never)).toBe('https://nour.ecms.tadreb.live/admin/login#phone=01012345678');
  });
  it('leaves the URL alone without a valid mobile', () => {
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c', 'x')).toBe('https://nour.ecms.tadreb.live/admin/login#handoff=a.b.c');
    expect(withLoginPhone('https://nour.ecms.tadreb.live/admin/login', null)).toBe('https://nour.ecms.tadreb.live/admin/login');
  });
});

describe('Phase 7: the click ids, the session\'s tags and the first touch', () => {
  const store = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null });
  it('readUtm keeps TikTok\'s and Google\'s other click ids (≤ 300 characters)', () => {
    expect(readUtm(q('ttclid=E.C.P&gbraid=G&wbraid=W'))).toEqual({ ttclid: 'E.C.P', gbraid: 'G', wbraid: 'W' });
    expect(readUtm(q(`gclid=${'g'.repeat(400)}`))?.gclid).toHaveLength(300);
  });
  it('readSessionUtm: site.js\'s `ecms_utm`, only the known keys, strings, cleaned; anything else → undefined', () => {
    expect(readSessionUtm(store({ ecms_utm: JSON.stringify({ source: 'facebook', fbclid: 'IwAR', at: '2026-10-17T10:00:00.000Z', landing: '/p/x', evil: 'x', medium: 5 }) }))).toEqual({ source: 'facebook', fbclid: 'IwAR' });
    expect(readSessionUtm(store({ ecms_utm: 'not json' }))).toBeUndefined();
    expect(readSessionUtm(store({ ecms_utm: '[1,2]' }))).toBeUndefined();
    expect(readSessionUtm(store({}))).toBeUndefined();
    expect(readSessionUtm(null)).toBeUndefined();
    expect(readSessionUtm({ getItem: () => { throw new Error('denied'); } })).toBeUndefined();
  });
  it('readFirstTouch: `ecms_ft` only with analytics consent; the landing a path, the time ISO', () => {
    const ft = store({ ecms_ft: JSON.stringify({ source: 'google', gclid: 'Cj0', landing: '/pricing', at: '2026-10-01T10:00:00.000Z' }) });
    expect(readFirstTouch('ecms_consent=v2.10.1792000000', ft)).toEqual({ source: 'google', gclid: 'Cj0', landing: '/pricing', at: '2026-10-01T10:00:00.000Z' });
    expect(readFirstTouch('ecms_consent=v2.01.1792000000', ft)).toBeUndefined();
    expect(readFirstTouch('', ft)).toBeUndefined();
    const bad = store({ ecms_ft: JSON.stringify({ landing: '//evil.example', at: 'yesterday', source: '\u0000' }) });
    expect(readFirstTouch('ecms_consent=v2.11.1792000000', bad)).toBeUndefined();
    // a direct first visit: no tags, the landing and the time only
    expect(readFirstTouch('ecms_consent=v2.11.1792000000', store({ ecms_ft: JSON.stringify({ landing: '/', at: '2026-10-01T10:00:00.000Z' }) }))).toEqual({ landing: '/', at: '2026-10-01T10:00:00.000Z' });
  });
});
