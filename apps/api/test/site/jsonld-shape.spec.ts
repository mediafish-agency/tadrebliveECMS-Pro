/**
 * SEO-A: the JSON-LD of every page type stays valid against schema.org's shapes (docs/SITE.md §12) — over ecms-site's
 * real handler and the real CMS seed (seo-world.ts), every sitemap URL in both languages:
 *  - one `application/ld+json` block, `@context` https://schema.org, a `@graph` of objects with a known `@type`;
 *  - each type has what schema.org / Google's rich results need (an absolute https URL on the platform's origin or the
 *    media CDN, ISO dates, consecutive positions, Offers with a price and its currency …);
 *  - each page kind carries its types: the home (Organization, WebSite, SoftwareApplication), pricing
 *    (SoftwareApplication, BreadcrumbList), a feature (BreadcrumbList), the features hub, the blog, the help center and
 *    its categories (CollectionPage + ItemList), «من نحن» (AboutPage), «تواصل معنا» (ContactPage), a post (BlogPosting),
 *    an article (Article), both with their BreadcrumbList; SEO-D: a post with a «أسئلة شائعة» section its FAQPage.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postFaq } from '../../src/site-kit/jsonld.js';
import { BLOG_POSTS } from '../../src/cms/seed/index.js';
import { ORIGIN, pathOf, readJsonLd, readSitemap, startWorld, type World } from './seo-world.js';

type Json = Record<string, unknown>;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const isUrl = (v: unknown): boolean => typeof v === 'string' && /^https:\/\/[^\s"<>]+$/.test(v) && v.startsWith(`${ORIGIN}/`);
const str = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;
const ref = (v: unknown, id: string): boolean => !!v && typeof v === 'object' && (v as Json)['@id'] === id;

/** The problems of one object (empty = valid). */
function check(o: Json, path: string): string[] {
  const p: string[] = [];
  const need = (cond: boolean, what: string) => { if (!cond) p.push(`${path} ${String(o['@type'])}: ${what}`); };
  const items = (list: unknown, f: (x: Json, i: number) => void) => {
    need(Array.isArray(list) && list.length > 0, 'a non-empty list');
    if (Array.isArray(list)) list.forEach((x, i) => f(x as Json, i));
  };
  switch (o['@type']) {
    case 'Organization':
      need(o['@id'] === `${ORIGIN}/#org`, '@id'); need(str(o['name']), 'name'); need(o['url'] === `${ORIGIN}/`, 'url'); need(isUrl(o['logo']), 'logo');
      if (o['sameAs'] !== undefined) items(o['sameAs'], (u) => need(typeof u === 'string' && (u as unknown as string).startsWith('https://'), 'sameAs https'));
      break;
    case 'WebSite':
      need(o['@id'] === `${ORIGIN}/#website`, '@id'); need(str(o['name']), 'name'); need(o['url'] === `${ORIGIN}/`, 'url');
      need(o['inLanguage'] === 'ar-EG' || o['inLanguage'] === 'en', 'inLanguage'); need(ref(o['publisher'], `${ORIGIN}/#org`), 'publisher');
      break;
    case 'SoftwareApplication':
      need(o['@id'] === `${ORIGIN}/#software`, '@id'); need(str(o['name']), 'name'); need(o['applicationCategory'] === 'BusinessApplication', 'applicationCategory');
      need(str(o['operatingSystem']), 'operatingSystem'); need(isUrl(o['url']), 'url'); need(ref(o['publisher'], `${ORIGIN}/#org`), 'publisher');
      if (o['offers'] !== undefined) {
        items(o['offers'], (x) => {
          need(x['@type'] === 'Offer', 'Offer'); need(/^\d+\.\d{2}$/.test(String(x['price'])), 'price'); need(x['priceCurrency'] === 'EGP', 'priceCurrency');
          need(x['availability'] === 'https://schema.org/InStock', 'availability'); need(isUrl(x['url']), 'offer url');
          const ps = x['priceSpecification'] as Json;
          need(ps?.['@type'] === 'UnitPriceSpecification' && ps['price'] === x['price'] && ps['valueAddedTaxIncluded'] === true, 'priceSpecification');
        });
      }
      break;
    case 'BreadcrumbList':
      items(o['itemListElement'], (x, i) => {
        need(x['@type'] === 'ListItem' && x['position'] === i + 1, `position ${i + 1}`); need(str(x['name']), 'name'); need(isUrl(x['item']), 'item url');
      });
      break;
    case 'ItemList':
      need(Array.isArray(o['itemListElement']) && o['numberOfItems'] === (o['itemListElement'] as unknown[]).length, 'numberOfItems');
      items(o['itemListElement'], (x, i) => {
        need(x['@type'] === 'ListItem' && x['position'] === i + 1, `position ${i + 1}`); need(str(x['name']), 'name'); need(isUrl(x['url']), 'url');
      });
      break;
    case 'CollectionPage': case 'AboutPage': case 'ContactPage': case 'WebPage':
      need(isUrl(o['url']) && o['@id'] === `${String(o['url'])}#page`, '@id / url'); need(str(o['name']), 'name');
      need(o['inLanguage'] === 'ar-EG' || o['inLanguage'] === 'en', 'inLanguage'); need(ref(o['isPartOf'], `${ORIGIN}/#website`), 'isPartOf');
      if (o['mainEntity'] !== undefined) p.push(...check(o['mainEntity'] as Json, `${path} mainEntity`));
      break;
    case 'BlogPosting': case 'Article':
      need(str(o['headline']) && String(o['headline']).length <= 110, 'headline (≤ 110)'); need(isUrl(o['url']) && o['mainEntityOfPage'] === o['url'], 'url');
      need(ISO.test(String(o['datePublished'])), 'datePublished'); need(ISO.test(String(o['dateModified'])), 'dateModified');
      need(Date.parse(String(o['dateModified'])) >= Date.parse(String(o['datePublished'])), 'dateModified ≥ datePublished');
      need(!!o['author'] && typeof o['author'] === 'object', 'author'); need(ref(o['publisher'], `${ORIGIN}/#org`), 'publisher');
      need(o['image'] === undefined || isUrl(o['image']), 'image');
      break;
    case 'FAQPage':
      items(o['mainEntity'], (q) => {
        need(q['@type'] === 'Question' && str(q['name']), 'Question');
        const a = q['acceptedAnswer'] as Json;
        need(a?.['@type'] === 'Answer' && str(a['text']) && !/[<>]|\]\(/.test(String(a['text'])), 'Answer text (plain)');
      });
      break;
    case 'VideoObject':
      need(str(o['name']) && str(o['description']), 'name / description'); need(isUrl(o['thumbnailUrl']) && isUrl(o['contentUrl']), 'thumbnailUrl / contentUrl');
      need(o['uploadDate'] === undefined || ISO.test(String(o['uploadDate'])), 'uploadDate');
      break;
    default:
      p.push(`${path}: unknown @type ${String(o['@type'])}`);
  }
  // no empty value anywhere at the top level
  for (const [k, v] of Object.entries(o)) if (v === '' || v === null || v === undefined) p.push(`${path} ${String(o['@type'])}: empty ${k}`);
  return p;
}

/** The @types a page must carry, by its path (both languages). */
function expectedTypes(path: string): string[] {
  const p = path.replace(/^\/en(?=\/|$)/, '') || '/';
  if (p === '/') return ['Organization', 'WebSite', 'SoftwareApplication'];
  if (p === '/pricing') return ['SoftwareApplication', 'BreadcrumbList'];
  if (p === '/features') return ['CollectionPage'];
  if (/^\/features\/[^/]+$/.test(p)) return ['BreadcrumbList'];
  if (p === '/about') return ['AboutPage'];
  if (p === '/contact') return ['ContactPage'];
  if (p === '/blog' || p === '/help') return ['CollectionPage'];
  if (/^\/blog\/[^/]+$/.test(p)) return ['BlogPosting', 'BreadcrumbList'];
  if (/^\/help\/[^/]+$/.test(p)) return ['CollectionPage', 'BreadcrumbList'];
  if (/^\/help\/[^/]+\/[^/]+$/.test(p)) return ['Article', 'BreadcrumbList'];
  return [];
}

let w: World;
let locs: string[] = [];
beforeAll(async () => {
  w = await startWorld();
  locs = readSitemap((await w.get('/sitemap.xml')).body).locs;
});
afterAll(() => w.close());

describe('JSON-LD shapes', () => {
  it('every sitemap page: one block, schema.org, every object valid, the types its kind needs', async () => {
    const problems: string[] = [];
    const seenTypes = new Set<string>();
    for (const loc of locs) {
      const path = pathOf(loc);
      const r = await w.get(path);
      const blocks = r.body.match(/<script type="application\/ld\+json">/g) ?? [];
      if (blocks.length > 1) problems.push(`${path}: ${blocks.length} JSON-LD blocks`);
      const graph = readJsonLd(r.body);
      for (const o of graph) { seenTypes.add(String(o['@type'])); problems.push(...check(o, path)); }
      const types = graph.map((o) => String(o['@type']));
      for (const t of expectedTypes(path)) if (!types.includes(t)) problems.push(`${path}: no ${t}`);
      // a listing's ItemList is its CollectionPage's main entity, its entries this language's own pages
      for (const o of graph.filter((x) => x['@type'] === 'CollectionPage' && x['mainEntity'])) {
        for (const it of (o['mainEntity'] as Json)['itemListElement'] as Json[]) {
          const en = String(it['url']).startsWith(`${ORIGIN}/en`);
          if (en !== path.startsWith('/en')) problems.push(`${path}: an ItemList entry in the other language (${String(it['url'])})`);
        }
      }
    }
    expect(problems).toEqual([]);
    for (const t of ['Organization', 'WebSite', 'SoftwareApplication', 'BreadcrumbList', 'CollectionPage', 'ItemList', 'AboutPage', 'ContactPage', 'BlogPosting', 'Article']) {
      expect(seenTypes.has(t) || t === 'ItemList', t).toBe(true);
    }
  });

  it('the features hub lists its feature pages; a help category lists its articles; the pricing Offers carry the live prices', async () => {
    const hub = readJsonLd((await w.get('/features')).body).find((o) => o['@type'] === 'CollectionPage')!;
    const list = (hub['mainEntity'] as Json)['itemListElement'] as Json[];
    expect(list.length).toBeGreaterThan(5);
    for (const it of list) expect(String(it['url'])).toMatch(new RegExp(`^${ORIGIN}/features/[a-z0-9-]+$`));
    const cat = readJsonLd((await w.get('/help/attendance')).body);
    expect(cat.map((o) => o['@type'])).toEqual(['CollectionPage', 'BreadcrumbList']);
    expect(((cat[0]!['mainEntity'] as Json)['itemListElement'] as Json[]).length).toBeGreaterThan(0);
    const soft = readJsonLd((await w.get('/pricing')).body).find((o) => o['@type'] === 'SoftwareApplication')!;
    expect((soft['offers'] as Json[]).map((x) => [x['price'], x['priceCurrency']])).toEqual([['1140.00', 'EGP'], ['11400.00', 'EGP']]);
  });

  it('SEO-D: a post with a «أسئلة شائعة» section carries its questions as a FAQPage, in both languages; a post without one none', async () => {
    const withFaq = BLOG_POSTS.filter((p) => postFaq(p.body.ar).length);
    // the ten SEO-D guides and the two accounting guides
    expect(withFaq.map((p) => p.slug)).toEqual(expect.arrayContaining(['private-tutoring-center-guide', 'running-the-center-team', 'accounting-for-education-centers']));
    expect(withFaq.length).toBeGreaterThanOrEqual(12);
    for (const p of withFaq) {
      for (const lang of ['ar', 'en'] as const) {
        const graph = readJsonLd((await w.get(`${lang === 'en' ? '/en' : ''}/blog/${p.slug}`)).body);
        const faq = graph.filter((o) => o['@type'] === 'FAQPage');
        expect(faq, `${p.slug} ${lang}`).toHaveLength(1);
        const questions = (faq[0]!['mainEntity'] as Json[]).map((q) => q['name']);
        expect(questions, `${p.slug} ${lang}`).toEqual(postFaq(p.body[lang]).map((x) => x.q));
        expect(questions.length, `${p.slug} ${lang}`).toBe(postFaq(p.body.ar).length);
      }
    }
    expect(readJsonLd((await w.get('/blog/ecms-pro-launch')).body).map((o) => o['@type'])).toEqual(['BlogPosting', 'BreadcrumbList']);
  });

  it('postFaq: only the `####` under the FAQ heading, each with its answer; code blocks and other sections are not questions', () => {
    const md = [
      'intro', '#### not a question', '', '### أسئلة شائعة', '', '#### هل **يعمل** على الهاتف؟', '', 'نعم، في [المتصفح](/help).', '',
      '#### بلا إجابة؟', '', '#### سؤال ثالث؟', 'سطر', '```', '#### داخل كود', '```', '', '### قسم آخر', '#### ليس سؤالًا', 'نص',
    ].join('\n');
    expect(postFaq(md)).toEqual([
      { q: 'هل يعمل على الهاتف؟', a: 'نعم، في [المتصفح](/help).' },
      { q: 'سؤال ثالث؟', a: 'سطر\n```\n#### داخل كود\n```' },
    ]);
    expect(postFaq('### Frequently asked questions\n#### Q?\nA.')).toEqual([{ q: 'Q?', a: 'A.' }]);
    expect(postFaq('no faq here')).toEqual([]);
  });
});
