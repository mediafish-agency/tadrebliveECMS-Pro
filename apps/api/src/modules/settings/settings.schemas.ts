import { z } from 'zod';
import { GOVERNORATES, PAYMENT_METHODS, normalizeEgMobile, normalizeEgPhone } from '@ecms/shared';

const listPref = z.object({
  columns: z.array(z.string().max(64)).max(100).optional(),
  order: z.string().max(200).optional(),
}).strict();

/** PATCH /api/settings/me — partial UserSettings. `listPrefs` merges per model (null removes a model). */
export const UserSettingsPatchSchema = z.object({
  lang: z.enum(['ar', 'en']),
  numerals: z.enum(['latn', 'arab']),
  theme: z.enum(['light', 'dark', 'system']),
  density: z.enum(['comfortable', 'compact']),
  pageSize: z.number().int().min(10).max(200),
  // in-app route only (no protocol-relative / external redirects)
  home: z.string().max(200).regex(/^\/(?!\/)[^\s]*$/, 'invalid_home'),
  sidebarCollapsed: z.boolean(),
  listPrefs: z.record(z.string().max(64), listPref.nullable()),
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
const PAYMENT_METHOD_VALUES = PAYMENT_METHODS.map((m) => m.value) as [string, ...string[]];
const GOVERNORATE_VALUES = GOVERNORATES.map((g) => g.value) as [string, ...string[]];

/** PATCH /api/settings/center — partial CenterSettings (currency/timezone are fixed). */
export const CenterSettingsPatchSchema = z.object({
  nameAr: text(120).min(2),
  nameEn: nullableText(120),
  logoUrl: z.string().trim().max(500).regex(/^(https:\/\/|\/)\S*$/, 'invalid_url').nullable(),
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
  receiptPaper: z.enum(['a5', '80mm']),
  paymentMethods: z.array(z.enum(PAYMENT_METHOD_VALUES)).min(1).refine((m) => new Set(m).size === m.length, 'duplicate_methods'),
  showPiasters: z.boolean(),
  defaultPlanId: z.number().int().positive().nullable(),
  waAbsenceTemplate: nullableText(1000),
  waDueTemplate: nullableText(1000),
}).partial().strict().refine(
  (s) => !s.academicYearStart || !s.academicYearEnd || s.academicYearStart < s.academicYearEnd,
  { message: 'year_end_before_start', path: ['academicYearEnd'] },
);
export type CenterSettingsPatch = z.infer<typeof CenterSettingsPatchSchema>;
