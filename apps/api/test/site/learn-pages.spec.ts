/**
 * L-S1 — the public learning pages through ecms-site's center handler (site/center-handler.ts → site-kit/learn/**;
 * docs/PHASE9-LMS-PLAN.md §9.3), on the demo center with the demo catalog (learn-fixtures.ts):
 *  1. `/learn`: one card per course (cover, title, summary, chips, teacher, the lesson count, the total duration, the
 *     price text only when typed), the «أحدث المقررات» note when the budget left courses out, «ابدأ التعلّم»;
 *  2. `/learn/<slug>`: the description (KaTeX, its stylesheet linked only then), the outline («و{{n}} دروس أخرى» where
 *     cut), the free previews (a text rendered, a YouTube facade — frame-src youtube-nocookie only then), the two CTAs
 *     (`/portal/login?next=/portal/learn`, `/register?learn=<slug>`), JSON-LD Course + BreadcrumbList, canonical, hreflang;
 *  3. English under `/en/learn…` while the site offers it (a course's Arabic-only texts marked `lang="ar"`), else 404;
 *  4. an unknown slug, a deeper path → the center's 404 page, never stored; a trailing slash → 301; a locked center →
 *     the 503 page; the HTML cache and 304s; `?sent=1` never stored;
 *  5. the sitemap lists `/learn` and every course, per language;
 *  6. the model's whitelist: whatever else a snapshot's `learn` carries (a learner count, a student, an answer, a media
 *     path of another center, a bad YouTube id, a preview the outline does not hold) never reaches a page;
 *  7. a `learn` the re-read leaves empty fails open, like none;
 *  8. Phase 9b: a free preview from another platform — the facade names the platform and the host, nothing is asked of
 *     the platform before the click, the frame's address / sandbox in data attributes, `frame-src https:` on that page
 *     only; a non-canonical embed is no preview; a YouTube preview's start.
 */
import '../core/test-env.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseLrnEmbed, type CenterSitePayload, type LrnEmbed, type PublicLearnCatalog } from '@ecms/shared';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import type { CenterAnswer, CenterSiteRequest } from '../../src/site/center-seam.js';
import type { CenterHostRow, CenterPublicationRow, CenterPublicationStamp, CenterSource } from '../../src/site/center-source.js';
import { LEARN_START_HREF } from '../../src/site-kit/learn/views.js';
import { learnModel } from '../../src/site-kit/learn/model.js';
import { learnBlockedHosts } from '../../src/site-kit/learn/render.js';
import { demoPayload } from './center-fixtures.js';
import { YOUTUBE_ID, demoLearn, demoLearnPayload, lrnImage } from './learn-fixtures.js';

const BASE = 'ecms.tadreb.live';
const ORIGIN = `https://nour.${BASE}`;
const assets: WebAssets = {
  urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html><app-root></app-root>'), dir: null,
  center: { css: '/center.css?v=33333333', js: '/site.js?v=22222222', fonts: { rubik: { ar: ['/media/rubik-arabic-wght-normal-A.woff2'] } } },
};

class MemorySource implements CenterSource {
  hosts = new Map<string, CenterHostRow>();
  rows = new Map<number, CenterPublicationRow>();
  async resolveHost(host: string) { return this.hosts.get(host) ?? null; }
  async publication(tenantId: number) { return this.rows.get(tenantId) ?? null; }
  async stamp(tenantId: number): Promise<CenterPublicationStamp | null> {
    const r = this.rows.get(tenantId);
    return r ? { version: r.version, published: r.published, publishedAt: r.publishedAt, dataRefreshedAt: r.dataRefreshedAt } : null;
  }
  publish(tenantId: number, payload: unknown) {
    const prev = this.rows.get(tenantId);
    this.rows.set(tenantId, {
      tenantId, version: (prev?.version ?? 0) + 1, published: true, payloadText: JSON.stringify(payload),
      publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: '2026-10-11T08:00:00.000Z',
    });
  }
}

let src: MemorySource;
let html: HtmlCache;
let handler: ReturnType<typeof createCenterSiteHandler>;
const logs: { level: string; msg: string }[] = [];
function setup(payload: unknown = demoLearnPayload(), row: Partial<CenterHostRow> = {}) {
  src = new MemorySource();
  html = new HtmlCache(8 * 1024 * 1024);
  logs.length = 0;
  handler = createCenterSiteHandler({
    pool: undefined as never, payloads: new PayloadCache(), html, assets, production: true, platformHost: BASE, tenantBaseDomain: BASE,
    log: (level, msg) => logs.push({ level, msg }), source: src, now: () => Date.parse('2026-10-21T10:00:00Z'),
  });
  src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', status: 'active', access: 'full', ...row });
  src.publish(7, payload);
}
const ask = (path: string, o: Partial<CenterSiteRequest> = {}): Promise<CenterAnswer | null> => {
  const q = path.indexOf('?');
  return handler.answer({
    method: 'GET', host: `nour.${BASE}`, hostHeader: `nour.${BASE}`, path: q < 0 ? path : path.slice(0, q), search: q < 0 ? '' : path.slice(q + 1),
    ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'], ...o,
  });
};
const page = async (path: string): Promise<{ status: number; headers: Record<string, string>; body: string }> => {
  const a = await ask(path);
  expect(a, path).not.toBeNull();
  return { status: a!.status, headers: a!.headers, body: a!.body.toString('utf8') };
};
const jsonLd = (body: string): Record<string, unknown>[] => {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(body);
  return m ? (JSON.parse(m[1]!) as { '@graph': Record<string, unknown>[] })['@graph'] : [];
};

beforeEach(() => setup());

describe('/learn «التعلّم الإلكتروني»', () => {
  it('one card per course, each a link to its page; the facts shown and only those', async () => {
    const r = await page('/learn');
    expect(r.status).toBe(200);
    expect(r.headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(r.headers['Cache-Control']).toBe('public, max-age=0, must-revalidate');
    expect(r.body).toContain('<h1 id="page-title">التعلّم الإلكتروني</h1>');
    expect(r.body).toContain('<title>التعلّم الإلكتروني | مركز النور التعليمي</title>');
    expect(r.body).toContain(`<link rel="canonical" href="${ORIGIN}/learn">`);
    expect(r.body).toContain(`hreflang="en" href="${ORIGIN}/en/learn"`);
    const cards = r.body.match(/<li class="card course lrn-card">/g) ?? [];
    expect(cards).toHaveLength(3);
    for (const slug of ['math-sec3-online', 'chem-sec2-online', 'physics-sec1-online']) expect(r.body).toContain(`<a class="card-link-main" href="/learn/${slug}">`);
    // the cover from docMedia (lazy on the list), the chips, the summary, the facts
    expect(r.body).toContain(`src="${lrnImage(7, 10, 1280)}" srcset="${lrnImage(7, 10, 640)} 640w, ${lrnImage(7, 10, 1280)} 1280w"`);
    expect(r.body).toContain('<span class="chip chip-accent">الرياضيات</span><span class="chip">الثالث الثانوي</span>');
    expect(r.body).toContain('<p class="card-text">شرح كامل للتفاضل والتكامل مع اختبارات بعد كل وحدة.</p>');
    expect(r.body).toContain('<span>عدد الدروس</span></dt><dd><bdi dir="ltr">5</bdi></dd>');
    expect(r.body).toContain('<span>المدة الإجمالية</span></dt><dd>ساعتان و<bdi dir="ltr">15</bdi> دقيقة</dd>');
    expect(r.body).toContain('<span>المدة الإجمالية</span></dt><dd>دقيقة واحدة</dd>');
    expect(r.body).toContain('<span>السعر</span></dt><dd><bdi dir="ltr">350</bdi> ج.م شهريًا</dd>');
    // the price only where typed: one course has one
    expect(r.body.match(/<span>السعر<\/span>/g)).toHaveLength(1);
    // a duration of 0 is not shown
    expect(r.body.match(/<span>المدة الإجمالية<\/span>/g)).toHaveLength(2);
    // the courses the budget left out, and the portal's CTA
    expect(r.body).toContain('تعرض هذه الصفحة أحدث المقررات: <bdi dir="ltr">3</bdi> من <bdi dir="ltr">5</bdi>.');
    expect(r.body).toContain(`<a class="btn btn-primary btn-l" href="${LEARN_START_HREF}" rel="nofollow"><span>ابدأ التعلّم</span></a>`);
    expect(LEARN_START_HREF).toBe('/portal/login?next=/portal/learn');
    // no formula on the list: neither KaTeX's stylesheet nor a frame
    expect(r.body).not.toContain('katex.min.css');
    expect(r.headers['Content-Security-Policy']).not.toContain('frame-src');
    expect(r.body).toContain('<style>:root{--lrn-math-error:var(--s-bad)}');
    const ld = jsonLd(r.body);
    expect(ld.map((x) => x['@type'])).toEqual(['ItemList', 'BreadcrumbList']);
    expect((ld[0]!['itemListElement'] as { url: string }[]).map((x) => x.url)).toEqual([`${ORIGIN}/learn/math-sec3-online`, `${ORIGIN}/learn/chem-sec2-online`, `${ORIGIN}/learn/physics-sec1-online`]);
  });

  it('no «أحدث المقررات» note when every course is on the page', async () => {
    setup({ ...demoPayload(), learn: { ...demoLearn(), more: 0 } });
    expect((await page('/learn')).body).not.toContain('تعرض هذه الصفحة');
  });
});

describe('/learn/<slug>', () => {
  it('the description with its formulas, image and table; KaTeX\'s stylesheet in the head', async () => {
    const r = await page('/learn/math-sec3-online');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<h1 id="page-title">الرياضيات البحتة أونلاين\u00A0– الثالث الثانوي</h1>');
    expect(r.body).toMatch(/<head>.*<link rel="stylesheet" href="\/media\/katex\/katex\.min\.css"><style>.*<\/style><\/head>/s);
    expect(r.body).toContain('<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>عن المقرر</span></h2><div class="prose lrn-doc"><h3 dir="auto">ماذا ستتعلم؟</h3>');
    expect(r.body).toContain('<span class="lrn-math" dir="ltr"><span class="katex">');
    expect(r.body).toContain('<div class="lrn-math-block" dir="ltr"><span class="katex-display">');
    expect(r.body).toContain(`<figure class="lrn-img lrn-w-75"><img src="${lrnImage(7, 11, 640)}"`);
    expect(r.body).toContain('<figcaption dir="auto">منحنى الدالة التربيعية</figcaption>');
    expect(r.body).toContain('<a href="https://moe.gov.eg/books" rel="noopener noreferrer nofollow ugc" target="_blank">كتاب الوزارة</a>');
    // the cover: the page's first image, never lazy
    expect(r.body).toContain(`<div class="detail-media"><img class="detail-img" src="${lrnImage(7, 10, 1280)}"`);
    expect(r.body).toMatch(/class="detail-img"[^>]*fetchpriority="high"/);
    expect(r.body).not.toMatch(/class="detail-img"[^>]*loading="lazy"/);
  });

  it('the outline: units, titles, kinds and durations; a free preview links to it; an untitled unit is numbered', async () => {
    const r = await page('/learn/math-sec3-online');
    expect(r.body).toContain('<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>محتوى المقرر</span></h2><ol class="lrn-outline" role="list">');
    expect(r.body).toContain('<li class="lrn-unit"><h3>التفاضل</h3>');
    expect(r.body).toContain('<span class="lrn-lesson-title">مقدمة في المشتقات</span><span class="lrn-lesson-meta">درس نصي · <bdi dir="ltr">15</bdi> دقيقة</span><a class="chip chip-accent lrn-free" href="#preview-1">معاينة مجانية</a>');
    expect(r.body).toContain('<span class="lrn-lesson-meta">فيديو YouTube · <bdi dir="ltr">30</bdi> دقيقة</span><a class="chip chip-accent lrn-free" href="#preview-2">');
    expect(r.body).toContain('<span class="lrn-lesson-title">ملخص الوحدة</span><span class="lrn-lesson-meta">ملف PDF</span></li>');
    expect(r.body).toContain('<li class="lrn-unit"><h3>الوحدة <bdi dir="ltr">2</bdi></h3>');
    expect(r.body).toContain('<span class="lrn-lesson-meta">فيديو · ساعة واحدة و<bdi dir="ltr">10</bdi> دقائق</span>');
    expect(r.body).toContain('<span class="lrn-lesson-meta">اختبار إلكتروني · <bdi dir="ltr">20</bdi> دقيقة</span>');
  });

  it('the free previews: the text rendered (math), the YouTube facade (frame-src only on this page); nothing from YouTube before a click', async () => {
    const r = await page('/learn/math-sec3-online');
    expect(r.body).toContain('<article class="lrn-preview" id="preview-1" aria-labelledby="pv-1"><h3 id="pv-1">مقدمة في المشتقات</h3><div class="prose lrn-doc"><p dir="auto">مثال محلول: إذا كان <span class="lrn-math" dir="ltr">');
    expect(r.body).toContain(`<a class="video-facade no-poster" href="https://www.youtube.com/watch?v=${YOUTUBE_ID}" data-youtube="${YOUTUBE_ID}" aria-label="تشغيل الفيديو: شرح المشتقة بالفيديو" rel="noopener" target="_blank"><span class="video-play" aria-hidden="true">`);
    expect(r.body).toContain('<p class="lrn-note">يُحمَّل الفيديو من YouTube بعد الضغط فقط.</p>');
    expect(r.headers['Content-Security-Policy']).toContain("frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'");
    // no src, srcset or stylesheet on any other host
    for (const m of r.body.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) expect(m[1]!.startsWith('/'), m[1]).toBe(true);
    expect(r.body).not.toMatch(/<(img|script|iframe|link)[^>]+(src|href)="https?:\/\/(?!nour\.)/);
  });

  it('the two CTAs: «ابدأ التعلّم» to the portal, «استفسر عن الاشتراك» to the inquiry form with the course named', async () => {
    const r = await page('/learn/math-sec3-online');
    expect(r.body).toContain(`<div class="actions"><a class="btn btn-primary btn-l" href="/portal/login?next=/portal/learn" rel="nofollow"><span>ابدأ التعلّم</span></a><a class="btn btn-secondary btn-l" href="/register?learn=math-sec3-online"><span>استفسر عن الاشتراك</span></a></div>`);
    expect(r.body).toContain('<p class="lrn-note">لطلاب المركز: الدخول من بوابة المركز.</p>');
    // the facts: subject, grade, the teacher's public page, lessons, duration, price
    expect(r.body).toContain('<a class="link" href="/teachers/ahmed-abdelrahman"><span>أ. أحمد عبد الرحمن</span></a>');
  });

  it('without the register page the CTA asks through the contact page, without both through WhatsApp', async () => {
    const noRegister = demoLearnPayload();
    noRegister.pages = noRegister.pages.filter((p) => p.kind !== 'register');
    setup(noRegister);
    expect((await page('/learn/math-sec3-online')).body).toContain('<a class="btn btn-secondary btn-l" href="/contact"><span>استفسر عن الاشتراك</span></a>');
    const neither = demoLearnPayload();
    neither.pages = neither.pages.filter((p) => p.kind !== 'register' && p.kind !== 'contact');
    setup(neither);
    expect((await page('/learn/math-sec3-online')).body).toMatch(/<a class="btn btn-secondary btn-l" href="https:\/\/wa\.me\/201012345678\?text=[^"]+" rel="noopener" target="_blank"><span>استفسر عن الاشتراك<\/span><\/a>/);
  });

  it('a course cut by the budget: «و5 دروس أخرى»; chemistry through mhchem; no preview, no frame-src', async () => {
    const r = await page('/learn/chem-sec2-online');
    expect(r.body).toContain('<p class="lrn-unit-more">و<bdi dir="ltr">5</bdi> دروس أخرى</p>');
    expect(r.body).toContain('katex.min.css');
    expect(r.body).toContain('<annotation encoding="application/x-tex">\\ce{2H2 + O2 -&gt; 2H2O}</annotation>');
    expect(r.body).not.toContain('class="lrn-preview"');
    expect(r.headers['Content-Security-Policy']).not.toContain('frame-src');
    // no cover, no summary: the lead is the subject and the grade
    expect(r.body).not.toContain('detail-media');
    expect(r.body).toContain('<p class="lead">الكيمياء · الثاني الثانوي</p>');
  });

  it('a course without description, teacher, grade or subject: the outline and the CTAs only; no KaTeX', async () => {
    const r = await page('/learn/physics-sec1-online');
    expect(r.status).toBe(200);
    expect(r.body).not.toContain('عن المقرر');
    expect(r.body).not.toContain('class="katex');
    expect(r.body).not.toContain('katex.min.css');
    expect(r.body).not.toContain('<span>المدرس</span>');
    expect(r.body).toContain('href="/register?learn=physics-sec1-online"');
  });

  it('JSON-LD: an online Course by the center with the teacher, and the breadcrumb through the catalog', async () => {
    const ld = jsonLd((await page('/learn/math-sec3-online')).body);
    expect(ld[0]).toEqual({
      '@type': 'Course', name: 'الرياضيات البحتة أونلاين – الثالث الثانوي', description: 'شرح كامل للتفاضل والتكامل مع اختبارات بعد كل وحدة.', url: `${ORIGIN}/learn/math-sec3-online`, inLanguage: 'ar',
      provider: { '@type': ['EducationalOrganization', 'LocalBusiness'], '@id': `${ORIGIN}/#org`, name: 'مركز النور التعليمي', url: `${ORIGIN}/` },
      about: 'الرياضيات', educationalLevel: 'الثالث الثانوي',
      hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online', instructor: { '@type': 'Person', name: 'أ. أحمد عبد الرحمن' } },
    });
    expect((ld[1]!['itemListElement'] as { item: string }[]).map((x) => x.item)).toEqual([`${ORIGIN}/`, `${ORIGIN}/learn`, `${ORIGIN}/learn/math-sec3-online`]);
    // without a summary: the description's text
    const chem = jsonLd((await page('/learn/chem-sec2-online')).body)[0]!;
    expect(chem['description']).toBe('احتراق الهيدروجين: \\ce{2H2 + O2 -> 2H2O} \\ce{CH4 + 2O2 -> CO2 + 2H2O}');
  });
});

describe('English, errors, caching', () => {
  it('/en/learn…: English chrome; a course\'s Arabic-only texts fall back, marked lang="ar"', async () => {
    const r = await page('/en/learn/math-sec3-online');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<html lang="en" dir="ltr"');
    expect(r.body).toContain('<h1 id="page-title">Pure Mathematics online\u00A0– Secondary <bdi dir="ltr">3</bdi></h1>');
    expect(r.body).toContain('<span>About the course</span>');
    expect(r.body).toContain('<span class="lrn-lesson-title"><span lang="ar" dir="rtl">مقدمة في المشتقات</span></span><span class="lrn-lesson-meta">Text lesson · <bdi dir="ltr">15</bdi> min</span>');
    expect(r.body).toContain('<span class="lrn-lesson-meta">Video · <bdi dir="ltr">1</bdi> h <bdi dir="ltr">10</bdi> min</span>');
    expect(r.body).toContain('href="/en/register?learn=math-sec3-online"><span>Ask about enrolling</span>');
    expect(r.body).toContain('<span>Start learning</span>');
    expect(r.body).toContain('<a class="btn btn-quiet btn-s lang-switch" href="/learn/math-sec3-online" lang="ar"');
    const list = await page('/en/learn');
    expect(list.body).toContain('<h1 id="page-title">Online learning</h1>');
    expect(list.body).toContain('This page shows the newest courses: <bdi dir="ltr">3</bdi> of <bdi dir="ltr">5</bdi>.');
    // a site without English: the 404 page, as before
    setup({ ...demoPayload({ english: false }), learn: demoLearn() });
    expect((await page('/en/learn')).status).toBe(404);
    expect((await page('/learn')).body).not.toContain('hreflang');
  });

  it('an unknown slug, a bad one, a deeper path → the center\'s 404 page (never stored); a trailing slash → 301', async () => {
    for (const path of ['/learn/nope', '/learn/Math', '/learn/math-sec3-online/x', '/en/learn/nope']) {
      const r = await page(path);
      expect(r.status, path).toBe(404);
      expect(r.headers['Cache-Control'], path).toBe('no-store');
      expect(r.body, path).toContain('noindex');
    }
    const r = await ask('/learn/math-sec3-online/');
    expect(r!.status).toBe(301);
    expect(r!.headers['Location']).toBe('/learn/math-sec3-online');
    // a course of the CENTERS' catalog is not a learn course
    expect((await page('/learn/math-sec3')).status).toBe(404);
  });

  it('a locked or suspended center with a catalog: the 503 page on /learn too', async () => {
    for (const row of [{ status: 'suspended' }, { access: 'billing_only' }] as Partial<CenterHostRow>[]) {
      setup(demoLearnPayload(), row);
      for (const path of ['/learn', '/learn/math-sec3-online']) {
        const r = await page(path);
        expect(r.status, path).toBe(503);
        expect(r.headers['Retry-After']).toBe('3600');
      }
    }
  });

  it('pages come from the HTML cache with a weak ETag and 304s; ?sent=1 is never stored; HEAD answers', async () => {
    const first = await ask('/learn/math-sec3-online');
    const etag = first!.headers['ETag']!;
    expect(etag).toMatch(/^W\//);
    const again = await ask('/learn/math-sec3-online', { ifNoneMatch: etag });
    expect(again!.status).toBe(304);
    const sent = await ask('/learn/math-sec3-online?sent=1');
    expect(sent!.headers['Cache-Control']).toBe('no-store');
    expect((await ask('/learn', { method: 'HEAD' }))!.status).toBe(200);
  });

  it('the sitemap lists /learn and every course, in both languages — SEO-B: English only for a course with an English title', async () => {
    const r = await page('/sitemap.xml');
    for (const p of ['/learn', '/learn/math-sec3-online', '/learn/chem-sec2-online', '/learn/physics-sec1-online']) expect(r.body).toContain(`<loc>${ORIGIN}${p}</loc>`);
    for (const p of ['/learn', '/learn/math-sec3-online', '/learn/physics-sec1-online']) expect(r.body).toContain(`hreflang="en" href="${ORIGIN}/en${p}"`);
    // «الكيمياء أونلاين» has no English title: no English page, no English entry
    expect(r.body).not.toContain('/en/learn/chem-sec2-online');
    // without a catalog: as before
    setup(demoPayload());
    expect((await page('/sitemap.xml')).body).not.toContain('/learn');
  });
});

describe('the model\'s whitelist and fail-open', () => {
  it('whatever else a snapshot\'s `learn` carries never reaches a page', async () => {
    const learn = demoLearn() as unknown as Record<string, unknown> & { courses: Record<string, unknown>[] };
    const math = learn.courses[0]!;
    Object.assign(learn, { learners: 98765, students: [{ name: 'طالب سري', phone: '01099999999' }] });
    Object.assign(math, { learnerCount: 98765, quizzes: [{ answer: 'SECRET-ANSWER' }], pdfPath: '/files/t7/lrn/aa/secret.pdf' });
    (math['outline'] as Record<string, unknown>[])[0]!['lessons'] = [
      ...((math['outline'] as Record<string, unknown>[])[0]!['lessons'] as unknown[]),
      { title: { ar: 'درس بنوع غريب', en: '' }, kind: 'html', durationSec: 60, preview: null },
      { title: { ar: 'معاينة غير موجودة', en: '' }, kind: 'text', durationSec: 60, preview: 7, mediaPath: '/files/t7/lrn/zz.webp' },
    ];
    (math['previews'] as Record<string, unknown>[])[1]!['youtubeId'] = 'bad"><script>';
    (learn['docMedia'] as Record<string, unknown>)['11'] = [{ w: 640, path: lrnImage(8, 11, 640) }];
    learn.courses.push({ slug: 'Bad Slug', title: { ar: 'مقرر بعنوان مقبول', en: '' } }, { slug: 'no-title', title: { ar: '', en: '' } });
    setup({ ...demoPayload(), learn });
    const list = (await page('/learn')).body;
    const course = (await page('/learn/math-sec3-online')).body;
    for (const body of [list, course]) {
      for (const secret of ['طالب سري', '01099999999', '98765', 'learner', 'SECRET-ANSWER', 'secret.pdf', 'درس بنوع غريب', 'zz.webp', '<script>', 'Bad Slug', 'مقرر بعنوان مقبول', '/t8/']) {
        expect(body, secret).not.toContain(secret);
      }
    }
    expect(list.match(/<li class="card course lrn-card">/g)).toHaveLength(3);
    // the bad YouTube preview is dropped, and the lesson pointing at it is no longer a preview
    expect(course).not.toContain('video-facade');
    expect(course.match(/class="chip chip-accent lrn-free"/g)).toHaveLength(1);
    expect(course).toContain('<span class="lrn-lesson-title">معاينة غير موجودة</span><span class="lrn-lesson-meta">درس نصي · دقيقة واحدة</span></li>');
    // the image of another center renders its alt text
    expect(course).toContain('<span>رسم بياني لمنحنى الدالة</span>');
  });

  it('a `learn` with no course left after the re-read fails open (null), like none', async () => {
    for (const learn of [{ courses: [{ slug: 'Bad Slug', title: { ar: 'x', en: '' } }], more: 0, math: false, docMedia: {} }, { courses: [] }, 'learn', 5]) {
      setup({ ...demoPayload(), learn } as unknown as CenterSitePayload);
      expect(await ask('/learn'), JSON.stringify(learn)).toBeNull();
      expect(await ask('/learn/math-sec3-online')).toBeNull();
      expect((await ask('/'))!.status).toBe(200);
    }
  });
});

describe('the header link «التعلّم الإلكتروني» (p9-int; plan §9.3)', () => {
  const navOf = (body: string) => /<nav class="main-nav"[^>]*>(.*?)<\/nav>/s.exec(body)?.[1] ?? '';
  it('closes the header menu (and the phone menu) while the learn catalog lists a course; current on /learn', async () => {
    const home = await page('/');
    expect(navOf(home.body)).toMatch(/<a href="\/learn">التعلّم الإلكتروني<\/a>$/);
    expect(home.body.match(/<a href="\/learn">التعلّم الإلكتروني<\/a>/g)).toHaveLength(2);
    expect(navOf((await page('/en')).body)).toMatch(/<a href="\/en\/learn">Online learning<\/a>$/);
    expect(navOf((await page('/learn')).body)).toContain('<a href="/learn" aria-current="page">التعلّم الإلكتروني</a>');
  });

  it('a snapshot without `learn` (learning not open, no public course): not one byte of the header changes', async () => {
    setup(demoPayload());
    const off = await page('/');
    expect(off.body).not.toContain('التعلّم الإلكتروني');
    expect(off.body).not.toMatch(/href="\/learn/);
    // the same payload with an empty catalog (never written by the builder) renders the same bytes
    const bytes = off.body;
    setup({ ...demoPayload(), learn: { courses: [], more: 0, math: false, docMedia: {} } });
    expect((await page('/')).body).toBe(bytes);
  });
});

describe('the inquiry form names the course of `?learn=<slug>` (p9-int)', () => {
  const message = (body: string) => /<textarea[^>]*name="message"[^>]*>([^<]*)<\/textarea>/.exec(body)?.[1];
  it('a course of the learn catalog: the message starts with its title (from the snapshot); never cached', async () => {
    const r = await page('/register?learn=math-sec3-online');
    expect(r.status).toBe(200);
    expect(message(r.body)).toBe('أودّ الاستفسار عن الاشتراك في المقرر الإلكتروني «الرياضيات البحتة أونلاين – الثالث الثانوي».');
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(message((await page('/en/register?learn=math-sec3-online')).body)).toBe('I would like to ask about joining the online course “Pure Mathematics online – Secondary 3”.');
    // the plain page is the same as ever: an empty message, cacheable
    const plain = await page('/register');
    expect(message(plain.body)).toBe('');
    expect(plain.headers['Cache-Control']).not.toBe('no-store');
  });

  it('an unknown or hostile slug names nothing and is never echoed; without a learn catalog nothing either', async () => {
    const plain = (await page('/register')).body;
    for (const q of ['no-such-course', '%3Cscript%3Ealert(1)%3C%2Fscript%3E', 'math-sec3-online%22%3E%3Csvg%20onload%3Dalert(2)%3E']) {
      const r = await page(`/register?learn=${q}`);
      expect(message(r.body), q).toBe('');
      // the very page without the query: nothing of it is echoed
      expect(r.body, q).toBe(plain);
    }
    setup(demoPayload());
    expect(message((await page('/register?learn=math-sec3-online')).body)).toBe('');
  });
});

describe('Phase 9b: a free preview from another platform (the facade; frame-src https: on that page only)', () => {
  const embed = (input: string): LrnEmbed => {
    const r = parseLrnEmbed(input);
    if (!r.ok) throw new Error(`fixture ${input}: ${r.error}`);
    return r.embed;
  };
  const VIMEO = embed('https://vimeo.com/76979871');
  const TWITCH = embed('https://www.twitch.tv/videos/123456789');
  const SOUNDCLOUD = embed('https://soundcloud.com/artist/track-name');
  const TIKTOK = embed('https://www.tiktok.com/@user/video/7212345678901234567');
  const GENERIC = embed('https://lessons.example.org/player/42?x=1');
  /** the math course with its YouTube preview at 90 s, and a course of previews from other platforms */
  function payload(previews: PublicLearnCatalog['courses'][number]['previews'], extra: Partial<PublicLearnCatalog['courses'][number]> = {}): CenterSitePayload {
    const learn = demoLearn();
    const math = learn.courses[0]!;
    math.previews = [math.previews[0]!, { kind: 'youtube', title: { ar: 'شرح المشتقة بالفيديو', en: '' }, youtubeId: YOUTUBE_ID, start: 90 }];
    learn.courses.push({
      ...learn.courses[2]!, slug: 'embeds-online', title: { ar: 'دروس من منصات أخرى', en: 'Lessons from other platforms' },
      outline: [{ title: { ar: 'الوحدة الأولى', en: '' }, lessons: previews.map((pv, i) => ({ title: pv.title, kind: pv.kind === 'embed' ? 'embed' as const : pv.kind, durationSec: 600, preview: i })), more: 0 }],
      previews, ...extra,
    });
    return { ...demoPayload(), learn };
  }
  const pv = (title: string, e: LrnEmbed) => ({ kind: 'embed' as const, title: { ar: title, en: '' }, embed: e });

  it('the facade: the platform and its host named, the frame\'s address and sandbox in data attributes; no request to the platform before the click', async () => {
    setup(payload([pv('شرح من Vimeo', VIMEO), pv('بث مسجّل', TWITCH)]));
    const r = await page('/learn/embeds-online');
    expect(r.status).toBe(200);
    const frame = 'https://player.vimeo.com/video/76979871?dnt=1&amp;autoplay=1';
    expect(r.body).toContain(`<div class="video lrn-embed"><a class="video-facade no-poster lrn-embed-facade lrn-a-16x9" href="https://player.vimeo.com/video/76979871?dnt=1" data-embed="${frame}" data-embed-sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" rel="noopener noreferrer" target="_blank"><span class="video-play" aria-hidden="true">`);
    // security review #12: the note under the box names the host too — it stays when the click replaces the facade by the frame
    expect(r.body).toContain('<span class="sr-only">تشغيل الفيديو: شرح من Vimeo</span><span class="lrn-embed-from"><strong>Vimeo</strong><span>يُعرض من: <bdi dir="ltr">player.vimeo.com</bdi></span></span></a></div><p class="lrn-note"><span class="lrn-embed-source">يُعرض من: <bdi dir="ltr">player.vimeo.com</bdi></span> يُحمَّل الفيديو من Vimeo بعد الضغط فقط.</p>');
    // Twitch's player needs the embedding page's host (`parent`)
    expect(r.body).toContain('data-embed="https://player.twitch.tv/?video=v123456789&amp;autoplay=true&amp;parent=nour.ecms.tadreb.live"');
    // the outline's kind and its preview link
    expect(r.body).toContain('<span class="lrn-lesson-meta">فيديو من منصة أخرى · <bdi dir="ltr">10</bdi> دقائق</span><a class="chip chip-accent lrn-free" href="#preview-1">');
    // nothing loads from another host: no frame, no image, no script before the click
    expect(r.body).not.toContain('<iframe');
    for (const m of r.body.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) expect(m[1]!.startsWith('/'), m[1]).toBe(true);
    expect(r.body).not.toMatch(/<(img|script|iframe|link)[^>]+(src|href)="https?:\/\/(?!nour\.)/);
    // the scheme, alone, on this page
    expect(r.headers['Content-Security-Policy']).toContain("; frame-src https:; frame-ancestors 'none'");
    expect(r.headers['Content-Security-Policy']).not.toContain('youtube');
  });

  it('frame-src https: only on a page with such a preview: the catalog, the home, a YouTube-only course and a course without previews keep their bytes', async () => {
    setup();
    const home = (await page('/')).headers['Content-Security-Policy'];
    setup(payload([pv('شرح من Vimeo', VIMEO)]));
    expect((await page('/learn')).headers['Content-Security-Policy']).not.toContain('frame-src');
    expect((await page('/')).headers['Content-Security-Policy']).toBe(home);
    expect(home).not.toContain('https:;');
    expect((await page('/learn/chem-sec2-online')).headers['Content-Security-Policy']).not.toContain('frame-src');
    expect((await page('/learn/math-sec3-online')).headers['Content-Security-Policy']).toContain("frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'");
    // a YouTube facade on the same page as another platform's: https: covers both
    setup(payload([pv('شرح من Vimeo', VIMEO), { kind: 'youtube', title: { ar: 'فيديو', en: '' }, youtubeId: YOUTUBE_ID, start: null as unknown as number }]));
    const both = await page('/learn/embeds-online');
    expect(both.headers['Content-Security-Policy']).toContain("; frame-src https:; frame-ancestors 'none'");
    expect(both.body).toContain(`data-youtube="${YOUTUBE_ID}"`);
  });

  it('a YouTube preview\'s start: the facade starts there (and its link without JS); absent, the bytes of before', async () => {
    setup(payload([]));
    const r = await page('/learn/math-sec3-online');
    expect(r.body).toContain(`<a class="video-facade no-poster" href="https://www.youtube.com/watch?v=${YOUTUBE_ID}&amp;t=90s" data-youtube="${YOUTUBE_ID}" data-start="90" aria-label="تشغيل الفيديو: شرح المشتقة بالفيديو" rel="noopener" target="_blank">`);
    setup();
    expect((await page('/learn/math-sec3-online')).body).toContain(`<a class="video-facade no-poster" href="https://www.youtube.com/watch?v=${YOUTUBE_ID}" data-youtube="${YOUTUBE_ID}" aria-label=`);
  });

  it('the shapes: an audio strip (SoundCloud 166 px), a vertical video (TikTok), a page from another website; English', async () => {
    setup(payload([pv('حلقة صوتية', SOUNDCLOUD), pv('فيديو قصير', TIKTOK)]));
    const r = await page('/learn/embeds-online');
    expect(r.body).toContain('class="video-facade no-poster lrn-embed-facade lrn-a-audio lrn-h-166"');
    expect(r.body).toContain('<span class="sr-only">تشغيل المقطع الصوتي: حلقة صوتية</span><span class="lrn-embed-from"><strong>SoundCloud</strong>');
    expect(r.body).toContain('<p class="lrn-note"><span class="lrn-embed-source">يُعرض من: <bdi dir="ltr">w.soundcloud.com</bdi></span> يُحمَّل المقطع الصوتي من SoundCloud بعد الضغط فقط.</p>');
    expect(r.body).toContain('class="video-facade no-poster lrn-embed-facade lrn-a-9x16"');
    setup(payload([pv('درس من موقع المدرس', GENERIC)]));
    const g = await page('/learn/embeds-online');
    // a page from another website: a frame without popups, named as such
    expect(g.body).toContain('data-embed-sandbox="allow-scripts allow-same-origin"');
    expect(g.body).toContain('<strong>موقع آخر</strong><span>يُعرض من: <bdi dir="ltr">lessons.example.org</bdi></span>');
    // under the box: the host, and for another website the warning (security review #12)
    expect(g.body).toContain('<p class="lrn-note"><span class="lrn-embed-source">يُعرض من: <bdi dir="ltr">lessons.example.org</bdi></span> <strong class="lrn-embed-external">موقع خارجي: لا تكتب فيه رقم المحمول أو أي كلمة مرور.</strong> يُحمَّل الفيديو من موقع آخر بعد الضغط فقط.</p>');
    const en = await page('/en/learn/embeds-online');
    expect(en.body).toContain('<strong>Another website</strong><span>Shown from: <bdi dir="ltr">lessons.example.org</bdi></span>');
    expect(en.body).toContain('<p class="lrn-note"><span class="lrn-embed-source">Shown from: <bdi dir="ltr">lessons.example.org</bdi></span> <strong class="lrn-embed-external">An outside website: do not type a phone number or any password into it.</strong> The video loads from Another website only after you click.</p>');
  });

  it('security review #13: no preview frames a host of the platform or of this site (its origin, the canonical domain)', async () => {
    const theirs = [embed('https://demo.ecms.tadreb.live/portal/learn'), embed('https://nour.ecms.tadreb.live/learn'), embed('https://ecms.tadreb.live/')];
    // (a course shows at most 2 previews: two pages)
    for (const list of [[theirs[0]!, GENERIC], [theirs[1]!, theirs[2]!]]) {
      setup(payload(list.map((e, i) => pv(`إطار ${i + 1}`, e))));
      const r = await page('/learn/embeds-online');
      expect(r.status).toBe(200);
      const frames = [...r.body.matchAll(/data-embed="([^"]+)"/g)].map((m) => m[1]!);
      expect(frames, list.map((e) => e.src).join(' ')).toEqual(list.includes(GENERIC) ? [expect.stringContaining('https://lessons.example.org/player/42')] : []);
      for (const e of theirs) expect(r.body, e.src).not.toContain(`data-embed="${e.src}`);
    }
    // the model alone: the site's own hosts (origin, platform, canonical domain) given, those previews are left out
    const p = payload([pv('نطاق المركز', embed('https://www.alnour-center.com/v/1')), pv('موقع آخر', GENERIC)]);
    const withDomain = { ...p, canonicalDomain: 'www.alnour-center.com' } as CenterSitePayload;
    const hosts = learnBlockedHosts({ origin: 'https://www.alnour-center.com', platformOrigin: 'https://ecms.tadreb.live', site: withDomain, blockedHosts: ['ecms.tadreb.live'] });
    expect(hosts).toEqual(['ecms.tadreb.live', 'www.alnour-center.com']);
    const m = learnModel(withDomain, hosts)!.courses.find((c) => c.slug === 'embeds-online')!;
    expect(m.previews.map((x) => (x.kind === 'embed' ? x.embed.src : x.kind))).toEqual([GENERIC.src]);
    // without the hosts (routing only): both, as stored
    expect(learnModel(withDomain)!.courses.find((c) => c.slug === 'embeds-online')!.previews).toHaveLength(2);
  });

  it('an embed that is not canonical (or YouTube\'s under `embed`) is no preview: never framed, the lesson not marked, no frame-src', async () => {
    const bad: unknown[] = [
      { ...VIMEO, src: 'javascript:alert(1)' },
      { ...VIMEO, src: 'http://player.vimeo.com/video/76979871?dnt=1' },
      { ...VIMEO, src: 'https://vimeo.com/76979871' },
      { ...VIMEO, provider: 'generic' },
      { ...GENERIC, src: 'https://127.0.0.1/x' },
      { ...GENERIC, src: 'https://evil.example/"><script>alert(1)</script>' },
      embed('https://youtu.be/dQw4w9WgXcQ'),
      { ...VIMEO, v: 2 },
      { ...VIMEO, aspect: '3:2' },
      { ...VIMEO, extra: 'x', title: 'x'.repeat(300) },
      'https://player.vimeo.com/video/76979871?dnt=1',
      null,
    ];
    for (const e of bad) {
      setup(payload([{ kind: 'embed', title: { ar: 'معاينة مرفوضة', en: '' }, embed: e as LrnEmbed }]));
      const r = await page('/learn/embeds-online');
      expect(r.status, JSON.stringify(e)).toBe(200);
      expect(r.body, JSON.stringify(e)).not.toContain('class="video lrn-embed"');
      expect(r.body, JSON.stringify(e)).not.toContain('data-embed');
      expect(r.body, JSON.stringify(e)).not.toContain('class="chip chip-accent lrn-free"');
      expect(r.body).not.toContain('<script>alert');
      expect(r.headers['Content-Security-Policy'], JSON.stringify(e)).not.toContain('frame-src');
    }
  });
});
