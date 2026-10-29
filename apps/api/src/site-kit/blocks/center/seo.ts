/**
 * SEO of the center sites (docs/SAAS-DESIGN.md §1.5, §6 «SEO per center»; S2): `<title>` «{page} | {center}», the
 * description (the page's, else the site's default; SEO-B: one limit, 160 characters, clipDescription), `rel=canonical`
 * on the canonical origin (site_settings.canonical_domain when set, else the `<slug>` subdomain: never the host a visitor
 * happened to use — SEO-B: ecms-site 301s the other hosts there), hreflang ar-EG / en / x-default only when the center
 * offers English and the page is complete in both (and `og:locale:alternate` then), Open Graph / Twitter cards with the
 * 1200×630 JPEG variant (absolute: the media CDN's while the media live on Spaces) — SEO-B: else a view's own image (a
 * `/learn` course's cover), else the site's default, else the center's logo as a `summary` card —, the allowlisted
 * verification tags, noindex. JSON-LD: the center as `["EducationalOrganization","LocalBusiness"]` (address with the
 * city and the governorate, phones, logo, image, sameAs, hasMap, areaServed, geo only with real coordinates, the
 * structured opening hours), `Course` with one `Schedule` per time slot, `Person` for public teachers (name, headline,
 * subjects, the consented photo — never a phone), `WebSite`, `ItemList` of the courses / teachers pages, FAQPage and
 * BreadcrumbList from the shared builders. Only whitelisted catalog fields ever reach them.
 */
import {
  HREFLANG, OG_IMAGE, VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, centerMissingRequired, clipDescription, parseCenterSection, realCoords, seoTitle,
  type L, type Lang, type PublicCourse, type PublicTeacher,
} from '@ecms/shared';
import { mediaUrl } from '../../context.js';
import { attrs, html, join, type SafeHtml } from '../../html.js';
import { tl } from '../../i18n.js';
import { plainText } from '../../jsonld.js';
import { slotGroups } from './catalog.js';
import { telHref } from './conversion.js';
import { SCHEMA_DAYS } from './i18n.js';
import type { CenterModel, CenterPageModel } from './model.js';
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
  /** SEO-B: an image of the view's own that is no site_media item (a `/learn` course's cover): its stored path and size */
  ogImage?: { path: string; width: number; height: number | null; mime: string } | null;
}

/** The OG / Twitter image of a page and how it is shown (`large`: a 1200-wide picture; else the logo's small card). */
interface ShareImage { path: string; width: number | null; height: number | null; mime: string | null; large: boolean }

const MIME_OF: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/** SEO-B: the logo as the share image of last resort — its 256 px icon when stored, else the uploaded logo itself. */
export function logoShareImage(m: Pick<CenterModel, 'logoUrl' | 'logoIcons'>): ShareImage | null {
  if (m.logoIcons) return { path: m.logoIcons['256'], width: 256, height: 256, mime: 'image/png', large: false };
  if (!m.logoUrl) return null;
  return { path: m.logoUrl, width: null, height: null, mime: MIME_OF[m.logoUrl.split('.').pop()?.toLowerCase() ?? ''] ?? null, large: false };
}

/** The page's share image: its own, else the view's (a course cover), else the site's default, else the logo. */
function shareImage(ctx: CenterCtx, s: CenterHeadSeo): ShareImage | null {
  const og = ogImage(ctx, s.ogImageMediaId) ?? (s.ogImage ? null : ogImage(ctx, ctx.m.settings.seoDefaults.ogImageMediaId));
  if (og) return { path: og.path, width: og.width, height: og.height, mime: OG_IMAGE.mime, large: true };
  if (s.ogImage) return { path: s.ogImage.path, width: s.ogImage.width, height: s.ogImage.height, mime: s.ogImage.mime, large: true };
  return logoShareImage(ctx.m);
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
  const description = clipDescription(s.description || lt(ctx, m.settings.seoDefaults.description));
  const canonical = origin + s.path;
  const alt = s.alternates.ar && s.alternates.en
    ? join([
      html`<link rel="alternate" hreflang="${HREFLANG.ar}" href="${origin + s.alternates.ar}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.en}" href="${origin + s.alternates.en}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.default}" href="${origin + s.alternates.ar}">`,
    ])
    : '';
  const og = shareImage(ctx, s);
  const locale = (l: Lang) => (l === 'ar' ? 'ar_EG' : 'en_US');
  const tags = join([
    html`<meta property="og:type" content="${s.ogType}">`,
    html`<meta property="og:site_name" content="${ctx.name}">`,
    html`<meta property="og:title" content="${title}">`,
    description ? html`<meta property="og:description" content="${description}">` : '',
    html`<meta property="og:url" content="${canonical}">`,
    html`<meta property="og:locale" content="${locale(lang)}">`,
    alt ? html`<meta property="og:locale:alternate" content="${locale(lang === 'ar' ? 'en' : 'ar')}">` : '',
    og ? html`<meta property="og:image" content="${mediaUrl(ctx, og.path)}">${og.mime ? html`<meta property="og:image:type" content="${og.mime}">` : ''}${
      og.width ? html`<meta property="og:image:width" content="${og.width}">` : ''}${og.height ? html`<meta property="og:image:height" content="${og.height}">` : ''}` : '',
    html`<meta name="twitter:card" content="${og?.large ? 'summary_large_image' : 'summary'}">`,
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
/** SEO-B: a center is a school AND a local business (Google's local results: address, hours, map). */
export const CENTER_ORG_TYPES = ['EducationalOrganization', 'LocalBusiness'] as const;
/** The center as a reference with its name (a course / teacher page does not carry the full organization node). */
const orgRef = (ctx: CenterCtx): Json => ({ '@type': [...CENTER_ORG_TYPES], '@id': orgId(ctx), name: ctx.name, url: `${ctx.origin}/` });

/** A text in this language, else in Arabic (JSON-LD always names a place). */
const ltOr = (ctx: CenterCtx, v: L | null | undefined): string => (v ? lt(ctx, v) || tl(v, 'ar') : '');

/** The real coordinates of the center's map (never 0,0), or null. */
export function mapPoint(ctx: Pick<CenterCtx, 'm'>): { lat: number; lng: number } | null {
  const map = ctx.m.settings.contact.map;
  return map && realCoords(map.lat, map.lng) ? { lat: map.lat!, lng: map.lng! } : null;
}

/** The structured opening hours as schema.org OpeningHoursSpecification rows. */
export function openingHoursJsonLd(ctx: Pick<CenterCtx, 'm'>): Json[] {
  return (ctx.m.settings.contact.openingHours ?? []).map((r) => ({
    '@type': 'OpeningHoursSpecification', dayOfWeek: r.days.map((d) => SCHEMA_DAYS[d]!), opens: r.opens, closes: r.closes,
  }));
}

/**
 * The center: name, url, logo and image, the published address (street, city «المدينة أو الحي», governorate) / phones /
 * e-mail, sameAs (its social profiles), hasMap, areaServed, geo (real coordinates only), the opening hours.
 */
export function educationalOrganization(ctx: CenterCtx): Json {
  const { m } = ctx;
  const c = m.settings.contact;
  const street = lt(ctx, c.address);
  const region = ltOr(ctx, m.governorate);
  const locality = ltOr(ctx, c.city) || region;
  const sameAs = Object.values(m.settings.social).filter((u): u is string => !!u);
  const description = clipDescription(lt(ctx, m.settings.seoDefaults.description));
  const point = mapPoint(ctx);
  const hasMap = c.map?.url ?? (point ? `https://www.google.com/maps?q=${point.lat.toFixed(6)},${point.lng.toFixed(6)}` : null);
  const og = ogImage(ctx, m.settings.seoDefaults.ogImageMediaId);
  const logo = m.logoIcons?.['256'] ?? m.logoUrl;
  const image = og?.path ?? logo;
  const hours = openingHoursJsonLd(ctx);
  const area = ltOr(ctx, c.city) ? { '@type': 'City', name: ltOr(ctx, c.city) } : region ? { '@type': 'AdministrativeArea', name: region } : null;
  return {
    '@type': [...CENTER_ORG_TYPES], '@id': orgId(ctx), name: ctx.name, url: `${ctx.origin}/`,
    ...(logo ? { logo: abs(ctx, logo) } : {}),
    ...(image ? { image: abs(ctx, image) } : {}),
    ...(description ? { description } : {}),
    ...(street || locality || region ? {
      address: {
        '@type': 'PostalAddress', ...(street ? { streetAddress: street } : {}), ...(locality ? { addressLocality: locality } : {}),
        ...(region ? { addressRegion: region } : {}), addressCountry: 'EG',
      },
    } : {}),
    ...(c.phones[0] ? { telephone: telHref(c.phones[0])?.slice(4) ?? c.phones[0] } : {}),
    ...(c.email ? { email: c.email } : {}),
    ...(point ? { geo: { '@type': 'GeoCoordinates', latitude: point.lat, longitude: point.lng } } : {}),
    ...(hasMap ? { hasMap } : {}),
    ...(area ? { areaServed: area } : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

/** SEO-B: the list of a `/courses` or `/teachers` page — the detail pages a search engine may index, in this language. */
export function itemListJsonLd(ctx: CenterCtx, items: readonly { name: string; url: string }[]): Json | null {
  if (!items.length) return null;
  return { '@type': 'ItemList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, url: it.url })) };
}

export function centerWebsite(ctx: CenterCtx): Json {
  return { '@type': 'WebSite', '@id': `${ctx.origin}/#website`, name: ctx.name, url: `${ctx.origin}/`, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en', publisher: { '@id': orgId(ctx) } };
}

/** A published course: provider, the weekly schedule as a CourseInstance, the fee only when the page shows it. */
export function courseJsonLd(ctx: CenterCtx, c: PublicCourse, title: string, url: string): Json {
  const description = plainText(lt(ctx, c.description) || title, 600);
  // SEO-B: one Schedule per time slot (the days that share it): each with its own times, never the first slot's
  const schedules: Json[] = slotGroups(c.schedule).map((g) => ({
    '@type': 'Schedule', repeatFrequency: 'P1W', byDay: g.days.map((d) => SCHEMA_DAYS[d]!), startTime: g.start, endTime: g.end, scheduleTimezone: 'Africa/Cairo',
    ...(c.startDate ? { startDate: c.startDate } : {}),
  }));
  const instance: Json = {
    '@type': 'CourseInstance', courseMode: 'onsite', location: orgRef(ctx),
    ...(lt(ctx, c.teacher.displayName) ? { instructor: { '@type': 'Person', name: lt(ctx, c.teacher.displayName) } } : {}),
    ...(schedules.length ? { courseSchedule: schedules.length === 1 ? schedules[0] : schedules } : {}),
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
