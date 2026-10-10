/**
 * Control-plane database (ecms_platform). Single file on purpose (drizzle-kit loads it standalone).
 * TS property names are camelCase; columns are snake_case via `casing: 'snake_case'`.
 *
 * Sales & marketing (docs/SAAS-DESIGN.md §2.1, migration drizzle/platform/0002_sales_cms.sql, hand-edited to be
 * idempotent): plans / prices / subscriptions («اشتراك المركز»), signups, OTP challenges, handoffs, leads, the CMS, the
 * renderer's epochs, metrics and ops alerts. TS exports of SaaS tables are `saas*` (never bare `plans`: those are
 * student fees); the SQL table names follow the design. ecms_norm() (Arabic search) and the guarded grants to the
 * read-only renderer role `ecms_site_ro` live in the migration.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, doublePrecision, index, integer, jsonb, numeric, pgSequence, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type {
  AccessMode, CmsGlobalKey, CmsMediaMime, CmsMediaSource, CmsMediaVariant, CmsPageKind, CmsPageNav, CmsPageStatus, CmsPostKind, L, Lang, LeadActivityKind,
  LeadKind, LeadStatus, OtpChannel, OtpPurpose, PlatformRole, SaasConsents, SaasPeriod, SaasPlanFeature, SaasUtm, SignupStatus, SitePageDoc,
  SiteSeo, StudentsRange, SubscriptionBillingMode, SubscriptionState, TenantSource,
} from '@ecms/shared';

const ts = () => timestamp({ withTimezone: true });
/** A Cairo calendar date ('YYYY-MM-DD'). */
const day = () => date({ mode: 'string' });
/** EGP, VAT included where the column says gross. */
const money = () => numeric({ precision: 12, scale: 2, mode: 'number' });
/** A bilingual text {ar, en}. */
const lText = () => jsonb().$type<L>();
const emptyL = sql`'{"ar":"","en":""}'::jsonb`;

export const tenants = pgTable('tenants', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  slug: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  status: text().$type<'provisioning' | 'active' | 'suspended' | 'failed' | 'archived'>().notNull().default('provisioning'),
  dbName: text().notNull().unique(),
  /** legacy (expand-only): every new row gets 'trial' and nothing reads it; the SaaS plan is the subscription's */
  plan: text().$type<'trial' | 'basic' | 'pro'>().notNull().default('trial'),
  ownerName: text(),
  ownerPhone: text(),
  limits: jsonb().$type<Record<string, number>>().notNull().default({}),
  settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  provisionSteps: jsonb().$type<{ step: string; state: string }[]>().notNull().default([]),
  schemaVersion: bigint({ mode: 'number' }).notNull().default(0),
  migratedAt: ts(),
  migrationError: text(),
  /** what the center may do (commerce.ts accessFor): written only by the subscription service; cached in TenantRecord */
  access: text().$type<AccessMode>().notNull().default('full'),
  source: text().$type<TenantSource>().notNull().default('console'),
  /** signups.id of a self-serve center */
  signupId: integer(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('tenants_access_chk', sql`${t.access} in ('full','read_only','billing_only')`),
  check('tenants_source_chk', sql`${t.source} in ('console','signup')`),
]);

/**
 * A host a center answers on. Custom domains start as a pending claim (verified_at null) with a random
 * verify_token; the claim is verified once DNS proves that the domain's owner backs THIS center
 * (TXT `_ecms-verify.<domain>` = `ecms-verify=<token>`, see platform/dns-check.ts). Several centers may hold a
 * pending claim on the same domain (one each); only one verified row per domain can exist. verify_token is null
 * for primary subdomains (auto-verified) and for rows created before tokens existed (assigned on first use).
 */
export const tenantDomains = pgTable('tenant_domains', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  domain: text().notNull(),
  kind: text().$type<'subdomain' | 'custom'>().notNull().default('subdomain'),
  isPrimary: boolean().notNull().default(false),
  verifiedAt: ts(),
  verifyToken: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('tenant_domains_verified_domain_uq').on(t.domain).where(sql`${t.verifiedAt} is not null`),
  uniqueIndex('tenant_domains_domain_tenant_uq').on(t.domain, t.tenantId),
  index('tenant_domains_tenant_idx').on(t.tenantId),
]);

export const platformAdmins = pgTable('platform_admins', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  tokenVersion: integer().notNull().default(0),
  failedLogins: integer().notNull().default(0),
  lockedUntil: ts(),
  lastLoginAt: ts(),
  settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  active: boolean().notNull().default(true),
  /** platform-perms.ts; existing admins became owners in 0002 */
  role: text().$type<PlatformRole>().notNull().default('owner'),
  phone: text(),
  /** TOTP (Phase 2): the sealed secret (secret-box v1.*), enrolment flag, hashed recovery codes */
  totpSealed: text(),
  totpEnabled: boolean().notNull().default(false),
  recoveryHashes: text().array(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [check('platform_admins_role_chk', sql`${t.role} in ('owner','sales','support','accounting','content')`)]);

export const platformSessions = pgTable('platform_sessions', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  adminId: integer().notNull().references(() => platformAdmins.id, { onDelete: 'cascade' }),
  tokenHash: text().notNull().unique(),
  familyId: text().notNull(),
  expiresAt: ts().notNull(),
  revokedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('platform_sessions_family_idx').on(t.familyId)]);

export const platformAudit = pgTable('platform_audit', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  at: ts().notNull().defaultNow(),
  adminId: integer(),
  tenantId: integer(),
  action: text().notNull(),
  details: jsonb().$type<Record<string, unknown>>(),
  ip: text(),
}, (t) => [index('platform_audit_at_idx').on(sql`${t.at} desc`)]);

/* ------------------------------------------------------------------ settings & secrets */

/** One row per key; `value` is validated by PLATFORM_SETTINGS_SCHEMAS[key] (no secrets: ecms_site_ro reads this table). */
export const platformSettings = pgTable('platform_settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  version: integer().notNull().default(1),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
});

/** Write-only sealed secrets (secret-box `v1.*`, AAD `ecms:platform-secret:<key>`); never granted to ecms_site_ro. */
export const platformSecrets = pgTable('platform_secrets', {
  key: text().primaryKey(),
  sealed: text().notNull(),
  kid: text(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [check('platform_secrets_key_chk', sql`${t.key} in ('odoo.secret','odoo.callback_secret','ga4.api_secret','meta.capi_token')`)]);

/* ------------------------------------------------------------------ plans, prices, subscriptions */

export const saasPlans = pgTable('plans', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  code: text().notNull().unique(),
  name: lText().notNull(),
  tagline: lText().notNull().default(emptyL),
  features: jsonb().$type<SaasPlanFeature[]>().notNull().default(sql`'[]'::jsonb`),
  billable: boolean().notNull().default(true),
  isPublic: boolean().notNull().default(false),
  trialDays: smallint().notNull().default(14),
  highlight: boolean().notNull().default(false),
  /** stored, never enforced (non-goal) */
  limits: jsonb().$type<Record<string, number>>().notNull().default({}),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('plans_code_chk', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,30}$'`),
  check('plans_trial_days_chk', sql`${t.trialDays} >= 0 and ${t.trialDays} <= 90`),
]);

/** VAT-included prices; immutable once referenced (a change inserts a new row). One active price per plan and period. */
export const saasPlanPrices = pgTable('plan_prices', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  planId: integer().notNull().references(() => saasPlans.id),
  period: text().$type<SaasPeriod>().notNull(),
  amountGross: money().notNull(),
  currency: text().$type<'EGP'>().notNull().default('EGP'),
  active: boolean().notNull().default(true),
  validFrom: day().notNull().default(sql`current_date`),
  odooProductCode: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  check('plan_prices_period_chk', sql`${t.period} in ('month','year')`),
  check('plan_prices_amount_chk', sql`${t.amountGross} > 0`),
  check('plan_prices_currency_chk', sql`${t.currency} = 'EGP'`),
  uniqueIndex('plan_prices_active_uq').on(t.planId, t.period).where(sql`${t.active}`),
]);

/** One subscription per center (§4). Dates are Cairo dates, the period end inclusive. `version` = optimistic lock. */
export const saasSubscriptions = pgTable('subscriptions', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  tenantId: integer().notNull().unique('subscriptions_tenant_id_unique').references(() => tenants.id, { onDelete: 'cascade' }),
  planId: integer().notNull().references(() => saasPlans.id),
  billingMode: text().$type<SubscriptionBillingMode>().notNull(),
  priceId: integer().references(() => saasPlanPrices.id),
  /** the price of the next renewal (a monthly ↔ yearly change takes effect at renewal) */
  nextPriceId: integer().references(() => saasPlanPrices.id),
  period: text().$type<SaasPeriod>(),
  state: text().$type<SubscriptionState>().notNull(),
  trialEndsAt: day(),
  currentPeriodStart: day(),
  currentPeriodEnd: day(),
  graceEndsAt: day(),
  readOnlyEndsAt: day(),
  lockedEndsAt: day(),
  cancelAtPeriodEnd: boolean().notNull().default(false),
  /** complimentary days: no restriction before this date */
  exemptUntil: day(),
  /** trials: the first delivered «اشترك الآن» reminder or subscribe-page view (RESTRICT_OK) */
  payOfferedAt: ts(),
  version: integer().notNull().default(1),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('subscriptions_billing_mode_chk', sql`${t.billingMode} in ('free','invoice')`),
  check('subscriptions_period_chk', sql`${t.period} is null or ${t.period} in ('month','year')`),
  check('subscriptions_state_chk', sql`${t.state} in ('trialing','active','past_due','read_only','locked','cancelled','ended')`),
  check('subscriptions_period_order_chk', sql`${t.currentPeriodEnd} is null or ${t.currentPeriodStart} is null or ${t.currentPeriodEnd} >= ${t.currentPeriodStart}`),
  index('subscriptions_state_idx').on(t.state),
  index('subscriptions_period_end_idx').on(t.currentPeriodEnd),
  index('subscriptions_trial_ends_idx').on(t.trialEndsAt),
]);

/** Append-only (an UPDATE raises; rows go only with their subscription or by retention). `details` holds no personal data. */
export const subscriptionEvents = pgTable('subscription_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  subscriptionId: integer().notNull().references(() => saasSubscriptions.id, { onDelete: 'cascade' }),
  tenantId: integer().notNull(),
  at: ts().notNull().defaultNow(),
  kind: text().notNull(),
  fromState: text().$type<SubscriptionState>(),
  toState: text().$type<SubscriptionState>(),
  /** system | admin:<id> | owner:<userId> | odoo */
  actor: text().notNull().default('system'),
  reason: text(),
  shadow: boolean().notNull().default(false),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, (t) => [index('subscription_events_tenant_at_idx').on(t.tenantId, sql`${t.at} desc`)]);

/* ------------------------------------------------------------------ signup, OTP, handoff */

/**
 * Self-serve signups. `id` is the engine's integer key (model `signup`); `publicId` (uuid) is the only id the public
 * API and the wizard ever see. `ownerPasswordHash` (assisted mode only, scrypt as auth/password.ts) is set to NULL
 * when the signup reaches done / rejected / expired; no plaintext password is ever stored. `lang` (0004) is the
 * wizard's language — the new owner's `user_settings.lang`; null on rows written before 0004 (the default `ar` applies).
 */
export const signups = pgTable('signups', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  publicId: uuid().notNull().unique('signups_public_id_unique').defaultRandom(),
  status: text().$type<SignupStatus>().notNull().default('started'),
  phoneE164: text('phone_e164').notNull(),
  ownerName: text(),
  centerNameAr: text(),
  centerNameEn: text(),
  slug: text(),
  slugReservedUntil: ts(),
  governorate: text(),
  studentsRange: text().$type<StudentsRange>(),
  planCode: text(),
  periodPref: text().$type<SaasPeriod>(),
  consents: jsonb().$type<Partial<SaasConsents> & { at?: string }>().notNull().default({}),
  utm: jsonb().$type<SaasUtm>(),
  cid: text(),
  leadId: integer(),
  tenantId: integer().references(() => tenants.id, { onDelete: 'set null' }),
  ipHash: text(),
  error: text(),
  ownerPasswordHash: text(),
  verifiedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  lang: text().$type<Lang>(),
}, (t) => [
  check('signups_status_chk', sql`${t.status} in ('started','otp_sent','verified','awaiting_approval','provisioning','done','failed','rejected','expired')`),
  check('signups_period_pref_chk', sql`${t.periodPref} is null or ${t.periodPref} in ('month','year')`),
  check('signups_lang_chk', sql`${t.lang} is null or ${t.lang} in ('ar','en')`),
  index('signups_phone_created_idx').on(t.phoneE164, t.createdAt),
  uniqueIndex('signups_open_slug_uq').on(t.slug).where(sql`${t.status} in ('started','otp_sent','verified','awaiting_approval','provisioning')`),
]);

/**
 * OTP challenges for every purpose (one code path; the portal's use `tenant_id`). Never the raw phone (`phone_hash` is
 * an HMAC) and never the code (`code_hmac` = HMAC-SHA256 of the challenge id and the code). Limits and budgets are
 * counted here, so they survive restarts. Purged after 7 days.
 */
export const otpChallenges = pgTable('otp_challenges', {
  id: uuid().primaryKey().defaultRandom(),
  purpose: text().$type<OtpPurpose>().notNull(),
  tenantId: integer(),
  phoneHash: text().notNull(),
  codeHmac: text().notNull(),
  attempts: smallint().notNull().default(0),
  maxAttempts: smallint().notNull().default(5),
  expiresAt: ts().notNull(),
  /** part of the Odoo idempotency key otp:<id>:<send_count> */
  sendCount: smallint().notNull().default(0),
  lastSentAt: ts(),
  channel: text().$type<OtpChannel>(),
  deliveryStatus: text(),
  deliveryReason: text(),
  ipHash: text(),
  verifiedAt: ts(),
  consumedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  check('otp_challenges_purpose_chk', sql`${t.purpose} in ('signup','find_center','portal_login')`),
  check('otp_challenges_channel_chk', sql`${t.channel} is null or ${t.channel} in ('sms','whatsapp')`),
  index('otp_challenges_phone_idx').on(t.phoneHash, sql`${t.createdAt} desc`),
  index('otp_challenges_ip_idx').on(t.ipHash, sql`${t.createdAt} desc`),
  index('otp_challenges_purpose_idx').on(t.purpose, t.createdAt),
]);

/** Single-use signup → center handoffs (120 s; the jti stored hashed). */
export const authHandoffs = pgTable('auth_handoffs', {
  jtiHash: text().primaryKey(),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userLogin: text().notNull(),
  signupId: integer(),
  expiresAt: ts().notNull(),
  usedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
});

/* ------------------------------------------------------------------ leads */

export const leadNumberSeq = pgSequence('lead_number_seq', { startWith: 1, increment: 1 });

/** «العملاء المحتملون». `search_text` = ecms_norm() of the searchable columns (trigram indexed when pg_trgm exists). */
export const leads = pgTable('leads', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  /** L-000123 */
  number: text().notNull().unique().default(sql`'L-' || lpad(nextval('lead_number_seq')::text, 6, '0')`),
  kind: text().$type<LeadKind>().notNull(),
  status: text().$type<LeadStatus>().notNull().default('new'),
  name: text().notNull(),
  phoneE164: text('phone_e164'),
  email: text(),
  centerName: text(),
  governorate: text(),
  studentsRange: text().$type<StudentsRange>(),
  message: text(),
  preferredTime: text(),
  sourcePath: text(),
  utm: jsonb().$type<SaasUtm>(),
  lang: text().$type<'ar' | 'en'>().notNull().default('ar'),
  consent: jsonb().$type<{ privacy?: boolean; marketing?: boolean; at?: string }>().notNull().default({}),
  assignedTo: integer().references(() => platformAdmins.id, { onDelete: 'set null' }),
  nextFollowUpAt: ts(),
  tenantId: integer().references(() => tenants.id, { onDelete: 'set null' }),
  signupId: integer().references(() => signups.id, { onDelete: 'set null' }),
  ipHash: text(),
  searchText: text().generatedAlwaysAs(sql`ecms_norm(coalesce(number,'') || ' ' || name || ' ' || coalesce(phone_e164,'') || ' ' || coalesce(email,'') || ' ' || coalesce(center_name,''))`),
  closedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('leads_kind_chk', sql`${t.kind} in ('demo','contact','pricing','assisted_signup','signup_abandoned')`),
  check('leads_status_chk', sql`${t.status} in ('new','contacted','demo_scheduled','qualified','won','lost','spam')`),
  check('leads_lang_chk', sql`${t.lang} in ('ar','en')`),
  index('leads_status_idx').on(t.status, t.createdAt),
  index('leads_phone_created_idx').on(t.phoneE164, t.createdAt),
  index('leads_ip_created_idx').on(t.ipHash, t.createdAt),
  index('leads_follow_up_idx').on(t.nextFollowUpAt),
]);

export const leadActivities = pgTable('lead_activities', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  leadId: integer().notNull().references(() => leads.id, { onDelete: 'cascade' }),
  at: ts().notNull().defaultNow(),
  adminId: integer().references(() => platformAdmins.id, { onDelete: 'set null' }),
  kind: text().$type<LeadActivityKind>().notNull(),
  body: text(),
  dueAt: ts(),
}, (t) => [
  check('lead_activities_kind_chk', sql`${t.kind} in ('note','call','whatsapp','status','demo')`),
  index('lead_activities_lead_at_idx').on(t.leadId, sql`${t.at} desc`),
]);

/* ------------------------------------------------------------------ CMS */

/** Marketing pages. `draft` ({sections, seo}) is capped at 256 KB of JSON; `published_version_id` points at an immutable version. */
export const cmsPages = pgTable('cms_pages', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  slug: text().notNull().unique(),
  kind: text().$type<CmsPageKind>().notNull(),
  title: lText().notNull(),
  nav: jsonb().$type<CmsPageNav>().notNull().default(sql`'{"header":false,"footer":false,"order":0}'::jsonb`),
  langs: text().array().notNull().default(sql`'{ar,en}'::text[]`),
  draft: jsonb().$type<SitePageDoc>().notNull().default(sql`'{"sections":[],"seo":{"title":{"ar":"","en":""},"description":{"ar":"","en":""},"ogImageMediaId":null,"noindex":false}}'::jsonb`),
  draftRev: integer().notNull().default(1),
  draftUpdatedAt: ts().notNull().defaultNow(),
  draftUpdatedBy: integer(),
  publishedVersionId: integer(),
  publishAt: ts(),
  legalVersion: text(),
  status: text().$type<CmsPageStatus>().notNull().default('draft'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('cms_pages_kind_chk', sql`${t.kind} in ('home','features','feature','pricing','contact','demo','about','legal','landing','system_404','system_500','standard')`),
  check('cms_pages_status_chk', sql`${t.status} in ('draft','published','scheduled','archived')`),
  check('cms_pages_draft_size_chk', sql`octet_length(${t.draft}::text) <= 262144`),
]);

/** Immutable published versions (an UPDATE raises); the last 30 per page are kept. */
export const cmsPageVersions = pgTable('cms_page_versions', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  pageId: integer().notNull().references(() => cmsPages.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  doc: jsonb().$type<SitePageDoc & { title?: L }>().notNull(),
  publishedAt: ts().notNull().defaultNow(),
  publishedBy: integer(),
  note: text(),
}, (t) => [uniqueIndex('cms_page_versions_page_no_uq').on(t.pageId, t.versionNo)]);

export const cmsGlobals = pgTable('cms_globals', {
  key: text().$type<CmsGlobalKey>().primaryKey(),
  draft: jsonb().notNull().default({}),
  draftRev: integer().notNull().default(1),
  draftUpdatedAt: ts().notNull().defaultNow(),
  draftUpdatedBy: integer(),
  published: jsonb(),
  publishedAt: ts(),
  publishedBy: integer(),
}, (t) => [check('cms_globals_key_chk', sql`${t.key} in ('nav','footer','seo_defaults','announcement','consent_texts','contact','social','signup_texts')`)]);

export const cmsCategories = pgTable('cms_categories', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  kind: text().$type<CmsPostKind>().notNull(),
  slug: text().notNull(),
  name: lText().notNull(),
  description: lText().notNull().default(emptyL),
  icon: text(),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
}, (t) => [
  check('cms_categories_kind_chk', sql`${t.kind} in ('blog','help')`),
  uniqueIndex('cms_categories_kind_slug_uq').on(t.kind, t.slug),
]);

/** Uploaded images (PNG / JPEG / WebP only), content-addressed under /files/p/…; deleted only when unused. */
export const cmsMedia = pgTable('cms_media', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  sha256: text().notNull().unique(),
  mime: text().$type<CmsMediaMime>().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  bytes: integer().notNull(),
  variants: jsonb().$type<CmsMediaVariant[]>().notNull().default(sql`'[]'::jsonb`),
  ogVariant: jsonb().$type<CmsMediaVariant>(),
  alt: lText().notNull().default(emptyL),
  focal: jsonb().$type<{ x: number; y: number }>(),
  source: text().$type<CmsMediaSource>().notNull().default('upload'),
  createdBy: integer(),
  createdAt: ts().notNull().defaultNow(),
  deletedAt: ts(),
}, (t) => [
  check('cms_media_mime_chk', sql`${t.mime} in ('image/png','image/jpeg','image/webp')`),
  check('cms_media_source_chk', sql`${t.source} in ('upload','youtube_poster')`),
]);

/** Blog and help posts: `body_md` is the Markdown draft, `body_published` what is live. */
export const cmsPosts = pgTable('cms_posts', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  kind: text().$type<CmsPostKind>().notNull(),
  slug: text().notNull(),
  categoryId: integer().references(() => cmsCategories.id, { onDelete: 'set null' }),
  title: lText().notNull(),
  excerpt: lText().notNull().default(emptyL),
  bodyMd: lText().notNull().default(emptyL),
  bodyPublished: lText(),
  coverMediaId: integer().references(() => cmsMedia.id, { onDelete: 'set null' }),
  authorName: lText(),
  tags: text().array().notNull().default(sql`'{}'::text[]`),
  seo: jsonb().$type<SiteSeo>().notNull().default(sql`'{}'::jsonb`),
  langs: text().array().notNull().default(sql`'{ar,en}'::text[]`),
  status: text().$type<CmsPageStatus>().notNull().default('draft'),
  draftRev: integer().notNull().default(1),
  publishAt: ts(),
  publishedAt: ts(),
  featured: boolean().notNull().default(false),
  /** search over the PUBLISHED text only (help search) */
  searchText: text().generatedAlwaysAs(sql`ecms_norm(coalesce(title ->> 'ar','') || ' ' || coalesce(title ->> 'en','') || ' ' || coalesce(excerpt ->> 'ar','') || ' ' || coalesce(excerpt ->> 'en','') || ' ' || coalesce(body_published ->> 'ar','') || ' ' || coalesce(body_published ->> 'en',''))`),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  updatedBy: integer(),
}, (t) => [
  check('cms_posts_kind_chk', sql`${t.kind} in ('blog','help')`),
  check('cms_posts_status_chk', sql`${t.status} in ('draft','scheduled','published','archived')`),
  uniqueIndex('cms_posts_kind_slug_uq').on(t.kind, t.slug),
  index('cms_posts_status_idx').on(t.kind, t.status, t.publishedAt),
]);

/** 301 / 302 redirects (`auto` = made by a slug change). `id` is the engine's key; `from_path` is unique. No hit counter. */
export const cmsRedirects = pgTable('cms_redirects', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  fromPath: text().notNull().unique('cms_redirects_from_path_unique'),
  toPath: text().notNull(),
  code: smallint().notNull().default(301),
  auto: boolean().notNull().default(false),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  check('cms_redirects_code_chk', sql`${t.code} in (301, 302)`),
  check('cms_redirects_from_chk', sql`${t.fromPath} like '/%'`),
]);

/* ------------------------------------------------------------------ renderer, metrics, alerts */

/** The renderer's cache epoch per scope ('platform'; 't:<id>' from Phase 3), bumped in the publishing transaction. */
export const siteState = pgTable('site_state', {
  scopeKey: text().primaryKey(),
  epoch: bigint({ mode: 'number' }).notNull().default(0),
  publishedAt: ts(),
});

/** Core Web Vitals p75 per Cairo day (aggregates only, no identifiers; kept 24 months). */
export const webVitalsDaily = pgTable('web_vitals_daily', {
  day: day().notNull(),
  hostKind: text().$type<'platform' | 'center'>().notNull(),
  pageType: text().notNull(),
  metric: text().$type<'LCP' | 'CLS' | 'INP'>().notNull(),
  p75: doublePrecision().notNull(),
  count: integer().notNull(),
}, (t) => [
  primaryKey({ columns: [t.day, t.hostKind, t.pageType, t.metric] }),
  check('web_vitals_daily_host_chk', sql`${t.hostKind} in ('platform','center')`),
  check('web_vitals_daily_metric_chk', sql`${t.metric} in ('LCP','CLS','INP')`),
]);

/** Daily platform KPIs (mrr_gross/net, arr, paying, trialing, past_due, read_only, locked, signups, conversions, churned, collected). */
export const platformMetricsDaily = pgTable('platform_metrics_daily', {
  day: day().primaryKey(),
  metrics: jsonb().$type<Record<string, number>>().notNull(),
  computedAt: ts().notNull().defaultNow(),
});

/**
 * Alerts for the platform team. One open row per (kind, subject): a repeat bumps `count` / `last_at` (upsert on the
 * partial unique index); acknowledging closes it, and the next occurrence opens a new row.
 */
export const opsAlerts = pgTable('ops_alerts', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  kind: text().notNull(),
  severity: text().$type<'info' | 'warning' | 'critical'>().notNull().default('warning'),
  subject: text().notNull().default(''),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  firstAt: ts().notNull().defaultNow(),
  lastAt: ts().notNull().defaultNow(),
  count: integer().notNull().default(1),
  ackedBy: integer().references(() => platformAdmins.id, { onDelete: 'set null' }),
  ackedAt: ts(),
}, (t) => [
  check('ops_alerts_severity_chk', sql`${t.severity} in ('info','warning','critical')`),
  uniqueIndex('ops_alerts_open_uq').on(t.kind, t.subject).where(sql`${t.ackedAt} is null`),
  index('ops_alerts_last_idx').on(sql`${t.lastAt} desc`),
]);
