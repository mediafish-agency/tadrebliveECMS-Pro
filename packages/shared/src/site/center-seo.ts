/**
 * SEO of the center websites (SEO-B, plan «professional SEO» 2026-10-29): the shared rules the builder (W5), the API
 * (cms/center/**) and the renderer (site-kit/blocks/center/**, site-kit/learn/**) apply alike —
 *  - ONE description limit (160 characters) in the builder, the API and the rendered `<meta name="description">`;
 *  - per-item SEO of a course (`group_public`) and a teacher (`teacher_profiles`): title, description, noindex;
 *  - the structured opening hours («مواعيد العمل» rows: days + from / to) beside the free-text hours;
 *  - coordinates only when real: parsed from a Google Maps link, never 0,0;
 *  - English detail pages only for an item with English text;
 *  - slug-change redirects (`site_redirects`, published in the snapshot);
 *  - the logo's icon sizes (favicon, apple-touch-icon) and the starter site's description;
 *  - the builder's check card «جاهزية محركات البحث».
 */
import type { L, Lang } from '../i18n.js';

export const CENTER_SEO_LIMITS = {
  /** a course's / teacher's SEO title (the page's own part, before « | <center>») */
  titleMax: 60,
  /** every description of a center site: the SEO defaults, a page, a course, a teacher — UI, API and renderer */
  descriptionMax: 160,
  /** slug-change redirects a snapshot carries (the newest first; older ones stay in the table, unpublished) */
  redirectsMax: 300,
  /** rows of the structured opening hours */
  openingHoursRows: 7,
  /** the city / district of the address (`contact.city`) */
  cityMax: 80,
} as const;

/** The logo's resized icons (PNG squares made in the browser, checked and stored by the API): favicon 128 / 256, apple-touch-icon 180. */
export const CENTER_LOGO_ICON_SIZES = [128, 180, 256] as const;
export type CenterLogoIconSize = (typeof CENTER_LOGO_ICON_SIZES)[number];
/** The stored public paths of the three icons (CenterSitePayload.center.logoIcons). */
export type CenterLogoIcons = { [K in CenterLogoIconSize as `${K}`]: string };
/** The multipart field of one icon of PUT API.website.logoIcons (`i128`, `i180`, `i256`). */
export const centerLogoIconField = (size: CenterLogoIconSize): string => `i${size}`;

/** The small WebP variant of a media item for avatars and thumbnails shown at ≤ 160 px (MEDIA_LIMITS.variantWidths' first). */
export const CENTER_THUMB_WIDTH = 320;

/** `group_public` / `teacher_profiles` SEO: the detail page's own title part, description and «noindex». */
export interface CenterItemSeo {
  title: L;
  description: L;
  noindex: boolean;
}

export const emptyItemSeo = (): CenterItemSeo => ({ title: { ar: '', en: '' }, description: { ar: '', en: '' }, noindex: false });

/** Whether an item's SEO says anything (the snapshot carries `seo` only then: older payloads stay byte for byte). */
export const hasItemSeo = (s: CenterItemSeo | null | undefined): s is CenterItemSeo =>
  !!s && (s.noindex || !!(s.title.ar.trim() || s.title.en.trim() || s.description.ar.trim() || s.description.en.trim()));

/** One row of the structured opening hours: days (0–6, JS getDay) open from `opens` to `closes` ('HH:mm'). */
export interface CenterOpeningHours {
  days: number[];
  opens: string;
  closes: string;
}

/** A slug-change redirect of a center site: Arabic-site paths (`/courses/old` → `/courses/new`); `/en` follows by itself. */
export interface CenterSiteRedirect {
  from: string;
  to: string;
}

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** The valid rows of a stored `contact.openingHours` (days unique and sorted in the Egyptian week, opens < closes). */
export function openingHoursOf(raw: unknown): CenterOpeningHours[] {
  if (!Array.isArray(raw)) return [];
  const order = [6, 0, 1, 2, 3, 4, 5];
  const out: CenterOpeningHours[] = [];
  for (const r of raw.slice(0, CENTER_SEO_LIMITS.openingHoursRows)) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const days = [...new Set((Array.isArray(o['days']) ? o['days'] : []).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const opens = typeof o['opens'] === 'string' ? o['opens'] : '';
    const closes = typeof o['closes'] === 'string' ? o['closes'] : '';
    if (days.length && HHMM_RE.test(opens) && HHMM_RE.test(closes) && opens < closes) out.push({ days, opens, closes });
  }
  return out;
}

/** Coordinates that are real: finite, in range, and never the 0,0 a map link without coordinates used to store. */
export function realCoords(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/**
 * The coordinates a Google Maps link carries (`@30.04,31.23`, `!3d30.04!4d31.23`, `?q=30.04,31.23`, `ll=` / `query=` /
 * `center=` / `destination=`), or null — a short link (`maps.app.goo.gl/…`) or a place name carries none.
 */
export function mapCoords(url: string | null | undefined): { lat: number; lng: number } | null {
  const u = (url ?? '').trim();
  if (!u) return null;
  const m = /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(u)
    ?? /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(u)
    ?? /[?&](?:q|ll|query|center|destination|daddr)=(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i.exec(u);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return realCoords(lat, lng) ? { lat, lng } : null;
}

/** Text a page can show as English: something written, and not one Arabic letter (a fallback copied from the Arabic is not English). */
export const isEnglishText = (s: string | null | undefined): boolean => !!s && s.trim() !== '' && !/\p{Script=Arabic}/u.test(s);

/**
 * A description cut to `max` characters the way the site writes it: at the last space before the limit, with «…»;
 * a text within the limit unchanged (trimmed, one line).
 */
export function clipDescription(text: string | null | undefined, max: number = CENTER_SEO_LIMITS.descriptionMax): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...t];
  if (chars.length <= max) return t;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s،,.;:–—-]+$/u, '')}…`;
}

/** Arabic / English list joining: «أ وب وج», «A, B and C». */
function joinList(items: readonly string[], lang: Lang): string {
  if (items.length <= 1) return items[0] ?? '';
  if (lang === 'ar') return items.join(' و');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The starter site's SEO description (POST API.website.starter): unique to the center — its name, governorate and up
 * to three subjects — within the 160 characters. The builder's check card asks the center to rewrite it while it is
 * still this text (`starterDescription` check).
 */
export function starterDescription(name: L, governorate: L | null, subjects: readonly L[]): L {
  const out = (lang: Lang): string => {
    const n = (name[lang] || name.ar).trim();
    const gov = (governorate?.[lang] || '').trim();
    const subs = subjects.map((s) => (s[lang] || '').trim()).filter((s) => s && (lang === 'ar' || isEnglishText(s)));
    const picked = subs.slice(0, 3);
    const more = subs.length > 3;
    if (lang === 'ar') {
      const where = gov ? ` في ${gov}` : '';
      const what = picked.length ? `مجموعات دراسية في ${joinList(picked, 'ar')}${more ? ' وغيرها' : ''}` : 'مجموعات دراسية لمختلف الصفوف';
      return clipDescription(`${n}${where}: ${what} مع متابعة مستمرة للطلاب وأولياء الأمور.`);
    }
    const where = gov ? ` in ${gov}` : '';
    const what = picked.length ? `study groups in ${joinList(picked, 'en')}${more ? ' and more' : ''}` : 'study groups for many grades';
    return clipDescription(`${n}${where}: ${what} with regular follow-up for students and parents.`);
  };
  return { ar: out('ar'), en: out('en') };
}

/* ------------------------------------------------------------------ «جاهزية محركات البحث» (GET API.website.seo) */

/**
 * The checks of the builder's card, in its order. Each links to where it is fixed (the builder's routes):
 *   description         the site's SEO description (settings «محركات البحث والتذييل»)
 *   starterDescription  the description is still the starter site's text: rewrite it in the center's own words
 *   shareImage          the default share image (settings)
 *   logo                the center's logo (center settings) — the favicon, the header and the share card without an image
 *   address             the address and the governorate (settings «بيانات التواصل», center settings)
 *   map                 a Google Maps link (settings)
 *   hours               the structured opening hours (settings)
 *   phone               a phone number (settings)
 *   pageDescriptions    published pages without a description of their own (the pages list: `pages`)
 *   imageAlt            images used on the site without an alternative text (the media library: `count`)
 *   english             with English on: courses / teachers / pages without English text (their English pages are not shown)
 *   domain              a custom domain as the site's main address (domain settings) — advice, never a failure
 *   published           the site is published (`/` is the website)
 */
export const CENTER_SEO_CHECKS = [
  'published', 'description', 'starterDescription', 'shareImage', 'logo', 'address', 'map', 'hours', 'phone', 'pageDescriptions', 'imageAlt', 'english', 'domain',
] as const;
export type CenterSeoCheckKey = (typeof CENTER_SEO_CHECKS)[number];

export interface CenterSeoCheck {
  key: CenterSeoCheckKey;
  /** true = done; `advice` items (domain) never count against the score */
  ok: boolean;
  /** `advice`: optional (a custom domain) */
  advice?: boolean;
  /** how many items need the fix (pages, images, courses + teachers) */
  count?: number;
  /** pageDescriptions: the pages' titles (Arabic), at most 5 */
  names?: string[];
  /** pageDescriptions: the first page's id (its editor) */
  pageId?: number;
}

/** GET API.website.seo */
export interface CenterSeoReadiness {
  checks: CenterSeoCheck[];
  /** done / counted checks (advice excluded), 0–100 */
  score: number;
}
