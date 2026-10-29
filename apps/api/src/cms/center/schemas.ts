/**
 * Request validation of the center website endpoints (API.website.*, API.publicSite.inquiries; @ecms/shared
 * site/center-dto.ts). Everything a center writes reaches a PUBLIC page, so every value is checked here, not only typed:
 * texts are bilingual with a cap, links pass isSafeHref (no javascript:, data: or protocol-relative), social links must
 * be https on the network's own host, the map link a Google Maps one, verification tags the allowlisted names only,
 * colours hex (checkCenterTheme does the contrast), slugs CENTER_SLUG_RE. Page documents are checked against the CENTER
 * block catalog by validateCenterDoc() (precise error codes, like the CMS's validatePageDoc).
 */
import { z } from 'zod';
import {
  CENTER_BLOCK_CATALOG, CENTER_PAGE_KINDS, CENTER_SEO_LIMITS, CENTER_SITE_LIMITS, CENTER_SLUG_RE, SITE_INQUIRY_KINDS, SITE_INQUIRY_LIMITS, SITE_THEME_KEYS,
  VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, emptySeo, isSafeHref, jsonBytes, lText, mapCoords, normalizeEgMobile, realCoords, siteLinkSchema,
  siteThemeChoiceSchema, type CenterPageDoc, type CenterSection, type CenterSitePublishRequest,
} from '@ecms/shared';
import { EgMobileSchema, LangSchema, SourcePathSchema, UtmSchema } from '../../commerce/common/schemas.js';
import { cmsError } from '../errors.js';
import { pageLangsSchema, pageNavSchema } from '../schemas.js';

/* ------------------------------------------------------------------ small pieces */

export const centerSlugSchema = z.string().trim().max(CENTER_SITE_LIMITS.slugMax).regex(CENTER_SLUG_RE, { message: 'cms_slug_invalid' });

/** Control characters out (a newline / tab kept only where `multiline`). */
export function cleanText(s: string, multiline = false): string {
  // eslint-disable-next-line no-control-regex
  return multiline ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '') : s.replace(/[\u0000-\u001f\u007f]/g, ' ');
}

const hostOf = (url: string): string | null => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** An https link on one of `hosts` (or their subdomains), safe for an href. */
const httpsOn = (hosts: readonly string[]) => z.string().trim().max(500).refine((v) => {
  if (!isSafeHref(v)) return false;
  const h = hostOf(v);
  return !!h && hosts.some((x) => h === x || h.endsWith(`.${x}`));
}, { message: 'link_unsafe' });

const SOCIAL_HOSTS = {
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  instagram: ['instagram.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  x: ['x.com', 'twitter.com'],
} as const;
const MAP_HOSTS = ['google.com', 'google.com.eg', 'goo.gl', 'maps.app.goo.gl'] as const;

/** A WhatsApp number: an Egyptian mobile (any spelling) or an E.164 number → E.164. */
const whatsappSchema = z.string().trim().max(40).transform((v, ctx) => {
  const e164 = normalizeEgMobile(v) ?? (/^\+[1-9][0-9]{7,14}$/.test(v) ? v : null);
  if (!e164) ctx.addIssue({ code: 'custom', message: 'phone_invalid' });
  return e164 ?? '';
});

/** A landline or mobile as the center writes it (digits, spaces, '-' and a leading '+'). */
const phoneTextSchema = z.string().trim().max(24).regex(/^\+?[0-9][0-9 -]{4,22}$/, { message: 'phone_invalid' });

/* ------------------------------------------------------------------ settings (PUT API.website.settings) */

const fixedKinds = CENTER_PAGE_KINDS.filter((k) => k !== 'custom') as [string, ...string[]];

/**
 * SEO-B: the map link and its coordinates — the link's own when it carries them (it wins over what the browser sent),
 * else real ones sent, else none (null): never 0,0. A map needs a link or coordinates.
 */
const mapSchema = z.object({
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  url: httpsOn(MAP_HOSTS).nullable(),
}).transform((m) => {
  const c = mapCoords(m.url) ?? (realCoords(m.lat, m.lng) ? { lat: m.lat!, lng: m.lng! } : null);
  return { lat: c?.lat ?? null, lng: c?.lng ?? null, url: m.url };
}).refine((m) => m.url !== null || m.lat !== null, { message: 'map_invalid' });

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** SEO-B: one row of the structured opening hours (days 0–6, from < to). */
const openingRowSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).transform((d) => [...new Set(d)]),
  opens: z.string().regex(HHMM),
  closes: z.string().regex(HHMM),
}).refine((r) => r.opens < r.closes, { message: 'hours_order' });

const navEntrySchema = z.union([
  z.object({ kind: z.enum(fixedKinds) }).strict(),
  z.object({ pageId: z.number().int().positive() }).strict(),
  z.object({ link: siteLinkSchema }).strict(),
]);

export const settingsWriteSchema = z.object({
  enabled: z.boolean(),
  themeKey: z.enum(SITE_THEME_KEYS),
  tokens: siteThemeChoiceSchema,
  langs: pageLangsSchema,
  header: z.object({
    nav: z.array(navEntrySchema).max(12), cta: siteLinkSchema.nullable(), staffLogin: z.boolean(),
    /** Phase 4 (W7): «بوابة أولياء الأمور» → /portal/login in the site header, drawn only while the portal is open (absent = off) */
    portalLogin: z.boolean().optional(),
  }),
  footer: z.object({ text: lText(500), links: z.array(siteLinkSchema).max(12) }),
  contact: z.object({
    address: lText(300),
    phones: z.array(phoneTextSchema).max(5),
    whatsapp: whatsappSchema.nullable(),
    email: z.email().max(200).nullable(),
    map: mapSchema.nullable(),
    hours: lText(300),
    /** SEO-B: «المدينة أو الحي» (JSON-LD addressLocality) and the structured hours (openingHoursSpecification) */
    city: lText(CENTER_SEO_LIMITS.cityMax).optional(),
    openingHours: z.array(openingRowSchema).max(CENTER_SEO_LIMITS.openingHoursRows).optional(),
  }),
  social: z.object({
    facebook: httpsOn(SOCIAL_HOSTS.facebook).nullable(),
    instagram: httpsOn(SOCIAL_HOSTS.instagram).nullable(),
    youtube: httpsOn(SOCIAL_HOSTS.youtube).nullable(),
    tiktok: httpsOn(SOCIAL_HOSTS.tiktok).nullable(),
    x: httpsOn(SOCIAL_HOSTS.x).nullable(),
  }),
  seoDefaults: z.object({
    /** SEO-B: one description limit — 160 in the builder, here and in the rendered meta tag */
    description: lText(CENTER_SEO_LIMITS.descriptionMax),
    ogImageMediaId: z.number().int().positive().nullable(),
    verification: z.array(z.object({ name: z.enum(VERIFICATION_META_NAMES), value: z.string().regex(VERIFICATION_VALUE_RE) })).max(VERIFICATION_META_NAMES.length),
  }),
  canonicalDomain: z.string().trim().toLowerCase().max(253).nullable(),
  notFoundText: lText(300),
  unavailableText: lText(300),
  showFees: z.boolean(),
  showSeats: z.boolean(),
  autoPublishGroups: z.boolean(),
  poweredBy: z.boolean(),
}).partial();
export type SettingsWriteInput = z.infer<typeof settingsWriteSchema>;

/* ------------------------------------------------------------------ pages */

export const createPageSchema = z.object({
  kind: z.enum(CENTER_PAGE_KINDS),
  slug: z.string().trim().max(CENTER_SITE_LIMITS.slugMax).optional(),
  title: lText(120),
});
export type CreatePageInput = z.infer<typeof createPageSchema>;

/** PUT pageDraft: `draft` is checked by validateCenterDoc (precise error codes), the rest here. */
export const savePageDraftSchema = z.object({
  draft: z.unknown(),
  title: lText(120).optional(),
  nav: pageNavSchema.optional(),
  langs: pageLangsSchema.optional(),
  slug: centerSlugSchema.optional(),
});
export type SavePageDraftInput = z.infer<typeof savePageDraftSchema>;

export const publishPageSchema = z.object({ draftRev: z.number().int().min(0), note: z.string().trim().max(300).nullish() });
export type PublishPageInput = z.infer<typeof publishPageSchema>;

/** POST API.website.publish: the site's settings / theme into a new snapshot; `rollback` = back to the previous one. */
export const publishSiteSchema = z.object({ rollback: z.boolean().optional() }).nullish().transform((v): CenterSitePublishRequest => v ?? {});
export type PublishSiteInput = z.infer<typeof publishSiteSchema>;

export const starterSchema = z.object({ themeKey: z.enum(SITE_THEME_KEYS), overwrite: z.boolean().optional() });
export type StarterInput = z.infer<typeof starterSchema>;

interface ZodIssueLike {
  path: PropertyKey[];
  message: string;
  code: string;
}
const issuesOf = (issues: readonly ZodIssueLike[]) =>
  issues.slice(0, 50).map((i) => ({ path: i.path.map(String).join('.'), code: i.code === 'custom' ? i.message : i.code }));

/**
 * A center page document from a request (draft save), validated against the CENTER block catalog: 422
 * cms_unknown_block names the first unknown block type (a platform block such as `pricing-table` included), 413
 * cms_doc_too_large the size, 422 cms_invalid_section every other schema problem (`details.issues`).
 */
export function validateCenterDoc(raw: unknown): CenterPageDoc {
  const doc = (raw ?? {}) as { sections?: unknown; seo?: unknown };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(doc.sections)) {
    throw cmsError('cms_invalid_section', { issues: [{ path: 'sections', code: 'invalid_type' }] });
  }
  if (jsonBytes(raw) > CENTER_SITE_LIMITS.maxDocBytes) throw cmsError('cms_doc_too_large', { maxBytes: CENTER_SITE_LIMITS.maxDocBytes });
  if (doc.sections.length > CENTER_SITE_LIMITS.maxSections) {
    throw cmsError('cms_invalid_section', { issues: [{ path: 'sections', code: 'too_big' }], maxSections: CENTER_SITE_LIMITS.maxSections });
  }
  doc.sections.forEach((s, index) => {
    const type = (s as { type?: unknown } | null)?.type;
    if (!CENTER_BLOCK_CATALOG.isBlockType(type)) throw cmsError('cms_unknown_block', { index, type: typeof type === 'string' ? type.slice(0, 40) : null });
  });
  const r = CENTER_BLOCK_CATALOG.parsePageDoc({ sections: doc.sections, seo: doc.seo ?? emptySeo() });
  if (r.success) return r.data;
  if (r.error.issues.some((i) => i.message === 'cms_doc_too_large')) throw cmsError('cms_doc_too_large', { maxBytes: CENTER_SITE_LIMITS.maxDocBytes });
  throw cmsError('cms_invalid_section', { issues: issuesOf(r.error.issues) });
}

/**
 * A stored center document as the editor / renderer gets it: the parsed one, or — when a stored row no longer parses
 * (a later catalog change) — its sections as they are (publish refuses them).
 */
export function storedCenterDoc(raw: unknown): { doc: CenterPageDoc; valid: boolean } {
  const { _meta: _ignored, title: _title, ...rest } = (raw ?? {}) as Record<string, unknown>;
  const r = CENTER_BLOCK_CATALOG.parsePageDoc(rest);
  if (r.success) return { doc: r.data, valid: true };
  const sections = Array.isArray(rest['sections']) ? (rest['sections'] as CenterSection[]) : [];
  const seo = (rest['seo'] && typeof rest['seo'] === 'object' ? rest['seo'] : emptySeo()) as CenterPageDoc['seo'];
  return { doc: { sections, seo }, valid: false };
}

/* ------------------------------------------------------------------ teachers and groups */

/** SEO-B: a course / teacher page's own SEO (title ≤ 60, description ≤ 160 per language, noindex). */
export const itemSeoSchema = z.object({
  title: lText(CENTER_SEO_LIMITS.titleMax),
  description: lText(CENTER_SEO_LIMITS.descriptionMax),
  noindex: z.boolean(),
});

export const teacherProfileWriteSchema = z.object({
  visible: z.boolean(),
  slug: centerSlugSchema,
  displayName: lText(80),
  headline: lText(120),
  bio: lText(5000),
  photoMediaId: z.number().int().positive().nullable(),
  photoConsent: z.boolean(),
  qualifications: z.array(lText(120)).max(12),
  yearsExperience: z.number().int().min(0).max(80).nullable(),
  sort: z.number().int().min(0).max(10_000),
  seo: itemSeoSchema,
}).partial();
export type TeacherProfileInput = z.infer<typeof teacherProfileWriteSchema>;

export const groupPublicWriteSchema = z.object({
  visible: z.boolean(),
  slug: centerSlugSchema,
  title: lText(120),
  description: lText(2000),
  coverMediaId: z.number().int().positive().nullable(),
  showFee: z.boolean().nullable(),
  sort: z.number().int().min(0).max(10_000),
  seo: itemSeoSchema,
}).partial();
export type GroupPublicInput = z.infer<typeof groupPublicWriteSchema>;

/* ------------------------------------------------------------------ inquiries (POST API.publicSite.inquiries) */

/** A person's name: one line, no markup characters. */
const nameText = (min: number) => z.string().max(SITE_INQUIRY_LIMITS.nameMax + 20)
  .transform((v) => cleanText(v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(min, { error: 'required' }).max(SITE_INQUIRY_LIMITS.nameMax));
const optId = z.coerce.number().int().positive().max(2_147_483_647).nullish().catch(null).transform((v) => v ?? null);
const optPhone = z.union([z.literal(''), EgMobileSchema]).nullish().transform((v) => v || null);

export const inquirySchema = z.object({
  kind: z.enum(SITE_INQUIRY_KINDS),
  studentName: nameText(2),
  guardianName: nameText(0).nullish().transform((v) => v || null),
  phone: EgMobileSchema,
  guardianPhone: optPhone,
  gradeId: optId,
  subjectId: optId,
  courseSlug: z.string().trim().max(CENTER_SITE_LIMITS.slugMax).nullish().transform((v) => (v && CENTER_SLUG_RE.test(v) ? v : null)),
  message: z.string().max(SITE_INQUIRY_LIMITS.messageMax + 100).nullish()
    .transform((v) => (v ? cleanText(v, true).trim().slice(0, SITE_INQUIRY_LIMITS.messageMax) : null) || null),
  sourcePath: SourcePathSchema,
  utm: UtmSchema,
  lang: LangSchema,
  consent: z.literal(true, { error: 'consent_required' }),
  website: z.string().max(200).nullish(),
  formToken: z.string().max(200).nullish(),
});
export type InquiryInput = z.infer<typeof inquirySchema>;

const truthy = (v: unknown): boolean => v === true || v === 'on' || v === '1' || v === 'true' || v === 'yes';
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The flat fields of the no-JS form post (urlencoded) as a SiteInquiryRequest. */
export function inquiryFromForm(f: Record<string, unknown>): Record<string, unknown> {
  const utm = Object.fromEntries(['source', 'medium', 'campaign', 'term', 'content'].map((k) => [k, str(f[`utm_${k}`])]).filter(([, v]) => v));
  return {
    kind: str(f['kind']) ?? 'inquiry', studentName: str(f['studentName']), guardianName: str(f['guardianName']) || null,
    phone: str(f['phone']), guardianPhone: str(f['guardianPhone']) || null,
    gradeId: str(f['gradeId']) || null, subjectId: str(f['subjectId']) || null, courseSlug: str(f['courseSlug']) || null,
    // a page path that is not this site's is dropped (the 303 goes to /contact then), not a reason to lose the request
    message: str(f['message']) || null, sourcePath: SourcePathSchema.safeParse(str(f['sourcePath']) || null).data ?? null,
    utm: { ...utm, gclid: str(f['gclid']), fbclid: str(f['fbclid']) }, lang: str(f['lang']) === 'en' ? 'en' : 'ar',
    consent: truthy(f['consent']) ? true : false, website: str(f['website']) ?? null, formToken: str(f['formToken']) ?? null,
  };
}
