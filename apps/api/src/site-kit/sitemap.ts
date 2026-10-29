/**
 * `sitemap.xml`, `robots.txt` and `/.well-known/security.txt` of the platform host (docs/SAAS-DESIGN.md §1.5, §5.1).
 *  - sitemap: every indexable page, post, help category and article, per language, with `lastmod` and `xhtml:link`
 *    alternates when both languages are offered and complete (the same rule as the page's hreflang); a noindex page or
 *    post is never listed (the landing pages are noindex by default); Phase 7: a page's click-to-play video files as
 *    Google video entries (`video:video`: poster, title, description, the MP4, its duration), the namespace only when
 *    some page has one;
 *  - SEO-A: a URL is listed only in a language that answers 200 with content and is indexed — the blog / help index in
 *    a language with posts there, a help category where it has a name and articles, a post where it has its title and
 *    body (postOffered, the rule hreflang and server.ts follow) —, and Google image entries (`image:image`) for the
 *    pictures of the pages and posts (their screenshots: the sections' images, a post's cover and its Markdown figures);
 *  - robots: the platform's `Disallow` list (ROBOTS_DISALLOW) + the sitemap; an unpublished center gets `Disallow: /`;
 *  - security.txt (RFC 9116): the security contact, `Expires` always ≤ 1 year ahead (computed, so it never goes stale).
 */
import { HREFLANG, ROBOTS_DISALLOW, absoluteMediaUrl, isAllowedImageSrc, isAllowedVideoSrc, mediaKindOf, parseSection, type Lang, type SiteMediaRef } from '@ecms/shared';
import { postOffered } from './blocks/data.js';
import { esc } from './html.js';
import { sitePagePath } from './paths.js';
import { pageComplete } from './seo.js';
import type { SiteCategoryView, SiteMediaView, SitePageView, SitePostView } from './types.js';
import { langPath } from './url.js';

/** Phase 7: a click-to-play video file of a page (stored relative paths; sitemapXml makes them absolute). */
export interface SitemapVideo {
  thumbnail: string;
  title: string;
  description: string;
  content: string;
  /** seconds (≥ 1) */
  duration: number | null;
}

export interface SitemapEntry {
  /** public path per language that is offered and complete */
  paths: Partial<Record<Lang, string>>;
  lastmod: string | null;
  /** Phase 7: the page's click-to-play videos in each listed language */
  videos?: Partial<Record<Lang, SitemapVideo[]>>;
  /** SEO-A: the page's pictures (stored `/files/…` paths, at most IMAGES_PER_URL) in each listed language */
  images?: Partial<Record<Lang, string[]>>;
}

/** Google's image entries per URL: a page's first pictures (the screenshots that matter come first in a page). */
export const IMAGES_PER_URL = 20;

/** The widest web variant (≤ 1920 px) of an image row: what an image entry names. */
function imageFile(m: SiteMediaView | undefined): string | null {
  if (!m || mediaKindOf(m) !== 'image') return null;
  const v = [...m.variants].filter((x) => isAllowedImageSrc(x.path)).sort((a, b) => b.w - a.w).find((x) => x.w <= 1920);
  return v?.path ?? null;
}

/** The image paths a section's data references (`{mediaId}` of an image row; never a video's `file` / `clip`). */
function sectionImages(data: unknown, media: ReadonlyMap<number, SiteMediaView>, out: string[]): void {
  const walk = (v: unknown, key: string, depth: number): void => {
    if (depth > 10 || !v || typeof v !== 'object' || out.length >= IMAGES_PER_URL) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, key, depth + 1); return; }
    const o = v as Record<string, unknown>;
    if (typeof o['mediaId'] === 'number' && key !== 'file' && key !== 'clip') {
      const path = imageFile(media.get(o['mediaId']));
      if (path && !out.includes(path)) out.push(path);
      return;
    }
    for (const [k, x] of Object.entries(o)) walk(x, k, depth + 1);
  };
  walk(data, '', 0);
}

/** The stored image paths a Markdown body shows (`![alt](/files/…)`), in order. */
function markdownImages(md: string, out: string[]): void {
  for (const m of md.matchAll(/!\[[^\]\n]{0,500}\]\((\/files\/[^\s)"]{1,300})/g)) {
    if (out.length >= IMAGES_PER_URL) return;
    if (isAllowedImageSrc(m[1]!) && !out.includes(m[1]!)) out.push(m[1]!);
  }
}

/** A page's pictures in `lang`: every visible section's images, in order. */
function pageImages(p: SitePageView, lang: Lang, media: ReadonlyMap<number, SiteMediaView>): string[] {
  const out: string[] = [];
  for (const raw of p.doc.sections) {
    const r = parseSection(raw);
    if (!r.success || r.data.hidden?.[lang]) continue;
    sectionImages(r.data.data, media, out);
  }
  return out;
}

/** The click-to-play file videos of a page in `lang` that have a poster (what Google's video entries need). */
function pageVideos(p: SitePageView, lang: Lang, media: ReadonlyMap<number, SiteMediaView>): SitemapVideo[] {
  const out: SitemapVideo[] = [];
  for (const raw of p.doc.sections) {
    const r = parseSection(raw);
    if (!r.success || r.data.type !== 'video' || r.data.hidden?.[lang]) continue;
    const d = r.data.data as { source: string; playback: string; file: SiteMediaRef | null; poster: SiteMediaRef | null; title: { ar: string; en: string } };
    if (d.source !== 'file' || d.playback !== 'click' || !d.file) continue;
    const m = media.get(d.file.mediaId);
    if (!m || mediaKindOf(m) !== 'video') continue;
    const file = m.variants.find((v) => isAllowedVideoSrc(v.path));
    const pm = media.get(d.poster?.mediaId ?? m.posterMediaId ?? 0);
    const thumb = pm ? [...pm.variants].filter((v) => isAllowedImageSrc(v.path)).sort((a, b) => b.w - a.w).find((v) => v.w <= 1920) : undefined;
    if (!file || !thumb) continue;
    const alt = d.file.alt?.[lang]?.trim() || m.alt[lang]?.trim() || '';
    const title = d.title[lang]?.trim() || alt;
    if (!title) continue;
    out.push({ thumbnail: thumb.path, title, description: alt || title, content: file.path, duration: m.durationMs ? Math.max(1, Math.round(m.durationMs / 1000)) : null });
  }
  return out;
}

/** The sitemap entries of the published content (`media`: the snapshot's, for the video entries). */
export function sitemapEntries(input: {
  pages: readonly SitePageView[];
  posts: readonly SitePostView[];
  categories: readonly SiteCategoryView[];
  media?: ReadonlyMap<number, SiteMediaView>;
}): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  const media = input.media;
  for (const p of input.pages) {
    if (p.doc.seo.noindex) continue;
    const paths: Partial<Record<Lang, string>> = {};
    const videos: Partial<Record<Lang, SitemapVideo[]>> = {};
    const images: Partial<Record<Lang, string[]>> = {};
    for (const lang of ['ar', 'en'] as const) {
      const path = sitePagePath(p, lang);
      if (path && p.langs.includes(lang) && pageComplete(p.doc, p.title, lang)) {
        paths[lang] = path;
        const v = media ? pageVideos(p, lang, media) : [];
        if (v.length) videos[lang] = v;
        const im = media ? pageImages(p, lang, media) : [];
        if (im.length) images[lang] = im;
      }
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.publishedAt, ...(videos.ar || videos.en ? { videos } : {}), ...(images.ar || images.en ? { images } : {}) });
  }
  // a listing in a language where it has posts (else that language's page is noindex: views.ts)
  const listing = (kind: 'blog' | 'help', base: string): void => {
    const posts = input.posts.filter((p) => p.kind === kind);
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of ['ar', 'en'] as const) if (posts.some((p) => postOffered(p, lang))) paths[lang] = langPath(base, lang);
    if (paths.ar || paths.en) out.push({ paths, lastmod: posts[0]?.publishedAt ?? null });
  };
  listing('blog', '/blog');
  listing('help', '/help');
  const help = input.posts.filter((p) => p.kind === 'help');
  for (const c of input.categories) {
    if (c.kind !== 'help') continue;
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of ['ar', 'en'] as const) {
      if (c.name[lang]?.trim() && help.some((p) => p.categoryId === c.id && postOffered(p, lang))) paths[lang] = langPath(`/help/${c.slug}`, lang);
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: null });
  }
  for (const p of input.posts) {
    if (p.seo?.noindex) continue;
    const base = p.kind === 'blog' ? `/blog/${p.slug}` : (() => {
      const cat = input.categories.find((c) => c.id === p.categoryId);
      return cat ? `/help/${cat.slug}/${p.slug}` : null;
    })();
    if (!base) continue;
    const paths: Partial<Record<Lang, string>> = {};
    const images: Partial<Record<Lang, string[]>> = {};
    for (const lang of ['ar', 'en'] as const) {
      if (!postOffered(p, lang)) continue;
      paths[lang] = langPath(base, lang);
      const im: string[] = [];
      if (p.coverMediaId && media) { const c = imageFile(media.get(p.coverMediaId)); if (c) im.push(c); }
      markdownImages(p.body[lang] ?? '', im);
      if (im.length) images[lang] = im;
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.updatedAt ?? p.publishedAt, ...(images.ar || images.en ? { images } : {}) });
  }
  return out;
}

/** The sitemap XML (urlset with xhtml alternates; Phase 7: video entries through `mediaBase`, the media CDN). */
export function sitemapXml(origin: string, entries: readonly SitemapEntry[], mediaBase: string | null = null): string {
  const urls: string[] = [];
  const abs = (p: string) => esc(absoluteMediaUrl(p, mediaBase, origin) ?? origin + p);
  const videoXml = (list: readonly SitemapVideo[] | undefined) => (list ?? []).map((v) => `<video:video><video:thumbnail_loc>${abs(v.thumbnail)}</video:thumbnail_loc><video:title>${esc(v.title)}</video:title><video:description>${
    esc(v.description)}</video:description><video:content_loc>${abs(v.content)}</video:content_loc>${v.duration ? `<video:duration>${v.duration}</video:duration>` : ''}</video:video>`).join('');
  const anyVideo = entries.some((e) => e.videos && (e.videos.ar?.length || e.videos.en?.length));
  const anyImage = entries.some((e) => e.images && (e.images.ar?.length || e.images.en?.length));
  const imageXml = (list: readonly string[] | undefined) => (list ?? []).slice(0, IMAGES_PER_URL).map((p) => `<image:image><image:loc>${abs(p)}</image:loc></image:image>`).join('');
  for (const e of entries) {
    const both = e.paths.ar && e.paths.en;
    const alternates = both
      ? `<xhtml:link rel="alternate" hreflang="${HREFLANG.ar}" href="${esc(origin + e.paths.ar)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.en}" href="${esc(origin + e.paths.en)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.default}" href="${esc(origin + e.paths.ar)}"/>`
      : '';
    const lastmod = e.lastmod && !Number.isNaN(Date.parse(e.lastmod)) ? `<lastmod>${new Date(e.lastmod).toISOString()}</lastmod>` : '';
    for (const lang of ['ar', 'en'] as const) {
      const path = e.paths[lang];
      if (path) urls.push(`<url><loc>${esc(origin + path)}</loc>${lastmod}${alternates}${imageXml(e.images?.[lang])}${videoXml(e.videos?.[lang])}</url>`);
    }
  }
  const ns = (anyImage ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : '') + (anyVideo ? ' xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"' : '');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"${ns}>\n${urls.join('\n')}\n</urlset>\n`;
}

/** robots.txt of a host: the platform's rules, a published center's (Phase 3), or `Disallow: /`. */
export function robotsTxt(kind: 'platform' | 'center' | 'unpublished', origin: string): string {
  if (kind === 'unpublished') return 'User-agent: *\nDisallow: /\n';
  const rules = ROBOTS_DISALLOW[kind].map((p) => `Disallow: ${p}`).join('\n');
  return `User-agent: *\n${rules}\n\nSitemap: ${origin}/sitemap.xml\n`;
}

/** /.well-known/security.txt (RFC 9116): `Expires` is the first day of the month eleven months ahead. */
export function securityTxt(origin: string, contact: { email: string | null }, now: Date = new Date()): string {
  const expires = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 11, 1));
  const email = contact.email && /^[^@\s]+@[^@\s]+$/.test(contact.email) ? `mailto:${contact.email}` : `${origin}/contact`;
  return [
    `# ECMS Pro (${origin.replace(/^https?:\/\//, '')}) — reporting a security issue`,
    '# Please report vulnerabilities privately to the contact below, with the steps to reproduce.',
    '# Do not access, change or delete data that is not yours, and do not test against centers\' sites or their data.',
    '# التبليغ عن ثغرة أمنية: راسلنا على العنوان أدناه بالعربية أو الإنجليزية، مع خطوات إعادة المشكلة.',
    `Contact: ${email}`,
    `Expires: ${expires.toISOString()}`,
    'Preferred-Languages: ar, en',
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${origin}/legal/terms`,
    '',
  ].join('\n');
}

/**
 * SEO-A: `/site.webmanifest` of the platform host — the name, the theme colour of the pages' `theme-color` and the app
 * mark at 192 and 512 px (`icons`: the versioned URLs when ecms-site knows them). A marketing site, not an app: `display`
 * stays `browser` (nothing to install; no service worker on this origin).
 */
export function webManifest(input: { product: string; description: string; icons?: { s192: string; s512: string } }): string {
  const icons = input.icons ?? { s192: '/brand/mark-192.png', s512: '/brand/mark-512.png' };
  return `${JSON.stringify({
    name: input.product, short_name: input.product, ...(input.description ? { description: input.description } : {}),
    lang: 'ar', dir: 'rtl', start_url: '/', scope: '/', display: 'browser', theme_color: '#F5F4F1', background_color: '#F5F4F1',
    icons: [
      { src: icons.s192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons.s512, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  }, null, 2)}\n`;
}

/**
 * SEO-A: the IndexNow key file (indexnow.org «option 1»: `/<key>.txt` at the root of every host the key covers — the
 * platform and every center host ecms-site answers): its body (the key) for exactly that path, else null.
 */
export function indexNowKeyFile(path: string, key: string | null | undefined): string | null {
  return key && path === `/${key}.txt` ? key : null;
}
