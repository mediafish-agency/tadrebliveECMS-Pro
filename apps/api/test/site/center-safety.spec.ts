/**
 * What a center site may never print (S2):
 *  - the XSS corpus in EVERY text of the snapshot (the center's name, settings, every section text, the catalog, media
 *    alt texts) and hostile links / ids / URLs where the snapshot holds them: nothing becomes markup, no event handler,
 *    no javascript: target, no foreign image, every <script> is site.js or a JSON data block, the inline <style> is the
 *    validated :root rule only;
 *  - only WHITELISTED keys reach the HTML: a snapshot that (wrongly) carries a room, a capacity, a count, a phone on a
 *    teacher, notes, a roster … never shows one of them anywhere (pages, views, sitemap), because the renderer copies
 *    the public fields only (blocks/center/model.ts).
 */
import { describe, expect, it } from 'vitest';
import { centerPagePath, forbiddenPublicKeys, type CenterSitePayload, type Lang } from '@ecms/shared';
import { centerModel } from '../../src/site-kit/blocks/center/model.js';
import { centerSitemapEntries } from '../../src/site-kit/blocks/center/routes.js';
import { renderCenterPage, renderCenterPreviewDocument, renderCenterView } from '../../src/site-kit/center-api.js';
import { robotsTxt, sitemapXml } from '../../src/site-kit/sitemap.js';
import { ORIGIN, demoPayload } from './center-fixtures.js';

const CORPUS = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(2)>',
  "'><svg onload=alert(3)>",
  '</style><script>alert(4)</script>',
  '</script><script>alert(5)</script>',
  '<iframe src="//evil.example"></iframe>',
  '[x](javascript:alert(6)) ![y](https://evil.example/y.png) <a href="javascript:alert(7)">z</a>',
  '{{constructor.constructor("alert(8)")()}} ${alert(9)}',
  '  <!-- --!> <![CDATA[ ]]>',
  '&lt;b&gt;already escaped&lt;/b&gt; & " \' < >',
];

/** Every bilingual text of a value (objects with exactly `ar` and `en` strings) replaced by a corpus entry. */
function poisonTexts(v: unknown, i = { n: 0 }): void {
  if (Array.isArray(v)) v.forEach((x) => poisonTexts(x, i));
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 2 && typeof o['ar'] === 'string' && typeof o['en'] === 'string') {
      o['ar'] = `${CORPUS[i.n++ % CORPUS.length]} ع`;
      o['en'] = `${CORPUS[i.n++ % CORPUS.length]} e`;
      return;
    }
    for (const k of keys) poisonTexts(o[k], i);
  }
}

/** Every output of a snapshot: all pages and views in both languages, the preview, sitemap and robots. */
function everything(site: CenterSitePayload): string[] {
  const out: string[] = [];
  const m = centerModel(site);
  for (const lang of ['ar', 'en'] as Lang[]) {
    for (const page of site.pages) {
      const path = centerPagePath(page, lang) ?? '/';
      out.push(renderCenterPage({ lang, path, origin: ORIGIN, site, page, preview: false, csp: 'site', query: { sent: '1', error: '<script>' }, tracking: { utm_source: '"><script>alert(1)</script>' } }).html);
      out.push(renderCenterPreviewDocument({ lang, path, origin: ORIGIN, site, page, preview: true, csp: 'preview' }).html);
    }
    for (const c of m.courses) out.push(renderCenterView({ lang, path: `/courses/${c.slug}`, origin: ORIGIN, site, view: { kind: 'course', slug: c.slug }, preview: false, csp: 'site' }).html);
    for (const t of m.teachers) out.push(renderCenterView({ lang, path: `/teachers/${t.slug}`, origin: ORIGIN, site, view: { kind: 'teacher', slug: t.slug }, preview: false, csp: 'site' }).html);
    for (const kind of ['not-found', 'unavailable'] as const) out.push(renderCenterView({ lang, path: '/x', origin: ORIGIN, site, view: { kind }, preview: false, csp: 'site' }).html);
  }
  out.push(sitemapXml(ORIGIN, centerSitemapEntries(m)), robotsTxt('center', ORIGIN));
  return out;
}

function expectInert(html: string): void {
  // no injected element: every '<' of the data was escaped
  for (const marker of ['<script>alert', '<img src=x', '<svg onload', '<iframe', '</style><script>alert', '<a href="javascript', '<!-- --!>', '<![CDATA[']) expect(html).not.toContain(marker);
  // no event-handler attribute, no script: / data: target anywhere
  // (attribute VALUES may hold the escaped corpus as text: compare the attribute names only)
  expect(html.replace(/="[^"]*"/g, '=""')).not.toMatch(/<[a-zA-Z][^>]*\son[a-z]+\s*=/);
  // (the one data: URL is the drawn monogram favicon: an encoded SVG of one letter, CSP img-src data:)
  const icon = /<link rel="icon" href="data:image\/svg\+xml,([^"]*)">/.exec(html);
  if (icon) expect(decodeURIComponent(icon[1]!)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64"><rect [^<>]*\/><text [^<>]*>[^<>&"']{0,4}<\/text><\/svg>$/);
  expect(html.replace(/<link rel="icon" href="data:image\/svg\+xml,[^"]*">/, '')).not.toMatch(/(?:href|src|srcset|action|formaction|poster|data-youtube)="\s*(?:javascript|data|vbscript):/i);
  // every image is the center's own file (or the data: favicon / the drawn monogram)
  for (const m of html.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) expect(m[1]).toMatch(/^\/files\/t7\//);
  // scripts: site.js and the JSON data blocks only, and no JSON block can be closed early
  for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    expect(m[1]).toMatch(/^ (?:src="\/site\.js[^"]*" defer|type="application\/json" id="[a-z-]+"|type="application\/ld\+json")$/);
    expect(m[2]).not.toMatch(/<\/?script|<!--/i);
  }
  // the inline style is the validated theme rule only
  for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) expect(m[1]).toMatch(/^:root\{(--s-[a-z0-9-]+:[^;{}<>]+;?)+\}$/);
}

describe('the XSS corpus in every center text', () => {
  it('every text of the snapshot (name, settings, sections, catalog, alt texts): escaped everywhere, inert', () => {
    const site = demoPayload();
    poisonTexts(site);
    const outputs = everything(site);
    expect(outputs.length).toBeGreaterThan(50);
    for (const html of outputs) expectInert(html);
    // and the text is still shown (escaped), not dropped
    expect(outputs.join('')).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('hostile links, ids, slugs, URLs and colours where the snapshot holds them: dropped, never printed', () => {
    const site = demoPayload();
    const s = site as unknown as Record<string, any>;
    s.center.logoUrl = 'javascript:alert(1)';
    s.canonicalDomain = 'evil.example/"><script>';
    s.slug = '"><script>alert(1)</script>';
    s.settings.header.cta = { label: { ar: 'x', en: 'x' }, href: 'javascript:alert(1)' };
    s.settings.footer.links = [{ label: { ar: 'y', en: 'y' }, href: '//evil.example' }, { label: { ar: 'z', en: 'z' }, href: 'data:text/html,<script>alert(1)</script>' }];
    s.settings.social = { facebook: 'javascript:alert(1)', instagram: 'http://insecure.example', youtube: '"><script>', tiktok: null, x: null };
    s.settings.contact = { ...s.settings.contact, phones: ['"><script>alert(1)</script>', '010 1234 5678'], whatsapp: 'javascript:alert(1)', email: '"><script>@x.y', map: { lat: '30"><script>', lng: 31, url: 'javascript:alert(1)' } };
    s.theme = { key: 'signal', tokens: { primary: 'red;}</style><script>alert(1)</script>', accent: '#444444', radius: 'm', fontPair: 'rubik' } };
    s.media.push({ id: 77, mime: 'image/webp', width: 10, height: 10, variants: [{ w: 640, path: 'javascript:alert(1)', sha256: 'x', bytes: 1 }], ogVariant: null, alt: { ar: '', en: '' }, focal: null });
    s.catalog.courses.push({ ...s.catalog.courses[0], slug: '"><script>alert(1)</script>', coverMediaId: 77 });
    s.catalog.teachers.push({ ...s.catalog.teachers[0], slug: 'javascript:alert(1)' });
    s.catalog.courses[0].teacher.slug = '../../admin';
    s.catalog.courses[0].schedule.push({ day: 9, start: '"><x', end: '25:99' });
    s.catalog.courses[0].startDate = '<script>';
    for (const p of s.pages) for (const sec of p.doc.sections) {
      const d = sec.data;
      for (const k of ['primary', 'secondary', 'more', 'whatsapp']) if (d[k]) d[k] = { label: { ar: 'خبيث', en: 'evil' }, href: 'javascript:alert(1)' };
      if (sec.type === 'video') d.youtubeId = '"><script>alert(1)</script>';
      if (sec.type === 'stats') for (const it of d.items) it.value = '1"><script>';
      if (sec.type === 'news') for (const it of d.items) it.date = '2026-13-45"><script>';
      sec.anchor = '"><script>';
    }
    const outputs = everything(site);
    for (const html of outputs) {
      expectInert(html);
      expect(html).not.toContain('evil.example');
      expect(html).not.toContain('insecure.example');
      expect(html).not.toContain('javascript:alert');
      expect(html).not.toContain('<script>alert');
    }
  });
});

describe('only whitelisted keys reach the HTML', () => {
  it('the demo snapshot itself holds no forbidden key (but the CTA band\'s own `whatsapp` link field: contract request)', () => {
    // CENTER_BLOCKS['cta-band'] has a `whatsapp` LINK field (the center's own click-to-chat line), and
    // forbiddenPublicKeys() flags every `whatsapp` key outside settings.contact — even a null one. Reported to the lead
    // (S2 contract requests): exempt the authored page documents' `cta-band` whatsapp link.
    const found = forbiddenPublicKeys(demoPayload()).filter((p) => !/^pages\.\d+\.doc\.sections\.\d+\.data\.whatsapp$/.test(p));
    expect(found).toEqual([]);
  });

  it('a snapshot that carries a room, counts, a teacher’s phone, notes, a roster … never shows any of them', () => {
    const site = demoPayload();
    const s = site as unknown as Record<string, any>;
    const secrets = ['ROOM-SECRET-A1', '987654', '24681', 'NOTES-SECRET', 'STUDENT-SECRET', '01099998888', '01077776666', 'SHARE-SECRET', 'TEACHER-NOTE', 'NATIONAL-ID-29901011234567', 'GUARDIAN-01055554444', 'BALANCE-31337', 'SEARCH-TEXT-SECRET', 'ROSTER-SECRET'];
    for (const c of s.catalog.courses) {
      Object.assign(c, { room: 'ROOM-SECRET-A1', roomId: 987654, capacity: 24681, enrolled: 24681, enrolledCount: 24681, notes: 'NOTES-SECRET', students: [{ name: 'STUDENT-SECRET', nationalId: 'NATIONAL-ID-29901011234567', guardianPhone: 'GUARDIAN-01055554444', balance: 'BALANCE-31337' }], searchText: 'SEARCH-TEXT-SECRET' });
      Object.assign(c.teacher, { phone: '01099998888', whatsapp: '01077776666', shareType: 'percent', shareValue: 'SHARE-SECRET' });
    }
    for (const t of s.catalog.teachers) Object.assign(t, { phone: '01099998888', whatsapp: '01077776666', notes: 'TEACHER-NOTE', shareValue: 'SHARE-SECRET' });
    s.catalog.roster = [{ name: 'ROSTER-SECRET' }];
    s.payments = [{ amount: 'BALANCE-31337' }];
    expect(forbiddenPublicKeys(site).length).toBeGreaterThan(10); // the walk A5 / Q3 run finds them…
    const all = everything(site).join('\n');
    for (const secret of secrets) expect(all, secret).not.toContain(secret); // …and the renderer prints none
    // the center's OWN published contact keeps its phones (the one allowed place)
    expect(all).toContain('01012345678');
  });
});
