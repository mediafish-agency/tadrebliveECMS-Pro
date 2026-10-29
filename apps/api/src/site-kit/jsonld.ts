/**
 * Structured data of the platform site (docs/SAAS-DESIGN.md §1.5): Organization, WebSite, SoftwareApplication with one
 * `Offer` per live EGP price (VAT included), FAQPage, BlogPosting and BreadcrumbList; Phase 7 (docs/PHASE7-PLAN.md
 * §C.3): BreadcrumbList on feature pages, Article on help articles, VideoObject for click-to-play videos; SEO-A: the
 * SoftwareApplication's `@id`, CollectionPage + ItemList on the listings (the blog, the help center and its categories,
 * the features hub), AboutPage / ContactPage, BreadcrumbList on pricing and the help categories (the shapes are pinned by
 * test/site/jsonld-shape.spec.ts); SEO-D: FAQPage on a blog post with a «أسئلة شائعة» section (postFaq). Emitted as JSON data blocks
 * (`<script type="application/ld+json">`, not executed: CSP-clean) with `<`, `>`, `&` and the line separators escaped,
 * so no text can close the element.
 */
import { isSafeHref, parseSection, type Lang, type SaasPeriod, type SocialGlobal } from '@ecms/shared';
import { trusted, type SafeHtml } from './html.js';
import { tl } from './i18n.js';
import type { RenderCtx } from './context.js';

type Json = Record<string, unknown>;

/** JSON safe inside a `<script>` element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** One `application/ld+json` block holding every object of the page (a `@graph`). */
export function jsonLdScript(objects: readonly Json[]): SafeHtml {
  if (!objects.length) return trusted('');
  return trusted(`<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': objects })}</script>`);
}

/**
 * Markdown → plain text for an answer or a description (no markup in JSON-LD). `max` bounds the input read (a
 * description needs its first 200 characters, not a 100 000-character body) and the quantifiers are bounded, so no
 * input makes it quadratic.
 */
export function plainText(md: string, max = 4000): string {
  return md.slice(0, max)
    .replace(/```[\s\S]*?```/g, ' ').replace(/!\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1').replace(/\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s*/gm, '').replace(/[*_`|]+/g, '').replace(/\[!(info|tip|warning)\]/g, '')
    .replace(/\s+/g, ' ').trim();
}

const socialUrls = (social: SocialGlobal | null): string[] =>
  social ? Object.values(social).filter((u): u is string => typeof u === 'string' && u.startsWith('https://') && isSafeHref(u)) : [];

export function organization(ctx: RenderCtx): Json {
  const c = ctx.globals.contact;
  const sameAs = socialUrls(ctx.globals.social);
  const email = c?.email ?? ctx.settings.brand.supportEmail;
  const phone = c?.phones?.[0] ?? null;
  return {
    '@type': 'Organization', '@id': `${ctx.origin}/#org`, name: ctx.product, url: `${ctx.origin}/`, logo: `${ctx.origin}/brand/mark-512.png`,
    ...(sameAs.length ? { sameAs } : {}),
    ...(email || phone ? { contactPoint: { '@type': 'ContactPoint', contactType: 'sales', areaServed: 'EG', availableLanguage: ['ar', 'en'], ...(email ? { email } : {}), ...(phone ? { telephone: phone } : {}) } } : {}),
  };
}

export function website(ctx: RenderCtx): Json {
  return { '@type': 'WebSite', '@id': `${ctx.origin}/#website`, name: ctx.product, url: `${ctx.origin}/`, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en', publisher: { '@id': `${ctx.origin}/#org` } };
}

const DURATION: Record<SaasPeriod, string> = { month: 'P1M', year: 'P1Y' };

/** The product with one Offer per active public price (amounts are VAT-inclusive EGP, as on /pricing). */
export function softwareApplication(ctx: RenderCtx, url: string): Json {
  const offers = ctx.plans.plans.flatMap((p) => p.prices.map((price) => ({
    '@type': 'Offer', name: `${tl(p.name, ctx.lang) || p.code} (${price.period})`, price: price.amountGross.toFixed(2), priceCurrency: price.currency,
    url, availability: 'https://schema.org/InStock',
    priceSpecification: {
      '@type': 'UnitPriceSpecification', price: price.amountGross.toFixed(2), priceCurrency: price.currency, valueAddedTaxIncluded: true,
      billingDuration: DURATION[price.period], referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: price.period === 'month' ? 'MON' : 'ANN' },
    },
  })));
  return {
    '@type': 'SoftwareApplication', '@id': `${ctx.origin}/#software`, name: ctx.product, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url,
    inLanguage: ['ar', 'en'], publisher: { '@id': `${ctx.origin}/#org` }, ...(offers.length ? { offers } : {}),
  };
}

export function faqJsonLd(items: readonly { q: string; a: string }[]): Json {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: plainText(it.a) } })),
  };
}

/**
 * SEO-D (docs/design/copy/seo-keywords.md §7): a post's questions — each `####` heading under its «الأسئلة الشائعة» /
 * «أسئلة شائعة» / “Frequently asked questions” `###` (or `##`) heading, answered by the text up to the next heading — for
 * its FAQPage. Bounded: the body's first 60 000 characters, 30 questions; a fenced code block is never read as headings.
 */
const FAQ_HEADING = /^(?:الأسئلة الشائعة|أسئلة شائعة|frequently asked questions|faq)$/i;

export function postFaq(md: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  let inFaq = false;
  let fenced = false;
  let cur: { q: string; a: string[] } | null = null;
  const flush = () => {
    if (cur && cur.q && out.length < 30) {
      const a = cur.a.join('\n').trim();
      if (a) out.push({ q: cur.q, a });
    }
    cur = null;
  };
  for (const line of md.slice(0, 60_000).split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
    const h = fenced ? null : /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) {
      if (cur) cur.a.push(line);
      continue;
    }
    const level = h[1]!.length;
    if (level <= 3) {
      flush();
      inFaq = FAQ_HEADING.test(plainText(h[2]!));
    } else if (level === 4 && inFaq) {
      flush();
      cur = { q: plainText(h[2]!, 300), a: [] };
    } else if (cur) {
      cur.a.push(line);
    }
  }
  flush();
  return out;
}

export interface BlogPostingInput {
  url: string;
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string | null;
  author: string | null;
  image: string | null;
}

export function blogPosting(ctx: RenderCtx, p: BlogPostingInput): Json {
  return {
    '@type': 'BlogPosting', headline: p.headline, description: p.description, url: p.url, mainEntityOfPage: p.url, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en',
    datePublished: p.datePublished, dateModified: p.dateModified ?? p.datePublished,
    author: p.author ? { '@type': 'Person', name: p.author } : { '@id': `${ctx.origin}/#org` }, publisher: { '@id': `${ctx.origin}/#org` },
    ...(p.image ? { image: p.image } : {}),
  };
}

/** Phase 7: a help article (its image: the first figure of its body, as an absolute URL). */
export interface ArticleInput {
  url: string;
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string | null;
  image: string | null;
}

export function article(ctx: RenderCtx, a: ArticleInput): Json {
  return {
    '@type': 'Article', headline: a.headline, description: a.description, url: a.url, mainEntityOfPage: a.url, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en',
    datePublished: a.datePublished, dateModified: a.dateModified ?? a.datePublished, author: { '@id': `${ctx.origin}/#org` }, publisher: { '@id': `${ctx.origin}/#org` },
    ...(a.image ? { image: a.image } : {}),
  };
}

/** Phase 7: a click-to-play video file (absolute URLs; the duration as ISO 8601, e.g. PT1M5S). */
export interface VideoObjectInput {
  name: string;
  description: string;
  thumbnailUrl: string;
  contentUrl: string;
  durationMs: number | null;
  /** the page's published time (the preview has none: left out) */
  uploadDate: string | null;
  lang: 'ar' | 'en';
}

/** ISO 8601 duration of a length in ms (`PT6S`, `PT1M5S`). */
export function isoDuration(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `PT${m ? `${m}M` : ''}${s || !m ? `${s}S` : ''}`;
}

export function videoObject(v: VideoObjectInput): Json {
  return {
    '@type': 'VideoObject', name: v.name, description: v.description, thumbnailUrl: v.thumbnailUrl, contentUrl: v.contentUrl, inLanguage: v.lang === 'ar' ? 'ar-EG' : 'en',
    ...(v.durationMs ? { duration: isoDuration(v.durationMs) } : {}), ...(v.uploadDate ? { uploadDate: v.uploadDate } : {}),
  };
}

export function breadcrumbList(items: readonly { name: string; url: string }[]): Json {
  return { '@type': 'BreadcrumbList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })) };
}

/* ------------------------------------------------------------------ SEO-A: listings and page types */

const inLang = (lang: Lang): string => (lang === 'ar' ? 'ar-EG' : 'en');

/** One entry of a listing (an absolute URL and its visible name). */
export interface ListEntry {
  name: string;
  url: string;
}

/** An ItemList of the entries a listing shows, in its order (null when it shows none). */
export function itemList(entries: readonly ListEntry[]): Json | null {
  if (!entries.length) return null;
  return {
    '@type': 'ItemList', numberOfItems: entries.length,
    itemListElement: entries.map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: e.name, url: e.url })),
  };
}

/**
 * A page that is what its type says — a listing (CollectionPage, its ItemList as `mainEntity`), «من نحن» (AboutPage),
 * «تواصل معنا» (ContactPage) — part of the site (`isPartOf` the WebSite of the home page's graph).
 */
export function webPage(ctx: Pick<RenderCtx, 'origin' | 'lang'>, type: 'CollectionPage' | 'AboutPage' | 'ContactPage' | 'WebPage', url: string, name: string, mainEntity: Json | null = null): Json {
  return {
    '@type': type, '@id': `${url}#page`, url, name, inLanguage: inLang(ctx.lang), isPartOf: { '@id': `${ctx.origin}/#website` },
    ...(mainEntity ? { mainEntity } : {}),
  };
}

/**
 * The feature pages a features hub links to, in its order: every link of its visible sections to `/features/<slug>`
 * with a label in `lang` (the overview cards' `link`), once each.
 */
export function featureItems(sections: readonly unknown[], lang: Lang, origin: string): ListEntry[] {
  const out: ListEntry[] = [];
  const seen = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 8 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    const href = typeof o['href'] === 'string' ? o['href'] : null;
    const label = o['label'] && typeof o['label'] === 'object' ? tl(o['label'] as { ar: string; en: string }, lang) : '';
    if (href && /^\/features\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(href) && label && !seen.has(href)) {
      seen.add(href);
      out.push({ name: label, url: origin + (lang === 'en' ? `/en${href}` : href) });
    }
    for (const x of Object.values(o)) walk(x, depth + 1);
  };
  for (const raw of sections) {
    const r = parseSection(raw);
    if (r.success && !r.data.hidden?.[lang]) walk(r.data.data, 0);
  }
  return out;
}
