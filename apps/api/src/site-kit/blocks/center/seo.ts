/**
 * SEO of the center sites (docs/SAAS-DESIGN.md §1.5, §6 «SEO per center»; S2): `<title>` «{page} | {center}», the
 * description (the page's, else the site's default), `rel=canonical` on the canonical origin (site_settings.canonical_
 * domain when set, else the `<slug>` subdomain: never the host a visitor happened to use), hreflang ar-EG / en /
 * x-default only when the center offers English and the page is complete in both, Open Graph / Twitter cards with the
 * 1200×630 JPEG variant (absolute: the media CDN's while the media live on Spaces), the allowlisted verification tags,
 * noindex. JSON-LD: `EducationalOrganization` (address,
 * phones, logo, sameAs — the center's own published contact), `Course` with `hasCourseInstance.courseSchedule`,
 * `Person` for public teachers (name, headline, subjects, the consented photo — never a phone), `WebSite`, FAQPage and
 * BreadcrumbList from the shared builders. Only whitelisted catalog fields ever reach them.
 */
import {
  HREFLANG, OG_IMAGE, VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, centerMissingRequired, parseCenterSection, seoTitle,
  type L, type Lang, type PublicCourse, type PublicTeacher,
} from '@ecms/shared';
import { mediaUrl } from '../../context.js';
import { attrs, html, join, type SafeHtml } from '../../html.js';
import { tl } from '../../i18n.js';
import { plainText } from '../../jsonld.js';
import { telHref } from './conversion.js';
import { SCHEMA_DAYS } from './i18n.js';
import type { CenterPageModel } from './model.js';
import type { CenterCtx } from './types.js';
import { lt, ogImage } from './ui.js';

type Json = Record<string, unknown>;

export interface CenterHeadSeo {
  /** the page's own title part ('' = the center's name alone) */
  title: string;
  description: string;
  /** public path of this page in this language */
  path: string;
  alternates: Partial<Record<Lang, string>>;
  ogType: 'website' | 'profile';
  ogImageMediaId: number | null;
  noindex: boolean;
}

/** true when a center page is offered in `lang` and complete there (every visible section passes, the title set). */
export function centerPageComplete(m: { langs: Lang[] }, page: CenterPageModel, lang: Lang): boolean {
  if (!m.langs.includes(lang) || !page.langs.includes(lang)) return false;
  if (lang === 'ar') return true; // the main language: always rendered (publish checked it)
  if (!page.title.en.trim() && page.kind === 'custom') return false;
  return page.sections.every((raw) => {
    const r = parseCenterSection(raw);
    return !r.success || r.data.hidden?.en || centerMissingRequired(r.data, 'en').length === 0;
  });
}

export function centerHeadSeo(ctx: CenterCtx, s: CenterHeadSeo): SafeHtml {
  const { lang, origin, m } = ctx;
  const title = seoTitle(s.title, ctx.name);
  const description = (s.description || lt(ctx, m.settings.seoDefaults.description)).slice(0, 320);
  const canonical = origin + s.path;
  const alt = s.alternates.ar && s.alternates.en
    ? join([
      html`<link rel="alternate" hreflang="${HREFLANG.ar}" href="${origin + s.alternates.ar}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.en}" href="${origin + s.alternates.en}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.default}" href="${origin + s.alternates.ar}">`,
    ])
    : '';
  const og = ogImage(ctx, s.ogImageMediaId) ?? ogImage(ctx, m.settings.seoDefaults.ogImageMediaId);
  const tags = join([
    html`<meta property="og:type" content="${s.ogType}">`,
    html`<meta property="og:site_name" content="${ctx.name}">`,
    html`<meta property="og:title" content="${title}">`,
    description ? html`<meta property="og:description" content="${description}">` : '',
    html`<meta property="og:url" content="${canonical}">`,
    html`<meta property="og:locale" content="${lang === 'ar' ? 'ar_EG' : 'en_US'}">`,
    og ? html`<meta property="og:image" content="${mediaUrl(ctx, og.path)}"><meta property="og:image:type" content="${OG_IMAGE.mime}"><meta property="og:image:width" content="${og.width}"><meta property="og:image:height" content="${og.height}">` : '',
    html`<meta name="twitter:card" content="${og ? 'summary_large_image' : 'summary'}">`,
    html`<meta name="twitter:title" content="${title}">`,
    description ? html`<meta name="twitter:description" content="${description}">` : '',
    og ? html`<meta name="twitter:image" content="${mediaUrl(ctx, og.path)}">` : '',
  ]);
  const verification = m.settings.seoDefaults.verification
    .filter((v) => (VERIFICATION_META_NAMES as readonly string[]).includes(v.name) && VERIFICATION_VALUE_RE.test(v.value))
    .map((v) => html`<meta${attrs({ name: v.name, content: v.value })}>`);
  const robots = s.noindex || ctx.preview ? html`<meta name="robots" content="noindex">` : '';
  return html`<title>${title}</title>${description ? html`<meta name="description" content="${description}">` : ''}${robots}<link rel="canonical" href="${canonical}">${alt}${tags}${verification}`;
}

/* ------------------------------------------------------------------ JSON-LD */

/** An uploaded file's absolute URL (the logo, a teacher's photo): the media CDN's while the media live on Spaces. */
const abs = (ctx: CenterCtx, path: string): string => mediaUrl(ctx, path);
const orgId = (ctx: CenterCtx): string => `${ctx.origin}/#org`;
/** The center as a reference with its name (a course / teacher page does not carry the full organization node). */
const orgRef = (ctx: CenterCtx): Json => ({ '@type': 'EducationalOrganization', '@id': orgId(ctx), name: ctx.name, url: `${ctx.origin}/` });

/** The center: name, url, logo, the published address / phones / e-mail, sameAs (its social profiles), geo. */
export function educationalOrganization(ctx: CenterCtx): Json {
  const { m } = ctx;
  const c = m.settings.contact;
  const address = lt(ctx, c.address);
  const sameAs = Object.values(m.settings.social).filter((u): u is string => !!u);
  const description = lt(ctx, m.settings.seoDefaults.description);
  return {
    '@type': 'EducationalOrganization', '@id': orgId(ctx), name: ctx.name, url: `${ctx.origin}/`,
    ...(m.logoUrl ? { logo: abs(ctx, m.logoUrl) } : {}),
    ...(description ? { description } : {}),
    ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address, addressCountry: 'EG' } } : {}),
    ...(c.phones[0] ? { telephone: telHref(c.phones[0])?.slice(4) ?? c.phones[0] } : {}),
    ...(c.email ? { email: c.email } : {}),
    ...(c.map ? { geo: { '@type': 'GeoCoordinates', latitude: c.map.lat, longitude: c.map.lng } } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

export function centerWebsite(ctx: CenterCtx): Json {
  return { '@type': 'WebSite', '@id': `${ctx.origin}/#website`, name: ctx.name, url: `${ctx.origin}/`, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en', publisher: { '@id': orgId(ctx) } };
}

/** A published course: provider, the weekly schedule as a CourseInstance, the fee only when the page shows it. */
export function courseJsonLd(ctx: CenterCtx, c: PublicCourse, title: string, url: string): Json {
  const description = plainText(lt(ctx, c.description) || title, 600);
  const byDay = [...new Set(c.schedule.map((s) => s.day))].map((d) => SCHEMA_DAYS[d]!);
  const first = c.schedule[0];
  const instance: Json = {
    '@type': 'CourseInstance', courseMode: 'onsite', location: orgRef(ctx),
    ...(lt(ctx, c.teacher.displayName) ? { instructor: { '@type': 'Person', name: lt(ctx, c.teacher.displayName) } } : {}),
    ...(first ? {
      courseSchedule: {
        '@type': 'Schedule', repeatFrequency: 'P1W', byDay, startTime: first.start, endTime: first.end, scheduleTimezone: 'Africa/Cairo',
        ...(c.startDate ? { startDate: c.startDate } : {}),
      },
    } : {}),
  };
  return {
    '@type': 'Course', name: title, description, url, inLanguage: ctx.lang === 'ar' ? 'ar' : 'en', provider: orgRef(ctx),
    ...(lt(ctx, c.subject.name) ? { about: lt(ctx, c.subject.name) } : {}),
    ...(lt(ctx, c.grade.name) ? { educationalLevel: lt(ctx, c.grade.name) } : {}),
    hasCourseInstance: instance,
    ...(c.fee ? { offers: { '@type': 'Offer', price: c.fee.amount.toFixed(2), priceCurrency: 'EGP', category: c.fee.type } } : {}),
  };
}

/** A public teacher: name, headline, subjects, the consented photo. Never a phone, a share or a note. */
export function personJsonLd(ctx: CenterCtx, t: PublicTeacher, url: string, imagePath: string | null): Json {
  const headline = lt(ctx, t.headline);
  const bio = plainText(lt(ctx, t.bio), 600);
  const subjects = t.subjects.map((x) => lt(ctx, x)).filter(Boolean);
  return {
    '@type': 'Person', name: lt(ctx, t.displayName), url, worksFor: orgRef(ctx),
    ...(headline ? { jobTitle: headline } : {}),
    ...(bio ? { description: bio } : {}),
    ...(subjects.length ? { knowsAbout: subjects } : {}),
    ...(imagePath ? { image: abs(ctx, imagePath) } : {}),
  };
}

/** A text in this language, else in Arabic (the center's name, a fixed page's default title). */
export const tlOr = (v: L, lang: Lang): string => tl(v, lang) || tl(v, 'ar');
