/**
 * `sitemap.xml`, `robots.txt` and `/.well-known/security.txt` of the platform host (docs/SAAS-DESIGN.md §1.5, §5.1).
 *  - sitemap: every indexable page, post, help category and article, per language, with `lastmod` and `xhtml:link`
 *    alternates when both languages are offered and complete (the same rule as the page's hreflang);
 *  - robots: the platform's `Disallow` list (ROBOTS_DISALLOW) + the sitemap; an unpublished center gets `Disallow: /`;
 *  - security.txt (RFC 9116): the security contact, `Expires` always ≤ 1 year ahead (computed, so it never goes stale).
 */
import { HREFLANG, ROBOTS_DISALLOW, type Lang } from '@ecms/shared';
import { esc } from './html.js';
import { sitePagePath } from './paths.js';
import { pageComplete } from './seo.js';
import type { SiteCategoryView, SitePageView, SitePostView } from './types.js';
import { langPath } from './url.js';

export interface SitemapEntry {
  /** public path per language that is offered and complete */
  paths: Partial<Record<Lang, string>>;
  lastmod: string | null;
}

/** The sitemap entries of the published content. */
export function sitemapEntries(input: {
  pages: readonly SitePageView[];
  posts: readonly SitePostView[];
  categories: readonly SiteCategoryView[];
}): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  for (const p of input.pages) {
    if (p.doc.seo.noindex) continue;
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of ['ar', 'en'] as const) {
      const path = sitePagePath(p, lang);
      if (path && p.langs.includes(lang) && pageComplete(p.doc, p.title, lang)) paths[lang] = path;
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.publishedAt });
  }
  const blog = input.posts.filter((p) => p.kind === 'blog');
  if (blog.length) out.push({ paths: { ar: '/blog', en: langPath('/blog', 'en') }, lastmod: blog[0]?.publishedAt ?? null });
  const help = input.posts.filter((p) => p.kind === 'help');
  if (help.length) out.push({ paths: { ar: '/help', en: langPath('/help', 'en') }, lastmod: help[0]?.publishedAt ?? null });
  for (const c of input.categories) {
    if (c.kind !== 'help' || !help.some((p) => p.categoryId === c.id)) continue;
    out.push({ paths: { ar: `/help/${c.slug}`, ...(c.name.en ? { en: langPath(`/help/${c.slug}`, 'en') } : {}) }, lastmod: null });
  }
  for (const p of input.posts) {
    if (p.seo?.noindex) continue;
    const base = p.kind === 'blog' ? `/blog/${p.slug}` : (() => {
      const cat = input.categories.find((c) => c.id === p.categoryId);
      return cat ? `/help/${cat.slug}/${p.slug}` : null;
    })();
    if (!base) continue;
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of ['ar', 'en'] as const) if (p.langs.includes(lang) && p.title[lang]?.trim() && p.body[lang]?.trim()) paths[lang] = langPath(base, lang);
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.updatedAt ?? p.publishedAt });
  }
  return out;
}

/** The sitemap XML (urlset with xhtml alternates). */
export function sitemapXml(origin: string, entries: readonly SitemapEntry[]): string {
  const urls: string[] = [];
  for (const e of entries) {
    const both = e.paths.ar && e.paths.en;
    const alternates = both
      ? `<xhtml:link rel="alternate" hreflang="${HREFLANG.ar}" href="${esc(origin + e.paths.ar)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.en}" href="${esc(origin + e.paths.en)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.default}" href="${esc(origin + e.paths.ar)}"/>`
      : '';
    const lastmod = e.lastmod && !Number.isNaN(Date.parse(e.lastmod)) ? `<lastmod>${new Date(e.lastmod).toISOString()}</lastmod>` : '';
    for (const lang of ['ar', 'en'] as const) {
      const path = e.paths[lang];
      if (path) urls.push(`<url><loc>${esc(origin + path)}</loc>${lastmod}${alternates}</url>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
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
