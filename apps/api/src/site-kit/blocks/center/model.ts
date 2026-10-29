/**
 * The render model of a center site (S2): the published snapshot (`CenterSitePayload` v1, written by A5) re-read
 * DEFENSIVELY into fresh objects that hold only the whitelisted fields the pages show (@ecms/shared site/center-dto.ts
 * PublicCourse / PublicTeacher / CenterSiteContact …). Whatever else a payload carries — a stray `room`, `phone` on a
 * teacher, `notes`, counts — is never copied, so it can never reach the HTML; texts are coerced to strings, ids to
 * integers, slugs to CENTER_SLUG_RE, images to the center's own uploaded files. A malformed part is dropped or
 * defaulted, never thrown on: a bad snapshot shows less, it never breaks a page. Built once per payload object
 * (WeakMap) — ecms-site keeps the payload in its LRU, the preview builds one per render.
 */
import {
  CENTER_LOGO_ICON_SIZES, CENTER_PAGE_KINDS, CENTER_SEO_LIMITS, DEFAULT_CENTER_SITE_SETTINGS, GOVERNORATES, SEAT_BUCKETS, emptySeo, hasItemSeo, isAllowedImageSrc,
  isCenterSlug, isSafeHref, mapCoords, openingHoursOf, realCoords, siteSeoSchema,
  type CenterItemSeo, type CenterLogoIcons, type CenterPageKind, type CenterSiteContact, type CenterSiteFooter, type CenterSiteHeader, type CenterSiteMediaView, type CenterSitePageView,
  type CenterSiteSeoDefaults, type CenterSiteSocial, type CenterThemeTokens, type CmsPageNav, type L, type Lang, type PublicCourse,
  type PublicCourseFee, type PublicScheduleSlot, type PublicTeacher, type SeatBucket, type SiteLink, type SiteSeo, type SiteThemeKey,
} from '@ecms/shared';
import { centerTheme, type CenterThemeRender } from '../../themes/center.js';

/** A published page as the renderer reads it: sections stay raw (each one is re-validated when composed). */
export interface CenterPageModel {
  id: number;
  kind: CenterPageKind;
  slug: string;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
  sections: readonly unknown[];
  seo: SiteSeo;
  publishedAt: string | null;
}

export interface CenterSettingsModel {
  header: CenterSiteHeader;
  footer: CenterSiteFooter;
  contact: CenterSiteContact;
  social: CenterSiteSocial;
  seoDefaults: CenterSiteSeoDefaults;
  notFoundText: L;
  unavailableText: L;
  showFees: boolean;
  showSeats: boolean;
  poweredBy: boolean;
}

export interface CenterModel {
  tenantId: number;
  slug: string;
  version: number;
  publishedAt: string | null;
  dataRefreshedAt: string | null;
  name: L;
  logoUrl: string | null;
  /** SEO-B: the logo's square PNG icons (favicon, apple-touch-icon, the header's logo), all three of THIS center's files, or null */
  logoIcons: CenterLogoIcons | null;
  /** SEO-B: the center's governorate (its name in both languages: JSON-LD addressRegion / areaServed), or null */
  governorate: L | null;
  canonicalDomain: string | null;
  /** 'ar' always first; 'en' only when the center turned English on */
  langs: Lang[];
  theme: CenterThemeRender;
  themeKey: SiteThemeKey;
  settings: CenterSettingsModel;
  /**
   * Phase 4: the portal was open when the snapshot was built (CenterSitePayload.portalOpen; absent = closed). The
   * header's «بوابة أولياء الأمور» link needs it AND `settings.header.portalLogin`.
   */
  portalOpen: boolean;
  /**
   * Phase 9 (p9-int): the courses the snapshot's public learn catalog lists (CenterSitePayload.learn; [] = none — a center
   * without «التعلّم» open or without a public course): the header's «التعلّم الإلكتروني» link needs one, and the
   * inquiry form names the one of `?learn=<slug>` (its title from here, never from the query).
   */
  learnCourses: { slug: string; title: L }[];
  pages: CenterPageModel[];
  courses: PublicCourse[];
  teachers: PublicTeacher[];
  grades: { id: number; name: L; sequence: number }[];
  subjects: { id: number; name: L }[];
  media: ReadonlyMap<number, CenterSiteMediaView>;
  /** SEO-B: slug-change redirects (Arabic-site path → Arabic-site path; the writer collapses chains) */
  redirects: ReadonlyMap<string, string>;
}

/* ------------------------------------------------------------------ coercion helpers */

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 5000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
const posInt = (v: unknown): number | null => {
  const n = int(v);
  return n !== null && n > 0 ? n : null;
};
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
/** A bilingual text: both languages as strings ('' when missing). */
export const lText = (v: unknown, max = 5000): L => {
  const r = rec(v);
  return { ar: str(r['ar'], max), en: str(r['en'], max) };
};
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isoTs = (v: unknown): string | null => (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : null);

function link(v: unknown): SiteLink | null {
  const r = rec(v);
  const href = str(r['href'], 500);
  return href && isSafeHref(href) ? { label: lText(r['label'], 60), href } : null;
}

/** An https URL for a social profile (isSafeHref + https only), else null. */
function httpsUrl(v: unknown): string | null {
  const s = str(v, 500);
  return s.startsWith('https://') && isSafeHref(s) ? s : null;
}

/* ------------------------------------------------------------------ the model */

const cache = new WeakMap<object, CenterModel>();

/** The render model of a snapshot (memoized per payload object). Never throws for a well-formed object. */
export function centerModel(payload: unknown): CenterModel {
  if (payload && typeof payload === 'object') {
    const hit = cache.get(payload);
    if (hit) return hit;
    const m = build(rec(payload));
    cache.set(payload, m);
    return m;
  }
  return build({});
}

function build(p: Rec): CenterModel {
  const tenantId = posInt(p['tenantId']) ?? 0;
  const langs: Lang[] = arr(p['langs']).includes('en') ? ['ar', 'en'] : ['ar'];
  const themeRec = rec(p['theme']);
  const theme = centerTheme(themeRec['key'], themeRec['tokens']);
  const center = rec(p['center']);
  const logo = str(center['logoUrl'], 400);
  const media = new Map<number, CenterSiteMediaView>();
  for (const raw of arr(p['media'])) {
    const m = mediaOf(raw, tenantId);
    if (m) media.set(m.id, m);
  }
  const canonical = str(p['canonicalDomain'], 253).toLowerCase();
  const gov = GOVERNORATES.find((g) => g.value === str(center['governorate'], 40));
  return {
    tenantId,
    slug: str(p['slug'], 63),
    version: int(p['version']) ?? 0,
    publishedAt: isoTs(p['publishedAt']),
    dataRefreshedAt: isoTs(p['dataRefreshedAt']),
    name: lText(center['name'], 200),
    logoUrl: logo && isAllowedImageSrc(logo) ? logo : null,
    logoIcons: logo && isAllowedImageSrc(logo) ? logoIconsOf(center['logoIcons'], tenantId) : null,
    governorate: gov ? { ar: gov.label.ar, en: gov.label.en } : null,
    canonicalDomain: /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(canonical) ? canonical : null,
    langs,
    theme,
    themeKey: theme.key,
    settings: settingsOf(rec(p['settings'])),
    portalOpen: p['portalOpen'] === true,
    learnCourses: arr(rec(p['learn'])['courses']).flatMap((v) => {
      const c = rec(v);
      const slug = str(c['slug'], 60);
      return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? [{ slug, title: lText(c['title'], 200) }] : [];
    }),
    pages: arr(p['pages']).map(centerPageModel).filter((x): x is CenterPageModel => !!x),
    ...catalogOf(rec(p['catalog'])),
    media,
    redirects: redirectsOf(p['redirects']),
  };
}

/** The three icons, each a PNG of THIS center's directory; anything less → null (the raw logo, as before). */
function logoIconsOf(v: unknown, tenantId: number): CenterLogoIcons | null {
  const r = rec(v);
  const out: Record<string, string> = {};
  for (const size of CENTER_LOGO_ICON_SIZES) {
    const path = str(r[String(size)], 400);
    if (!isAllowedImageSrc(path) || !path.startsWith(`/files/t${tenantId}/`) || !path.endsWith(`-${size}.png`)) return null;
    out[String(size)] = path;
  }
  return out as CenterLogoIcons;
}

const REDIRECT_PATH_RE = /^\/(p|courses|teachers)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The snapshot's redirects: well-formed, same kind on both sides, never to itself; the first of a duplicate wins. */
function redirectsOf(v: unknown): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const x of arr(v).slice(0, CENTER_SEO_LIMITS.redirectsMax)) {
    const r = rec(x);
    const from = str(r['from'], 80);
    const to = str(r['to'], 80);
    const a = REDIRECT_PATH_RE.exec(from);
    const b = REDIRECT_PATH_RE.exec(to);
    if (a && b && a[1] === b[1] && from !== to && !out.has(from)) out.set(from, to);
  }
  return out;
}

/** An item's SEO from the snapshot (texts capped, the description at the one limit), or undefined when it says nothing. */
function itemSeoOf(v: unknown): CenterItemSeo | undefined {
  const r = rec(v);
  const seo: CenterItemSeo = { title: lText(r['title'], 200), description: lText(r['description'], 400), noindex: r['noindex'] === true };
  return hasItemSeo(seo) ? seo : undefined;
}

/** An uploaded image of THIS center (`/files/t<tenantId>/…` only), with the fields the renderer reads. */
function mediaOf(v: unknown, tenantId: number): CenterSiteMediaView | null {
  const r = rec(v);
  const id = posInt(r['id']);
  const width = posInt(r['width']);
  const height = posInt(r['height']);
  if (!id || !width || !height) return null;
  const own = (path: string) => isAllowedImageSrc(path) && path.startsWith(`/files/t${tenantId}/`);
  const variants = arr(r['variants']).flatMap((x) => {
    const vr = rec(x);
    const w = posInt(vr['w']);
    const path = str(vr['path'], 400);
    return w && own(path) ? [{ w, path, sha256: str(vr['sha256'], 64), bytes: int(vr['bytes']) ?? 0, ...(posInt(vr['h']) ? { h: posInt(vr['h'])! } : {}) }] : [];
  });
  if (!variants.length) return null;
  const og = rec(r['ogVariant']);
  const ogPath = str(og['path'], 400);
  const ogW = posInt(og['w']);
  const focal = rec(r['focal']);
  const fx = typeof focal['x'] === 'number' ? Math.min(1, Math.max(0, focal['x'])) : null;
  const fy = typeof focal['y'] === 'number' ? Math.min(1, Math.max(0, focal['y'])) : null;
  return {
    id, mime: str(r['mime'], 40) as CenterSiteMediaView['mime'], width, height, variants: variants as CenterSiteMediaView['variants'],
    ogVariant: ogW && own(ogPath) ? ({ w: ogW, path: ogPath, sha256: str(og['sha256'], 64), bytes: int(og['bytes']) ?? 0, ...(posInt(og['h']) ? { h: posInt(og['h'])! } : {}) } as CenterSiteMediaView['ogVariant']) : null,
    alt: lText(r['alt'], 300), focal: fx !== null && fy !== null ? { x: fx, y: fy } : null,
  };
}

function settingsOf(s: Rec): CenterSettingsModel {
  const d = DEFAULT_CENTER_SITE_SETTINGS;
  const header = rec(s['header']);
  const nav = arr(header['nav']).flatMap((x): CenterSiteHeader['nav'] => {
    const r = rec(x);
    if (typeof r['kind'] === 'string' && r['kind'] !== 'custom' && (CENTER_PAGE_KINDS as readonly string[]).includes(r['kind'])) return [{ kind: r['kind'] as Exclude<CenterPageKind, 'custom'> }];
    if (posInt(r['pageId'])) return [{ pageId: posInt(r['pageId'])! }];
    const l = link(r['link']);
    return l ? [{ link: l }] : [];
  }).slice(0, 12);
  const footer = rec(s['footer']);
  const contact = rec(s['contact']);
  const map = rec(contact['map']);
  const mapUrl = httpsUrl(map['url']);
  // SEO-B: coordinates only when real — a link without any used to store 0,0 (fixed here, never rewritten): the link's
  // own coordinates when it carries them, else none (the facade then only links out, JSON-LD has no geo)
  const coords = realCoords(map['lat'], map['lng']) ? { lat: map['lat'] as number, lng: map['lng'] as number } : mapCoords(mapUrl);
  const city = lText(contact['city'], CENTER_SEO_LIMITS.cityMax);
  const social = rec(s['social']);
  const seo = rec(s['seoDefaults']);
  const email = str(contact['email'], 254);
  const whatsapp = str(contact['whatsapp'], 30);
  const text = (v: unknown, fallback: L) => {
    const t = lText(v, 600);
    return t.ar.trim() || t.en.trim() ? t : fallback;
  };
  return {
    header: { nav, cta: link(header['cta']), staffLogin: bool(header['staffLogin'], true), portalLogin: header['portalLogin'] === true },
    footer: { text: lText(footer['text'], 600), links: arr(footer['links']).map(link).filter((x): x is SiteLink => !!x).slice(0, 12) },
    contact: {
      address: lText(contact['address'], 400),
      phones: arr(contact['phones']).map((x) => str(x, 30).trim()).filter((x) => /^\+?[0-9][0-9 -]{4,24}$/.test(x)).slice(0, 6),
      whatsapp: /^\+?[0-9][0-9 -]{7,24}$/.test(whatsapp) ? whatsapp : null,
      email: /^[^@\s<>"']{1,64}@[^@\s<>"']{1,190}\.[^@\s<>"']{2,}$/.test(email) ? email : null,
      map: coords || mapUrl ? { lat: coords?.lat ?? null, lng: coords?.lng ?? null, url: mapUrl } : null,
      hours: lText(contact['hours'], 400),
      ...(city.ar.trim() || city.en.trim() ? { city } : {}),
      openingHours: openingHoursOf(contact['openingHours']),
    },
    social: {
      facebook: httpsUrl(social['facebook']), instagram: httpsUrl(social['instagram']), youtube: httpsUrl(social['youtube']),
      tiktok: httpsUrl(social['tiktok']), x: httpsUrl(social['x']),
    },
    seoDefaults: {
      // the stored text (≤ 400 before SEO-B); the head clips it to the one limit at a word (clipDescription)
      description: lText(seo['description'], 400),
      ogImageMediaId: posInt(seo['ogImageMediaId']),
      verification: arr(seo['verification']).map((x) => ({ name: str(rec(x)['name'], 60), value: str(rec(x)['value'], 120) })),
    },
    notFoundText: text(s['notFoundText'], d.notFoundText),
    unavailableText: text(s['unavailableText'], d.unavailableText),
    showFees: bool(s['showFees'], d.showFees),
    showSeats: bool(s['showSeats'], d.showSeats),
    poweredBy: bool(s['poweredBy'], d.poweredBy),
  };
}

/** A published (or, in the preview, draft) page read defensively; null when its id / kind / slug is unusable. */
export function centerPageModel(v: unknown): CenterPageModel | null {
  const r = rec(v);
  const id = posInt(r['id']);
  const kind = r['kind'];
  if (!id || typeof kind !== 'string' || !(CENTER_PAGE_KINDS as readonly string[]).includes(kind)) return null;
  const slug = str(r['slug'], 80);
  if (kind === 'custom' && !isCenterSlug(slug)) return null;
  const nav = rec(r['nav']);
  const langs = arr(r['langs']).filter((l): l is Lang => l === 'ar' || l === 'en');
  const doc = rec(r['doc']);
  const seo = siteSeoSchema.safeParse(doc['seo']);
  return {
    id, kind: kind as CenterPageKind, slug: kind === 'custom' ? slug : '', title: lText(r['title'], 200),
    nav: { header: bool(nav['header'], false), footer: bool(nav['footer'], false), order: int(nav['order']) ?? 0 },
    langs: langs.length ? [...new Set(langs)] : ['ar'],
    sections: arr(doc['sections']).slice(0, 60),
    seo: seo.success ? seo.data : emptySeo(),
    publishedAt: isoTs(r['publishedAt']),
  };
}

function catalogOf(c: Rec): Pick<CenterModel, 'courses' | 'teachers' | 'grades' | 'subjects'> {
  const courses = arr(c['courses']).map(courseOf).filter((x): x is PublicCourse => !!x).sort((a, b) => a.sort - b.sort);
  const teachers = arr(c['teachers']).map(teacherOf).filter((x): x is PublicTeacher => !!x).sort((a, b) => a.sort - b.sort);
  const grades = arr(c['grades']).flatMap((x) => {
    const r = rec(x);
    const id = posInt(r['id']);
    return id ? [{ id, name: lText(r['name'], 120), sequence: int(r['sequence']) ?? 0 }] : [];
  }).sort((a, b) => a.sequence - b.sequence);
  const subjects = arr(c['subjects']).flatMap((x) => {
    const r = rec(x);
    const id = posInt(r['id']);
    return id ? [{ id, name: lText(r['name'], 120) }] : [];
  });
  return { courses: uniqueBySlug(courses), teachers: uniqueBySlug(teachers), grades, subjects };
}

const uniqueBySlug = <T extends { slug: string }>(xs: T[]): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(x.slug) ? false : (seen.add(x.slug), true)));
};

const FEE_TYPES = ['monthly', 'per_session', 'full_course', 'installments'] as const;

function courseOf(v: unknown): PublicCourse | null {
  const r = rec(v);
  const slug = str(r['slug'], 80);
  if (!isCenterSlug(slug)) return null;
  const subject = rec(r['subject']);
  const grade = rec(r['grade']);
  const teacher = rec(r['teacher']);
  const tSlug = str(teacher['slug'], 80);
  const fee = rec(r['fee']);
  const amount = typeof fee['amount'] === 'number' && Number.isFinite(fee['amount']) && fee['amount'] >= 0 ? fee['amount'] : null;
  const feeType = fee['type'];
  const count = posInt(fee['installmentsCount']);
  const seats = r['seats'];
  const audience = str(r['audience'], 20);
  return {
    slug,
    title: lText(r['title'], 200),
    description: lText(r['description'], 3000),
    subject: { id: posInt(subject['id']) ?? 0, name: lText(subject['name'], 120) },
    grade: { id: posInt(grade['id']) ?? 0, name: lText(grade['name'], 120) },
    audience: audience === 'boys' || audience === 'girls' || audience === 'mixed' ? audience : '',
    teacher: { displayName: lText(teacher['displayName'], 160), title: lText(teacher['title'], 80), slug: isCenterSlug(tSlug) ? tSlug : null },
    schedule: arr(r['schedule']).flatMap((x): PublicScheduleSlot[] => {
      const s = rec(x);
      const day = int(s['day']);
      const start = str(s['start'], 5);
      const end = str(s['end'], 5);
      return day !== null && day >= 0 && day <= 6 && HHMM_RE.test(start) && HHMM_RE.test(end) ? [{ day, start, end }] : [];
    }).slice(0, 14),
    startDate: ISO_DATE_RE.test(str(r['startDate'], 10)) ? str(r['startDate'], 10) : '',
    fee: amount !== null && typeof feeType === 'string' && (FEE_TYPES as readonly string[]).includes(feeType)
      ? ({ amount, type: feeType as PublicCourseFee['type'], ...(feeType === 'installments' && count ? { installmentsCount: count } : {}) })
      : null,
    seats: typeof seats === 'string' && (SEAT_BUCKETS as readonly string[]).includes(seats) ? (seats as SeatBucket) : null,
    coverMediaId: posInt(r['coverMediaId']),
    sort: int(r['sort']) ?? 0,
    ...withSeo(r['seo']),
  };
}

const withSeo = (v: unknown): { seo?: CenterItemSeo } => {
  const seo = itemSeoOf(v);
  return seo ? { seo } : {};
};

function teacherOf(v: unknown): PublicTeacher | null {
  const r = rec(v);
  const slug = str(r['slug'], 80);
  if (!isCenterSlug(slug)) return null;
  const years = int(r['yearsExperience']);
  return {
    slug,
    displayName: lText(r['displayName'], 160),
    headline: lText(r['headline'], 200),
    bio: lText(r['bio'], 8000),
    photoMediaId: posInt(r['photoMediaId']),
    qualifications: arr(r['qualifications']).map((q) => lText(q, 200)).slice(0, 12),
    yearsExperience: years !== null && years >= 0 && years <= 80 ? years : null,
    subjects: arr(r['subjects']).map((q) => lText(q, 120)).slice(0, 12),
    sort: int(r['sort']) ?? 0,
    ...withSeo(r['seo']),
  };
}

/** The tokens of a model (shorthand). */
export const tokensOf = (m: CenterModel): CenterThemeTokens => m.theme.tokens;
