/**
 * Center websites (docs/SAAS-DESIGN.md §6; Phase 3 step 0 `p3-0`): the contracts between
 *  - A5 (the API, apps/api/src/cms/center/**): the builder endpoints (API.website.*), publish → the snapshot, the
 *    public catalog (the whitelist), the data refresher, the inquiry intake;
 *  - S2 (the renderer: site-kit center blocks, ecms-site's center hosts): it reads ONLY `CenterSitePayload` (the
 *    `site_publications.payload` A5 writes) and never a tenant database;
 *  - W5 (the builder, features/website/**): settings, theme, pages, teachers, groups, inquiries.
 *
 * Privacy rule of the public catalog (§6 «Safe public data»): a published page may show a course's subject, title and
 * description, the teacher's DISPLAY name and title, the grade, the audience, days and times, the start date, the fee
 * (the default plan's amount and type) only when site_settings.show_fees / group_public.show_fee allow it, and a SEAT
 * BUCKET («متاح» / «أماكن محدودة» / «مكتمل») only when show_seats — never a room, a teacher's phone / WhatsApp / share,
 * notes, a roster, a student, or an exact count. CENTER_PUBLIC_FORBIDDEN_KEYS lists the keys a payload must never hold
 * (A5's snapshot tests and Q3 walk every payload against it).
 */
import type { L, Lang } from '../i18n.js';
import type { SaasUtm } from '../commerce.js';
import type { CmsMediaDto, CmsPageNav, CmsPublishIssue, CmsPublishState } from '../cms.js';
import type { SiteLink } from './blocks.js';
import type { CenterPageDoc, CenterPageKind } from './center-blocks.js';
import type { CenterThemeTokens, SiteThemeChoice, SiteThemeKey } from './themes.js';
import type { LrnDocMedia } from '../learning/content.js';
import type { LrnEmbed } from '../learning/embed.js';
import type { CenterItemSeo, CenterLogoIcons, CenterOpeningHours, CenterSiteRedirect } from './center-seo.js';

/* ------------------------------------------------------------------ the public catalog (the whitelist) */

/** «متاح» / «أماكن محدودة» / «مكتمل»: from active enrollments vs capacity (seatBucket), never the numbers themselves. */
export const SEAT_BUCKETS = ['available', 'limited', 'full'] as const;
export type SeatBucket = (typeof SEAT_BUCKETS)[number];
export const SEAT_BUCKET_LABELS: Readonly<Record<SeatBucket, L>> = {
  available: { ar: 'متاح', en: 'Places available' },
  limited: { ar: 'أماكن محدودة', en: 'Limited places' },
  full: { ar: 'مكتمل', en: 'Full' },
};

/**
 * The seat bucket of a group: `full` when the active enrollments reach the capacity, `limited` when at most
 * max(3, 20% of the capacity) places remain, else `available`. A group without a capacity (≤ 0) is `available`.
 */
export function seatBucket(enrolled: number, capacity: number): SeatBucket {
  if (!(capacity > 0)) return 'available';
  const left = capacity - Math.max(0, enrolled);
  if (left <= 0) return 'full';
  return left <= Math.max(3, Math.ceil(capacity * 0.2)) ? 'limited' : 'available';
}

/** One weekly slot of a published course (groups.schedule without its room): day 0–6 (JS getDay), 'HH:mm'. */
export interface PublicScheduleSlot {
  day: number;
  start: string;
  end: string;
}

/** The fee shown on a course card: the group's default plan (only when fees are shown). */
export interface PublicCourseFee {
  amount: number;
  /** payment_plans.type: monthly | per_session | full_course | installments */
  type: 'monthly' | 'per_session' | 'full_course' | 'installments';
  /** installments only */
  installmentsCount?: number;
}

/** A published course (a group with `group_public.visible`, or every active group under `auto_publish_groups`). */
export interface PublicCourse {
  /** `group_public.slug`: the detail page `/courses/<slug>` */
  slug: string;
  /** `group_public.title`, else the subject + grade */
  title: L;
  description: L;
  subject: { id: number; name: L };
  grade: { id: number; name: L };
  /** groups.audience: boys | girls | mixed */
  audience: string;
  /** the teacher's public name: their profile's display name when visible, else «أ. <name>» from teachers.title + name */
  teacher: { displayName: L; title: L; slug: string | null };
  schedule: PublicScheduleSlot[];
  /** 'YYYY-MM-DD' */
  startDate: string;
  /** null = fees hidden (show_fees off, or group_public.show_fee false) */
  fee: PublicCourseFee | null;
  /** null = seats hidden (show_seats off) */
  seats: SeatBucket | null;
  coverMediaId: number | null;
  sort: number;
  /**
   * SEO-B: the course page's own SEO (group_public.seo_*), ONLY when the center set any of it — absent otherwise, so
   * every payload before it stays byte for byte; `noindex` keeps the page out of the sitemap and search
   */
  seo?: CenterItemSeo;
}

/** A public teacher profile (`teacher_profiles.visible`). Never a phone, WhatsApp, share or note. */
export interface PublicTeacher {
  slug: string;
  displayName: L;
  headline: L;
  /** Markdown */
  bio: L;
  /** only with `photo_consent_at` set (the teacher agreed) */
  photoMediaId: number | null;
  qualifications: L[];
  yearsExperience: number | null;
  /** the subjects of their published courses */
  subjects: L[];
  sort: number;
  /** SEO-B: the teacher page's own SEO (teacher_profiles.seo_*), only when set (see PublicCourse.seo) */
  seo?: CenterItemSeo;
}

/** The whitelisted data of a center's site (built by A5's public-catalog.ts at publish and on every refresh). */
export interface PublicCatalog {
  courses: PublicCourse[];
  teachers: PublicTeacher[];
  /** the grades / subjects the published courses use (the inquiry form's choices, the grade tabs) */
  grades: { id: number; name: L; sequence: number }[];
  subjects: { id: number; name: L }[];
}

/**
 * Keys that must never appear anywhere in a published payload (deep walk; A5's snapshot spec and Q3's crawl assert
 * it). Matching is exact and case-sensitive on object keys.
 */
export const CENTER_PUBLIC_FORBIDDEN_KEYS = [
  'room', 'roomId', 'rooms', 'phone', 'whatsapp', 'teacherPhone', 'shareType', 'shareValue', 'notes', 'students', 'studentId', 'enrollments',
  'enrolled', 'enrolledCount', 'capacity', 'roster', 'nationalId', 'guardianPhone', 'balance', 'payments', 'searchText',
  // Phase 9 «التعلّم» (the `learn` catalog): never a question, an answer, an attempt or a learner
  'questions', 'answer', 'attempts', 'learners',
] as const;

/** Every forbidden key found in `value` (dotted paths); [] = safe. Contact phones live under `settings.contact.phones` and are allowed there only. */
export function forbiddenPublicKeys(value: unknown, path = ''): string[] {
  const out: string[] = [];
  const forbidden = new Set<string>(CENTER_PUBLIC_FORBIDDEN_KEYS);
  const walk = (v: unknown, p: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}.${i}`));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const here = p ? `${p}.${k}` : k;
        // the center's own published contact block may name its phones / WhatsApp
        const allowed = /^(?:settings\.)?contact$/.test(p);
        if (forbidden.has(k) && !allowed) out.push(here);
        walk(x, here);
      }
    }
  };
  walk(value, path);
  return out;
}

/* ------------------------------------------------------------------ site settings (tenant site_settings, singleton) */

/** `site_settings.contact`: the contact block, the footer, JSON-LD `EducationalOrganization`. */
export interface CenterSiteContact {
  address: L;
  /** Egyptian numbers as the center writes them (shown left to right) */
  phones: string[];
  /** a mobile for wa.me click-to-chat, or null */
  whatsapp: string | null;
  email: string | null;
  /**
   * the map facade's target (lat / lng and an https Google Maps link). SEO-B: the coordinates are null when the link
   * carries none (a short `maps.app.goo.gl` link) — never 0,0 (older rows may hold 0,0: read as «none», see realCoords)
   */
  map: { lat: number | null; lng: number | null; url: string | null } | null;
  hours: L;
  /**
   * SEO-B: the city or district «المدينة أو الحي» (JSON-LD addressLocality, areaServed); absent = none (every row
   * before it). The governorate (addressRegion) is the center's own (center_settings.governorate, in the snapshot).
   */
  city?: L;
  /**
   * SEO-B: the structured opening hours (JSON-LD openingHoursSpecification; shown as text when `hours` is empty);
   * absent / [] = none. `hours` stays the text visitors read when written.
   */
  openingHours?: CenterOpeningHours[];
}

export interface CenterSiteSocial {
  facebook: string | null;
  instagram: string | null;
  youtube: string | null;
  tiktok: string | null;
  x: string | null;
}

/** `site_settings.header`: the menu (fixed pages by kind, custom pages by id, or a safe link) and the header button. */
export interface CenterSiteHeader {
  nav: ({ kind: Exclude<CenterPageKind, 'custom'> } | { pageId: number } | { link: SiteLink })[];
  /** the header's call to action («سجّل الآن» → /register) */
  cta: SiteLink | null;
  /** «دخول المركز» → /admin/login (absolute; always on unless the center hides it) */
  staffLogin: boolean;
  /**
   * Phase 4 (p4-0 contract, W7 implements the builder switch, the save schema and the renderer): «بوابة أولياء الأمور»
   * → `/portal/login` in the site header. Absent = off (every stored header before Phase 4). Drawn only while the
   * snapshot says the portal is open (CenterSitePayload.portalOpen), so a closed portal is never linked.
   */
  portalLogin?: boolean;
}

export interface CenterSiteFooter {
  text: L;
  links: SiteLink[];
}

export interface CenterSiteSeoDefaults {
  description: L;
  ogImageMediaId: number | null;
  /** allowlisted names only (site/seo.ts VERIFICATION_META_NAMES) */
  verification: { name: string; value: string }[];
}

/** GET API.website.settings — the whole `site_settings` row as the builder edits it. */
export interface CenterSiteSettingsDto {
  /** «تفعيل الموقع»: off = `/` stays the staff app exactly as today; on + published = `/` is the website, staff use /admin */
  enabled: boolean;
  themeKey: SiteThemeKey;
  /** the center's choice over the theme (checkCenterTheme passes: AA) */
  tokens: SiteThemeChoice;
  /** languages offered: ['ar'] by default (English off) */
  langs: Lang[];
  header: CenterSiteHeader;
  footer: CenterSiteFooter;
  contact: CenterSiteContact;
  social: CenterSiteSocial;
  seoDefaults: CenterSiteSeoDefaults;
  /** a VERIFIED custom domain of this center (tenant_domains), or null = the `<slug>` subdomain is canonical */
  canonicalDomain: string | null;
  /** the 404 and 503 pages' texts */
  notFoundText: L;
  unavailableText: L;
  /** fees are hidden by default; group_public.show_fee overrides per course (null = inherit) */
  showFees: boolean;
  showSeats: boolean;
  /**
   * every active group the center did not hide on purpose is a published course (no group_public row → slug
   * `group-<id>`; a row with `visible` false stays hidden); off = only group_public.visible ones. Never an archived /
   * closed group. Data, not layout: the refresher applies it (site:publish) without «نشر الموقع».
   */
  autoPublishGroups: boolean;
  /** «Powered by tadreb.live» in the footer (on by default) */
  poweredBy: boolean;
  draftRev: number;
  /** ISO timestamp */
  updatedAt: string;
}

/** PUT API.website.settings (If-Match: the draftRev): any subset; 409 cms_stale_draft, 422 site_theme_contrast / site_canonical_invalid. */
export type CenterSiteSettingsWrite = Partial<Omit<CenterSiteSettingsDto, 'draftRev' | 'updatedAt'>>;

/** The texts a new site starts with (Egyptian MSA, docs/ARABIC-STYLE.md). */
export const DEFAULT_CENTER_SITE_TEXTS = {
  notFoundText: { ar: 'الصفحة التي تبحث عنها غير موجودة. تأكد من الرابط أو ارجع إلى الصفحة الرئيسية.', en: 'The page you are looking for does not exist. Check the link or go back to the home page.' },
  unavailableText: { ar: 'موقع المركز غير متاح الآن. حاول مرة أخرى لاحقًا.', en: 'The center’s website is not available right now. Please try again later.' },
} as const satisfies Record<string, L>;

/** The values of a new `site_settings` row (tenant migration 0013 inserts the singleton with these). */
export const DEFAULT_CENTER_SITE_SETTINGS: Omit<CenterSiteSettingsDto, 'draftRev' | 'updatedAt'> = {
  enabled: false,
  themeKey: 'signal',
  tokens: { primary: '#DC0022', accent: '#444444', radius: 'm', fontPair: 'rubik' },
  langs: ['ar'],
  header: { nav: [], cta: null, staffLogin: true },
  footer: { text: { ar: '', en: '' }, links: [] },
  contact: { address: { ar: '', en: '' }, phones: [], whatsapp: null, email: null, map: null, hours: { ar: '', en: '' } },
  social: { facebook: null, instagram: null, youtube: null, tiktok: null, x: null },
  seoDefaults: { description: { ar: '', en: '' }, ogImageMediaId: null, verification: [] },
  canonicalDomain: null,
  notFoundText: DEFAULT_CENTER_SITE_TEXTS.notFoundText,
  unavailableText: DEFAULT_CENTER_SITE_TEXTS.unavailableText,
  showFees: false,
  showSeats: true,
  autoPublishGroups: false,
  poweredBy: true,
};

/** The footer credit of every center site: «Powered by tadreb.live», linking to the marketing site with UTM tags. */
export const POWERED_BY_TEXT = 'Powered by tadreb.live';
export function poweredByHref(centerSlug: string, platformOrigin = 'https://ecms.tadreb.live'): string {
  const q = [['utm_source', 'center_site'], ['utm_medium', 'referral'], ['utm_campaign', 'powered_by'], ['utm_content', centerSlug]]
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  return `${platformOrigin.replace(/\/+$/, '')}/?${q}`;
}

/* ------------------------------------------------------------------ builder endpoints (API.website.*) */

/** A center page as the builder loads it (GET API.website.pageDraft): the same shape as CmsPageDto, center kinds. */
export interface CenterSitePageDto {
  id: number;
  /** '' for fixed pages (their path comes from the kind); the `/p/<slug>` slug of a custom page */
  slug: string;
  kind: CenterPageKind;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
  draft: CenterPageDoc;
  draftRev: number;
  draftUpdatedAt: string;
  draftUpdatedBy: number | null;
  publishedVersionId: number | null;
  publishedVersionNo: number | null;
  status: 'draft' | 'published' | 'archived';
  publishState: CmsPublishState;
}

/** GET API.website.pages: the pages list (fixed kinds first, then custom by slug). */
export type CenterSitePageListItem = Omit<CenterSitePageDto, 'draft' | 'draftUpdatedBy'> & { publishedAt: string | null };

/** PUT API.website.pageDraft (If-Match: cmsRevTag(draftRev)); the answer is CmsSaveDraftResponse (+ the stamped draft). */
export interface CenterSavePageDraftRequest {
  draft: CenterPageDoc;
  title?: L;
  nav?: CmsPageNav;
  langs?: Lang[];
  /** custom pages only */
  slug?: string;
}

/** POST API.website.pages: a new custom page (409 site_custom_pages_limit past 20; slug CENTER_SLUG_RE). */
export interface CenterCreatePageRequest {
  kind: CenterPageKind;
  slug?: string;
  title: L;
}

/** POST API.website.pagePublish: publish this page and rebuild the site snapshot (site:publish). */
export interface CenterPublishRequest {
  draftRev: number;
  note?: string | null;
}

/**
 * POST API.website.publish: «نشر الموقع» republishes the settings / theme with the published pages (site:publish);
 * `rollback: true` = «التراجع عن آخر نشر» — the previous snapshot's pages and layout, published as a NEW version
 * (versions only grow; today's catalog, media, visibility and canonical domain are kept). An empty body = `{}`.
 */
export interface CenterSitePublishRequest {
  rollback?: boolean;
}

/**
 * Phase 9 (item 20, p9-fix): why the public learn catalog (`/learn`, PublicLearnCatalog) left something out — the
 * snapshot builder's trims, in its order (LEARN_CATALOG_LIMITS):
 *   courses_cap    a public course past the newest 60 (not on the site; still in the portal)
 *   lessons_cap    a course's outline past 120 lessons (the site shows the rest as a count: «و{{n}} درسًا آخر»)
 *   previews_cap   a free preview past its course's first 2
 *   preview_bytes  a free preview over 8 KB of JSON
 *   bytes          one of the oldest courses that did not fit the catalog's share of the payload (still in the portal)
 */
export const CENTER_LEARN_TRIM_REASONS = ['courses_cap', 'lessons_cap', 'previews_cap', 'preview_bytes', 'bytes'] as const;
export type CenterLearnTrimReason = (typeof CENTER_LEARN_TRIM_REASONS)[number];

/** What one trim left out: a course (by its title), a preview (its lesson's title too), or a count of either. */
export interface CenterLearnTrim {
  reason: CenterLearnTrimReason;
  /** the course's slug and title; null = public courses past the cap that are not named one by one (`count` of them) */
  course: { slug: string; title: L } | null;
  /** previews_cap / preview_bytes: the free preview's lesson */
  lesson: L | null;
  /** 1 for a named course or preview; lessons_cap: the lessons left out of the outline; an unnamed entry: its courses */
  count: number;
}

/** Courses past the 60-course cap named one by one in a publish's warnings (the rest: one entry with their count). */
export const CENTER_LEARN_TRIM_NAMED = 20;

/**
 * A publish problem: the CMS's, plus a missing guardian consent and an over-size snapshot — and (Phase 9, item 20) a
 * WARNING that never refuses a publish: `learn_trimmed` (path `learn`, `learn` saying what and why; one per item).
 */
export interface CenterPublishIssue extends Omit<CmsPublishIssue, 'code'> {
  code: CmsPublishIssue['code'] | 'consent_missing' | 'site_payload_too_large' | 'learn_trimmed';
  /** `learn_trimmed` only */
  learn?: CenterLearnTrim;
}

export interface CenterPublishResponse {
  versionNo: number;
  /** ISO timestamp */
  publishedAt: string;
  /** site_publications.version after this publish */
  siteVersion: number;
  /** the snapshot's size (≤ CENTER_SITE_LIMITS.payloadMaxBytes) */
  payloadBytes: number;
  /**
   * Phase 9 (item 20): what the publish went ahead WITH — `learn_trimmed` issues, the public learn catalog's trims.
   * ABSENT when there is none (every publish while «التعلّم» is closed: the answer of before, byte for byte).
   */
  warnings?: CenterPublishIssue[];
}

/** Why a center's site answers the 503 page: `suspended` (tenants.status ≠ active), `locked` (access billing_only). */
export type CenterSiteUnavailableReason = 'suspended' | 'locked';

/**
 * Whether visitors can reach a center's site (A5's apps/api/src/cms/center/availability.ts is the ONE rule; ecms-site's
 * center handler imports it): a suspended or locked center's site answers the 503 page; a read_only center stays live.
 */
export interface CenterSiteAvailability {
  available: boolean;
  reason: CenterSiteUnavailableReason | null;
}

/** GET API.website.status: what the public sees right now. */
export interface CenterSiteStatus {
  enabled: boolean;
  /** site_publications.published: `/` is the website */
  published: boolean;
  siteVersion: number | null;
  publishedAt: string | null;
  dataRefreshedAt: string | null;
  payloadBytes: number | null;
  /** the site's public URL (the canonical domain, else the subdomain) */
  url: string;
  media: CenterMediaQuota;
  /** whether visitors see the site or the 503 page right now */
  availability: CenterSiteAvailability;
  /** the canonical domain while it is still a verified custom domain of this center; null = the subdomain */
  canonicalDomain: string | null;
  /**
   * SEO-B: the logo's icons (favicon / apple-touch-icon): `ok` stored for the current logo, `missing` (the builder makes
   * them — PUT API.website.logoIcons — before a publish), `none` (no logo). Absent from an older API = unknown.
   */
  logoIcons?: 'ok' | 'missing' | 'none';
  /** SEO-B: the current logo's address (sha256) while its icons are `missing` — PUT logoIcons names it */
  logoSha?: string;
}

export interface CenterMediaQuota {
  usedBytes: number;
  maxBytes: number;
  usedCount: number;
  maxCount: number;
}

/** POST API.website.starter: the starter site (a DRAFT of every fixed page from center_settings + public catalog). */
export interface CenterStarterRequest {
  themeKey: SiteThemeKey;
  /** replace existing drafts (default false: only pages that do not exist yet) */
  overwrite?: boolean;
}
export interface CenterStarterResponse {
  created: number[];
  kept: number[];
}

/** GET|PUT API.website.teacher(id): the public profile of a teacher (teacher:update + site:edit). */
export interface TeacherProfileDto {
  teacherId: number;
  /** the teacher record's own name (read-only here; English falls back to the Arabic) — the builder's list label */
  name: L;
  visible: boolean;
  slug: string;
  displayName: L;
  headline: L;
  bio: L;
  photoMediaId: number | null;
  /** «وافق المدرس على نشر صورته»: stamped by the server like the guardian consent */
  photoConsent: boolean;
  photoConsentAt: string | null;
  photoConsentBy: number | null;
  qualifications: L[];
  yearsExperience: number | null;
  sort: number;
  /** SEO-B: the teacher page's SEO title / description / noindex */
  seo: CenterItemSeo;
  updatedAt: string | null;
}
export type TeacherProfileWrite = Partial<Omit<TeacherProfileDto, 'teacherId' | 'name' | 'photoConsentAt' | 'photoConsentBy' | 'updatedAt'>>;

/** GET|PUT API.website.group(id): how a group shows as a public course (group:update + site:edit). */
export interface GroupPublicDto {
  groupId: number;
  /** the group's own (internal) name — the builder's list label; never in the public snapshot */
  name: string;
  visible: boolean;
  slug: string;
  title: L;
  description: L;
  coverMediaId: number | null;
  /** null = inherit site_settings.show_fees */
  showFee: boolean | null;
  sort: number;
  /** SEO-B: the course page's SEO title / description / noindex */
  seo: CenterItemSeo;
  updatedAt: string | null;
}
export type GroupPublicWrite = Partial<Omit<GroupPublicDto, 'groupId' | 'name' | 'updatedAt'>>;

/** Media of a center site: the CMS media DTO (site_media rows; files under /files/t<tenantId>/…). */
export type CenterMediaDto = CmsMediaDto;

/* ------------------------------------------------------------------ the published snapshot (platform site_publications.payload) */

/** A published page in the snapshot (`site_page_versions.doc` of its published version). */
export interface CenterSitePageView {
  id: number;
  kind: CenterPageKind;
  slug: string;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
  doc: CenterPageDoc;
  /** ISO timestamp */
  publishedAt: string;
}

/** A media row the snapshot references (the renderer's srcset / OG image / alt). */
export type CenterSiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>;

/**
 * `site_publications.payload` (≤ 512 KB, the DB CHECK): everything ecms-site needs to render a center's site, built by
 * A5 at publish (version + 1) and rewritten by the data refresher (catalog only, same version, `dataRefreshedAt`).
 * S2 asserts `tenantId` equals the host's resolved center before rendering. `v` changes only with a breaking change
 * (S2 renders the SPA fallback for a version it does not know).
 */
export interface CenterSitePayload {
  v: 1;
  tenantId: number;
  slug: string;
  version: number;
  /** ISO timestamps */
  publishedAt: string;
  dataRefreshedAt: string;
  center: {
    name: L;
    logoUrl: string | null;
    /** SEO-B: center_settings.governorate (a GOVERNORATES value: JSON-LD addressRegion, areaServed); absent = none */
    governorate?: string;
    /**
     * SEO-B: the logo's square PNG icons (`/files/t<id>/<aa>/<logo sha>-<size>.png`: favicon 128 / 256,
     * apple-touch-icon 180, the header's logo) — all three or absent (the raw logo as before)
     */
    logoIcons?: CenterLogoIcons;
  };
  canonicalDomain: string | null;
  langs: Lang[];
  theme: { key: SiteThemeKey; tokens: CenterThemeTokens };
  settings: Pick<CenterSiteSettingsDto, 'header' | 'footer' | 'contact' | 'social' | 'seoDefaults' | 'notFoundText' | 'unavailableText' | 'showFees' | 'showSeats' | 'poweredBy'>;
  pages: CenterSitePageView[];
  catalog: PublicCatalog;
  media: CenterSiteMediaView[];
  /**
   * Phase 4 (p4-0 contract, W7 fills it): the portal was open (available + enabled) when this snapshot was built — the
   * header's «بوابة أولياء الأمور» link (`settings.header.portalLogin`) is drawn only then. Absent = closed (every
   * snapshot before Phase 4). Switching the portal on / off queues the center's site refresh (`site_refresh_queue`).
   */
  portalOpen?: boolean;
  /**
   * Phase 9 «التعلّم» (p9-0 contract, L-S1 fills it in snapshot.ts / public-learn.ts): the public course catalog of
   * `/learn` and `/learn/<slug>`. ABSENT while learning is not open for the center or it has no public course, so every
   * payload before it is byte for byte unchanged (a spec pins it). ≤ LEARN_CATALOG_LIMITS.bytes of the payload.
   */
  learn?: PublicLearnCatalog;
  /**
   * SEO-B: slug-change redirects (tenant `site_redirects`: a page, course or teacher renamed) — answered with a 301
   * before the 404 when the old path no longer resolves and the new one does; chains collapsed by the writer. ABSENT
   * when there is none (every payload before it, byte for byte); at most CENTER_SEO_LIMITS.redirectsMax, newest first.
   */
  redirects?: CenterSiteRedirect[];
}

export const CENTER_PAYLOAD_VERSION = 1 as const;

/* ------------------------------------------------------------------ «التعلّم»: the public catalog (Phase 9, §9.3) */

/**
 * The `learn` catalog's budget inside the 512 KB payload: the snapshot builder measures and trims IN THIS ORDER — at
 * most 60 public courses (the newest first; the rest stay visible in the portal), outlines of at most 120 lessons each
 * («و{{n}} درسًا آخر»), at most 2 free previews per course, each ≤ 8 KB of JSON — and the publish check reports it.
 */
export const LEARN_CATALOG_LIMITS = { bytes: 160 * 1024, courses: 60, lessonsPerCourse: 120, previewsPerCourse: 2, previewBytes: 8 * 1024 } as const;

/**
 * One public course (`lrn_courses.visibility = 'public'`, published). The WHITELIST: slug, title, summary, the teacher's
 * public display name (public-catalog.ts's rule), grade, subject, cover media id, counts, durations, outline titles,
 * free-preview documents, the price text. NEVER a learner count, a student, a quiz, a question, a media path of a
 * non-preview lesson, a YouTube id of a non-preview lesson.
 */
export interface PublicLearnCourse {
  slug: string;
  title: L;
  summary: L;
  /** the description document (learning/content.ts LrnDoc; math allowed) */
  description: unknown;
  teacher: { displayName: L; slug: string | null } | null;
  grade: { id: number; name: L } | null;
  subject: { id: number; name: L } | null;
  coverMediaId: number | null;
  lessonCount: number;
  durationSec: number;
  /** «نص السعر» only when the center typed one */
  priceText: L | null;
  outline: { title: L; lessons: { title: L; kind: 'video' | 'youtube' | 'embed' | 'text' | 'pdf' | 'quiz'; durationSec: number | null; preview: number | null }[]; more: number }[];
  /**
   * free previews (text / YouTube / other-platform lessons with free_preview), referenced by
   * `outline[].lessons[].preview` = the index. Phase 9b: `embed` (a NON-YouTube platform; `embed` is the canonical
   * LrnEmbed: the page's facade frames it on the press only, and only that page's CSP gains `frame-src https:`); a
   * YouTube preview stays `youtube` (+ `start` when its embed has one). Absent kinds keep every payload's bytes.
   */
  previews: ({ kind: 'text'; title: L; body: unknown } | { kind: 'youtube'; title: L; youtubeId: string; start?: number } | { kind: 'embed'; title: L; embed: LrnEmbed })[];
}
/** CenterSitePayload.learn */
export interface PublicLearnCatalog {
  courses: PublicLearnCourse[];
  /** courses left out by the budget (still visible in the portal) */
  more: number;
  /** a course document has math: the page loads KaTeX's CSS (`needs.math`) */
  math: boolean;
  /**
   * (L-S1, the contract's docMedia rule, b6cb0d8) the public variants of every image the courses show — the covers
   * (`coverMediaId`) and the images of the descriptions and the text previews —, keyed by `lrn_media` id: live images
   * of this center only; an id missing here renders as its alt text (a cover: none).
   */
  docMedia: LrnDocMedia;
}

/* ------------------------------------------------------------------ inquiries (POST API.publicSite.inquiries) */

/**
 * `site_inquiries.kind`: `inquiry` = «استفسار», `registration` = «طلب تسجيل». Plain constants (no zod) in this module,
 * so the registry model `site-inquiry` (the SPA's initial bundle) can use them without the block catalog.
 */
export const SITE_INQUIRY_KINDS = ['inquiry', 'registration'] as const;
export type SiteInquiryKind = (typeof SITE_INQUIRY_KINDS)[number];

export const SITE_INQUIRY_STATUSES = ['new', 'contacted', 'enrolled', 'closed', 'spam'] as const;
export type SiteInquiryStatus = (typeof SITE_INQUIRY_STATUSES)[number];

export const SITE_INQUIRY_LIMITS = {
  nameMax: 120,
  messageMax: 1000,
  /** counted in the DB (site_inquiries), so they survive restarts */
  perHostIpPerHour: 5,
  perPhonePerDay: 3,
  /** ANY inquiry is purged this long after its last update (A5's retention job; docs/PRIVACY.md R19) */
  purgeAfterMonths: 12,
} as const;

/**
 * POST API.publicSite.inquiries on the CENTER host (JSON; `inquiriesForm` = the no-JS form post, 303 to
 * `/contact?sent=1` or back to the page with `?error=`). The only public path that opens a tenant pool. Protections:
 * honeypot `website` (must be empty), the time trap `formToken` (API.publicSite.formToken), an Origin of this host,
 * `consent` true; limits SITE_INQUIRY_LIMITS counted in the DB. Nothing is created but the `site_inquiries` row (and an
 * `inquiry.new` notification to users with site-inquiry:read): «تسجيل طالب جديد بهذه البيانات» is a staff action.
 */
export interface SiteInquiryRequest {
  kind: SiteInquiryKind;
  studentName: string;
  guardianName?: string | null;
  /** the student's or the guardian's mobile (Egyptian; stored E.164) */
  phone: string;
  guardianPhone?: string | null;
  gradeId?: number | null;
  subjectId?: number | null;
  /** a published course's slug (never a group id) */
  courseSlug?: string | null;
  message?: string | null;
  /** the page the form was on */
  sourcePath?: string | null;
  utm?: SaasUtm;
  lang: Lang;
  /** «أوافق على أن يتواصل معي المركز بخصوص هذا الطلب» */
  consent: true;
  website?: string;
  /**
   * the time trap (GET API.publicSite.formToken): REQUIRED on the JSON post (without one: 400 form_rejected, `details.reason`
   * `missing`; site.js fetches a fresh token and posts once more); the no-JS form post (`inquiriesForm`) has none
   */
  formToken?: string;
}

export interface SiteInquiryResponse {
  ok: true;
}

/**
 * GET API.website.inquiryPrefill(id) (site-inquiry:read): «تسجيل طالب جديد بهذه البيانات» — the student form's values
 * (engine model `student` field names) from an inquiry; nothing is created until the staff member saves the form.
 */
export interface SiteInquiryStudentPrefill {
  inquiryId: number;
  values: {
    nameAr: string;
    phone: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    gradeId: number | null;
    source: 'other';
    notes: string | null;
  };
  /** the requested course's group (enroll the new student in it), and its subject */
  groupId: number | null;
  subjectId: number | null;
}

/* ------------------------------------------------------------------ errors */

/**
 * `ApiError.code` of the website and inquiry endpoints (web i18n: errors.<code>). The CMS codes (cms_stale_draft,
 * cms_if_match_required, cms_invalid_section, cms_doc_too_large, cms_slug_taken, cms_slug_invalid, cms_not_found,
 * cms_media_*, cms_preview_invalid, cms_key_missing, cms_poster_unavailable) keep their meaning on center pages.
 */
export const CENTER_SITE_ERROR_CODES = [
  /** 422 with CenterPublishIssue[] in `details` */
  'site_publish_invalid',
  /** 422: the snapshot would pass 512 KB (fewer images / pages) */
  'site_payload_too_large',
  /** 409: the 21st custom page */
  'site_custom_pages_limit',
  /** 409: the media quota (CENTER_SITE_LIMITS.mediaQuota*) is used up */
  'site_media_quota',
  /** 422 with ThemeContrastIssue[] in `details` */
  'site_theme_contrast',
  /** 422: not a verified custom domain of this center */
  'site_canonical_invalid',
  /** 422: the publish needs the guardian's consent first (CenterPublishIssue `consent_missing`) */
  'site_consent_missing',
  /** 409: a fixed page (home, courses, …) cannot be deleted — only custom pages are archived */
  'site_page_fixed',
  /** 501: an endpoint p3-0 declared and A5 has not filled yet */
  'not_implemented',
  /** inquiries: 422 invalid body, 429 limits (counted in the DB), 403 a foreign Origin, 400 the honeypot / time trap */
  'inquiry_invalid', 'inquiry_rate_limited', 'inquiry_origin', 'form_rejected',
  /** SEO-B: 409 the logo changed while its icons were made (PUT logoIcons: make them again from the new logo) */
  'site_logo_changed',
] as const;
export type CenterSiteErrorCode = (typeof CENTER_SITE_ERROR_CODES)[number];
