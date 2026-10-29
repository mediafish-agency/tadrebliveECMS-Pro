/**
 * SEO-A: the index holds exactly the sitemap (docs/SITE.md §12). Over ecms-site's real handler and the real CMS seed plus
 * its edge cases (seo-world.ts):
 *  - every sitemap URL answers 200 HTML from the site, is self-canonical, never noindex (neither the robots meta nor
 *    X-Robots-Tag), asks for large image previews, and its alternates are sitemap URLs too;
 *  - what is noindex is never in the sitemap: a noindex page or post, a language listed but incomplete, a language a
 *    listing has no posts in, a category without articles in a language, a tag page, the find view, a search.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, pathOf, readHead, readSitemap, startWorld, type World } from './seo-world.js';

let w: World;
let locs: string[] = [];
let alternates = new Map<string, Record<string, string>>();
beforeAll(async () => {
  w = await startWorld();
  const sm = await w.get('/sitemap.xml');
  expect(sm.status).toBe(200);
  ({ locs, alternates } = readSitemap(sm.body));
});
afterAll(() => w.close());

describe('every sitemap URL is indexable', () => {
  it('lists the seed (both languages) and no edge case that must stay out', () => {
    expect(locs.length).toBeGreaterThan(80);
    expect(new Set(locs).size).toBe(locs.length);
    for (const l of locs) expect(l.startsWith(`${ORIGIN}/`), l).toBe(true);
    const paths = locs.map(pathOf);
    expect(paths).toContain('/');
    expect(paths).toContain('/en');
    expect(paths).toContain('/edge/half-english');
    expect(paths).toContain('/edge/arabic-only');
    expect(paths).toContain('/blog/edge-arabic-only');
    expect(paths).toContain('/en/blog/edge-english-only');
    expect(paths).toContain('/help/edge-arabic-name');
    for (const out of [
      '/en/edge/half-english', '/en/edge/arabic-only', '/en/blog/edge-arabic-only', '/blog/edge-english-only', '/en/blog/edge-no-english-body',
      '/blog/edge-noindex', '/en/blog/edge-noindex', '/en/help/edge-arabic-name', '/en/help/edge-arabic-articles', '/blog/tag/أخبار',
    ]) expect(paths, out).not.toContain(out);
    // no tag page, no query, no landing page (noindex by default)
    expect(paths.filter((p) => p.includes('/blog/tag/') || p.includes('?') || /^\/(en\/)?p\//.test(p))).toEqual([]);
  });

  it('each answers 200 from the site, self-canonical, never noindex, large image previews; its alternates are listed too', async () => {
    const problems: string[] = [];
    for (const loc of locs) {
      const r = await w.get(pathOf(loc));
      const h = readHead(r.body);
      if (r.status !== 200) problems.push(`${loc}: ${r.status}`);
      if (r.headers['x-ecms-renderer'] !== 'site') problems.push(`${loc}: not ecms-site`);
      if (r.headers['x-robots-tag']) problems.push(`${loc}: X-Robots-Tag ${r.headers['x-robots-tag']}`);
      if (h.robots !== 'max-image-preview:large') problems.push(`${loc}: robots meta ${h.robots}`);
      if (h.canonical !== loc) problems.push(`${loc}: canonical ${h.canonical}`);
      for (const [lang, href] of Object.entries(alternates.get(loc) ?? {})) if (!locs.includes(href)) problems.push(`${loc}: alternate ${lang} ${href} is not in the sitemap`);
    }
    expect(problems).toEqual([]);
  });
});

describe('what is noindex stays out of the sitemap', () => {
  it('a language listed but incomplete renders (200) as noindex, without hreflang', async () => {
    const r = await w.get('/en/edge/half-english');
    expect(r.status).toBe(200);
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(readHead(r.body)).toMatchObject({ robots: 'noindex', hreflang: {} });
    expect(readHead((await w.get('/edge/half-english')).body).hreflang).toEqual({});
    // and never in a shared cache
    expect(r.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
  });

  it('thin listings: a tag is noindex, follow; a category or listing without articles in a language is noindex, follow', async () => {
    const tag = await w.get(`/blog/tag/${encodeURIComponent('أخبار')}`);
    expect(tag.status).toBe(200);
    expect(tag.headers['x-robots-tag']).toBe('noindex, follow');
    expect(readHead(tag.body).robots).toBe('noindex, follow');
    const cat = await w.get('/en/help/edge-arabic-articles');
    expect(cat.status).toBe(200);
    expect(readHead(cat.body).robots).toBe('noindex, follow');
    expect((await w.get('/en/help/edge-arabic-name')).status).toBe(404);
  });

  it('a noindex post renders noindex; the find view and a search are noindex', async () => {
    expect(readHead((await w.get('/blog/edge-noindex')).body).robots).toBe('noindex');
    expect(readHead((await w.get('/signin?find=1')).body).robots).toBe('noindex');
    expect(readHead((await w.get('/help?q=abc')).body).robots).toBe('noindex');
  });

  it('every noindex page of the seed (the landings, the legal drafts, the system pages, a «قريبًا» page) is out', async () => {
    const paths = new Set(locs.map(pathOf));
    for (const p of ['/p/whatsapp-messages', '/en/p/whatsapp-messages']) expect(paths.has(p), p).toBe(false);
    // SEO-D (owner decision O2): the desktop app's «قريبًا» page is noindex until the app ships
    for (const p of ['/features/desktop', '/en/features/desktop']) {
      expect(paths.has(p), p).toBe(false);
      const r = await w.get(p);
      expect(r.status, p).toBe(200);
      expect(r.headers['x-robots-tag'], p).toBe('noindex');
    }
    const landing = await w.get('/p/whatsapp-messages');
    if (landing.status === 200) expect(landing.headers['x-robots-tag']).toBe('noindex');
  });
});
