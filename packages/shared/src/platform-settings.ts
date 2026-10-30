/**
 * `platform_settings` (platform DB, docs/SAAS-DESIGN.md §2.1): one row per key, `value` jsonb validated by the zod schema
 * of its key (GET|PUT API.platform.settings(key), /admin/settings/*). Default rows are written by platform migration 0002;
 * a missing or invalid row reads as its default.
 *
 * `ecms_site_ro` (the ecms-site renderer) can SELECT this table, so NO schema here may hold a secret: secrets live
 * write-only in `platform_secrets` (PLATFORM_SECRET_KEYS). A unit test (platform-settings.spec.ts) fails on any
 * secret-like key.
 */
import { z } from 'zod';
import { DEFAULT_LIFECYCLE, ENFORCEMENT_MODES, OTP_CHANNELS, SIGNUP_LIMITS, SIGNUP_MODES } from './commerce.js';
import { SAAS_BILLING_MODES } from './saas-orders.js';
import type { DesktopReleaseSetting } from './desktop.js';
import { MOBILE_PLATFORMS, SEMVER_RE, compareSemver, isStoreUrl, type AppReleaseSetting, type AppsPlatformSetting, type MobilePlatform } from './mobile.js';
import { SALES_ALERT_DEFAULT_PHONE, isSalesPhone } from './sales.js';

const lText = (max: number) => z.object({ ar: z.string().max(max), en: z.string().max(max) });
const days = (max: number) => z.number().int().min(0).max(max);

export const SignupSettingsSchema = z.object({
  mode: z.enum(SIGNUP_MODES),
  /** above these, a new signup switches to assisted */
  hourlyCap: z.number().int().min(0).max(1000),
  dailyCap: z.number().int().min(0).max(10_000),
});

export const LifecycleSettingsSchema = z.object({
  trialDays: days(90),
  trialGraceDays: days(60),
  paidGraceDays: days(60),
  readOnlyDays: days(90),
  lockedDays: days(365),
  cancelledReadOnlyDays: days(365),
  renewalLeadDaysMonthly: days(28),
  renewalLeadDaysYearly: days(60),
  offeredMinDays: days(30),
});

export const EnforcementSettingsSchema = z.enum(ENFORCEMENT_MODES);

/** The Odoo environment is NOT here: it comes only from the env var ODOO_ENV (shown read-only). */
export const BillingSettingsSchema = z.object({
  enabled: z.boolean(),
  /** with ODOO_ENV=test in a production deployment, only these centers can be invoiced (owner only) */
  testTenantIds: z.array(z.number().int().positive()).max(50),
  /**
   * Cart payments (docs/CART-PAYMENTS-PLAN.md, C0): `invoice` (the Phase 2 flow, the default — a stored Phase 2 row
   * without the key reads as it) or `cart` (an Odoo order, every Fawry method hosted in ECMS). Switching is B4's
   * (platform/settings/billing-rule.ts + commerce/billing/mode-switch.ts).
   */
  mode: z.enum(SAAS_BILLING_MODES).default('invoice'),
});

/** A vendor's test-event code (Meta Test Events, TikTok Test Events): `TEST` + digits; null = live events. */
const testCode = z.string().regex(/^TEST\d{3,10}$/).nullable();

/**
 * Public ids only; the GA4 api_secret, the Meta CAPI token and the TikTok Events API token are platform_secrets.
 * Phase 7 (P7-B, docs/PHASE7-PLAN.md §B.1) adds TikTok, Google Ads, the test codes and `browserTags`, the master switch
 * of ALL third-party JavaScript: with it off (the default) no vendor script loads anywhere, whatever the vendor switches
 * say — the server relay (GA4 MP, Meta CAPI, TikTok Events API) follows only the vendor switches. Every new field has a
 * zod default, so a stored Phase 6 row stays valid without a migration.
 */
export const AnalyticsSettingsSchema = z.object({
  ga4Id: z.string().regex(/^G-[A-Z0-9]{4,20}$/).nullable(),
  pixelId: z.string().regex(/^\d{5,20}$/).nullable(),
  ga4Enabled: z.boolean(),
  metaEnabled: z.boolean(),
  tiktokPixelId: z.string().regex(/^[A-Z0-9]{20}$/).nullable().default(null),
  tiktokEnabled: z.boolean().default(false),
  gadsId: z.string().regex(/^AW-\d{6,12}$/).nullable().default(null),
  gadsEnabled: z.boolean().default(false),
  browserTags: z.boolean().default(false),
  testCodes: z.object({ meta: testCode, tiktok: testCode }).default({ meta: null, tiktok: null }),
});

/** The SMS text must carry the code placeholder. */
export const OTP_CODE_PLACEHOLDER = '{{code}}';
const smsText = z.string().min(10).max(300).refine((s) => s.includes(OTP_CODE_PLACEHOLDER), { message: 'otp_template_code' });

export const OtpSettingsSchema = z.object({
  ttlSec: z.number().int().min(60).max(900),
  /** the portal's channel order (signup always tries SMS first) */
  portalChannels: z.array(z.enum(OTP_CHANNELS)).min(1).max(2),
  /** daily budgets per purpose; the portal's is per center per day */
  budgets: z.object({
    signup: z.number().int().min(0).max(100_000),
    find_center: z.number().int().min(0).max(100_000),
    portalPerCenterDaily: z.number().int().min(0).max(100_000),
  }),
  /** an ops alert when a purpose has used this share of its budget */
  alertAtPct: z.number().int().min(1).max(100),
  smsTemplate: z.object({ ar: smsText, en: smsText }),
});

export const BrandSettingsSchema = z.object({
  productName: lText(60),
  /** «التواصل معنا» / sales click-to-chat: digits only, international format (e.g. 2010…) */
  salesWhatsApp: z.string().regex(/^\d{10,15}$/).nullable(),
  supportEmail: z.email().nullable(),
});

/**
 * «بوابة الطلاب وأولياء الأمور» (Phase 4, portal.ts PortalPlatformSetting): which centers the portal exists for — every
 * center, or the listed ones (the pilot). Default: none, so a deployed portal changes nothing until the platform lists a
 * center; clearing it closes every portal at once. No platform migration: a missing row reads as the default.
 */
export const PortalPlatformSettingsSchema = z.object({
  allCenters: z.boolean(),
  tenantIds: z.array(z.number().int().positive()).max(500).refine((a) => new Set(a).size === a.length, { message: 'duplicate' }),
});

/**
 * «واتساب للأعمال» (Phase 5, whatsapp.ts WhatsappPlatformSetting): which centers may connect their own WhatsApp Business
 * number — every center, or the listed ones (the pilot: demo). Default: none, so the release changes nothing until the
 * platform lists a center; clearing it sends every center back to wa.me and the central OTP at once. No platform
 * migration: a missing row reads as the default.
 */
export const WhatsappPlatformSettingsSchema = z.object({
  allCenters: z.boolean(),
  tenantIds: z.array(z.number().int().positive()).max(500).refine((a) => new Set(a).size === a.length, { message: 'duplicate' }),
});

const centerList = z.array(z.number().int().positive()).max(500).refine((a) => new Set(a).size === a.length, { message: 'duplicate' });
const HHMM = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

/**
 * «التعلّم» (Phase 9, learning/availability.ts LearningPlatformSetting; docs/PHASE9-LMS-PLAN.md §2.5): which centers have
 * the native LMS (every center, or the listed ones — the pilot: demo), which of them protected video (P2), and the
 * transcoding worker's controls (P2: the console's pause, the off-peak window in Africa/Cairo, the day duty, the queue
 * share). Default: none, so a release changes nothing until the platform lists a center. No platform migration: a
 * missing row reads as the default; every nested field has a zod default (a stored `{allCenters, tenantIds}` parses).
 * Saving it queues a site refresh for the centers whose availability changed (the `/learn` catalog appears or goes).
 * Phase 10: `byPlan` (default false — Phase 9's rule) makes `allCenters` (and `video.allCenters`) mean «every center
 * whose plan includes it» (saas-plans.ts centerEntitlements; learning/availability.ts); `tenantIds` stay the exceptions.
 */
export const LearningPlatformSettingsSchema = z.object({
  allCenters: z.boolean(),
  tenantIds: centerList,
  byPlan: z.boolean().default(false),
  video: z.object({ allCenters: z.boolean(), tenantIds: centerList }).default({ allCenters: false, tenantIds: [] }),
  worker: z.object({
    paused: z.boolean().default(false),
    offPeak: z.object({ from: HHMM, to: HHMM }).default({ from: '23:00', to: '08:00' }),
    dayDuty: z.number().min(0).max(1).default(0.5),
    maxQueuedPerCenter: z.number().int().min(1).max(100).default(10),
  }).default({ paused: false, offPeak: { from: '23:00', to: '08:00' }, dayDuty: 0.5, maxQueuedPerCenter: 10 }),
});

/**
 * «تطبيق ECMS Pro» (Phase 8, mobile.ts AppsPlatformSetting; docs/PHASE8-APPS-PLAN.md D12): the pilot list of the app
 * (staff, kiosk, portal — every center, or the listed ones), push (FCM; a center must also be listed) and the optional
 * phone directory of «نسيت عنوان المركز؟» (P8-A5; OFF until the DPIA update and the owner's and the lawyer's yes).
 * Default: nothing on, so a release changes nothing until the platform lists a center; clearing `mobile` closes the app
 * everywhere at once (the guards' live check; each API process caches the setting ≤ 60 s). No platform migration: a
 * missing row reads as the default; every field has a zod default.
 */
export const AppsSettingsSchema = z.object({
  mobile: z.object({ allCenters: z.boolean(), tenantIds: centerList }).default({ allCenters: false, tenantIds: [] }),
  push: z.boolean().default(false),
  directory: z.boolean().default(false),
}) satisfies z.ZodType<AppsPlatformSetting, unknown>;

const semverOrNull = z.string().regex(SEMVER_RE).nullable();
const releaseOf = (platform: MobilePlatform) => z.object({
  latest: semverOrNull,
  min: semverOrNull,
  soft: semverOrNull,
  storeUrl: z.string().max(300).refine((u) => isStoreUrl(platform, u), { message: 'store_url' }).nullable(),
}).refine((r) => !(r.min && r.latest) || compareSemver(r.min, r.latest) <= 0, { message: 'min_above_latest', path: ['min'] })
  .refine((r) => !(r.soft && r.latest) || compareSemver(r.soft, r.latest) <= 0, { message: 'soft_above_latest', path: ['soft'] })
  .refine((r) => !(r.min && r.soft) || compareSemver(r.min, r.soft) <= 0, { message: 'min_above_soft', path: ['min'] });
const NO_RELEASE = { latest: null, min: null, soft: null, storeUrl: null };

/**
 * The app's update gate (Phase 8 §2.10, mobile.ts appVersionStatus): per platform the latest, the minimum (below it the
 * app shows a full-screen «تحديث» wall) and the soft threshold (below it a dismissible card), the store page (https on
 * play.google.com / apps.apple.com only) and the release notes. Edited in the console's «التطبيقات». Default: all null
 * → every version is `ok`. No migration (a missing row reads as the default).
 */
export const AppReleaseSettingsSchema = z.object({
  android: releaseOf('android').default(NO_RELEASE),
  ios: releaseOf('ios').default(NO_RELEASE),
  notes: lText(500).nullable().default(null),
}) satisfies z.ZodType<AppReleaseSetting, unknown>;
/**
 * The desktop app (desktop.ts, D1): `min` — below it the app says it must update; `downloads` — the web app's and the login
 * page's «تطبيق الكمبيوتر» links. Edited in the console's «تطبيق ECMS Pro». Default: no minimum, links off. No platform
 * migration: a missing row reads as the default.
 */
export const DesktopReleaseSettingsSchema = z.object({
  min: semverOrNull,
  downloads: z.boolean(),
}) satisfies z.ZodType<DesktopReleaseSetting, unknown>;

/** The app platforms the release setting covers (one entry each). */
export const APP_RELEASE_PLATFORMS = MOBILE_PLATFORMS;

/**
 * «تنبيه المبيعات» (sales.ts; owner decision 2026-10-24): `trialAlert` — when a self-serve signup reaches `done`, ONE
 * WhatsApp-or-SMS message through mediafish (template `sales_new_trial`) to `phone`, so sales can call the new center
 * within 24 h. Off by default. The phone is E.164 (an Egyptian one a mobile: isSalesPhone); switching the alert on needs
 * one. Edited with «التسجيل الذاتي» in the console. No platform migration: a missing row reads as the default.
 * `activationNudges` (owner decision 2026-10-30) — the getting-started messages to the owners of new trials; off by
 * default, and a row saved before it existed reads as off.
 */
export const SalesSettingsSchema = z.object({
  trialAlert: z.object({
    enabled: z.boolean(),
    phone: z.string().max(16).refine(isSalesPhone, { message: 'sales_phone' }).nullable(),
  }).refine((a) => !a.enabled || a.phone !== null, { message: 'sales_phone_required', path: ['phone'] }),
  activationNudges: z.object({ enabled: z.boolean() }).default({ enabled: false }),
});

/**
 * «إعادة تهيئة بيانات المركز» (center-wipe.ts; owner decision 2026-10-27): `owner` — the center owner's own reset in the
 * center's settings. Off by default, so the console's reset and delete are proven first; the console's actions never
 * depend on it. No platform migration: a missing row reads as the default.
 */
export const CenterResetSettingsSchema = z.object({
  owner: z.boolean(),
});

/** Written once by migration 0002 (`to_jsonb(now())`): centers created before it are founding centers. */
export const FoundingCutoffSchema = z.iso.datetime({ offset: true });

export const PLATFORM_SETTINGS_SCHEMAS = {
  signup: SignupSettingsSchema,
  lifecycle: LifecycleSettingsSchema,
  enforcement: EnforcementSettingsSchema,
  billing: BillingSettingsSchema,
  analytics: AnalyticsSettingsSchema,
  otp: OtpSettingsSchema,
  brand: BrandSettingsSchema,
  portal: PortalPlatformSettingsSchema,
  whatsapp: WhatsappPlatformSettingsSchema,
  learning: LearningPlatformSettingsSchema,
  apps: AppsSettingsSchema,
  app_release: AppReleaseSettingsSchema,
  desktop_release: DesktopReleaseSettingsSchema,
  sales: SalesSettingsSchema,
  centerReset: CenterResetSettingsSchema,
  founding_cutoff: FoundingCutoffSchema,
} as const;

export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS_SCHEMAS;
export const PLATFORM_SETTING_KEYS = Object.keys(PLATFORM_SETTINGS_SCHEMAS) as PlatformSettingKey[];
export type PlatformSettings = { [K in PlatformSettingKey]: z.infer<(typeof PLATFORM_SETTINGS_SCHEMAS)[K]> };
/** What a writer may pass: keys with a zod default (e.g. `billing.mode`) may be left out and read as the default. */
export type PlatformSettingsInput = { [K in PlatformSettingKey]: z.input<(typeof PLATFORM_SETTINGS_SCHEMAS)[K]> };

/** Keys an admin edits in /admin/settings (founding_cutoff is written once by the migration and never edited). */
export const EDITABLE_PLATFORM_SETTING_KEYS = PLATFORM_SETTING_KEYS.filter((k) => k !== 'founding_cutoff');

/**
 * The default value of every key (migration 0002 inserts the same rows, `ON CONFLICT DO NOTHING`; 0003 moves the
 * stored Arabic OTP SMS template to today's one-SMS text when it was still 0002's). Signup starts `off`:
 * the owner opens it (assisted, then instant at M1.3) from /admin/settings/signup.
 */
export const DEFAULT_PLATFORM_SETTINGS: Readonly<Omit<PlatformSettings, 'founding_cutoff'>> = {
  signup: { mode: 'off', hourlyCap: SIGNUP_LIMITS.hourlyCap, dailyCap: SIGNUP_LIMITS.dailyCap },
  lifecycle: { ...DEFAULT_LIFECYCLE },
  enforcement: 'off',
  billing: { enabled: false, testTenantIds: [], mode: 'invoice' },
  analytics: {
    ga4Id: null, pixelId: null, ga4Enabled: false, metaEnabled: false, tiktokPixelId: null, tiktokEnabled: false, gadsId: null, gadsEnabled: false,
    browserTags: false, testCodes: { meta: null, tiktok: null },
  },
  otp: {
    ttlSec: 300,
    portalChannels: ['whatsapp', 'sms'],
    budgets: { signup: 300, find_center: 300, portalPerCenterDaily: 50 },
    alertAtPct: 80,
    // one SMS: Arabic is UCS-2 (70 characters a part), 68 with the 6-digit code (platform migration 0003 moves a
    // stored 0002 default to this text)
    smsTemplate: {
      ar: 'رمز التحقق في ECMS Pro: {{code}}. صالح لمدة 5 دقائق، لا تشاركه مع أحد.',
      en: 'Your ECMS Pro verification code is {{code}}. It is valid for 5 minutes. Do not share it with anyone.',
    },
  },
  brand: { productName: { ar: 'ECMS Pro', en: 'ECMS Pro' }, salesWhatsApp: null, supportEmail: null },
  portal: { allCenters: false, tenantIds: [] },
  whatsapp: { allCenters: false, tenantIds: [] },
  learning: {
    allCenters: false, tenantIds: [], byPlan: false, video: { allCenters: false, tenantIds: [] },
    worker: { paused: false, offPeak: { from: '23:00', to: '08:00' }, dayDuty: 0.5, maxQueuedPerCenter: 10 },
  },
  apps: { mobile: { allCenters: false, tenantIds: [] }, push: false, directory: false },
  app_release: {
    android: { latest: null, min: null, soft: null, storeUrl: null },
    ios: { latest: null, min: null, soft: null, storeUrl: null },
    notes: null,
  },
  desktop_release: { min: null, downloads: false },
  sales: { trialAlert: { enabled: false, phone: SALES_ALERT_DEFAULT_PHONE }, activationNudges: { enabled: false } },
  centerReset: { owner: false },
};

/** Parse a stored value; null when it does not match its key's schema (the caller falls back to the default). */
export function parsePlatformSetting<K extends PlatformSettingKey>(key: K, value: unknown): PlatformSettings[K] | null {
  const r = PLATFORM_SETTINGS_SCHEMAS[key].safeParse(value);
  return r.success ? (r.data as PlatformSettings[K]) : null;
}

/**
 * `platform_secrets.key` (sealed with secret-box `v1.*`, AAD `ecms:platform-secret:<key>`; write-only, never granted to
 * ecms_site_ro). Phase 8: `fcm.service_account` = the Firebase service account's JSON (FCM HTTP v1, A3), written ONLY by
 * `cli/push-credentials.ts set` over stdin (never from the UI: not in ADMIN_SETTABLE_SECRET_KEYS; platform migration
 * 0016 widens the key check).
 */
export const PLATFORM_SECRET_KEYS = ['odoo.secret', 'odoo.callback_secret', 'ga4.api_secret', 'meta.capi_token', 'tiktok.events_token', 'fcm.service_account'] as const;
export type PlatformSecretKey = (typeof PLATFORM_SECRET_KEYS)[number];
/**
 * The secrets an admin may set from /admin (owner only): the analytics ones (Phase 7: the TikTok Events API token; the
 * platform_secrets key check widens in migration 0011_tracking); Odoo keys come from the CLI over stdin.
 */
export const ADMIN_SETTABLE_SECRET_KEYS = ['ga4.api_secret', 'meta.capi_token', 'tiktok.events_token'] as const satisfies readonly PlatformSecretKey[];

/** PUT API.platform.secrets(key) — write-only: the API answers whether a value is set, never the value. */
export interface PlatformSecretWrite {
  value: string;
}
export interface PlatformSecretStatus {
  key: PlatformSecretKey;
  set: boolean;
  /** ISO timestamp */
  updatedAt: string | null;
}

/** PUT API.platform.settings(key): the new value and the version the editor loaded (409 setting_stale otherwise). */
export interface PlatformSettingWrite<K extends PlatformSettingKey = PlatformSettingKey> {
  value: PlatformSettings[K];
  version: number;
}

/** GET API.platform.settings(key) */
export interface PlatformSettingDto<K extends PlatformSettingKey = PlatformSettingKey> {
  key: K;
  value: PlatformSettings[K];
  version: number;
  updatedAt: string | null;
}
