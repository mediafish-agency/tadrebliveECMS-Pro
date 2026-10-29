/**
 * The center renderer (S2; site-kit/center-api.ts, site-kit/blocks/center/**, site-kit/themes/center.ts) over the demo
 * snapshot (center-fixtures.ts): every block in every layout, every page and view, in the four themes, Arabic and
 * English — statuses, the contract headers (CSP with frame-src only for the facades, preview sandbox, 404 / 503),
 * one h1, the theme's tokens and looks, SEO (title, canonical on the canonical domain, hreflang only with English on,
 * OG, JSON-LD types), guardian consent at render, the data-bound blocks from the catalog, the HTML budget.
 */
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  CENTER_BLOCK_TYPES, CENTER_BLOCKS, SITE_THEME_KEYS, centerPagePath, newCenterSection, resolveCenterTheme, type BlockDef, type CenterSitePageView, type CenterSitePayload, type Lang,
} from '@ecms/shared';
import { CENTER_BLOCK_RENDERERS, RENDERED_CENTER_BLOCK_TYPES } from '../../src/site-kit/blocks/center/index.js';
import { centerModel } from '../../src/site-kit/blocks/center/model.js';
import { centerSitemapEntries, headerNav, resolveCenterRoute } from '../../src/site-kit/blocks/center/routes.js';
import { initials } from '../../src/site-kit/blocks/center/ui.js';
import { renderCenterPage, renderCenterPreviewDocument, renderCenterView, type CenterView } from '../../src/site-kit/center-api.js';
import { centerFontUrl, centerFontUrls, centerTheme } from '../../src/site-kit/themes/center.js';
import { ORIGIN, demoBlockCoverage, demoPayload, demoPages } from './center-fixtures.js';

const ASSETS = { css: '/center.css?v=c0ffee00', js: '/site.js?v=abcdef01', fonts: { ar: '/media/rubik-arabic-wght-normal-X.woff2', en: '/media/rubik-latin-wght-normal-Y.woff2' } };

function live(site: CenterSitePayload, page: CenterSitePageView, lang: Lang = 'ar', over: Record<string, unknown> = {}) {
  return renderCenterPage({ lang, path: centerPagePath(page, lang)!, origin: ORIGIN, site, page, preview: false, csp: 'site', assets: ASSETS, ...over });
}
function view(site: CenterSitePayload, v: CenterView, lang: Lang = 'ar', path = '/x') {
  return renderCenterView({ lang, path, origin: ORIGIN, site, view: v, preview: false, csp: 'site', assets: ASSETS });
}
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
/** The JSON-LD graph of a page. */
function ld(html: string): Record<string, unknown>[] {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  return m ? (JSON.parse(m[1]!) as { '@graph': Record<string, unknown>[] })['@graph'] : [];
}

describe('the center block catalog', () => {
  it('every center block has a renderer, and the demo site holds every block in every layout', () => {
    expect([...RENDERED_CENTER_BLOCK_TYPES].sort()).toEqual([...CENTER_BLOCK_TYPES].sort());
    const cover = demoBlockCoverage(demoPages());
    for (const type of CENTER_BLOCK_TYPES) {
      const variants = (CENTER_BLOCKS[type] as unknown as BlockDef).variants.map((v) => v.value);
      expect(cover.get(type), type).toBeDefined();
      for (const v of variants) expect(cover.get(type)!.has(v), `${type} ${v}`).toBe(true);
    }
  });
});

describe('every page and view, in every theme, Arabic and English', () => {
  for (const theme of SITE_THEME_KEYS) {
    it(`«${theme}»: 200, the contract headers, one h1, every section, the theme's tokens and looks, no leftovers`, () => {
      const site = demoPayload({ theme });
      for (const lang of ['ar', 'en'] as const) {
        for (const page of site.pages) {
          const r = live(site, page, lang);
          const where = `${theme} ${lang} ${page.kind}`;
          expect(r.status, where).toBe(200);
          expect(r.headers['Content-Type']).toBe('text/html; charset=utf-8');
          expect(r.headers['Cache-Control']).toBe('public, max-age=0, must-revalidate');
          expect(r.headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
          expect(r.headers['Content-Security-Policy']).toContain("script-src 'self';");
          expect(r.headers['Content-Security-Policy']).not.toContain('unsafe-eval');
          expect(r.html, where).toMatch(new RegExp(`^<!doctype html>\\n<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" data-theme="${theme}"`));
          expect(count(r.html, /<h1[ >]/g), `${where}: one h1`).toBe(1);
          for (const s of page.doc.sections) expect(r.html, `${where} ${s.type}`).toContain(`data-section-id="${s.id}"`);
          expect(r.html).not.toMatch(/\{\{|undefined|\[object Object\]|NaN/);
          expect(r.html).not.toMatch(/<script(?![^>]*(?:type="application\/(?:ld\+)?json"|src="\/site\.js))/);
          expect(r.html).toContain(`<link rel="stylesheet" href="${ASSETS.css}">`);
          expect(r.html).toContain(`<script src="${ASSETS.js}" defer></script>`);
          expect(r.html).toContain(`<link rel="preload" href="${ASSETS.fonts[lang]}" as="font" type="font/woff2" crossorigin>`);
          const t = resolveCenterTheme(theme);
          expect(r.html).toContain(`--s-primary:${t.primary};--s-on-primary:${t.onPrimary}`);
          expect(r.html).toContain(`data-header="${t.headerStyle}" data-buttons="${t.buttonShape}" data-shadow="${t.shadow}" data-font="${t.fontPair}"`);
          // the config block: a center host, no analytics, the cookie-less vitals sample
          expect(r.html).toContain('"hostKind":"center"');
          expect(r.html).toContain('"collect":false');
          expect(r.html).not.toContain('data-consent-banner');
          // HTML ≤ 40 KB gzipped (docs/SAAS-DESIGN.md §1.7)
          expect(gzipSync(r.html).byteLength, where).toBeLessThan(40 * 1024);
        }
        for (const v of [{ kind: 'course', slug: 'math-sec3' }, { kind: 'teacher', slug: 'ahmed-abdelrahman' }] as const) {
          const r = view(site, v, lang, lang === 'ar' ? `/${v.kind}s/${v.slug}` : `/en/${v.kind}s/${v.slug}`);
          expect(r.status).toBe(200);
          expect(count(r.html, /<h1[ >]/g)).toBe(1);
        }
      }
    });
  }

  it('the 404 view: a real 404, noindex, never stored, the center’s text and its chrome', () => {
    const site = demoPayload();
    const r = view(site, { kind: 'not-found' });
    expect(r.status).toBe(404);
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.html).toContain(site.settings.notFoundText.ar);
    expect(r.html).toContain('<meta name="robots" content="noindex">');
    expect(r.html).toContain('class="main-nav"');
    expect(view(site, { kind: 'course', slug: 'no-such-course' }).status).toBe(404);
    expect(view(site, { kind: 'teacher', slug: 'nobody' }).status).toBe(404);
  });

  it('the 503 view: Retry-After, noindex, never stored, the center’s own text, the logo only (no menu, no links)', () => {
    const site = demoPayload();
    site.settings.unavailableText = { ar: 'الموقع في صيانة قصيرة.', en: 'Back shortly.' };
    const r = view(site, { kind: 'unavailable' });
    expect(r.status).toBe(503);
    expect(r.headers['Retry-After']).toBe('3600');
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.html).toContain('الموقع في صيانة قصيرة.');
    expect(r.html).not.toContain('class="main-nav"');
    expect(r.html).not.toContain('/admin/login');
    expect(r.html).toContain('"rumSample":0');
    expect(view(site, { kind: 'unavailable' }, 'en').html).toContain('Back shortly.');
  });

  it('every named landmark of a page is unique — the page head is no region of its own (axe landmark-unique, Q3-B6)', () => {
    /** the named regions / navs of a page: `<tag>:<accessible name>` (aria-labelledby resolved, else aria-label) */
    // (the header's `<details>` menu panel is the main nav at a phone's width: only one of the two is ever displayed)
    const landmarks = (doc: string): string[] => [...doc.matchAll(/<(section|nav|aside|form)\b([^>]*)>/g)].flatMap(([, tag, attrs]) => {
      if (attrs!.includes('class="menu-panel"')) return [];
      const by = /aria-labelledby="([^"]+)"/.exec(attrs!)?.[1];
      const name = by
        ? (new RegExp(`id="${by}"[^>]*>(.*?)</h[1-6]>`, 's').exec(doc)?.[1] ?? '').replace(/<[^>]*>/g, '')
        : /aria-label="([^"]+)"/.exec(attrs!)?.[1];
      return name ? [`${tag}:${name.replace(/[⁦-⁩]/g, '').trim().toLowerCase()}`] : [];
    });
    const site = demoPayload();
    // a page whose section is titled like the page itself (a custom «الأسئلة الشائعة» page holding an untitled FAQ, an
    // «عن المركز» page whose about block says «عن المركز»): the head's h1 and the section's title read the same
    const about = site.pages.find((p) => p.kind === 'about')!;
    about.title = { ar: 'عن مركز النور', en: 'About Al Nour' };
    // a custom «الأسئلة الشائعة» page: its FAQ titled like the page, then two prose sections (the door's /p/faq: axe
    // landmark-unique on the prose, which was named after the page)
    const camp = site.pages.find((p) => p.kind === 'custom')!;
    const faqTitle = { ar: 'الأسئلة الشائعة', en: 'FAQ' };
    const sec = (type: 'faq' | 'rich-text', id: string, data: Record<string, unknown>) => {
      const s = newCenterSection(type, id);
      Object.assign(s.data, data);
      return s;
    };
    site.pages.push({
      ...camp, id: 99, slug: 'faq', title: faqTitle,
      doc: { ...camp.doc, sections: [
        sec('faq', 'faq0001', { title: faqTitle, jsonLd: false, items: [{ q: { ar: 'سؤال؟', en: 'Q?' }, a: { ar: 'جواب.', en: 'A.' } }] }),
        sec('rich-text', 'rich0001', { body: { ar: '**مواعيد العمل:** يوميًا.', en: '**Hours:** daily.' } }),
        sec('rich-text', 'rich0002', { body: { ar: 'نص آخر.', en: 'More text.' } }),
      ] } as never,
    });
    let checked = 0;
    for (const lang of ['ar', 'en'] as const) {
      for (const page of site.pages) {
        const r = live(site, page, lang);
        const names = landmarks(r.html);
        expect(names.filter((n, i) => names.indexOf(n) !== i), `${lang} ${page.kind} ${page.slug}`).toEqual([]);
        if (page.slug === 'faq' && lang === 'ar') expect(names).toContain('section:الأسئلة الشائعة'); // the FAQ itself
        expect(r.html).not.toMatch(/<section class="page-head[^"]*"[^>]*aria-label/);
        checked++;
      }
      expect(landmarks(view(site, { kind: 'not-found' }, lang).html).length).toBeGreaterThan(0);
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('the preview of a draft', () => {
  const site = demoPayload();
  const home = site.pages[0]!;

  it('always 200, sandboxed, framed by the same origin only, never stored or indexed, the token never in a Referer', () => {
    const r = renderCenterPreviewDocument({ lang: 'ar', path: '/', origin: ORIGIN, site, page: home, preview: true, csp: 'preview' });
    expect(r.status).toBe(200);
    expect(r.headers['Content-Security-Policy']).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    expect(r.headers['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.headers['Referrer-Policy']).toBe('no-referrer');
    expect(r.html).toContain('"preview":true');
    expect(r.html).toContain('<link rel="stylesheet" href="/center.css">');
  });

  it('an invalid, a hidden or an empty section shows flagged (still selectable); live it is left out', () => {
    const page: CenterSitePageView = {
      ...home,
      doc: {
        ...home.doc,
        sections: [
          ...home.doc.sections,
          { id: 'broken01', type: 'stats', data: { items: 'nope' } } as never,
          { ...home.doc.sections[1]!, id: 'hiddenar1', hidden: { ar: true, en: false } },
          { id: 'videonone', type: 'video', variant: 'default', data: { youtubeId: null, title: { ar: 'x', en: 'x' }, poster: null } },
        ],
      },
    };
    const p = renderCenterPreviewDocument({ lang: 'ar', path: '/', origin: ORIGIN, site, page, preview: true, csp: 'preview' });
    for (const id of ['broken01', 'hiddenar1', 'videonone']) expect(p.html).toContain(`data-section-id="${id}"`);
    expect(p.html).toContain('section-flag');
    const l = live(site, page);
    for (const id of ['broken01', 'hiddenar1', 'videonone']) expect(l.html).not.toContain(`data-section-id="${id}"`);
    // a section with nothing to show live (a video without its id) is `empty`, not hidden by the center
    expect(l.skipped?.map((s) => [s.id, s.reason])).toEqual([['broken01', 'invalid'], ['hiddenar1', 'hidden'], ['videonone', 'empty']]);
  });

  it('a section that throws is left out live (logged by ecms-site) and flagged in the preview; the page still renders', () => {
    const renderers = CENTER_BLOCK_RENDERERS as unknown as Record<string, unknown>;
    const original = renderers['stats'];
    renderers['stats'] = () => { throw new Error('boom'); };
    try {
      const statsId = home.doc.sections.find((s) => s.type === 'stats')!.id;
      const r = live(site, home);
      expect(r.status).toBe(200);
      expect(r.html).not.toContain(`data-section-id="${statsId}"`);
      expect(r.skipped?.find((s) => s.id === statsId)).toMatchObject({ reason: 'error' });
      const p = renderCenterPreviewDocument({ lang: 'ar', path: '/', origin: ORIGIN, site, page: home, preview: true, csp: 'preview' });
      expect(p.html).toContain(`data-section-id="${statsId}"`);
      expect(p.html).toContain('تعذّر عرض هذا القسم');
    } finally {
      renderers['stats'] = original;
    }
  });
});

describe('guardian consent at render (never trusted to the publish check alone)', () => {
  it('an achievement naming a student without a stamped consent is left out live, flagged in the preview', () => {
    const site = demoPayload();
    const results = site.pages.find((p) => p.kind === 'results')!;
    const ach = results.doc.sections[0]! as { data: { items: { title: { ar: string }; guardianConsent: boolean; consentStamp: unknown }[] } };
    ach.data.items[0]!.consentStamp = null; // toggle on, never stamped by the server
    const r = live(site, results);
    expect(r.html).not.toContain(ach.data.items[0]!.title.ar);
    expect(r.html).toContain(ach.data.items[1]!.title.ar);
    const p = renderCenterPreviewDocument({ lang: 'ar', path: '/results', origin: ORIGIN, site, page: results, preview: true, csp: 'preview' });
    expect(p.html).toContain(ach.data.items[0]!.title.ar);
    expect(p.html).toContain('تحتاج موافقة ولي الأمر قبل النشر');
  });

  it('a gallery that shows students without the stamped consent is left out live; a student’s testimonial too', () => {
    const site = demoPayload();
    const gallery = site.pages.find((p) => p.kind === 'gallery')!;
    for (const s of gallery.doc.sections) if (s.type === 'gallery') (s.data as { consentStamp: unknown }).consentStamp = null;
    const r = live(site, gallery);
    expect(r.html).not.toContain('data-lightbox');
    const home = site.pages[0]!;
    const quotes = home.doc.sections.find((s) => s.type === 'testimonials')! as { data: { items: { quote: { ar: string }; who: string; consentStamp: unknown }[] } };
    const student = quotes.data.items.find((i) => i.who === 'student')!;
    student.consentStamp = null;
    expect(live(site, home).html).not.toContain(student.quote.ar);
  });
});

describe('the data-bound blocks read only the public catalog', () => {
  const site = demoPayload();
  const home = site.pages[0]!;

  it('courses: seat buckets «متاح / أماكن محدودة / مكتمل», a fee only when the snapshot shows it, the grade tabs', () => {
    const html = live(site, home).html;
    expect(html).toContain('seat seat-limited');
    expect(html).toContain('أماكن محدودة');
    expect(html).toContain('مكتمل');
    expect(html).toContain('<bdi dir="ltr">350 ج.م</bdi> شهريًا');
    const courses = live(site, site.pages.find((p) => p.kind === 'courses')!).html;
    expect(courses).toContain('class="gtab-bar"');
    expect(count(courses, /type="radio"/g)).toBe(4); // four grades
    // seats off: no bucket anywhere, even when the snapshot still names one
    const noSeats = demoPayload();
    noSeats.settings.showSeats = false;
    expect(live(noSeats, noSeats.pages[0]!).html).not.toMatch(/class="seat /);
    // a course without a fee shows none
    const noFee = demoPayload();
    for (const c of noFee.catalog.courses) c.fee = null;
    expect(live(noFee, noFee.pages[0]!).html).not.toContain('ج.م');
  });

  it('times are 12-hour with ص / م, a range is one left-to-right isolate with each time isolated inside it', () => {
    const html = live(site, home).html;
    expect(html).toContain('<bdi dir="ltr"><bdi dir="ltr">4:00 م</bdi> – <bdi dir="ltr">5:30 م</bdi></bdi>');
    expect(html).toContain('<span class="slot-days">السبت والثلاثاء</span>');
    expect(live(site, home, 'en').html).toContain('<bdi dir="ltr">4:00 PM</bdi> – <bdi dir="ltr">5:30 PM</bdi>');
  });

  it('an empty catalog: the courses block shows its empty text, the teachers block is left out, the schedule says so', () => {
    const empty = demoPayload();
    empty.catalog = { courses: [], teachers: [], grades: [], subjects: [] };
    const html = live(empty, empty.pages[0]!).html;
    expect(html).toContain('ستُعلن المجموعات الجديدة قريبًا.');
    expect(html).not.toContain('c-teachers');
    expect(live(empty, empty.pages.find((p) => p.kind === 'schedule')!).html).toContain('ستُعلن المواعيد قريبًا.');
  });

  it('the course page: the facts, the weekly table, «سجّل الآن» with the course chosen, a WhatsApp question', () => {
    const r = view(site, { kind: 'course', slug: 'math-sec3' });
    expect(r.html).toContain('href="/register?course=math-sec3"');
    expect(r.html).toContain('https://wa.me/201012345678?text=');
    expect(r.html).toContain('href="/teachers/ahmed-abdelrahman"');
    expect(r.html).toContain('class="sched-table"');
  });
});

describe('contact, map and video facades: no third-party request before a click, frame-src only where needed', () => {
  const site = demoPayload();

  it('the map: a drawn placeholder, a link to Google Maps, the embed button hidden until site.js; frame-src www.google.com', () => {
    const contact = live(site, site.pages.find((p) => p.kind === 'contact')!);
    expect(contact.html).toContain('data-map="30.038400,31.210100"');
    expect(contact.html).toContain('data-map-load hidden');
    expect(contact.html).toContain('href="https://www.google.com/maps?q=30.038400,31.210100"');
    expect(contact.html).not.toMatch(/<iframe/);
    expect(contact.headers['Content-Security-Policy']).toContain('frame-src https://www.google.com;');
    expect(contact.html).toContain('href="tel:+201012345678"');
    expect(contact.html).toContain('href="https://wa.me/201012345678"');
  });

  it('the video: our own poster, the YouTube frame only on click; frame-src youtube-nocookie only on that page', () => {
    const about = live(site, site.pages.find((p) => p.kind === 'about')!);
    expect(about.html).toContain('data-youtube="dQw4w9WgXcQ"');
    expect(about.html).toContain('src="/files/t7/site/g3-640.webp"');
    expect(about.html).not.toContain('ytimg.com');
    expect(about.headers['Content-Security-Policy']).toContain('frame-src https://www.youtube-nocookie.com;');
    const register = live(site, site.pages.find((p) => p.kind === 'register')!);
    expect(register.headers['Content-Security-Policy']).not.toContain('frame-src');
  });

  it('upgrade-insecure-requests: kept on the production (https) origin, dropped only on a development http origin', () => {
    const home = site.pages.find((p) => p.kind === 'home')!;
    const https = live(site, home).headers['Content-Security-Policy']!;
    expect(https.endsWith("frame-ancestors 'none'; upgrade-insecure-requests")).toBe(true);
    const dev = live(site, home, 'ar', { origin: 'http://nour.ecms.localhost:3435' }).headers['Content-Security-Policy']!;
    expect(dev).not.toContain('upgrade-insecure-requests');
    expect(dev).toBe(https.replace('; upgrade-insecure-requests', ''));
    const notFound = renderCenterView({ lang: 'ar', path: '/nope', origin: 'http://nour.ecms.localhost:3435', site, view: { kind: 'not-found' }, preview: false, csp: 'site', assets: ASSETS });
    expect(notFound.headers['Content-Security-Policy']).not.toContain('upgrade-insecure-requests');
    expect(view(site, { kind: 'not-found' }, 'ar', '/nope').headers['Content-Security-Policy']).toContain('upgrade-insecure-requests');
  });

  it('every image is an uploaded file of THIS center (another center’s or a foreign URL never renders)', () => {
    const s = demoPayload();
    s.media.push({ ...s.media[0]!, id: 50, variants: [{ w: 640, path: '/files/t99/site/x-640.webp', sha256: 'x', bytes: 1 }] });
    s.media.push({ ...s.media[0]!, id: 51, variants: [{ w: 640, path: 'https://evil.example/x.webp', sha256: 'x', bytes: 1 }] });
    (s.pages[0]!.doc.sections[0]!.data as { media: unknown }).media = { mediaId: 50 };
    const html = live(s, s.pages[0]!).html;
    expect(html).not.toContain('/files/t99/');
    expect(html).not.toContain('evil.example');
    for (const m of html.matchAll(/(?:src|srcset)="([^"]+)"/g)) for (const part of m[1]!.split(',')) expect(part.trim()).toMatch(/^\/(?:files\/t7\/|site\.js|center\.css)/);
  });
});

describe('the inquiry form works without JavaScript', () => {
  const site = demoPayload();
  const register = site.pages.find((p) => p.kind === 'register')!;

  it('posts to the no-JS intake with the hidden fields, a honeypot, the consent box; the JSON endpoint for site.js', () => {
    const html = live(site, register, 'ar', { tracking: { utm_source: 'facebook', gclid: 'abc' } }).html;
    expect(html).toContain('<form class="inquiry-form" method="post" action="/api/public/site/inquiries/form" data-inquiry-form="registration" data-endpoint="/api/public/site/inquiries" novalidate>');
    expect(html).toContain('<input type="hidden" name="kind" value="registration">');
    expect(html).toContain('<input type="hidden" name="sourcePath" value="/register">');
    expect(html).toContain('<input type="hidden" name="utm_source" value="facebook">');
    expect(html).toContain('<input type="hidden" name="gclid" value="abc">');
    expect(html).toContain('name="website" tabindex="-1"');
    expect(html).toMatch(/<input type="checkbox" name="consent" value="1" required/);
    expect(html).toContain('name="courseSlug"');
    expect(html).toContain('<option value="math-sec3">');
    expect(html).toContain('"inquiries":"/api/public/site/inquiries"');
  });

  it('?sent=1 shows the success in place; ?error= says why; a page without a form gets the «sent» notice', () => {
    const sent = live(site, register, 'ar', { query: { sent: '1' } }).html;
    expect(sent).toMatch(/<form class="inquiry-form"[^>]* hidden>/);
    expect(sent).toContain('<div class="form-success" data-form-success tabindex="-1">');
    expect(live(site, register, 'ar', { query: { error: 'rate_limited' } }).html).toContain('أرسلت طلبات كثيرة في وقت قصير');
    expect(live(site, register, 'ar', { query: { error: 'invalid' } }).html).toContain('بعض البيانات غير صحيحة');
    expect(live(site, register, 'ar', { query: { error: 'rejected' } }).html).toContain('تعذّر قبول الطلب');
    const home = live(site, site.pages[0]!, 'ar', { query: { sent: '1' } }).html;
    expect(home).toContain('class="sent-notice"');
  });
});

describe('SEO', () => {
  const site = demoPayload();
  const home = site.pages[0]!;

  it('title «{page} | {center}», description, canonical, OG with the 1200×630 JPEG, verification allowlisted', () => {
    const about = live(site, site.pages.find((p) => p.kind === 'about')!).html;
    expect(about).toContain('<title>عن المركز | مركز النور التعليمي</title>');
    expect(about).toContain('<link rel="canonical" href="https://nour.ecms.tadreb.live/about">');
    expect(about).toContain(`<meta name="description" content="${site.settings.seoDefaults.description.ar}">`);
    const h = live(site, home).html;
    expect(h).toContain('<meta property="og:image" content="https://nour.ecms.tadreb.live/files/t7/site/hero-og.jpg">');
    expect(h).toContain('<meta name="google-site-verification" content="abc123">');
    const evil = demoPayload();
    evil.settings.seoDefaults.verification = [{ name: 'evil" onload="x', value: 'a' }, { name: 'google-site-verification', value: 'bad value"><script>' }];
    expect(live(evil, evil.pages[0]!).html).not.toMatch(/evil|bad value/);
  });

  it('hreflang ar-EG / en / x-default only when the center turned English on (and the switch / the /en pages exist)', () => {
    const on = live(site, home).html;
    expect(on).toContain('<link rel="alternate" hreflang="ar-EG" href="https://nour.ecms.tadreb.live/">');
    expect(on).toContain('<link rel="alternate" hreflang="en" href="https://nour.ecms.tadreb.live/en">');
    expect(on).toContain('<link rel="alternate" hreflang="x-default" href="https://nour.ecms.tadreb.live/">');
    expect(on).toContain('href="/en" lang="en" hreflang="en"');
    const arOnly = demoPayload({ english: false });
    const off = live(arOnly, arOnly.pages[0]!).html;
    expect(off).not.toContain('hreflang');
    expect(resolveCenterRoute(centerModel(arOnly), '/en/courses')).toEqual({ kind: 'not-found', lang: 'ar' });
  });

  it('the canonical domain is respected (custom domain) for canonical, OG and JSON-LD', () => {
    const custom = demoPayload({ canonicalDomain: 'www.alnour-center.example' });
    const r = renderCenterPage({ lang: 'ar', path: '/', origin: 'https://www.alnour-center.example', site: custom, page: custom.pages[0]!, preview: false, csp: 'site' });
    expect(r.html).toContain('<link rel="canonical" href="https://www.alnour-center.example/">');
    expect(ld(r.html).find((x) => [x['@type']].flat().includes('EducationalOrganization'))!['url']).toBe('https://www.alnour-center.example/');
  });

  it('JSON-LD: EducationalOrganization (+ WebSite, FAQPage) on home, Course on a course page, Person on a teacher page', () => {
    const graph = ld(live(site, home).html);
    // SEO-B: the center is a school AND a local business
    expect(graph.map((x) => x['@type'])).toEqual([['EducationalOrganization', 'LocalBusiness'], 'WebSite', 'FAQPage']);
    const org = graph[0]!;
    expect(org).toMatchObject({ name: 'مركز النور التعليمي', telephone: '+201012345678', email: 'info@alnour.example', address: { streetAddress: '15 شارع التحرير، الدقي، الجيزة', addressCountry: 'EG' } });
    const course = ld(view(site, { kind: 'course', slug: 'math-sec3' }).html);
    expect(course.map((x) => x['@type'])).toEqual(['Course', 'BreadcrumbList']);
    expect(course[0]).toMatchObject({ name: 'الرياضيات البحتة – الثالث الثانوي', provider: { '@type': ['EducationalOrganization', 'LocalBusiness'], '@id': 'https://nour.ecms.tadreb.live/#org', name: 'مركز النور التعليمي' }, offers: { price: '350.00', priceCurrency: 'EGP' } });
    expect((course[0]!['hasCourseInstance'] as { courseSchedule: { byDay: string[] } }).courseSchedule.byDay).toEqual(['https://schema.org/Saturday', 'https://schema.org/Tuesday']);
    const person = ld(view(site, { kind: 'teacher', slug: 'ahmed-abdelrahman' }).html)[0]!;
    expect(person).toMatchObject({ '@type': 'Person', name: 'أ. أحمد عبد الرحمن', jobTitle: 'مدرس أول الرياضيات للمرحلة الثانوية', knowsAbout: ['الرياضيات'] });
    expect(JSON.stringify(person)).not.toMatch(/telephone|phone|whatsapp/i);
  });

  it('the sitemap entries: every indexable page per language, the course and teacher pages', () => {
    const entries = centerSitemapEntries(centerModel(site));
    const paths = entries.flatMap((e) => Object.values(e.paths));
    expect(paths).toContain('/');
    expect(paths).toContain('/en/p/summer-camp');
    expect(paths).toContain('/courses/math-sec3');
    expect(paths).toContain('/en/teachers/sara-ali');
  });
});

describe('the theme tokens reach CSS only validated', () => {
  it('a malformed or non-AA palette falls back to the theme’s own; hex and enums only', () => {
    expect(centerTheme('academic', { primary: '#1F3A68', accent: '#B8892D', radius: 's', fontPair: 'tajawal' }).fromSnapshot).toBe(true);
    for (const bad of [
      { primary: 'red;}body{display:none', accent: '#B8892D', radius: 's', fontPair: 'rubik' },
      { primary: '#FFFF00', accent: '#B8892D', radius: 's', fontPair: 'rubik' }, // yellow: on-primary passes, primary on white fails AA (3:1)
      { primary: '#1F3A68', accent: '#B8892D', radius: '9px', fontPair: 'rubik' },
      { primary: '#1F3A68', accent: '#B8892D', radius: 's', fontPair: 'comic-sans' },
      null,
    ]) {
      const t = centerTheme('academic', bad);
      expect(t.fromSnapshot, JSON.stringify(bad)).toBe(false);
      expect(t.css).toContain('--s-primary:#1F3A68');
    }
    expect(centerTheme('<script>', null).key).toBe('signal');
    const css = centerTheme('fresh', { primary: '#0F766E', accent: '#E8634A', radius: 'pill', fontPair: 'tajawal' }).css;
    expect(css).toMatch(/^:root\{(--s-[a-z0-9-]+:[^;{}<>]+;?)+\}$/);
  });

  it('the font preload of each pair is read from the built center.css', () => {
    const css = 'src:url(./media/tajawal-arabic-400-normal-FXQDC2BB.woff2) format("woff2"),url(./media/tajawal-latin-400-normal-FDC6VRGD.woff2);'
      + 'src:url("./media/rubik-latin-ext-wght-normal-Q2.woff2"),url("./media/rubik-latin-wght-normal-POJ.woff2")';
    expect(centerFontUrl(css, 'tajawal', 'ar')).toBe('/media/tajawal-arabic-400-normal-FXQDC2BB.woff2');
    expect(centerFontUrl(css, 'tajawal', 'en')).toBe('/media/tajawal-latin-400-normal-FDC6VRGD.woff2');
    expect(centerFontUrl(css, 'rubik', 'en')).toBe('/media/rubik-latin-wght-normal-POJ.woff2');
    expect(centerFontUrl(css, 'ibm-plex-sans-arabic', 'ar')).toBeNull();
    const plex = 'url(./media/ibm-plex-sans-arabic-arabic-400-normal-H.woff2) url(./media/ibm-plex-sans-arabic-arabic-600-normal-L.woff2)';
    expect(centerFontUrls(plex, 'ibm-plex-sans-arabic', 'ar')).toEqual(['/media/ibm-plex-sans-arabic-arabic-400-normal-H.woff2', '/media/ibm-plex-sans-arabic-arabic-600-normal-L.woff2']);
  });

  it('«نضارة» (Tajawal) Arabic pages preload the Latin files too: the digits and Latin names swap in late otherwise (Q3-B3: CLS 0.206)', () => {
    const css = ['tajawal-arabic-400-normal-A1', 'tajawal-arabic-700-normal-A2', 'tajawal-latin-400-normal-L1', 'tajawal-latin-700-normal-L2']
      .map((n) => `url(./media/${n}.woff2)`).join(' ');
    expect(centerFontUrls(css, 'tajawal', 'ar')).toEqual([
      '/media/tajawal-arabic-400-normal-A1.woff2', '/media/tajawal-arabic-700-normal-A2.woff2',
      '/media/tajawal-latin-400-normal-L1.woff2', '/media/tajawal-latin-700-normal-L2.woff2',
    ]);
    expect(centerFontUrls(css, 'tajawal', 'en')).toEqual(['/media/tajawal-latin-400-normal-L1.woff2', '/media/tajawal-latin-700-normal-L2.woff2']);
  });
});

describe('the menus and small helpers', () => {
  it('the header menu: the pages marked for the header in their order, or the center’s own menu', () => {
    const m = centerModel(demoPayload());
    expect(headerNav(m, 'ar').map((i) => i.href)).toEqual(['/courses', '/teachers', '/schedule', '/results', '/about', '/contact']);
    const own = demoPayload();
    own.settings.header.nav = [{ kind: 'contact' }, { link: { label: { ar: 'يوتيوب', en: 'YouTube' }, href: 'https://www.youtube.com/@x' } }, { kind: 'gallery' }, { link: { label: { ar: 'سيئ', en: 'Bad' }, href: 'javascript:alert(1)' } as never }];
    expect(headerNav(centerModel(own), 'en').map((i) => i.href)).toEqual(['/en/contact', 'https://www.youtube.com/@x', '/en/gallery']);
  });

  it('a monogram: one Arabic letter (no «مركز», no «ال»), two Latin initials', () => {
    expect(initials('مركز النور التعليمي')).toBe('ن');
    expect(initials('أ. سارة علي')).toBe('س');
    expect(initials('Al Nour Learning Center')).toBe('AN');
    expect(initials('Mr Ahmed Ali')).toBe('AA');
  });

  it('the brand link: its visible text is part of its accessible name, with or without a logo (axe label-content-name-mismatch, Q3-B4)', () => {
    const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    for (const logoUrl of [null, '/files/t1/logo.png']) {
      const site = demoPayload();
      site.center.logoUrl = logoUrl;
      const page = site.pages.find((p) => p.kind === 'home')!;
      for (const lang of ['ar', 'en'] as const) {
        const html = live(site, page, lang).html;
        const m = /<a class="brand"[^>]*aria-label="([^"]*)"[^>]*>(.*?)<\/a>/s.exec(html);
        expect(m, `${lang} ${logoUrl}`).not.toBeNull();
        const visible = decode(m![2]!.replace(/<[^>]*>/g, '')).replace(/[⁦-⁩]/g, '').trim().toLowerCase();
        expect(visible, `${lang} ${logoUrl}: the name`).toBe(site.center.name[lang].toLowerCase());
        expect(decode(m![1]!).toLowerCase(), `${lang} ${logoUrl}`).toContain(visible);
        // the monogram is drawn (CSS generated content of an aria-hidden box), never a text node
        if (!logoUrl) expect(m![2]).toMatch(/<span class="brand-mono" aria-hidden="true" data-mono="[^"]+"><\/span>/);
      }
    }
  });
});
