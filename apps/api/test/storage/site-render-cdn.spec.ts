/**
 * The renderers with a media CDN base (Phase 5, S1): the stored relative `/files/…` paths are written out through
 * `mediaBase` — <img> src / srcset, Markdown images (sized from the relative path), og:image / twitter:image, JSON-LD
 * (BlogPosting image, the center's logo, a teacher's photo), the center's logo and favicon, the gallery's full images
 * — and the live CSP's img-src gains the CDN's origin (the preview's sandbox policy is unchanged). Without a base the
 * output is byte for byte the one without the field (the platform byte-identity spec pins it against the base commit).
 * A base with the prefix's path (MEDIA_S3_PREFIX: the media in a folder of a shared bucket, `<cdn>/ecms/media`) links
 * `<cdn>/ecms/media/files/…`, while every CSP allows the CDN's bare origin.
 */
import { describe, expect, it } from 'vitest';
import { absoluteMediaUrl, centerPagePath, mediaHref, newSection, type CenterSitePayload, type Lang } from '@ecms/shared';
import { buildCsp, mediaOriginOf } from '../../src/site-kit/csp.js';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument } from '../../src/site-kit/api.js';
import { renderCenterPage, renderCenterPreviewDocument, renderCenterView } from '../../src/site-kit/center-api.js';
import { renderMarkdown } from '../../src/site-kit/richtext.js';
import { ORIGIN as CENTER_ORIGIN, demoPayload } from '../site/center-fixtures.js';
import { ORIGIN, POSTS, docOf, draft, live, page, showcaseDocs } from '../site/fixtures.js';

const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
const csp = (h: Record<string, string>) => h['Content-Security-Policy']!;
const imgSrc = (h: Record<string, string>) => csp(h).split('; ').find((d) => d.startsWith('img-src '));
/** Every src / srcset / href value naming a stored file. */
const filesRefs = (html: string) => [...html.matchAll(/(?:src|srcset|href|content)="([^"]*\/files\/[^"]*)"/g)].map((m) => m[1]!);
const jsonLd = (html: string): Record<string, unknown>[] => {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  const g = m ? (JSON.parse(m[1]!) as { '@graph'?: Record<string, unknown>[] }) : {};
  return g['@graph'] ?? [g as Record<string, unknown>];
};

describe('mediaHref / absoluteMediaUrl (the shared resolvers the renderers use)', () => {
  it('only a stored /files/ path moves to the base; no base = the path as stored', () => {
    expect(mediaHref('/files/p/ab/x-640.webp', `${CDN}/`)).toBe(`${CDN}/files/p/ab/x-640.webp`);
    expect(mediaHref('/files/p/ab/x-640.webp', null)).toBe('/files/p/ab/x-640.webp');
    expect(mediaHref('/files/p/ab/x-640.webp', '')).toBe('/files/p/ab/x-640.webp');
    for (const p of ['/api/public/center-logo', 'https://evil.example/x.webp', 'data:image/png;base64,AA', '/files/../x']) expect(mediaHref(p, CDN)).toBe(p);
    expect(absoluteMediaUrl('/files/p/ab/x-og.jpg', CDN, ORIGIN)).toBe(`${CDN}/files/p/ab/x-og.jpg`);
    expect(absoluteMediaUrl('/files/p/ab/x-og.jpg', null, `${ORIGIN}/`)).toBe(`${ORIGIN}/files/p/ab/x-og.jpg`);
  });

  it('a base with the prefix\'s path: <cdn>/<prefix>/files/…; the CSP source is its origin only', () => {
    expect(mediaHref('/files/p/ab/x-640.webp', `${CDN}/ecms/media`)).toBe(`${CDN}/ecms/media/files/p/ab/x-640.webp`);
    expect(mediaHref('/files/p/ab/x-640.webp', `${CDN}/ecms/media/`)).toBe(`${CDN}/ecms/media/files/p/ab/x-640.webp`);
    expect(absoluteMediaUrl('/files/p/ab/x-og.jpg', `${CDN}/ecms/media`, ORIGIN)).toBe(`${CDN}/ecms/media/files/p/ab/x-og.jpg`);
    expect(mediaOriginOf(`${CDN}/ecms/media`)).toBe(CDN);
    expect(buildCsp('site', { mediaOrigin: `${CDN}/ecms/media` })).toBe(buildCsp('site', { mediaOrigin: CDN }));
  });
});

describe('the site CSP with a media origin', () => {
  it('img-src gains the CDN origin only when set; everything else is the same policy', () => {
    const plain = buildCsp('site');
    expect(plain).toContain("img-src 'self' data:;");
    const withCdn = buildCsp('site', { mediaOrigin: `${CDN}/` });
    expect(withCdn).toBe(plain.replace("img-src 'self' data:", `img-src 'self' data: ${CDN}`));
    expect(buildCsp('site', { mediaOrigin: null })).toBe(plain);
    expect(buildCsp('preview', { mediaOrigin: CDN })).toBe(buildCsp('preview'));
  });

  it('only an http(s) origin without credentials ever reaches the policy', () => {
    expect(mediaOriginOf(`${CDN}/some/path?x=1`)).toBe(CDN);
    expect(mediaOriginOf('http://127.0.0.1:3562')).toBe('http://127.0.0.1:3562');
    for (const bad of ['javascript:alert(1)', 'data:,x', "https://a.example'; script-src *", 'https://user:pw@cdn.example', '*', 'cdn.example', 'https://*.example', '']) {
      expect(mediaOriginOf(bad), bad).toBeNull();
      expect(buildCsp('site', { mediaOrigin: bad }), bad).toBe(buildCsp('site'));
    }
  });
});

describe('the platform site with a media CDN', () => {
  const rich = newSection('rich-text', 'richcdn');
  (rich.data as { body: { ar: string; en: string } }).body = { ar: 'نص وصورة:\n\n![الاستقبال](/files/ab/abc-640.webp)', en: 'Text and a picture:\n\n![Reception](/files/ab/abc-640.webp)' };
  const doc = docOf([...showcaseDocs()[0]!.sections.slice(0, 12), rich]);
  const p = page(doc);

  it('every stored file goes through the CDN — images, srcset, Markdown images, og:image, twitter:image — and the CSP allows it', () => {
    const r = renderPlatformPage(live(p, { mediaBase: `${CDN}/` }));
    const refs = filesRefs(r.html);
    expect(refs.length).toBeGreaterThan(5);
    for (const ref of refs) for (const part of ref.split(', ')) expect(part.startsWith(`${CDN}/files/`), ref).toBe(true);
    expect(r.html).toContain(`<meta property="og:image" content="${CDN}/files/ab/abc-og.jpg">`);
    expect(r.html).toContain(`<meta name="twitter:image" content="${CDN}/files/ab/abc-og.jpg">`);
    // the Markdown image keeps its intrinsic size (looked up by the stored path)
    // (Phase 7: an image alone in its paragraph is a figure, its srcset through the CDN too)
    expect(r.html).toMatch(new RegExp(`<figure class="md-fig"><img src="${CDN}/files/ab/abc-640\\.webp" srcset="${CDN}/files/ab/abc-640\\.webp 640w, ${CDN}/files/ab/abc-1280\\.webp 1280w" sizes="[^"]+" alt="الاستقبال" width="1600"`));
    expect(imgSrc(r.headers)).toBe(`img-src 'self' data: ${CDN}`);
    // the allow-list still drops what is not an uploaded file
    expect(r.html).not.toContain('evil.example');
  });

  it('a base with the prefix\'s path (a folder of a shared bucket): every stored file below it, the CSP the bare origin', () => {
    const r = renderPlatformPage(live(p, { mediaBase: `${CDN}/ecms/media` }));
    const refs = filesRefs(r.html);
    expect(refs.length).toBeGreaterThan(5);
    for (const ref of refs) for (const part of ref.split(', ')) expect(part.startsWith(`${CDN}/ecms/media/files/`), ref).toBe(true);
    expect(r.html).toContain(`<meta property="og:image" content="${CDN}/ecms/media/files/ab/abc-og.jpg">`);
    expect(imgSrc(r.headers)).toBe(`img-src 'self' data: ${CDN}`);
  });

  it('without a base: the same bytes as before (field omitted, null or empty), same-origin paths, the CSP unchanged', () => {
    const before = renderPlatformPage(live(p));
    expect(renderPlatformPage(live(p, { mediaBase: null }))).toEqual(before);
    expect(renderPlatformPage(live(p, { mediaBase: '' }))).toEqual(before);
    expect(before.html).not.toContain(CDN);
    expect(filesRefs(before.html).every((x) => x.split(', ').every((part) => part.startsWith('/files/') || part.startsWith(`${ORIGIN}/files/`)))).toBe(true);
    expect(imgSrc(before.headers)).toBe("img-src 'self' data:");
  });

  it('a blog post: its cover, og:image and the BlogPosting image through the CDN', () => {
    const r = renderPlatformView({ ...live(p), view: { kind: 'blog-post', post: POSTS.blog[0]! }, baseDomain: 'ecms.tadreb.live', path: '/blog/launch', mediaBase: CDN });
    const posting = jsonLd(r.html).find((x) => x['@type'] === 'BlogPosting')!;
    expect(posting['image']).toBe(`${CDN}/files/ab/abc-og.jpg`);
    expect(r.html).toContain(`src="${CDN}/files/ab/abc-1280.webp"`);
    expect(imgSrc(r.headers)).toBe(`img-src 'self' data: ${CDN}`);
  });

  it('the draft preview links the CDN too, under its own sandbox policy', () => {
    const r = renderPreviewDocument(draft(p, { mediaBase: CDN }));
    expect(r.html).toContain(`src="${CDN}/files/ab/abc-1280.webp"`);
    expect(csp(r.headers)).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
  });

  it('renderMarkdown alone: the allow-list on the stored path, the CDN in the output', () => {
    const md = '![a](/files/ab/x.webp) ![b](https://evil.example/y.webp) ![c](/files/../z.webp)';
    const out = renderMarkdown(md, { lang: 'en', mediaBase: CDN, imageSize: (src) => (src === '/files/ab/x.webp' ? { width: 10, height: 5 } : null) }).html.html;
    expect(out).toContain(`<img src="${CDN}/files/ab/x.webp" alt="a" width="10" height="5"`);
    expect(out).not.toContain('evil.example');
    expect(out).not.toContain('z.webp');
  });
});

describe('a center site with a media CDN', () => {
  const site = (): CenterSitePayload => {
    const s = demoPayload();
    s.center.logoUrl = `/files/t7/ab/${'ab'.repeat(32)}-logo.png`;
    s.catalog.teachers[0]!.photoMediaId = 2;
    return s;
  };
  const render = (s: CenterSitePayload, kind: string, lang: Lang = 'ar', mediaBase?: string | null) => {
    const pg = s.pages.find((x) => x.kind === kind)!;
    return renderCenterPage({ lang, path: centerPagePath(pg, lang)!, origin: CENTER_ORIGIN, site: s, page: pg, preview: false, csp: 'site', ...(mediaBase === undefined ? {} : { mediaBase }) });
  };

  it('the home page: images, the logo, the favicon, og:image and the organization\'s JSON-LD logo through the CDN; the CSP allows it', () => {
    const s = site();
    const r = render(s, 'home', 'ar', `${CDN}/`);
    const refs = filesRefs(r.html);
    expect(refs.length).toBeGreaterThan(3);
    for (const ref of refs) for (const part of ref.split(', ')) expect(part.startsWith(`${CDN}/files/t7/`), ref).toBe(true);
    expect(r.html).toContain(`<img class="brand-logo" src="${CDN}${s.center.logoUrl}"`);
    expect(r.html).toContain(`<link rel="icon" href="${CDN}${s.center.logoUrl}">`);
    expect(r.html).toContain(`<meta property="og:image" content="${CDN}/files/t7/site/hero-og.jpg">`);
    const org = jsonLd(r.html).find((x) => [x['@type']].flat().includes('EducationalOrganization'))!;
    expect(org['logo']).toBe(`${CDN}${s.center.logoUrl}`);
    expect(imgSrc(r.headers)).toBe(`img-src 'self' data: ${CDN}`);
  });

  it('the gallery\'s full images and a teacher\'s photo (page and Person JSON-LD) through the CDN', () => {
    const s = site();
    const gallery = render(s, 'gallery', 'ar', CDN);
    expect(gallery.html).toMatch(new RegExp(`<a class="gallery-link" href="${CDN}/files/t7/site/g1-640\\.webp"`));
    const t = s.catalog.teachers[0]!;
    const v = renderCenterView({ lang: 'ar', path: `/teachers/${t.slug}`, origin: CENTER_ORIGIN, site: s, view: { kind: 'teacher', slug: t.slug }, preview: false, csp: 'site', mediaBase: CDN });
    expect(v.html).toContain(`src="${CDN}/files/t7/site/about-1280.webp"`);
    const person = jsonLd(v.html).find((x) => x['@type'] === 'Person')!;
    expect(person['image']).toBe(`${CDN}/files/t7/site/about-1280.webp`);
    expect(imgSrc(v.headers)).toBe(`img-src 'self' data: ${CDN}`);
  });

  it('a base with the prefix\'s path: the logo, images and og:image below it; the CSP the bare origin', () => {
    const s = site();
    const r = render(s, 'home', 'ar', `${CDN}/ecms/media/`);
    for (const ref of filesRefs(r.html)) for (const part of ref.split(', ')) expect(part.startsWith(`${CDN}/ecms/media/files/t7/`), ref).toBe(true);
    expect(r.html).toContain(`<img class="brand-logo" src="${CDN}/ecms/media${s.center.logoUrl}"`);
    expect(r.html).toContain(`<meta property="og:image" content="${CDN}/ecms/media/files/t7/site/hero-og.jpg">`);
    expect(imgSrc(r.headers)).toBe(`img-src 'self' data: ${CDN}`);
  });

  it('without a base: byte for byte the render without the field; same-origin paths', () => {
    const s = site();
    const before = render(s, 'home');
    expect(render(s, 'home', 'ar', null)).toEqual(before);
    expect(before.html).not.toContain(CDN);
    expect(before.html).toContain(`<img class="brand-logo" src="${s.center.logoUrl}"`);
    expect(imgSrc(before.headers)).toBe("img-src 'self' data:");
  });

  it('the builder\'s preview: the CDN in the page, the sandbox policy unchanged', () => {
    const s = site();
    const pg = s.pages.find((x) => x.kind === 'home')!;
    const r = renderCenterPreviewDocument({ lang: 'ar', path: '/', origin: CENTER_ORIGIN, site: s, page: pg, preview: true, csp: 'preview', mediaBase: CDN });
    expect(r.html).toContain(`src="${CDN}/files/t7/site/hero-1280.webp"`);
    expect(csp(r.headers)).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
  });
});
