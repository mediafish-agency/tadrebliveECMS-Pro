/**
 * The site header's «بوابة أولياء الأمور» link (Phase 4, W7; CenterSiteHeader.portalLogin + CenterSitePayload.portalOpen):
 *  - drawn only when the snapshot says the portal is open AND the center's header asks for it — in the header's actions
 *    (desktop) and in the `<details>` menu (phones), → /portal/login (a full page load into the SPA), rel nofollow;
 *  - a site whose portal is closed, or whose header does not ask, is BYTE-IDENTICAL to the base of W7 (int 191d484 =
 *    p4-0): every page / view of the demo site, Arabic and English, live and preview, in the four themes — fingerprints
 *    recorded there with center-portal-renders.ts;
 *  - the model reads both fields defensively (only a real `true` counts); the 503 page (logo only) never shows it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { centerPagePath, type CenterSitePayload, type Lang } from '@ecms/shared';
import { centerModel } from '../../src/site-kit/blocks/center/model.js';
import { renderCenterPage, renderCenterView } from '../../src/site-kit/center-api.js';
import { ORIGIN, demoPayload } from './center-fixtures.js';
import { centerFingerprints } from './center-portal-renders.js';

/**
 * Recorded on 191d484 (the base of W7) with centerFingerprints() at 2026-10-12T10:00:00Z; re-recorded by SEO-B (2026-10-29)
 * after its deliberate head / JSON-LD changes (LocalBusiness, breadcrumbs and lists, og:locale:alternate, the logo as the
 * share image of last resort, the LCP preload): what this spec guards is unchanged — a closed portal renders exactly as
 * a site without the link.
 */
const BASE: Readonly<Record<string, string>> = {
  'signal-page-home--ar': 'da2b7a0eac62b6e4',
  'signal-page-courses--ar': '9842068c7b4c65bc',
  'signal-page-teachers--ar': '5ddae876c9b68644',
  'signal-page-schedule--ar': 'e2709b359ed40a6b',
  'signal-page-about--ar': '1c658ef7992bb3d0',
  'signal-page-contact--ar': '201b864a455549ff',
  'signal-page-register--ar': '77ecdc67940afc68',
  'signal-page-gallery--ar': '61121ea020c5e0fa',
  'signal-page-results--ar': '77f313b61a196e1e',
  'signal-page-news--ar': '87d8a4e010521e64',
  'signal-page-custom-summer-camp-ar': '01b716ceaad21dd0',
  'signal-preview-home-ar': 'eacd868bf6a3a386',
  'signal-view-course-ar': '0017c5b32c77b1c1',
  'signal-view-teacher-ar': '8d4ca4eebb53cc1f',
  'signal-view-not-found-ar': 'f77ef4c5029a832a',
  'signal-view-unavailable-ar': '0ce076ddaacd2295',
  'signal-page-home--en': 'dc91d871707c6a10',
  'signal-page-courses--en': '61bf8b697bd25299',
  'signal-page-teachers--en': 'a47d7dfa7417ed69',
  'signal-page-schedule--en': '0778fc89429b4690',
  'signal-page-about--en': 'c801073640185065',
  'signal-page-contact--en': 'ed1f8ddc2a2bec6e',
  'signal-page-register--en': '4ed9d981b2dd39b3',
  'signal-page-gallery--en': 'c2063e888afcd7e9',
  'signal-page-results--en': 'efef39bda7fdb33a',
  'signal-page-news--en': '13a986aaa8e4ec11',
  'signal-page-custom-summer-camp-en': '3c0318cd92d91414',
  'signal-preview-home-en': '662404e978660b88',
  'signal-view-course-en': '4773d8fba7c9aefe',
  'signal-view-teacher-en': '0d64773ea231c736',
  'signal-view-not-found-en': 'c489e4a508f2fc31',
  'signal-view-unavailable-en': 'ffa7a175e427b65e',
  'academic-page-home--ar': '64af6387eff70fef',
  'academic-page-courses--ar': '760fef5346a7e477',
  'academic-page-teachers--ar': 'c0f597bbba616e71',
  'academic-page-schedule--ar': '91af0643a03d2e13',
  'academic-page-about--ar': 'b181619ddd2de53d',
  'academic-page-contact--ar': '67d994e5cfcaad3b',
  'academic-page-register--ar': 'e2de32eb24512a2b',
  'academic-page-gallery--ar': '957f0895fdcd215f',
  'academic-page-results--ar': '494a032165e5bbb1',
  'academic-page-news--ar': 'a25f4bb7bd13fc9f',
  'academic-page-custom-summer-camp-ar': '40b9a48a62e1b243',
  'academic-preview-home-ar': '32e6caf1c72d0580',
  'academic-view-course-ar': 'df6e26efc03787fc',
  'academic-view-teacher-ar': '3ff9bbeadd492a5b',
  'academic-view-not-found-ar': 'b910c63a366eb6f9',
  'academic-view-unavailable-ar': '5c88a6e865da0bd3',
  'academic-page-home--en': '098e1f1cddba214d',
  'academic-page-courses--en': '81b20e1f23f6f521',
  'academic-page-teachers--en': '88b81c521146ab1c',
  'academic-page-schedule--en': '9ced4aaff021eeb8',
  'academic-page-about--en': '6c3af9a40215737b',
  'academic-page-contact--en': '06355e60892b5753',
  'academic-page-register--en': '0e0eb01d05c0e4e0',
  'academic-page-gallery--en': '7a00d3f53aa440f9',
  'academic-page-results--en': 'a11914ae20603390',
  'academic-page-news--en': '256b76ab99442c7b',
  'academic-page-custom-summer-camp-en': 'bb85f6fd72da9334',
  'academic-preview-home-en': '751abf5f9e43de72',
  'academic-view-course-en': '8fbf53a3edc7f811',
  'academic-view-teacher-en': '6077cb78bd56fbe0',
  'academic-view-not-found-en': '890aa15eaa1a9bf2',
  'academic-view-unavailable-en': 'a6f2ea58e447611c',
  'fresh-page-home--ar': '4034378ee760d547',
  'fresh-page-courses--ar': '2a6da36187faf022',
  'fresh-page-teachers--ar': '9806a608a2e10133',
  'fresh-page-schedule--ar': 'e1e33003d7e6a156',
  'fresh-page-about--ar': '5440ff53392dae75',
  'fresh-page-contact--ar': 'be1d657f1cc95103',
  'fresh-page-register--ar': 'b73d32b1524ec543',
  'fresh-page-gallery--ar': 'aafec4d28a12b3c2',
  'fresh-page-results--ar': '09dca8e7da66388c',
  'fresh-page-news--ar': 'f5490169dd5a5e74',
  'fresh-page-custom-summer-camp-ar': '6f81b488e0d684b2',
  'fresh-preview-home-ar': '935cb1511cbbf5c3',
  'fresh-view-course-ar': '72cb46214d39585f',
  'fresh-view-teacher-ar': 'cb2bcf4995732e10',
  'fresh-view-not-found-ar': '598b1777e54ef3d5',
  'fresh-view-unavailable-ar': '0fcbd981da446f88',
  'fresh-page-home--en': 'd9c6a970c2db7ee7',
  'fresh-page-courses--en': 'f2943262b5862c38',
  'fresh-page-teachers--en': 'c7fc489dc45d5b60',
  'fresh-page-schedule--en': '5815d6c93de83b1a',
  'fresh-page-about--en': '0ad3416919686534',
  'fresh-page-contact--en': 'f1f3121ad5d4292c',
  'fresh-page-register--en': 'da90566e67bbb661',
  'fresh-page-gallery--en': '9e9a1b496534d61f',
  'fresh-page-results--en': 'cbd9c381e4fe6f3a',
  'fresh-page-news--en': 'e831ce2752c44ed0',
  'fresh-page-custom-summer-camp-en': '1786f0e3aaf5bd23',
  'fresh-preview-home-en': '4ea9f60880a4aa20',
  'fresh-view-course-en': '7615fd67663f52f1',
  'fresh-view-teacher-en': '21b9a80339bdc10a',
  'fresh-view-not-found-en': '44b908c6e1269bec',
  'fresh-view-unavailable-en': '48a512db9f8695f7',
  'minimal-page-home--ar': '746d22e6004a13c4',
  'minimal-page-courses--ar': '6eb4e02284933b0a',
  'minimal-page-teachers--ar': '4f49c10a530cf796',
  'minimal-page-schedule--ar': '09544b8dc1a7df23',
  'minimal-page-about--ar': '2eae08461deb8e98',
  'minimal-page-contact--ar': '2f6ea31632e0db2b',
  'minimal-page-register--ar': '92880fdc9274bd9b',
  'minimal-page-gallery--ar': '51c825f3c2e1d53e',
  'minimal-page-results--ar': '084e5a77f8699b6c',
  'minimal-page-news--ar': '54469af7d8f5476e',
  'minimal-page-custom-summer-camp-ar': '9eaa1cb8b397f5d4',
  'minimal-preview-home-ar': '2d1387eeb50dd37c',
  'minimal-view-course-ar': '457b8a700fed4ae8',
  'minimal-view-teacher-ar': '0fb9e7d03194eb03',
  'minimal-view-not-found-ar': '1b7040b6a1d75b3d',
  'minimal-view-unavailable-ar': '76a6e248c22be164',
  'minimal-page-home--en': '4e0a1b2c77966f55',
  'minimal-page-courses--en': '48a175d9374310b3',
  'minimal-page-teachers--en': 'c0580c296085edc2',
  'minimal-page-schedule--en': '5a05b2f9f56333e0',
  'minimal-page-about--en': '13e733ea06bcc14c',
  'minimal-page-contact--en': '04fda747743894d0',
  'minimal-page-register--en': 'd865d7723006a48f',
  'minimal-page-gallery--en': 'ec474b9a84b38a7c',
  'minimal-page-results--en': '53c33bf591ef0345',
  'minimal-page-news--en': '4ed60491d2af2508',
  'minimal-page-custom-summer-camp-en': 'ed0f6c532b21a148',
  'minimal-preview-home-en': '79e5341f46ece26f',
  'minimal-view-course-en': '66cf3e927129ffed',
  'minimal-view-teacher-en': '83084fba567fc69b',
  'minimal-view-not-found-en': '074b959187d7146a',
  'minimal-view-unavailable-en': '71d98bfd6cf6ce02',
};

const open = (s: CenterSitePayload, link = true): CenterSitePayload => {
  s.portalOpen = true;
  s.settings.header.portalLogin = link;
  return s;
};
const page = (s: CenterSitePayload, lang: Lang = 'ar') => {
  const p = s.pages.find((x) => x.kind === 'home')!;
  return renderCenterPage({ lang, path: centerPagePath(p, lang)!, origin: ORIGIN, site: s, page: p, preview: false, csp: 'site' }).html;
};
const links = (html: string) => [...html.matchAll(/<a[^>]*href="\/portal\/login"[^>]*>.*?<\/a>/g)].map((m) => m[0]);

describe('the center site header\'s portal link', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-12T10:00:00Z'));
  });
  afterAll(() => { vi.useRealTimers(); });

  it('a closed portal, or a header that does not ask for the link: every render byte-identical to the base of W7', () => {
    expect(centerFingerprints()).toEqual(BASE);
    // the link asked for, the portal closed (absent / false / not a boolean)
    expect(centerFingerprints((s) => { s.settings.header.portalLogin = true; })).toEqual(BASE);
    expect(centerFingerprints((s) => { s.settings.header.portalLogin = true; s.portalOpen = false; })).toEqual(BASE);
    expect(centerFingerprints((s) => { s.settings.header.portalLogin = true; (s as unknown as Record<string, unknown>)['portalOpen'] = 'true'; })).toEqual(BASE);
    // the portal open, the link not asked for (absent / false)
    expect(centerFingerprints((s) => { s.portalOpen = true; })).toEqual(BASE);
    expect(centerFingerprints((s) => { s.portalOpen = true; s.settings.header.portalLogin = false; })).toEqual(BASE);
  });

  it('open + asked: the link in the header\'s actions and in the phone menu, → /portal/login, nofollow, both languages', () => {
    const ar = page(open(demoPayload()));
    const found = links(ar);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('class="btn btn-quiet btn-s staff-link"'); // the header's actions (hidden below 900 px)…
    expect(found[1]).toContain('class="menu-staff"'); // …and the menu (the phone's)
    for (const a of found) {
      expect(a).toContain('rel="nofollow"');
      expect(a).toContain('data-portal-login');
      expect(a).toContain('<span>بوابة أولياء الأمور</span>');
      expect(a).toContain('href="#i-smartphone"');
    }
    // the icon's symbol is in the page's sprite; the staff link stays as it was, after the portal's
    expect(ar).toContain('id="i-smartphone"');
    expect(ar.indexOf('data-portal-login')).toBeLessThan(ar.indexOf('href="/admin/login"'));
    const en = page(open(demoPayload()), 'en');
    expect(links(en).every((a) => a.includes('<span>Parent portal</span>'))).toBe(true);
    // the header only: not in the footer
    const footer = ar.slice(ar.indexOf('<footer'));
    expect(footer).not.toContain('/portal/login');
  });

  it('only the header changes: the same page without the link is the base render', () => {
    const on = page(open(demoPayload()));
    const off = page(demoPayload());
    const strip = (h: string) => h.replace(/<a class="(?:menu-staff|btn btn-quiet btn-s staff-link)" href="\/portal\/login"[^>]*>.*?<\/a>/g, '')
      .replace(/<symbol id="i-smartphone"[^>]*>.*?<\/symbol>/, '');
    expect(strip(on)).toBe(off);
  });

  it('a header with nothing else still gets the phone menu for the link', () => {
    const s = open(demoPayload({ english: false }));
    s.settings.header.staffLogin = false;
    s.settings.header.nav = [];
    for (const p of s.pages) p.nav = { ...p.nav, header: false };
    const html = page(s);
    expect(html).toContain('<details class="menu" data-menu>');
    expect(links(html)).toHaveLength(2);
  });

  it('the 503 page (the logo only) never shows it; the model reads only a real `true`', () => {
    const s = open(demoPayload());
    expect(renderCenterView({ lang: 'ar', path: '/', origin: ORIGIN, site: s, view: { kind: 'unavailable' }, preview: false, csp: 'site' }).html).not.toContain('/portal/login');
    expect(renderCenterView({ lang: 'ar', path: '/x', origin: ORIGIN, site: s, view: { kind: 'not-found' }, preview: false, csp: 'site' }).html).toContain('/portal/login');
    expect(centerModel(s).portalOpen).toBe(true);
    expect(centerModel(s).settings.header.portalLogin).toBe(true);
    const odd = demoPayload() as unknown as Record<string, unknown>;
    odd['portalOpen'] = 1;
    (odd['settings'] as { header: Record<string, unknown> }).header['portalLogin'] = 'yes';
    expect(centerModel(odd).portalOpen).toBe(false);
    expect(centerModel(odd).settings.header.portalLogin).toBe(false);
    expect(centerModel(demoPayload()).portalOpen).toBe(false);
  });
});
