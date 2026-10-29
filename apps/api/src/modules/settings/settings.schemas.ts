import { z } from 'zod';
import { GOVERNORATES, MARKS_LIMITS, MUTABLE_CATEGORIES, NOTIF_LIMITS, POS_LIMITS, STAFF_PAYMENT_METHODS, RECEIPT_PAPERS, TOUR_LIMITS, normalizeEgMobile, normalizeEgPhone } from '@ecms/shared';

const listPref = z.object({
  columns: z.array(z.string().max(64)).max(100).optional(),
  order: z.string().max(200).optional(),
}).strict();

// in-app route only (no protocol-relative / external redirects; a backslash counts as a slash in browsers)
const inAppPath = (max: number, code: string) => z.string().max(max).regex(/^\/(?![/\\])[^\s\\]*$/, code);
const unique = <T>(a: T[]) => new Set(a).size === a.length;

const notificationPrefs = z.object({
  muted: z.array(z.enum(MUTABLE_CATEGORIES)).max(MUTABLE_CATEGORIES.length).refine(unique, 'duplicate_categories'),
  desktop: z.boolean(),
}).partial().strict();

const navPin = z.object({
  id: z.string().min(1).max(40),
  url: inAppPath(NOTIF_LIMITS.pinUrlMax, 'invalid_url'),
  label: z.string().trim().min(1).max(NOTIF_LIMITS.pinLabelMax),
  icon: z.string().regex(/^[a-z0-9-]{1,40}$/, 'invalid_icon'),
  kind: z.enum(['page', 'filter']),
}).strict();

const nav = z.object({
  /** menu section key → open; null forgets the key */
  open: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'invalid_key'), z.boolean().nullable())
    .refine((o) => Object.keys(o).length <= NOTIF_LIMITS.navOpenKeysMax, 'too_many_keys'),
  pins: z.array(navPin).max(NOTIF_LIMITS.pinsMax).refine((p) => unique(p.map((x) => x.id)), 'duplicate_pins'),
}).partial().strict();

/**
 * «الجولة الإرشادية» — a TourStatePatch (@ecms/shared tours.ts), here and in PATCH /api/portal/me/tours: `auto` / `invite`
 * replace, `seen` merges per tour id (null forgets it). Bounded: at most TOUR_LIMITS.seenMax ids of tour-id shape per
 * request; ids that are not tours are DROPPED by mergeTourState (not refused: an older page may know a retired id).
 */
export const TourStatePatchSchema = z.object({
  auto: z.boolean(),
  invite: z.enum(['pending', 'done']),
  seen: z.record(
    z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'invalid_tour'),
    z.object({ v: z.number().int().min(1).max(TOUR_LIMITS.versionMax), s: z.enum(['done', 'skipped']) }).strict().nullable(),
  ).refine((o) => Object.keys(o).length <= TOUR_LIMITS.seenMax, 'too_many_tours'),
}).partial().strict();

/**
 * PATCH /api/settings/me — partial UserSettings. `listPrefs` merges per model (null removes a model),
 * `notificationPrefs` per field, `nav.open` per key (null removes a key); `nav.pins` replaces the list.
 */
export const UserSettingsPatchSchema = z.object({
  lang: z.enum(['ar', 'en']),
  numerals: z.enum(['latn', 'arab']),
  theme: z.enum(['light', 'dark', 'system']),
  density: z.enum(['comfortable', 'compact']),
  pageSize: z.number().int().min(10).max(200),
  home: inAppPath(200, 'invalid_home'),
  sidebarCollapsed: z.boolean(),
  listPrefs: z.record(z.string().max(64), listPref.nullable()),
  notificationPrefs,
  nav,
  tours: TourStatePatchSchema,
}).partial().strict();
export type UserSettingsPatch = z.infer<typeof UserSettingsPatchSchema>;

const text = (max: number) => z.string().trim().max(max);
const nullableText = (max: number) => text(max).transform((s) => s || null).nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const weekday = z.number().int().min(0).max(6);
const codePrefix = z.string().trim().regex(/^[A-Za-z]{0,6}$/, 'invalid_prefix');
const phone = (normalize: (v: unknown) => string | null, code: string) =>
  z.string().trim().nullable().transform((v, c) => {
    if (!v) return null;
    const n = normalize(v);
    if (!n) c.addIssue({ code: 'custom', message: code });
    return n;
  });
/** A default mark maximum: > 0, ≤ MARKS_LIMITS.maxScoreMax, at most 2 decimals (numeric(6,2)). */
const markMax = z.number().positive().max(MARKS_LIMITS.maxScoreMax)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'two_decimals');
// the center's method picker offers what staff record (D4: never a system method such as carrier_cod)
const PAYMENT_METHOD_VALUES = STAFF_PAYMENT_METHODS.map((m) => m.value) as [string, ...string[]];
const GOVERNORATE_VALUES = GOVERNORATES.map((g) => g.value) as [string, ...string[]];

/** PATCH /api/settings/center — partial CenterSettings (currency/timezone are fixed). */
export const CenterSettingsPatchSchema = z.object({
  nameAr: text(120).min(2),
  nameEn: nullableText(120),
  /** accepted and ignored: logo_url follows the uploaded logo (PUT / DELETE API.settings.centerLogo) */
  logoUrl: z.string().max(500).nullable(),
  brand: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'invalid_color').nullable(),
  phone: phone(normalizeEgPhone, 'invalid_phone'),
  whatsapp: phone(normalizeEgMobile, 'invalid_mobile'),
  address: nullableText(300),
  governorate: z.enum(GOVERNORATE_VALUES).nullable(),
  weekStart: weekday,
  workingDays: z.array(weekday).min(1).max(7).refine((d) => new Set(d).size === d.length, 'duplicate_days'),
  academicYearStart: isoDate.nullable(),
  academicYearEnd: isoDate.nullable(),
  defaultSessionMinutes: z.number().int().min(15).max(600),
  lateAfterMin: z.number().int().min(0).max(180),
  sessionHorizonDays: z.number().int().min(7).max(120),
  graceDays: z.number().int().min(0).max(60),
  studentCodePrefix: codePrefix,
  receiptPrefix: codePrefix,
  receiptFooter: nullableText(500),
  receiptPaper: z.enum(RECEIPT_PAPERS),
  paymentMethods: z.array(z.enum(PAYMENT_METHOD_VALUES)).min(1).refine((m) => new Set(m).size === m.length, 'duplicate_methods'),
  showPiasters: z.boolean(),
  defaultPlanId: z.number().int().positive().nullable(),
  waAbsenceTemplate: nullableText(1000),
  waDueTemplate: nullableText(1000),
  waResultTemplate: nullableText(1000),
  waResultStudentTemplate: nullableText(1000),
  waExamTemplate: nullableText(1000),
  waExamStudentTemplate: nullableText(1000),
  marksRecitationEnabled: z.boolean(),
  marksHomeworkEnabled: z.boolean(),
  marksRecitationMax: markMax,
  marksHomeworkMax: markMax,
  /** «الحضور الذاتي: قبل بدء الحصة بـ (دقيقة)» */
  selfCheckinBeforeMin: z.number().int().min(0).max(POS_LIMITS.selfCheckinBeforeMax),
}).partial().strict().refine(
  (s) => !s.academicYearStart || !s.academicYearEnd || s.academicYearStart < s.academicYearEnd,
  { message: 'year_end_before_start', path: ['academicYearEnd'] },
);
export type CenterSettingsPatch = z.infer<typeof CenterSettingsPatchSchema>;
