/**
 * Structured data of the platform site (docs/SAAS-DESIGN.md §1.5): Organization, WebSite, SoftwareApplication with one
 * `Offer` per live EGP price (VAT included), FAQPage, BlogPosting and BreadcrumbList; Phase 7 (docs/PHASE7-PLAN.md
 * §C.3): BreadcrumbList on feature pages, Article on help articles, VideoObject for click-to-play videos. Emitted as JSON data blocks
 * (`<script type="application/ld+json">`, not executed: CSP-clean) with `<`, `>`, `&` and the line separators escaped,
 * so no text can close the element.
 */
import { isSafeHref, type SaasPeriod, type SocialGlobal } from '@ecms/shared';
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
    '@type': 'SoftwareApplication', name: ctx.product, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url,
    inLanguage: ['ar', 'en'], publisher: { '@id': `${ctx.origin}/#org` }, ...(offers.length ? { offers } : {}),
  };
}

export function faqJsonLd(items: readonly { q: string; a: string }[]): Json {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: plainText(it.a) } })),
  };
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
