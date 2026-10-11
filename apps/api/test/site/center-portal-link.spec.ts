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

/** Recorded on 191d484 (the base of W7) with centerFingerprints() at 2026-10-12T10:00:00Z. */
const BASE: Readonly<Record<string, string>> = {
  'signal-page-home--ar': 'e9efef4f2afc746e',
  'signal-page-courses--ar': '7a38b76b44d0300c',
  'signal-page-teachers--ar': '472a58b5901fb06c',
  'signal-page-schedule--ar': '854f909c27941266',
  'signal-page-about--ar': '17b01e583555853b',
  'signal-page-contact--ar': 'cf7bf977b1f93ff4',
  'signal-page-register--ar': '3eedc3bca4fa2228',
  'signal-page-gallery--ar': 'ed0fcbaf7fd62bf5',
  'signal-page-results--ar': 'f7ed3d6a2e24ae2b',
  'signal-page-news--ar': '49c1200edf189ec8',
  'signal-page-custom-summer-camp-ar': '1e730433b36a0781',
  'signal-preview-home-ar': '6c1ceb9782872833',
  'signal-view-course-ar': 'b3b660c45c31b679',
  'signal-view-teacher-ar': 'ee5c9a0e729ae2e7',
  'signal-view-not-found-ar': 'f77ef4c5029a832a',
  'signal-view-unavailable-ar': '0ce076ddaacd2295',
  'signal-page-home--en': 'b3eeed3f8bebecb0',
  'signal-page-courses--en': '839679e1801ee522',
  'signal-page-teachers--en': '2b117c4223285d3e',
  'signal-page-schedule--en': '68d4b610be439b9d',
  'signal-page-about--en': '79289a290607fda3',
  'signal-page-contact--en': 'd0b11a366126a432',
  'signal-page-register--en': '5d7f6a92bc74cfdc',
  'signal-page-gallery--en': '9807d68d2f130410',
  'signal-page-results--en': 'ddd60d5ed727f358',
  'signal-page-news--en': 'a83b3ae87130ddad',
  'signal-page-custom-summer-camp-en': '8eda3f21d1b945a6',
  'signal-preview-home-en': '04285cf75f6b8f88',
  'signal-view-course-en': 'ab60ac4a8919f664',
  'signal-view-teacher-en': '7ee9199e0fa9e83f',
  'signal-view-not-found-en': 'c489e4a508f2fc31',
  'signal-view-unavailable-en': 'ffa7a175e427b65e',
  'academic-page-home--ar': '3c0207aed50b8d13',
  'academic-page-courses--ar': 'c076c7d66607864e',
  'academic-page-teachers--ar': '920402d4bcfe4a1a',
  'academic-page-schedule--ar': '37b10dd60aa0f6a4',
  'academic-page-about--ar': '8b156bdbe6e9d41a',
  'academic-page-contact--ar': 'b41417b6092e9c33',
  'academic-page-register--ar': 'c1165c854771e409',
  'academic-page-gallery--ar': 'd8a84b5d2804f19c',
  'academic-page-results--ar': '10ed24ba01f8c053',
  'academic-page-news--ar': '877dd08981e58d7c',
  'academic-page-custom-summer-camp-ar': '3230b41af80b3874',
  'academic-preview-home-ar': 'baabff1ee738d241',
  'academic-view-course-ar': '4a01ab7019d3d503',
  'academic-view-teacher-ar': '188c3961053c6539',
  'academic-view-not-found-ar': 'b910c63a366eb6f9',
  'academic-view-unavailable-ar': '5c88a6e865da0bd3',
  'academic-page-home--en': '90ee6d84987ab05f',
  'academic-page-courses--en': 'd0786c7790a3b28f',
  'academic-page-teachers--en': '03487b33f88da112',
  'academic-page-schedule--en': '72b87213db318d87',
  'academic-page-about--en': 'cb894fde05fce130',
  'academic-page-contact--en': 'a557304862227215',
  'academic-page-register--en': '06a22dade7c5c1e2',
  'academic-page-gallery--en': 'e2e01229b75b6011',
  'academic-page-results--en': 'ff85e633b42ab0a3',
  'academic-page-news--en': '7bb8d32166e80637',
  'academic-page-custom-summer-camp-en': '30c5d2c4ecc17088',
  'academic-preview-home-en': '56ff1e68c83eca38',
  'academic-view-course-en': '79981f973513b157',
  'academic-view-teacher-en': '9f122f782c799d42',
  'academic-view-not-found-en': '890aa15eaa1a9bf2',
  'academic-view-unavailable-en': 'a6f2ea58e447611c',
  'fresh-page-home--ar': 'ecd12fe0cda387e6',
  'fresh-page-courses--ar': '0028efdd03d7861e',
  'fresh-page-teachers--ar': '3e93c4d119032c3d',
  'fresh-page-schedule--ar': '05f2eebfab79b136',
  'fresh-page-about--ar': 'd0d53dfddea48992',
  'fresh-page-contact--ar': '3d98ce63fd8b9b24',
  'fresh-page-register--ar': '74b58e2f07551e47',
  'fresh-page-gallery--ar': '51a0ccce2f41e9bf',
  'fresh-page-results--ar': 'b33f4b1e857918d8',
  'fresh-page-news--ar': 'e906485984b25374',
  'fresh-page-custom-summer-camp-ar': '542186ec19a6ad50',
  'fresh-preview-home-ar': 'a95130d3c2dbcdf5',
  'fresh-view-course-ar': 'bb48c79a4b7b5316',
  'fresh-view-teacher-ar': '06dcb3b73593a2e0',
  'fresh-view-not-found-ar': '598b1777e54ef3d5',
  'fresh-view-unavailable-ar': '0fcbd981da446f88',
  'fresh-page-home--en': '959e7f01ceaefa12',
  'fresh-page-courses--en': 'a0d5e85376d55575',
  'fresh-page-teachers--en': 'e01b95a40c3d1061',
  'fresh-page-schedule--en': '3770215d43022101',
  'fresh-page-about--en': 'be8672255145f903',
  'fresh-page-contact--en': '9e8255b133f4f5a8',
  'fresh-page-register--en': 'b6e581e142609c3b',
  'fresh-page-gallery--en': '296b6f5afd851de0',
  'fresh-page-results--en': 'a52d7f442c56642e',
  'fresh-page-news--en': '04583c44c58c04b1',
  'fresh-page-custom-summer-camp-en': '52fb8a54b1480b2a',
  'fresh-preview-home-en': '9057e6a02243bec7',
  'fresh-view-course-en': '882618285703e516',
  'fresh-view-teacher-en': 'e7b59761c8ff4b7a',
  'fresh-view-not-found-en': '44b908c6e1269bec',
  'fresh-view-unavailable-en': '48a512db9f8695f7',
  'minimal-page-home--ar': '54a14d6753663f7f',
  'minimal-page-courses--ar': '966fe02a6a65730f',
  'minimal-page-teachers--ar': 'f9448fe91c7d242f',
  'minimal-page-schedule--ar': '1c1c57a8c4b07284',
  'minimal-page-about--ar': '6e979af9382e43eb',
  'minimal-page-contact--ar': 'c058f17e484da5b0',
  'minimal-page-register--ar': '93e69eaa105f541e',
  'minimal-page-gallery--ar': '228a5c0954cef0ef',
  'minimal-page-results--ar': '804f28cc3038e7f0',
  'minimal-page-news--ar': 'd5229f9307f380b9',
  'minimal-page-custom-summer-camp-ar': '86663a87e1eef072',
  'minimal-preview-home-ar': '5dc01f13ce06d513',
  'minimal-view-course-ar': '84ae67f46bed266e',
  'minimal-view-teacher-ar': '93180d43ccc8c9b7',
  'minimal-view-not-found-ar': '1b7040b6a1d75b3d',
  'minimal-view-unavailable-ar': '76a6e248c22be164',
  'minimal-page-home--en': 'fafb3b56458c09ea',
  'minimal-page-courses--en': 'd19104abfeaef7bb',
  'minimal-page-teachers--en': '1c6a616474febb9d',
  'minimal-page-schedule--en': 'c573ffbb0cc2c022',
  'minimal-page-about--en': 'ce3fd3de3731d512',
  'minimal-page-contact--en': '57b489aa5828ffe1',
  'minimal-page-register--en': '7f7caef5c3d4b2a7',
  'minimal-page-gallery--en': '8f261e0eafadf76f',
  'minimal-page-results--en': 'f30dc9f8b6f41b9f',
  'minimal-page-news--en': '23bb631c532d2597',
  'minimal-page-custom-summer-camp-en': 'b1a13f16ca0bb3ca',
  'minimal-preview-home-en': 'f37fdb83ca7b9dce',
  'minimal-view-course-en': '61b4efbb14c240d1',
  'minimal-view-teacher-en': '5fc0b84cec2c1173',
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
