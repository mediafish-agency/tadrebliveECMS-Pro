/**
 * SEO-A: hreflang reciprocity (docs/SITE.md §12). Over ecms-site's real handler and the real CMS seed plus its edge
 * cases (seo-world.ts), for every page a crawler can reach — the sitemap's URLs, the later blog pages, the help
 * categories and every language switch's target:
 *  - hreflang is all three (ar-EG, en, x-default = the Arabic page) or nothing;
 *  - every alternate answers 200 and names the same three alternates (it points back), and the page is one of them;
 *  - a page without hreflang links its other language only when that one answers 200 (the language switch).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, pathOf, readHead, readSitemap, startWorld, type World } from './seo-world.js';

let w: World;
let start: string[] = [];
beforeAll(async () => {
  w = await startWorld();
  start = readSitemap((await w.get('/sitemap.xml')).body).locs.map(pathOf);
});
afterAll(() => w.close());

/** The language switch's target of a page (the header's `lang-switch` link), if it shows one. */
const switchOf = (html: string): string | null => {
  const m = /<a class="btn btn-quiet btn-s lang-switch" href="([^"]+)"/.exec(html);
  return m ? m[1]!.replace(/&amp;/g, '&') : null;
};

describe('hreflang', () => {
  it('is reciprocal on every page a crawler reaches, and every alternate answers 200', async () => {
    const extra = ['/blog?page=4', '/en/blog', '/help/edge-arabic-articles', '/en/help/edge-arabic-articles', '/blog/edge-no-english-body', '/edge/half-english', '/en/edge/half-english'];
    const queue = [...new Set([...start, ...extra])];
    const seen = new Set<string>();
    const problems: string[] = [];
    let withAlternates = 0;
    while (queue.length) {
      const path = queue.shift()!;
      if (seen.has(path)) continue;
      seen.add(path);
      const r = await w.get(path);
      if (r.status !== 200) { problems.push(`${path}: ${r.status}`); continue; }
      const h = readHead(r.body);
      const keys = Object.keys(h.hreflang).sort();
      const sw = switchOf(r.body);
      if (sw) {
        // the switch's target always answers (a page in the other language), and is crawled too
        const t = await w.get(sw);
        if (t.status !== 200) problems.push(`${path}: its language switch ${sw} answers ${t.status}`);
        if (!seen.has(sw.split('#')[0]!)) queue.push(sw.split('#')[0]!);
      }
      if (!keys.length) continue;
      withAlternates++;
      if (keys.join() !== 'ar-EG,en,x-default') { problems.push(`${path}: hreflang ${keys.join()}`); continue; }
      if (h.hreflang['x-default'] !== h.hreflang['ar-EG']) problems.push(`${path}: x-default is not the Arabic page`);
      const self = ORIGIN + path;
      if (h.hreflang['ar-EG'] !== self && h.hreflang['en'] !== self) problems.push(`${path}: not one of its own alternates (${JSON.stringify(h.hreflang)})`);
      for (const href of [h.hreflang['ar-EG']!, h.hreflang['en']!]) {
        const other = await w.get(pathOf(href));
        if (other.status !== 200) { problems.push(`${path}: alternate ${href} answers ${other.status}`); continue; }
        const back = readHead(other.body).hreflang;
        if (JSON.stringify(back) !== JSON.stringify(h.hreflang)) problems.push(`${path}: ${href} does not point back (${JSON.stringify(back)})`);
        if (readHead(other.body).robots !== 'max-image-preview:large') problems.push(`${path}: alternate ${href} is noindex`);
        if (!seen.has(pathOf(href))) queue.push(pathOf(href));
      }
    }
    expect(problems).toEqual([]);
    expect(withAlternates).toBeGreaterThan(60);
  });

  it('the edge cases: one language only → no hreflang; ?page=4 in Arabic only → none; posts check both sides', async () => {
    for (const path of ['/edge/arabic-only', '/blog/edge-arabic-only', '/en/blog/edge-english-only', '/blog/edge-no-english-body', '/blog?page=4', '/help/edge-arabic-name', '/help/edge-arabic-articles']) {
      const r = await w.get(path);
      expect(r.status, path).toBe(200);
      expect(readHead(r.body).hreflang, path).toEqual({});
    }
    // no switch to a page that does not exist
    expect(switchOf((await w.get('/blog/edge-no-english-body')).body)).toBeNull();
    expect(switchOf((await w.get('/blog?page=4')).body)).toBeNull();
    expect((await w.get('/en/blog?page=4')).status).toBe(404);
    // the later page keeps its own canonical, with a numbered title
    const p4 = await w.get('/blog?page=4');
    expect(readHead(p4.body).canonical).toBe(`${ORIGIN}/blog?page=4`);
    expect(p4.body).toContain('<title>أدلة عملية لإدارة المراكز التعليمية (الصفحة 4) | ECMS Pro</title>');
  });
});
