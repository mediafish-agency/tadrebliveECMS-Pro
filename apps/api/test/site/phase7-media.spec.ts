/**
 * The renderer's Phase 7 media (P7-C, docs/PHASE7-PLAN.md §C.3): real screenshots in device frames, self-hosted
 * videos (a click-to-play player with its VideoObject, never muted: Phase 11's tour plays its music once pressed; a
 * silent, muted loop with its toggle, CSP media-src only on such a page, through the media CDN when there is one), the
 * mock screen still winning over a clip, the YouTube facade as before, Markdown figures (srcset from the library item,
 * caption, frame; the center sites unchanged), the landing pages' bare header and minimal footer, new landing pages
 * noindex, the video sitemap and the noindex rule, and the SEO additions (og:locale:alternate, BreadcrumbList on a
 * feature page, Article on a help article).
 */
import { describe, expect, it } from 'vitest';
import { newPageDoc, newSection, type SiteSection } from '@ecms/shared';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type SiteMediaView } from '../../src/site-kit/api.js';
import { deviceFrame } from '../../src/site-kit/mocks/index.js';
import { trusted } from '../../src/site-kit/html.js';
import { markdown, renderMarkdown } from '../../src/site-kit/richtext.js';
import { sitemapEntries, sitemapXml } from '../../src/site-kit/sitemap.js';
import { MEDIA, ORIGIN, POSTS, docOf, draft, l, live, page, post } from './fixtures.js';

const sha = (c: string) => c.repeat(64);
const img = (id: number, c: string, alt = l('كشف الحضور', 'The attendance sheet')): SiteMediaView => ({
  id, mime: 'image/webp', width: 2560, height: 1600, focal: null, ogVariant: null, alt, kind: 'image',
  variants: [640, 1280, 1920].map((w) => ({ w, path: `/files/p/${c}${c}/${sha(c)}-${w}.webp`, sha256: sha(c), bytes: 1 })),
});
const vid = (id: number, c: string, posterMediaId: number | null, durationMs = 6000): SiteMediaView => ({
  id, mime: 'video/mp4', width: 1280, height: 800, focal: null, ogVariant: null, alt: l('مسح بطاقة الطالب', 'A student card scan'), kind: 'video', durationMs, posterMediaId,
  variants: [{ w: 1280, h: 800, path: `/files/p/${c}${c}/${sha(c)}-1280.mp4`, sha256: sha(c), bytes: 1, mime: 'video/mp4', audio: false, codec: 'avc1.64001F' }],
});
/** Phase 11: the product tour — 2 min 50 s at 1280×720 with its music (one AAC track), the poster 22 */
const tourVid: SiteMediaView = {
  ...vid(24, 'e', 22, 170_000), width: 1280, height: 720, alt: l('جولة في ECMS Pro قسمًا قسمًا', 'A tour of ECMS Pro, section by section'),
  variants: [{ w: 1280, h: 720, path: `/files/p/ee/${sha('e')}-1280.mp4`, sha256: sha('e'), bytes: 23_000_000, mime: 'video/mp4', audio: true, codec: 'avc1.640020' }],
};
const LIB = new Map<number, SiteMediaView>([...MEDIA, [20, img(20, 'a')], [21, vid(21, 'b', 20)], [22, img(22, 'c', l('غلاف آخر', 'Another poster'))], [23, vid(23, 'd', null)], [24, tourVid]]);
const CDN = 'https://media.example.cdn.digitaloceanspaces.com';

function rows(item: Record<string, unknown>): SiteSection {
  const s = newSection('feature-rows', 'rows000001');
  s.variant = 'alternate';
  Object.assign(s.data, { title: l('الحضور', 'Attendance'), items: [{ title: l('كشف الحضور', 'The sheet'), text: l('نص', 'Text'), bullets: [], media: null, mock: null, link: null, ...item }] });
  return s;
}
function video(data: Record<string, unknown>): SiteSection {
  const s = newSection('video', 'video00001');
  Object.assign(s.data, { title: l('كيف يعمل الحضور', 'How attendance works'), source: 'file', file: { mediaId: 21 }, ...data });
  return s;
}
const render = (sections: SiteSection[], over: Parameters<typeof live>[1] = {}, p = {}) => renderPlatformPage(live(page(docOf(sections), p), { media: LIB, ...over }));

describe('device frames and shots', () => {
  it('deviceFrame: the mock screens’ browser (the example host + path) or phone, marked is-shot, the bar hidden from AT', () => {
    const b = deviceFrame('browser', trusted('<img alt="x">'), '/attendance/2418').html;
    expect(b).toContain('class="device-browser is-shot"');
    expect(b).toContain('<div class="browser-bar" aria-hidden="true">');
    expect(b).toContain('.ecms.tadreb.live/attendance/2418'); // the example center's host (mocks/index.ts EXAMPLE_HOST)
    expect(b).toContain('<div class="screen"><img alt="x"></div>');
    const p = deviceFrame('phone', trusted('<img alt="x">')).html;
    expect(p).toMatch(/^<div class="device-phone is-shot"><span class="notch" aria-hidden="true"><\/span><div class="screen"><img alt="x"><\/div><\/div>$/);
  });

  it('a feature row: a framed screenshot; a loop clip over its still; the mock screen still wins', () => {
    const shot = render([rows({ media: { mediaId: 20 }, frame: 'browser', framePath: '/attendance' })]).html;
    expect(shot).toContain('<figure class="row-img shot shot-browser reveal"><div class="device-browser is-shot">');
    expect(shot).toContain(`srcset="/files/p/aa/${sha('a')}-640.webp 640w`);
    expect(shot).not.toContain('<video');
    const clip = render([rows({ media: { mediaId: 20 }, clip: { mediaId: 21 }, frame: 'phone' })]);
    expect(clip.html).toContain('<figure class="row-img shot shot-phone reveal"><div class="device-phone is-shot">');
    // the loop's still: a lazy responsive image under the video (no poster attribute: nothing fetched at load)
    expect(clip.html).toContain(`<div class="vid vid-loop has-still" data-video><img class="vid-still" src="/files/p/aa/${sha('a')}-1280.webp" srcset="/files/p/aa/${sha('a')}-640.webp 640w`);
    expect(clip.html).toMatch(/<img class="vid-still" [^>]*alt="" [^>]*loading="lazy"/);
    expect(clip.html).toContain(`<video muted playsinline preload="none" width="1280" height="800" controls data-play="loop" disableremoteplayback aria-label="مسح بطاقة الطالب"><source src="/files/p/bb/${sha('b')}-1280.mp4" type="video/mp4; codecs=&quot;avc1.64001F&quot;"></video>`);
    expect(clip.html).toContain('<button type="button" class="vid-toggle" hidden aria-label="إيقاف المقطع مؤقتًا" data-play-label="تشغيل المقطع" data-pause-label="إيقاف المقطع مؤقتًا">');
    expect(clip.headers['Content-Security-Policy']).toContain("media-src 'self'; font-src");
    const mock = render([rows({ media: { mediaId: 20 }, clip: { mediaId: 21 }, mock: 'attendance' })]);
    expect(mock.html).not.toContain('<video');
    expect(mock.headers['Content-Security-Policy']).not.toContain('media-src');
  });

  it('a clip without a still uses its video’s own poster; a video id where an image goes shows nothing', () => {
    expect(render([rows({ clip: { mediaId: 21 } })]).html).toContain(`<img class="vid-still" src="/files/p/aa/${sha('a')}-1280.webp"`);
    const bare = render([rows({ clip: { mediaId: 23 } })]).html;
    expect(bare).toContain('<div class="vid vid-loop" data-video><video muted playsinline preload="none" width="1280"');
    const wrong = render([rows({ media: { mediaId: 21 } })]);
    expect(wrong.html).not.toContain('.mp4');
    expect(wrong.html).toContain('rows-alternate');
  });

  it('a tour tab and an image block in frames; a bento tile with a clip is no single link (its toggle)', () => {
    const tour = newSection('product-tour', 'tour000001');
    Object.assign(tour.data, { title: l('جولة', 'Tour'), tabs: [{ label: l('الحضور', 'Attendance'), title: l('', ''), text: l('', ''), media: { mediaId: 20 }, mock: null, frame: 'browser', framePath: '/attendance' }] });
    expect(render([tour]).html).toContain('<figure class="mock-fig shot shot-browser reveal"><div class="device-browser is-shot">');
    const image = newSection('image', 'image00001');
    Object.assign(image.data, { media: { mediaId: 20 }, caption: l('كشف الحضور', 'The sheet'), frame: 'phone' });
    expect(render([image]).html).toContain('<figure class="img img-content shot shot-phone"><div class="device-phone is-shot">');
    const bento = newSection('feature-bento', 'bento00001');
    Object.assign(bento.data, {
      title: l('المزايا', 'Features'),
      items: [{ icon: 'check', title: l('الحضور', 'Attendance'), text: l('', ''), media: { mediaId: 20 }, mock: null, size: 'l', link: { label: l('الحضور', 'Attendance'), href: '/pricing' }, clip: { mediaId: 21 } }],
    });
    const html = render([bento]).html;
    expect(html).toContain('<div class="tile span-7 has-clip reveal">');
    expect(html).toContain('<a class="tile-link" href="/pricing">');
    expect(html).not.toMatch(/<a class="tile[^-]/);
  });
});

describe('the video block', () => {
  it('a click-to-play file video: the native player, its VideoObject, media-src (through the CDN when there is one)', () => {
    const r = render([video({})]);
    // never muted (Phase 11): pressing play plays its sound (the tour's music)
    // SEO-A: its still is the lazy responsive picture under the player (no `poster` attribute: nothing fetched at load)
    expect(r.html).toContain('<figure class="video video-file"><div class="vid has-still" data-video><img class="vid-still" src=');
    expect(r.html).toMatch(/<img class="vid-still" [^>]*loading="lazy"[^>]*><video playsinline preload="none"/);
    expect(r.html).not.toContain('poster=');
    expect(r.html).toContain('controls data-play="click"');
    expect(r.html).not.toMatch(/<video[^>]* muted/);
    expect(r.html).not.toContain('vid-toggle');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(r.html)![1]!.replace(/\\u003c/g, '<'));
    expect(ld['@graph']).toContainEqual({
      '@type': 'VideoObject', name: 'كيف يعمل الحضور', description: 'مسح بطاقة الطالب', thumbnailUrl: `${ORIGIN}/files/p/aa/${sha('a')}-1280.webp`,
      contentUrl: `${ORIGIN}/files/p/bb/${sha('b')}-1280.mp4`, inLanguage: 'ar-EG', duration: 'PT6S', uploadDate: '2026-10-08T12:00:00.000Z',
    });
    expect(r.headers['Content-Security-Policy']).toContain("media-src 'self';");
    const cdn = render([video({})], { mediaBase: CDN });
    expect(cdn.html).toContain(`<source src="${CDN}/files/p/bb/${sha('b')}-1280.mp4"`);
    expect(cdn.html).toContain(`<img class="vid-still" src="${CDN}/files/p/aa/`);
    expect(cdn.headers['Content-Security-Policy']).toContain(`img-src 'self' data: ${CDN}; media-src 'self' ${CDN}; font-src 'self'`);
  });

  it('a loop: the toggle, no VideoObject; a block poster wins over the item’s; a frame; the preview renders it too', () => {
    const r = render([video({ playback: 'loop', poster: { mediaId: 22 }, frame: 'browser', framePath: '/kiosk' })]);
    expect(r.html).toContain('<figure class="video video-file shot shot-browser"><div class="device-browser is-shot">');
    expect(r.html).toContain(`<img class="vid-still" src="/files/p/cc/${sha('c')}-1280.webp"`);
    expect(r.html).not.toContain('poster=');
    expect(r.html).toContain('data-play="loop"');
    expect(r.html).toContain('class="vid-toggle" hidden');
    expect(r.html).not.toContain('VideoObject');
    expect(renderPreviewDocument(draft(page(docOf([video({ playback: 'loop' })])), { media: LIB })).html).toContain('data-play="loop"');
  });

  it('Phase 11: a loop is muted (a silent clip), a click-to-play video never is — the tour plays its music once pressed', () => {
    // the tour: click-to-play, nothing fetched before play — SEO-A: not even its poster, now the lazy still under the
    // player (the narrowest variant the screen needs) — no `muted`
    const tour = render([video({ file: { mediaId: 24 }, title: l('جولة في النظام', 'Product tour') })]);
    const tag = /<video[^>]*>/.exec(tour.html)![0];
    expect(tag).toBe(`<video playsinline preload="none" width="1280" height="720" controls data-play="click" disableremoteplayback aria-label="جولة في ECMS Pro قسمًا قسمًا">`);
    expect(tour.html).toMatch(new RegExp(`<img class="vid-still" src="/files/p/cc/${sha('c')}-1280\\.webp" srcset="[^"]+" sizes="[^"]+" width="\\d+" height="\\d+" alt="" loading="lazy" decoding="async"><video`));
    expect(tour.html).toContain(`<source src="/files/p/ee/${sha('e')}-1280.mp4" type="video/mp4; codecs=&quot;avc1.640020&quot;"></video>`);
    expect(tour.html).not.toContain('vid-toggle');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(tour.html)![1]!.replace(/\\u003c/g, '<'));
    expect(ld['@graph']).toContainEqual(expect.objectContaining({ '@type': 'VideoObject', name: 'جولة في النظام', duration: 'PT2M50S' }));
    // the same in English
    const en = /<video[^>]*>/.exec(render([video({ file: { mediaId: 24 }, title: l('جولة في النظام', 'Product tour') })], { lang: 'en', path: '/en' }).html)![0];
    expect(en).toMatch(/^<video playsinline preload="none" width="1280" height="720" controls data-play="click" disableremoteplayback aria-label="A tour of ECMS Pro, section by section">$/);
    // every loop — a block's or an item's clip — keeps `muted` (and site.js mutes it again): it may start by itself
    for (const html of [render([video({ playback: 'loop' })]).html, render([rows({ media: { mediaId: 20 }, clip: { mediaId: 21 } })]).html]) {
      const loop = /<video[^>]*>/.exec(html)![0];
      expect(loop).toMatch(/^<video muted playsinline preload="none" /);
      expect(loop).toContain('data-play="loop"');
      expect(loop).not.toContain('poster=');
    }
  });

  it('YouTube keeps working: the facade and frame-src, no media-src; a page without video keeps the Phase 6 policy', () => {
    const yt = newSection('video', 'video00002');
    Object.assign(yt.data, { youtubeId: 'dQw4w9WgXcQ', title: l('فيديو', 'Video'), poster: { mediaId: 1 } });
    const r = render([yt]);
    expect(r.html).toContain('data-youtube="dQw4w9WgXcQ"');
    expect(r.headers['Content-Security-Policy']).toContain('frame-src https://www.youtube-nocookie.com');
    expect(r.headers['Content-Security-Policy']).not.toContain('media-src');
    expect(render([rows({ media: { mediaId: 20 } })]).headers['Content-Security-Policy']).toBe(render([]).headers['Content-Security-Policy']);
  });
});

describe('Markdown figures', () => {
  const set = (src: string) => {
    for (const m of LIB.values()) if (m.variants.some((v) => v.path === src)) return { width: m.width, height: m.height, variants: m.variants.map((v) => ({ path: v.path, w: v.w })) };
    return null;
  };
  const src = `/files/p/aa/${sha('a')}-1280.webp`;

  it('an image alone in its paragraph is a figure: srcset, sizes, intrinsic size, lazy, the caption; a frame from its title', () => {
    const out = markdown(`نص.\n\n![كشف الحضور](${src} "الكشف بعد الحفظ")\n\nبعده.`, 'ar', { figures: true, imageSet: set }).html;
    expect(out).toContain(`<figure class="md-fig"><img src="${src}" srcset="/files/p/aa/${sha('a')}-640.webp 640w, ${src} 1280w, /files/p/aa/${sha('a')}-1920.webp 1920w" sizes="(max-width: 760px) 100vw, 760px" alt="كشف الحضور" width="2560" height="1600" loading="lazy" decoding="async"><figcaption>الكشف بعد الحفظ</figcaption></figure>`);
    const phone = markdown(`![البوابة](${src} "phone: البوابة")`, 'ar', { figures: true, imageSet: set, mediaBase: CDN }).html;
    expect(phone).toContain('<figure class="md-fig shot shot-phone"><div class="device-phone is-shot">');
    expect(phone).toContain(`<img src="${CDN}${src}" srcset="${CDN}/files/p/aa/`);
    expect(phone).toContain('sizes="(max-width: 640px) 70vw, 340px"');
    expect(markdown(`![x](${src} "browser:")`, 'en', { figures: true, imageSet: set }).html).toMatch(/^<figure class="md-fig shot shot-browser"><div class="device-browser is-shot">.*<\/div><\/figure>$/);
  });

  it('not a figure: an image inside text, an image that is not an uploaded image, or without `figures` (the center sites)', () => {
    expect(markdown(`قبل ![x](${src}) بعد`, 'ar', { figures: true, imageSet: set }).html).toMatch(/^<p>/);
    expect(markdown('![x](/files/p/aa/a-1.mp4)', 'ar', { figures: true }).html).toBe('<p>x</p>');
    expect(markdown(`![x](${src} "phone: y")`, 'ar').html).toBe(`<p><img src="${src}" alt="x" loading="lazy" decoding="async"></p>`);
    expect(renderMarkdown(`![a](${src})\n\n![b](/files/p/cc/${sha('c')}-640.webp)`, { lang: 'ar', figures: true }).firstImage).toBe(src);
  });

  it('a help article: its figures and its Article JSON-LD with the first figure as its image', () => {
    const help = post({ id: 2, kind: 'help', slug: 'attendance', categoryId: 10, title: l('تسجيل الحضور', 'Taking attendance'), tags: [], body: l(`مقدمة.\n\n![الكشف](${src} "browser: الكشف")`, `Intro.\n\n![The sheet](${src})`) });
    const r = renderPlatformView({
      lang: 'ar', path: '/help/reception/attendance', origin: ORIGIN, globals: live(page(docOf([]))).globals, plans: live(page(docOf([]))).plans, settings: live(page(docOf([]))).settings,
      media: LIB, posts: { ...POSTS, help: [help] }, view: { kind: 'help-article', category: POSTS.categories[0]!, post: help }, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site',
    });
    expect(r.html).toContain('<figure class="md-fig shot shot-browser">');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(r.html)![1]!);
    expect(ld['@graph'][0]).toMatchObject({ '@type': 'Article', headline: 'تسجيل الحضور', image: `${ORIGIN}${src}`, inLanguage: 'ar-EG' });
    expect(ld['@graph'][1]['@type']).toBe('BreadcrumbList');
  });
});

describe('landing pages, SEO, the sitemap', () => {
  it('a landing page: the bare header (brand, language, CTA — no nav) and the minimal footer (legal links, cookie settings)', () => {
    const r = render([rows({})], {}, { kind: 'landing', slug: 'p/whatsapp-messages' });
    expect(r.html).toContain('<header class="site-header is-bare">');
    expect(r.html).not.toContain('class="main-nav"');
    expect(r.html).not.toContain('data-menu');
    expect(r.html).toContain('<footer class="site-footer is-minimal">');
    expect(r.html).toContain('data-consent-open');
    expect(r.html).not.toContain('footer-grid');
    expect(render([rows({})]).html).toContain('class="main-nav"');
  });

  it('new landing pages start noindex; every other kind starts indexable', () => {
    expect(newPageDoc('landing').seo.noindex).toBe(true);
    expect(newPageDoc('standard').seo.noindex).toBe(false);
    expect(newPageDoc('feature')).toEqual({ sections: [], seo: expect.objectContaining({ noindex: false }) });
  });

  it('og:locale:alternate on a page offered in both languages; a feature page’s BreadcrumbList', () => {
    expect(render([rows({})]).html).toContain('<meta property="og:locale" content="ar_EG"><meta property="og:locale:alternate" content="en_US">');
    expect(render([rows({})], { lang: 'en', path: '/en' }).html).toContain('<meta property="og:locale:alternate" content="ar_EG">');
    expect(render([rows({})], {}, { langs: ['ar'] }).html).not.toContain('og:locale:alternate');
    const f = render([rows({})], { path: '/features/attendance' }, { kind: 'feature', slug: 'features/attendance', title: l('الحضور', 'Attendance') });
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(f.html)![1]!);
    expect(ld['@graph']).toContainEqual({ '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: `${ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: 'المزايا', item: `${ORIGIN}/features` },
      { '@type': 'ListItem', position: 3, name: 'الحضور', item: `${ORIGIN}/features/attendance` },
    ] });
  });

  it('the sitemap: noindex pages left out; click videos as video entries (the namespace only then), through the CDN', () => {
    const pages = [
      page(docOf([video({})]), { id: 1, slug: 'features/attendance', kind: 'feature' }),
      page({ ...newPageDoc('landing'), sections: [] }, { id: 2, slug: 'p/offer', kind: 'landing' }),
      page(docOf([video({ playback: 'loop' })]), { id: 3, slug: 'about', kind: 'about' }),
    ];
    const entries = sitemapEntries({ pages, posts: [], categories: [], media: LIB });
    expect(entries.map((e) => e.paths.ar)).toEqual(['/features/attendance', '/about']);
    expect(entries[0]!.videos?.ar).toEqual([{ thumbnail: `/files/p/aa/${sha('a')}-1920.webp`, title: 'كيف يعمل الحضور', description: 'مسح بطاقة الطالب', content: `/files/p/bb/${sha('b')}-1280.mp4`, duration: 6 }]);
    expect(entries[1]!.videos).toBeUndefined();
    const xml = sitemapXml(ORIGIN, entries, CDN);
    expect(xml).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"');
    expect(xml).toContain(`<video:video><video:thumbnail_loc>${CDN}/files/p/aa/${sha('a')}-1920.webp</video:thumbnail_loc><video:title>كيف يعمل الحضور</video:title><video:description>مسح بطاقة الطالب</video:description><video:content_loc>${CDN}/files/p/bb/${sha('b')}-1280.mp4</video:content_loc><video:duration>6</video:duration></video:video>`);
    expect(sitemapXml(ORIGIN, sitemapEntries({ pages: [pages[2]!], posts: [], categories: [], media: LIB }))).not.toContain('xmlns:video');
  });
});
