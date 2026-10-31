/**
 * Control-plane database (ecms_platform). Single file on purpose (drizzle-kit loads it standalone).
 * TS property names are camelCase; columns are snake_case via `casing: 'snake_case'`.
 *
 * Sales & marketing (docs/SAAS-DESIGN.md §2.1, migration drizzle/platform/0002_sales_cms.sql, hand-edited to be
 * idempotent): plans / prices / subscriptions («اشتراك المركز»), signups, OTP challenges, handoffs, leads, the CMS, the
 * renderer's epochs, metrics and ops alerts. TS exports of SaaS tables are `saas*` (never bare `plans`: those are
 * student fees); the SQL table names follow the design. ecms_norm() (Arabic search) and the guarded grants to the
 * read-only renderer role `ecms_site_ro` live in the migration.
 *
 * Phase 2 «فواتير الاشتراكات» (docs/SAAS-DESIGN.md §2.2 adjusted to docs/ODOO-ECMS-API.md v1.1; migration
 * drizzle/platform/0005_odoo_billing.sql, hand-edited to be idempotent): billing_customers, billing_invoices,
 * billing_payments, billing_ops (the outbox / intent store), billing_events, billing_calls, billing_cursor. TS exports
 * are `saas*` (never bare `billing*` / `payments`: those are student fees). ecms_site_ro reads none of them.
 *
 * Cart payments (docs/CART-PAYMENTS-PLAN.md §B.1; migration drizzle/platform/0012_billing_orders.sql, hand-edited to be
 * idempotent; C0): billing_orders (an Odoo order and its current payment attempt; no invoice exists before payment) and
 * the `order_id` / `order_ref` columns that tie the mirror invoice, its payments, the ops and the events to it.
 *
 * Phase 10 two plans and add-ons (docs/PHASE10-PLANS-PLAN.md; @ecms/shared saas-plans.ts; migration
 * drizzle/platform/0018_plans_addons.sql, hand-edited to be idempotent; p10-0): `plans.entitlements`, the `addons` catalog
 * and its `addon_prices`, `subscription_addons` (a subscription's packs: in force, for the next renewal, paid ahead),
 * `billing_lines` (an order's / an invoice-mode invoice's lines; rows of earlier releases have none), the subscription's
 * grace and pending plan, the kind `change` and the cancel reason `repriced`.
 *
 * Phase 3 center websites (docs/SAAS-DESIGN.md §2.3; migration drizzle/platform/0007_site_publications.sql, hand-edited
 * to be idempotent; p3-0): site_publications (one published snapshot per center, the previous one kept for a one-step
 * rollback; ecms_site_ro reads its live columns only) and site_refresh_queue (durable dirty marks for the data
 * refresher; never granted to the renderer).
 */
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, boolean, check, date, doublePrecision, index, integer, jsonb, numeric, pgSequence, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type {
  AccessMode, CenterSitePayload, CmsGlobalKey, CmsMediaKind, CmsMediaMime, CmsMediaSource, CmsMediaVariant, CmsPageKind, CmsPageNav, CmsPageStatus, CmsPostKind, L, Lang, LeadActivityKind,
  LeadKind, LeadStatus, OdooEnvironment, OdooMoveState, OdooPaymentState, OdooPendingTransaction, OtpChannel, OtpPurpose, PlatformRole,
  SaasBillingAddress, SaasBillingEventSource, SaasBillingOpKind, SaasBillingOpState, SaasConsents, SaasInvoiceCancelReason, SaasInvoiceKind,
  SaasInvoiceState, SaasPaymentMethod, SaasPeriod, SaasPlanFeature, SaasReconcileStatus, SaasUtm, SignupStatus, SitePageDoc, SiteSeo, StudentsRange,
  SubscriptionBillingMode, SubscriptionState, TenantSource, SaasFirstTouch, TrackingAdContext,
  OdooOrderState, SaasCartMethod, SaasOrderAttempt, SaasOrderCancelReason, SaasOrderState, LearningJobKind, LearningJobStatus,
  LimitKey, PlanEntitlementKey, PlanEntitlements, SaasLineKind, TenantActivityMetrics,
  TenantWipeKind, TenantWipeResultCounts, TenantWipeState, TenantWipeStep, TenantWipeStepState,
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
  /**
   * no CHECK constraint. `archived`: «حذف المركز» (platform/wipe; only the billing records and this minimal row stay);
   * `resetting`: a wipe job runs (tenant_wipes, 0020) — the gate answers 503 tenant_resetting
   */
  status: text().$type<'provisioning' | 'active' | 'suspended' | 'failed' | 'archived' | 'resetting'>().notNull().default('provisioning'),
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
}, (t) => [check('platform_secrets_key_chk', sql`${t.key} in ('odoo.secret','odoo.callback_secret','ga4.api_secret','meta.capi_token','tiktok.events_token','fcm.service_account')`)]);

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
  /** enforced since Phase 9 (core/limits: the center's override ?? the plan's ?? LIMIT_DEFAULTS; + add-ons, Phase 10) */
  limits: jsonb().$type<Record<string, number>>().notNull().default({}),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  /** Phase 10 (0018): what the plan includes ({learning, video}; saas-plans.ts readPlanEntitlements — a missing key = false) */
  entitlements: jsonb().$type<Partial<PlanEntitlements>>().notNull().default({}),
}, (t) => [
  check('plans_code_chk', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,30}$'`),
  check('plans_trial_days_chk', sql`${t.trialDays} >= 0 and ${t.trialDays} <= 90`),
  check('plans_entitlements_chk', sql`jsonb_typeof(${t.entitlements}) = 'object' and octet_length(${t.entitlements}::text) <= 1024`),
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
  /**
   * Phase 10 (0018): a paying Basic center that had «التعلّم» on 2026-10-23 keeps the Learning plan's entitlements
   * through this day (inclusive; the end of its paid period then — set by the migration, changed only by the console's
   * `learning-grace` override)
   */
  learningGraceUntil: day(),
  /**
   * Phase 10: a paid period of `pending_plan_id` starts on `pending_from` (a renewal paid before its first day, a trial
   * paid before its end): the plan in force until then stays `plan_id`; the lifecycle tick rolls it over that day (and
   * every resolver reads it as in force from that day). Both set or both null.
   */
  pendingPlanId: integer().references((): AnyPgColumn => saasPlans.id),
  pendingFrom: day(),
}, (t) => [
  check('subscriptions_pending_chk', sql`(${t.pendingPlanId} is null) = (${t.pendingFrom} is null)`),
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
  /** Phase 7 (0011_tracking): the first touch site.js kept (analytics consent only) */
  utmFirst: jsonb().$type<SaasFirstTouch>(),
  /** Phase 7 (0011_tracking): the consent and the consented ad ids at start, for the server events (never an IP) */
  adCtx: jsonb().$type<TrackingAdContext>(),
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
  /** Phase 5 (0008): who delivered the code — the central Odoo number, or the center's own WhatsApp Business number (M2) */
  route: text().$type<'central' | 'center'>().notNull().default('central'),
  /** Phase 8 (0016): an app request's X-ECMS-Device HMAC (the per-device limits of §2.11, P8-A2); null for the web */
  deviceHash: text(),
}, (t) => [
  // platform 0014: + password_reset («نسيت كلمة المرور؟» of a center owner); 0016: + app_find_center (the app's «نسيت عنوان المركز؟»);
  // 0020: + center_reset (the owner's «إعادة تهيئة بيانات المركز»)
  check('otp_challenges_purpose_chk', sql`${t.purpose} in ('signup','find_center','portal_login','password_reset','app_find_center','center_reset')`),
  check('otp_challenges_route_chk', sql`${t.route} in ('central','center')`),
  check('otp_challenges_channel_chk', sql`${t.channel} is null or ${t.channel} in ('sms','whatsapp')`),
  index('otp_challenges_phone_idx').on(t.phoneHash, sql`${t.createdAt} desc`),
  index('otp_challenges_ip_idx').on(t.ipHash, sql`${t.createdAt} desc`),
  index('otp_challenges_purpose_idx').on(t.purpose, t.createdAt),
  index('otp_challenges_device_idx').on(t.deviceHash, sql`${t.createdAt} desc`).where(sql`${t.deviceHash} is not null`),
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
  /** Phase 7 (0011_tracking): the lead's generate_lead id (`ld.<base64url 22>`), unique; null on older rows */
  eventId: text(),
  /** Phase 7 (0011_tracking): the first touch site.js kept (analytics consent only) */
  utmFirst: jsonb().$type<SaasFirstTouch>(),
  /** 0021: the customer's last form or signup; the list sorts by it, so a reopened lead comes first */
  lastInboundAt: ts().notNull().defaultNow(),
  /** 0021: the status of this phone's latest signup (the `leads_follow_signup` trigger keeps it); null = never started one */
  signupStage: text().$type<SignupStatus>(),
}, (t) => [
  uniqueIndex('leads_event_id_uq').on(t.eventId),
  check('leads_kind_chk', sql`${t.kind} in ('demo','contact','pricing','signup','assisted_signup','signup_abandoned')`),
  check('leads_status_chk', sql`${t.status} in ('new','contacted','demo_scheduled','qualified','won','lost','spam')`),
  check('leads_lang_chk', sql`${t.lang} in ('ar','en')`),
  index('leads_status_idx').on(t.status, t.createdAt),
  uniqueIndex('leads_phone_uq').on(t.phoneE164).where(sql`${t.phoneE164} is not null`),
  index('leads_last_inbound_idx').on(t.lastInboundAt),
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
  /** 0021, `inbound` rows: what the customer did, where, and the daily-salted address the public limits count (cleared after 2 days) */
  leadKind: text().$type<LeadKind>(),
  sourcePath: text(),
  ipHash: text(),
}, (t) => [
  check('lead_activities_kind_chk', sql`${t.kind} in ('note','call','whatsapp','status','demo','inbound')`),
  index('lead_activities_lead_at_idx').on(t.leadId, sql`${t.at} desc`),
  index('lead_activities_inbound_at_idx').on(t.at).where(sql`${t.kind} = 'inbound'`),
]);

/** 0021: a copy of each lead merged into another (one lead per phone), for support; purged after 90 days (R50). */
export const leadsMerged = pgTable('leads_merged', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  mergedInto: integer().notNull().references(() => leads.id, { onDelete: 'cascade' }),
  row: jsonb().notNull(),
  mergedAt: ts().notNull().defaultNow(),
});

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

/**
 * Uploaded media, content-addressed under /files/p/…; deleted only when unused. Images (PNG / JPEG / WebP) and, since
 * Phase 7 (migration 0010_media), MP4 videos: `kind` agrees with the mime, a video has its `duration_ms` and may name its
 * poster (an image item: `poster_media_id`, which counts as a use of the poster).
 */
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
  kind: text().$type<CmsMediaKind>().notNull().default('image'),
  durationMs: integer(),
  posterMediaId: integer().references((): AnyPgColumn => cmsMedia.id, { onDelete: 'set null' }),
}, (t) => [
  check('cms_media_mime_chk', sql`${t.mime} in ('image/png','image/jpeg','image/webp','video/mp4')`),
  check('cms_media_source_chk', sql`${t.source} in ('upload','youtube_poster','cms_sync')`),
  check('cms_media_kind_chk', sql`${t.kind} in ('image','video')`),
  check('cms_media_kind_mime_chk', sql`(${t.kind} = 'image') = (${t.mime} like 'image/%')`),
  check('cms_media_video_chk', sql`(${t.kind} = 'video') = (${t.durationMs} is not null) and (${t.durationMs} is null or ${t.durationMs} > 0) and (${t.posterMediaId} is null or (${t.kind} = 'video' and ${t.posterMediaId} <> ${t.id}))`),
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

/**
 * cms-sync's fingerprints (Phase 6 WP-C, migration drizzle/platform/0009_cms_sync.sql; cli/cms-sync.ts): one row per
 * CMS item the sync wrote, or found untouched and equal to the seed. `key` = the item's natural key (a page's slug, a
 * global's key, `<kind>/<slug>` of a post or category); `row_id` = the row it was taken of (null for a global); `hash` =
 * sha256 of the item's synced state as stored right after. An item whose state still hashes to it was not changed since,
 * so a later sync may update it even when an admin saved it unchanged. Never granted to ecms_site_ro.
 */
export const cmsSyncState = pgTable('cms_sync_state', {
  kind: text().$type<'page' | 'global' | 'post' | 'category' | 'media'>().notNull(),
  key: text().notNull(),
  rowId: integer(),
  hash: text().notNull(),
  syncedAt: ts().notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: 'cms_sync_state_pk', columns: [t.kind, t.key] }),
  check('cms_sync_state_kind_chk', sql`${t.kind} in ('page','global','post','category','media')`),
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

/* ------------------------------------------------------------------ Odoo billing (Phase 2, migration 0005) */

/**
 * «بيانات الفاتورة»: what a center's invoices are made out to, one row per Odoo environment (each environment has its
 * own Odoo partner: `ecms_ref` = `ecms:<instance>:<env>:<tenantId>`, globally unique). `sync_hash` = the hash of the
 * fields last sent with upsert_customer (a change is a new op key); `sync_error` = the last failure (no personal data).
 */
export const saasBillingCustomers = pgTable('billing_customers', {
  tenantId: integer().notNull().references(() => tenants.id),
  environment: text().$type<OdooEnvironment>().notNull(),
  ecmsRef: text().notNull().unique('billing_customers_ecms_ref_unique'),
  odooPartnerId: integer(),
  legalName: text().notNull(),
  legalNameEn: text(),
  taxId: text(),
  nationalId: text(),
  email: text(),
  phoneE164: text('phone_e164').notNull(),
  address: jsonb().$type<SaasBillingAddress>(),
  lang: text().$type<Lang>().notNull().default('ar'),
  syncHash: text(),
  syncedAt: ts(),
  syncError: text(),
  /** `owner:<userId>` | `admin:<id>` | `system` */
  updatedBy: text().notNull().default('system'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: 'billing_customers_pk', columns: [t.tenantId, t.environment] }),
  check('billing_customers_environment_chk', sql`${t.environment} in ('test','production')`),
  check('billing_customers_lang_chk', sql`${t.lang} in ('ar','en')`),
]);

/** `SUB-<year>-<6 digits>` (saasInvoiceNumber); one sequence for every environment. */
export const saasInvoiceNoSeq = pgSequence('billing_invoice_no_seq', { startWith: 1, increment: 1, minValue: 1 });

/**
 * A subscription invoice. `id` = the engine's integer (model `saas-invoice`, console routes); `ref` = the uuid sent to
 * Odoo as `ecms_invoice_ref` (center routes, `?inv=`). The period is fixed at issue and never shifted.
 * Invariants (partial unique indexes, docs/SAAS-DESIGN.md §2.2): one LIVE invoice per (environment, subscription,
 * period_start) and at most ONE pending / open invoice per (environment, subscription). `pay_url` / `pdf_url` carry
 * Odoo's access token: never logged, never in an engine model, never granted to ecms_site_ro. `pending_reference` is
 * the last pulled `pending_transactions[]` entry ({method, reference, expires_at}, the wire's snake_case) or null.
 */
export const saasInvoices = pgTable('billing_invoices', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  ref: uuid().notNull().defaultRandom().unique('billing_invoices_ref_unique'),
  number: text().notNull().unique('billing_invoices_number_unique'),
  tenantId: integer().notNull().references(() => tenants.id),
  subscriptionId: integer().notNull().references(() => saasSubscriptions.id),
  kind: text().$type<SaasInvoiceKind>().notNull(),
  planId: integer().notNull().references(() => saasPlans.id),
  priceId: integer().notNull().references(() => saasPlanPrices.id),
  period: text().$type<SaasPeriod>().notNull(),
  periodStart: day().notNull(),
  periodEnd: day().notNull(),
  /** the list price VAT included at issue; Odoo's amount_total must equal it */
  expectedGross: money().notNull(),
  currency: text().$type<'EGP'>().notNull().default('EGP'),
  state: text().$type<SaasInvoiceState>().notNull().default('pending'),
  cancelReason: text().$type<SaasInvoiceCancelReason>(),
  environment: text().$type<OdooEnvironment>().notNull(),
  invoiceDate: day().notNull(),
  dueDate: day().notNull(),
  odooMoveId: integer(),
  odooName: text(),
  odooState: text().$type<OdooMoveState>(),
  odooPaymentState: text().$type<OdooPaymentState>(),
  amountTotal: money(),
  amountUntaxed: money(),
  amountTax: money(),
  amountResidual: money(),
  overpaidAmount: money(),
  /** secret-bearing (access_token) */
  payUrl: text(),
  /** secret-bearing (access_token) */
  pdfUrl: text(),
  pendingReference: jsonb().$type<OdooPendingTransaction>(),
  /** the first delivered reminder or page view that offered this invoice (RESTRICT_OK) */
  offeredAt: ts(),
  /** «الدفع الآن» was pressed: pulled every 60 s for 2 h */
  payClickedAt: ts(),
  paidAt: ts(),
  lastPulledAt: ts(),
  reconcileStatus: text().$type<SaasReconcileStatus>(),
  /** `system` | `owner:<userId>` | `admin:<id>` */
  createdBy: text().notNull().default('system'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  /**
   * cart payments (0012): the order this invoice MIRRORS — written once, directly `paid`, after Odoo created the invoice
   * at payment (`ref` = the order's invoice_ref, the number taken at payment time); null for every invoice-mode invoice
   */
  orderId: integer().references((): AnyPgColumn => saasOrders.id),
}, (t) => [
  // 0018: + change (the mirror of a paid mid-period change order)
  check('billing_invoices_kind_chk', sql`${t.kind} in ('initial','renewal','reactivation','manual','change')`),
  check('billing_invoices_state_chk', sql`${t.state} in ('pending','open','paid','cancelled','credited','failed')`),
  // 0013: + missing_in_odoo («إغلاق محليًا»: closed in ECMS only, Odoo no longer has the invoice)
  check('billing_invoices_cancel_reason_chk', sql`${t.cancelReason} is null or ${t.cancelReason} in ('lock','plan_change','env_switch','admin','owner','odoo','mode_switch','missing_in_odoo')`),
  check('billing_invoices_environment_chk', sql`${t.environment} in ('test','production')`),
  check('billing_invoices_period_chk', sql`${t.period} in ('month','year')`),
  check('billing_invoices_currency_chk', sql`${t.currency} = 'EGP'`),
  check('billing_invoices_gross_chk', sql`${t.expectedGross} > 0`),
  check('billing_invoices_period_order_chk', sql`${t.periodEnd} >= ${t.periodStart}`),
  check('billing_invoices_due_chk', sql`${t.dueDate} >= ${t.invoiceDate}`),
  check('billing_invoices_reconcile_chk', sql`${t.reconcileStatus} is null or ${t.reconcileStatus} in ('ok','fixed','mismatch')`),
  // 0012: invoice-mode invoices only (a mirror's period uniqueness lives on billing_orders_live_period_uq); replaces
  // 0005's billing_invoices_live_period_uq (the issuer catches 23505 by its code, never by the index name)
  uniqueIndex('billing_invoices_live_period_inv_uq').on(t.environment, t.subscriptionId, t.periodStart)
    .where(sql`${t.state} not in ('cancelled','credited','failed') and ${t.orderId} is null`),
  uniqueIndex('billing_invoices_order_uq').on(t.orderId).where(sql`${t.orderId} is not null`),
  uniqueIndex('billing_invoices_one_open_uq').on(t.environment, t.subscriptionId).where(sql`${t.state} in ('pending','open')`),
  uniqueIndex('billing_invoices_move_uq').on(t.environment, t.odooMoveId).where(sql`${t.odooMoveId} > 0`),
  index('billing_invoices_tenant_idx').on(t.tenantId, sql`${t.createdAt} desc`),
  index('billing_invoices_subscription_idx').on(t.subscriptionId),
  index('billing_invoices_open_idx').on(t.environment, t.dueDate).where(sql`${t.state} in ('pending','open')`),
]);

/** What paid an invoice, as Odoo reported it (get_invoice `payments[]`); one payment may settle two invoices. */
export const saasPayments = pgTable('billing_payments', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  invoiceId: integer().notNull().references(() => saasInvoices.id),
  odooPaymentRef: text().notNull(),
  amount: money().notNull(),
  currency: text().$type<'EGP'>().notNull().default('EGP'),
  method: text().$type<SaasPaymentMethod>().notNull(),
  providerReference: text(),
  paymentDate: day().notNull(),
  createdAt: ts().notNull().defaultNow(),
  /** cart payments (0012): the order whose mirror invoice this payment settled */
  orderId: integer().references((): AnyPgColumn => saasOrders.id),
}, (t) => [
  check('billing_payments_method_chk', sql`${t.method} in ('card','pay_at_fawry','wallet','myfawry','bank','manual','other')`),
  check('billing_payments_currency_chk', sql`${t.currency} = 'EGP'`),
  uniqueIndex('billing_payments_invoice_ref_uq').on(t.invoiceId, t.odooPaymentRef),
  index('billing_payments_date_idx').on(t.paymentDate),
]);

/**
 * The outbox / intent store of every Odoo call (the lms-worker pattern): the intent and its key are written BEFORE the
 * call; a worker leases due rows `FOR UPDATE SKIP LOCKED` (`lease_until`, `lock_token`), never holds a transaction
 * across HTTP, resends an in-doubt write with the same `op_key` (= Odoo's idempotency_key, saasBillingOpKey()). `params`
 * = the exact data sent (a resend must match it: Odoo answers 409 otherwise; personal data for upsert_customer /
 * send_notification, purged with the row); `result` = the answer without pay / PDF links. At most one PENDING
 * pull_invoice per (environment, invoice ref): callback storms coalesce.
 */
export const saasBillingOps = pgTable('billing_ops', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  kind: text().$type<SaasBillingOpKind>().notNull(),
  environment: text().$type<OdooEnvironment>().notNull(),
  /** the invoice ref, the tenant id, the product code… (docs/ODOO-ECMS-API.md §15) */
  subjectRef: text().notNull(),
  opKey: text().notNull().unique('billing_ops_op_key_unique'),
  tenantId: integer(),
  invoiceId: integer().references(() => saasInvoices.id),
  params: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  state: text().$type<SaasBillingOpState>().notNull().default('pending'),
  attempts: integer().notNull().default(0),
  nextAttemptAt: ts().notNull().defaultNow(),
  leaseUntil: ts(),
  lockToken: uuid(),
  lastError: text(),
  result: jsonb().$type<Record<string, unknown>>(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  /**
   * cart payments (0012): the order of create_order / cancel_order / reset_payment / pull_order. Never an init_payment:
   * card data, a wallet phone or anything of a payment attempt never reaches `params` (docs/PCI.md)
   */
  orderId: integer().references((): AnyPgColumn => saasOrders.id),
}, (t) => [
  check('billing_ops_kind_chk', sql`${t.kind} in ('upsert_customer','upsert_product','create_invoice','cancel_invoice','credit_invoice','cancel_pending_reference','pull_invoice','send_notification','create_order','cancel_order','reset_payment','pull_order')`),
  check('billing_ops_state_chk', sql`${t.state} in ('pending','in_flight','in_doubt','done','failed','dead')`),
  check('billing_ops_environment_chk', sql`${t.environment} in ('test','production')`),
  check('billing_ops_op_key_chk', sql`char_length(${t.opKey}) between 1 and 128`),
  index('billing_ops_due_idx').on(t.nextAttemptAt).where(sql`${t.state} in ('pending','in_doubt')`),
  index('billing_ops_lease_idx').on(t.leaseUntil).where(sql`${t.state} = 'in_flight'`),
  uniqueIndex('billing_ops_pull_pending_uq').on(t.environment, t.subjectRef).where(sql`${t.kind} = 'pull_invoice' and ${t.state} = 'pending'`),
  index('billing_ops_invoice_idx').on(t.invoiceId).where(sql`${t.invoiceId} is not null`),
  /** at most one PENDING pull_order per (environment, order ref): doorbell storms coalesce (0012) */
  uniqueIndex('billing_ops_pull_order_pending_uq').on(t.environment, t.subjectRef).where(sql`${t.kind} = 'pull_order' and ${t.state} = 'pending'`),
  index('billing_ops_order_idx').on(t.orderId).where(sql`${t.orderId} is not null`),
]);

/**
 * Every doorbell and pulled state ECMS received: callbacks (deduped on `event_id`, at-least-once delivery), list_events
 * pages (the same event ids), the return page, the nightly reconciliation, console actions. No personal data.
 */
export const saasBillingEvents = pgTable('billing_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  source: text().$type<SaasBillingEventSource>().notNull(),
  /** Odoo's event id (callback / poll); null for the other sources */
  eventId: text().unique('billing_events_event_id_unique'),
  /** an OdooEventType, `pull`, `reconcile` or the console action */
  type: text().notNull(),
  environment: text().$type<OdooEnvironment>(),
  invoiceRef: text(),
  occurredAt: ts(),
  receivedAt: ts().notNull().defaultNow(),
  signatureOk: boolean(),
  processedAt: ts(),
  /** applied, duplicate, env_mismatch, stale, amount_mismatch, … */
  outcome: text(),
  /** cart payments (0012): the order ref of an order doorbell / pull (an order event also carries its invoice ref) */
  orderRef: text(),
}, (t) => [
  check('billing_events_source_chk', sql`${t.source} in ('callback','poll','return','reconcile','admin')`),
  check('billing_events_environment_chk', sql`${t.environment} is null or ${t.environment} in ('test','production')`),
  index('billing_events_invoice_idx').on(t.invoiceRef, sql`${t.receivedAt} desc`),
  index('billing_events_received_idx').on(sql`${t.receivedAt} desc`),
  index('billing_events_order_idx').on(t.orderRef, sql`${t.receivedAt} desc`).where(sql`${t.orderRef} is not null`),
]);

/** One row per Odoo billing call (copied from the tenant `lms_events`): never a phone, a code, params or a pay link. */
export const saasBillingCalls = pgTable('billing_calls', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  at: ts().notNull().defaultNow(),
  callname: text().notNull(),
  environment: text().$type<OdooEnvironment>().notNull(),
  /** envelope code; null on a transport failure */
  code: integer(),
  /** envelope `error`, or the transport kind */
  error: text(),
  ms: integer(),
  replayed: boolean().notNull().default(false),
  dryRun: boolean().notNull().default(false),
  opKey: text(),
  /** ok | error | transport */
  outcome: text().notNull(),
}, (t) => [
  check('billing_calls_outcome_chk', sql`${t.outcome} in ('ok','error','transport')`),
  check('billing_calls_environment_chk', sql`${t.environment} in ('test','production')`),
  index('billing_calls_at_idx').on(t.at),
  index('billing_calls_op_key_idx').on(t.opKey).where(sql`${t.opKey} is not null`),
]);

/**
 * Singleton (`id = 1`, written by 0005 with `environment` NULL): the environment billing last ran in (a different
 * ODOO_ENV at boot = the environment switch, B1 env-switch.ts; NULL = the first boot), the list_events cursor, the last
 * ping / poll / callback / reconciliation.
 */
export const saasBillingCursor = pgTable('billing_cursor', {
  id: smallint().primaryKey().default(1),
  environment: text().$type<OdooEnvironment>(),
  listEventsCursor: text(),
  lastPolledAt: ts(),
  lastPingAt: ts(),
  lastPingOk: boolean(),
  /** cart payments (0012): the same ping against the cart-mode checklist (odooBillingReady(…, 'cart')) */
  lastPingCartOk: boolean(),
  lastCallbackAt: ts(),
  lastReconcileAt: ts(),
  lastReconcileOk: boolean(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('billing_cursor_singleton_chk', sql`${t.id} = 1`),
  check('billing_cursor_environment_chk', sql`${t.environment} is null or ${t.environment} in ('test','production')`),
]);

/* ------------------------------------------------------------------ cart payments (0012, C0) */

/** `ORD-<year>-<6 digits>` (saasOrderNumber); one sequence for every environment. */
export const saasOrderNoSeq = pgSequence('billing_order_no_seq', { startWith: 1, increment: 1, minValue: 1 });

/**
 * Keys a payment attempt may never hold (top level of `attempt`): card data, a wallet phone, a display (QR / deep link /
 * 3DS URL). The CHECK is defense in depth (docs/PCI.md): the code never writes them.
 */
const ATTEMPT_FORBIDDEN = `'card','number','pan','card_number','cvv','cvc','expiry','expiry_month','expiry_year','exp_month','exp_year','holder','phone','wallet','wallet_phone','qr','wallet_qr','deep_link','redirect_url'`;

/**
 * A subscription order (cart mode): what the owner pays through Odoo's cart — no invoice exists in Odoo before payment.
 * `id` = the engine's integer (model `saas-order`, console routes); `ref` = the uuid sent as `ecms_order_ref` (center
 * routes, the result page); `invoice_ref` = the uuid ECMS chose for the invoice Odoo creates at payment (it becomes the
 * mirror's `billing_invoices.ref`, so get_invoice(s) and the invoice doorbell work unchanged). The period is fixed at
 * offer. Invariants: one LIVE order per (environment, subscription), one non-void order per (environment, subscription,
 * period_start), a paid order always has its mirror invoice. `attempt` = the current attempt ({key, n, method, state,
 * reference, expires_at, error, token_id, started_at}; rows from before v1.3 may also hold `needs_cvv: false`) — NEVER
 * card data or a phone.
 */
export const saasOrders = pgTable('billing_orders', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  ref: uuid().notNull().defaultRandom().unique('billing_orders_ref_unique'),
  invoiceRef: uuid().notNull().defaultRandom().unique('billing_orders_invoice_ref_unique'),
  number: text().notNull().unique('billing_orders_number_unique'),
  tenantId: integer().notNull().references(() => tenants.id),
  subscriptionId: integer().notNull().references(() => saasSubscriptions.id),
  environment: text().$type<OdooEnvironment>().notNull(),
  kind: text().$type<SaasInvoiceKind>().notNull(),
  planId: integer().notNull().references(() => saasPlans.id),
  priceId: integer().notNull().references(() => saasPlanPrices.id),
  period: text().$type<SaasPeriod>().notNull(),
  periodStart: day().notNull(),
  periodEnd: day().notNull(),
  dueDate: day().notNull(),
  /** the list price VAT included at offer; Odoo's total must equal it */
  expectedGross: money().notNull(),
  currency: text().$type<'EGP'>().notNull().default('EGP'),
  state: text().$type<SaasOrderState>().notNull().default('draft'),
  cancelReason: text().$type<SaasOrderCancelReason>(),
  /** the method of the current / last attempt */
  method: text().$type<SaasCartMethod>(),
  attemptNo: integer().notNull().default(0),
  attempt: jsonb().$type<SaasOrderAttempt>(),
  odooOrderId: integer(),
  odooState: text().$type<OdooOrderState>(),
  amountTotal: money(),
  amountUntaxed: money(),
  amountTax: money(),
  /** the mirror invoice (written once at payment) */
  invoiceId: integer().references((): AnyPgColumn => saasInvoices.id).unique('billing_orders_invoice_id_unique'),
  /** the backstop Odoo expires the order at (no live attempt) */
  expiresAt: ts(),
  /** the first delivered reminder or page view that offered this order (RESTRICT_OK) */
  offeredAt: ts(),
  /** the last payment attempt started: pulled every 60 s for 2 h */
  payStartedAt: ts(),
  paidAt: ts(),
  lastPulledAt: ts(),
  /** Odoo received money after ECMS voided the order: mirrored, never applied (a human decides) */
  paidAfterVoid: boolean().notNull().default(false),
  reconcileStatus: text().$type<SaasReconcileStatus>(),
  /** `system` | `owner:<userId>` | `admin:<id>` */
  createdBy: text().notNull().default('system'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  // 0018: + change (an upgrade / packs bought mid-period: [today, period end], prorated lines, never extends the period)
  check('billing_orders_kind_chk', sql`${t.kind} in ('initial','renewal','reactivation','manual','change')`),
  check('billing_orders_state_chk', sql`${t.state} in ('draft','awaiting_payment','pending','paid','failed','cancelled','expired')`),
  // 0018: + repriced (an unpaid change order whose day is over)
  check('billing_orders_cancel_reason_chk', sql`${t.cancelReason} is null or ${t.cancelReason} in ('lock','plan_change','env_switch','admin','owner','odoo','mode_switch','expired','repriced')`),
  check('billing_orders_method_chk', sql`${t.method} is null or ${t.method} in ('card','pay_at_fawry','wallet','myfawry')`),
  check('billing_orders_environment_chk', sql`${t.environment} in ('test','production')`),
  check('billing_orders_period_chk', sql`${t.period} in ('month','year')`),
  check('billing_orders_currency_chk', sql`${t.currency} = 'EGP'`),
  check('billing_orders_gross_chk', sql`${t.expectedGross} > 0`),
  check('billing_orders_period_order_chk', sql`${t.periodEnd} >= ${t.periodStart}`),
  check('billing_orders_paid_invoice_chk', sql`${t.state} <> 'paid' or ${t.invoiceId} is not null`),
  check('billing_orders_reconcile_chk', sql`${t.reconcileStatus} is null or ${t.reconcileStatus} in ('ok','fixed','mismatch')`),
  check('billing_orders_odoo_state_chk', sql`${t.odooState} is null or ${t.odooState} in ('open','pending','paid','cancelled','expired')`),
  check('billing_orders_attempt_no_chk', sql`${t.attemptNo} >= 0`),
  check('billing_orders_attempt_chk', sql`${t.attempt} is null or (jsonb_typeof(${t.attempt}) = 'object' and not (${t.attempt} ?| array[${sql.raw(ATTEMPT_FORBIDDEN)}]))`),
  uniqueIndex('billing_orders_one_live_uq').on(t.environment, t.subscriptionId).where(sql`${t.state} in ('draft','awaiting_payment','pending')`),
  // 0018: change orders are left out (several may start on one day: a pack today after a reactivation today)
  uniqueIndex('billing_orders_live_period_uq').on(t.environment, t.subscriptionId, t.periodStart).where(sql`${t.state} not in ('cancelled','expired','failed') and ${t.kind} <> 'change'`),
  uniqueIndex('billing_orders_odoo_uq').on(t.environment, t.odooOrderId).where(sql`${t.odooOrderId} > 0`),
  index('billing_orders_tenant_idx').on(t.tenantId, sql`${t.createdAt} desc`),
  index('billing_orders_subscription_idx').on(t.subscriptionId),
  index('billing_orders_open_idx').on(t.environment, t.dueDate).where(sql`${t.state} in ('draft','awaiting_payment','pending')`),
]);

/* ------------------------------------------------------------------ Phase 10: add-ons and lines (0018, p10-0) */

/**
 * The add-on catalog «الإضافات» (saas-plans.ts): what a pack raises (`limit_key` by `unit_value` per unit: the storage
 * pack = learningStorageBytes + 5 GiB), the plan entitlement it needs (`requires_entitlement`: the storage pack needs
 * `learning` — the Learning plan), the most a center may hold. The renderer role reads it (the pricing page's pack line).
 */
export const saasAddons = pgTable('addons', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  code: text().notNull().unique(),
  name: lText().notNull(),
  description: lText().notNull().default(emptyL),
  limitKey: text().$type<LimitKey>().notNull(),
  unitValue: bigint({ mode: 'number' }).notNull(),
  requiresEntitlement: text().$type<PlanEntitlementKey>(),
  maxQuantity: smallint().notNull().default(20),
  isPublic: boolean().notNull().default(true),
  sort: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('addons_code_chk', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,30}$'`),
  check('addons_limit_key_chk', sql`${t.limitKey} in ('siteMediaBytes','siteMediaCount','learningStorageBytes','learningBandwidthBytes','learningMaxSourceBytes','learningMaxVideoMinutes','learningTranscodeMinutes')`),
  check('addons_unit_chk', sql`${t.unitValue} > 0`),
  check('addons_requires_chk', sql`${t.requiresEntitlement} is null or ${t.requiresEntitlement} in ('learning','video')`),
  check('addons_max_quantity_chk', sql`${t.maxQuantity} between 1 and 100`),
]);

/** An add-on's price per unit (VAT included); its OWN mediafish product code (no fallback); immutable once referenced. */
export const saasAddonPrices = pgTable('addon_prices', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  addonId: integer().notNull().references(() => saasAddons.id),
  period: text().$type<SaasPeriod>().notNull(),
  amountGross: money().notNull(),
  currency: text().$type<'EGP'>().notNull().default('EGP'),
  active: boolean().notNull().default(true),
  validFrom: day().notNull().default(sql`current_date`),
  odooProductCode: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  check('addon_prices_period_chk', sql`${t.period} in ('month','year')`),
  check('addon_prices_amount_chk', sql`${t.amountGross} > 0`),
  check('addon_prices_currency_chk', sql`${t.currency} = 'EGP'`),
  check('addon_prices_product_code_chk', sql`${t.odooProductCode} ~ '^[A-Z0-9-]{1,32}$'`),
  uniqueIndex('addon_prices_active_uq').on(t.addonId, t.period).where(sql`${t.active}`),
]);

/**
 * A subscription's packs (one row per subscription and add-on): `quantity` in force (the limits resolver adds
 * quantity × unit_value), `next_quantity` the owner's choice for the next renewal (null = keep), `pending_quantity`
 * paid for the period starting on subscriptions.pending_from (null = none pending). Written only by the subscription
 * service (B1), under the subscription's row lock; every change is a subscription_events row.
 */
export const saasSubscriptionAddons = pgTable('subscription_addons', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  subscriptionId: integer().notNull().references(() => saasSubscriptions.id, { onDelete: 'cascade' }),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  addonId: integer().notNull().references(() => saasAddons.id),
  quantity: integer().notNull().default(0),
  nextQuantity: integer(),
  pendingQuantity: integer(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('subscription_addons_quantity_chk', sql`${t.quantity} between 0 and 100 and (${t.nextQuantity} is null or ${t.nextQuantity} between 0 and 100) and (${t.pendingQuantity} is null or ${t.pendingQuantity} between 0 and 100)`),
  uniqueIndex('subscription_addons_uq').on(t.subscriptionId, t.addonId),
  index('subscription_addons_tenant_idx').on(t.tenantId),
]);

/**
 * The lines of a Phase 10 order (cart mode) or of an invoice-mode invoice: 1–10 per document, written once with it
 * (never updated). A mirror invoice has none of its own (its order's are read). Σ amount_gross of a document's lines =
 * its expected_gross (the issuer's invariant; Odoo checks it again, docs/ODOO-ECMS-API.md v1.4). Documents of earlier
 * releases have no lines (saasLegacyPlanLine). Never granted to ecms_site_ro.
 */
export const saasBillingLines = pgTable('billing_lines', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  orderId: integer().references((): AnyPgColumn => saasOrders.id),
  invoiceId: integer().references((): AnyPgColumn => saasInvoices.id),
  lineNo: smallint().notNull(),
  kind: text().$type<SaasLineKind>().notNull(),
  planId: integer().references(() => saasPlans.id),
  priceId: integer().references(() => saasPlanPrices.id),
  addonId: integer().references(() => saasAddons.id),
  addonPriceId: integer().references(() => saasAddonPrices.id),
  productCode: text().notNull(),
  period: text().$type<SaasPeriod>().notNull(),
  quantity: integer().notNull(),
  unitGross: money().notNull(),
  amountGross: money().notNull(),
  /** the full-period list price per unit the line was computed from (= unit_gross unless prorated) */
  listGross: money().notNull(),
  prorated: boolean().notNull().default(false),
  periodStart: day().notNull(),
  periodEnd: day().notNull(),
  days: integer(),
  periodDays: integer(),
  description: lText().notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  check('billing_lines_owner_chk', sql`num_nonnulls(${t.orderId}, ${t.invoiceId}) = 1`),
  check('billing_lines_line_no_chk', sql`${t.lineNo} between 1 and 10`),
  check('billing_lines_kind_chk', sql`(${t.kind} = 'plan' and ${t.planId} is not null and ${t.priceId} is not null and ${t.addonId} is null and ${t.addonPriceId} is null) or (${t.kind} = 'addon' and ${t.addonId} is not null and ${t.addonPriceId} is not null and ${t.planId} is null and ${t.priceId} is null)`),
  check('billing_lines_product_code_chk', sql`${t.productCode} ~ '^[A-Z0-9-]{1,32}$'`),
  check('billing_lines_period_chk', sql`${t.period} in ('month','year')`),
  check('billing_lines_quantity_chk', sql`${t.quantity} between 1 and 100`),
  check('billing_lines_amount_chk', sql`${t.unitGross} > 0 and ${t.listGross} > 0 and ${t.amountGross} = round(${t.unitGross} * ${t.quantity}, 2)`),
  check('billing_lines_dates_chk', sql`${t.periodEnd} >= ${t.periodStart} and (not ${t.prorated} or (${t.days} between 1 and ${t.periodDays}))`),
  check('billing_lines_description_chk', sql`char_length(coalesce(${t.description}->>'ar', '')) between 1 and 512 and char_length(coalesce(${t.description}->>'en', '')) <= 512`),
  uniqueIndex('billing_lines_order_uq').on(t.orderId, t.lineNo).where(sql`${t.orderId} is not null`),
  uniqueIndex('billing_lines_invoice_uq').on(t.invoiceId, t.lineNo).where(sql`${t.invoiceId} is not null`),
]);

/* ------------------------------------------------------------------ center websites (Phase 3, 0007) */

/**
 * One row per center that ever published its website (A5 writes it in runInPlatformTx(), then bumps `site_state`
 * `t:<tenantId>` and purges ecms-site after the commit). `payload` = CenterSitePayload (@ecms/shared site/center-dto.ts):
 * A5 caps its COMPACT JSON at 512 KB (`site_payload_too_large`, `payload_bytes`); the CHECK is only a looser backstop
 * on the stored jsonb (1 MiB: jsonb is 12–22% bigger on a real snapshot, up to twice on tiny objects); a publish moves the current payload / version to
 * `prev_*` (the one-step rollback «الرجوع إلى النسخة السابقة»); the data refresher rewrites `payload.catalog` in place
 * (same version, `data_refreshed_at`). `published` false (the site switched off, or never published) = ecms-site answers
 * the SPA for `/` exactly as before Phase 3. ecms_site_ro may SELECT (tenant_id, version, published, payload,
 * published_at, data_refreshed_at) only — never `prev_payload`.
 */
export const sitePublications = pgTable('site_publications', {
  tenantId: integer().primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  version: integer().notNull().default(0),
  published: boolean().notNull().default(false),
  payload: jsonb().$type<CenterSitePayload>(),
  /** UTF-8 bytes of the payload's JSON text, as A5 measured it (the publish response, /admin health) */
  payloadBytes: integer().notNull().default(0),
  prevVersion: integer(),
  prevPayload: jsonb().$type<CenterSitePayload>(),
  publishedAt: ts(),
  dataRefreshedAt: ts(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('site_publications_payload_size_chk', sql`${t.payload} is null or pg_column_size(${t.payload}) <= 1048576`),
  check('site_publications_prev_size_chk', sql`${t.prevPayload} is null or pg_column_size(${t.prevPayload}) <= 1048576`),
  check('site_publications_published_chk', sql`not ${t.published} or ${t.payload} is not null`),
  check('site_publications_version_chk', sql`${t.version} >= 0 and (${t.prevVersion} is null or ${t.prevVersion} < ${t.version})`),
]);

/**
 * Durable dirty marks of the data refresher (SiteDataRefresher, A5): the tenant hooks on group / teacher / enrollment /
 * payment-plan and the teacher_profiles / group_public editors upsert a row AFTER their commit (ON CONFLICT DO NOTHING
 * keeps the oldest `dirty_since`); the refresher (every 60 s, concurrency 2, leased) rebuilds the catalog of the centers
 * listed, then deletes the row. Never granted to the renderer.
 */
export const siteRefreshQueue = pgTable('site_refresh_queue', {
  tenantId: integer().primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  dirtySince: ts().notNull().defaultNow(),
  /** what marked it (group, teacher, enrollment, payment-plan, profile, sweep…): for the log only */
  reason: text(),
  attempts: integer().notNull().default(0),
  leaseUntil: ts(),
  lastError: text(),
}, (t) => [index('site_refresh_queue_dirty_idx').on(t.dirtySince)]);

/* ------------------------------------------------------------------ WhatsApp Business webhook routes (Phase 5, 0008_whatsapp) */
/**
 * One row per center that connected its own WhatsApp Business number (docs/PHASE5-PLAN.md §A): the webhook arrives on
 * the PLATFORM host at `/api/public/wa/hook/<hook_key>` and is authenticated here — X-Hub-Signature-256 with the sealed
 * App Secret (secret-box, AAD `ecms:wa-app-secret:<tenantId>`) — before any center DB is touched; entries whose WABA or
 * phone_number_id differ from the route's are dropped. `mode` = how the credentials came (`byo` = pasted by the center;
 * `embedded` = a later Embedded Signup). phone_number_id is unique among ACTIVE routes (409 wa_phone_in_use). Never
 * granted to ecms_site_ro.
 */
export const waRoutes = pgTable('wa_routes', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  tenantId: integer().notNull().unique().references(() => tenants.id, { onDelete: 'cascade' }),
  mode: text().$type<'byo' | 'embedded'>().notNull().default('byo'),
  /** 32 random bytes base64url (WA_HOOK_KEY_RE); «تغيير رابط الاستقبال» replaces it */
  hookKey: text().notNull().unique(),
  /** Meta's GET handshake token (hub.verify_token; compared in constant time) */
  verifyToken: text().notNull(),
  appId: text(),
  appSecretEnc: text(),
  wabaId: text(),
  phoneNumberId: text(),
  status: text().$type<'active' | 'disabled'>().notNull().default('active'),
  /** the handshake answered («تم التحقق»), the app / WABA subscribed, the newest authentic event */
  verifiedAt: ts(),
  subscribedAt: ts(),
  lastEventAt: ts(),
  /** requests with a bad signature (an ops alert past a threshold) */
  forgedCount: integer().notNull().default(0),
  forgedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('wa_routes_phone_active_uq').on(t.phoneNumberId).where(sql`${t.status} = 'active' and ${t.phoneNumberId} is not null`),
  index('wa_routes_waba_idx').on(t.wabaId),
  check('wa_routes_mode_chk', sql`${t.mode} in ('byo','embedded')`),
  check('wa_routes_status_chk', sql`${t.status} in ('active','disabled')`),
]);

/* ------------------------------------------------------------------ «التعلّم» (Phase 9, 0015_learning; P2 data) */
/*
 * docs/PHASE9-LMS-PLAN.md §2.3, D15 (contracts @ecms/shared learning/worker-protocol.ts, p9-0). The transcoding queue
 * is a PLATFORM table so the worker claims across centers in one indexed query (no tenant pool opened); there is no
 * foreign key into tenant databases: the API writes the tenant `lrn_media` row first and the job second, and a 10-minute
 * sweep repairs a half-done pair. Both tables are P2's (no P1 code reads or writes them). ecms_site_ro reads neither.
 */
export const learningJobs = pgTable('learning_jobs', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  mediaId: integer().notNull(),
  kind: text().$type<LearningJobKind>().notNull().default('transcode'),
  status: text().$type<LearningJobStatus>().notNull().default('queued'),
  priority: smallint().notNull().default(0),
  attempt: smallint().notNull().default(0),
  maxAttempts: smallint().notNull().default(3),
  notBefore: ts().notNull().defaultNow(),
  leaseToken: uuid(),
  leaseUntil: ts(),
  workerId: text(),
  stage: text(),
  progress: numeric({ precision: 5, scale: 4, mode: 'number' }),
  srcBytes: bigint({ mode: 'number' }),
  durationMs: integer(),
  ladder: text().array(),
  lastError: text(),
  /** Phase 9b (platform 0017): the rendition in hand, whether / why the worker paused it, its last heartbeat, and the
   * ACTIVE encode seconds (pauses excluded: the throughput, the ETA and the 24-hour fairness read them) */
  rendition: text(),
  paused: boolean().notNull().default(false),
  pauseReason: text(),
  heartbeatAt: ts(),
  activeSec: integer().notNull().default(0),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  startedAt: ts(),
  finishedAt: ts(),
}, (t) => [
  check('learning_jobs_pause_chk', sql`char_length(coalesce(${t.pauseReason}, '')) <= 60 and ${t.activeSec} >= 0`),
  check('learning_jobs_kind_chk', sql`${t.kind} in ('transcode','repackage_drm','purge')`),
  check('learning_jobs_status_chk', sql`${t.status} in ('queued','leased','done','failed','cancelled')`),
  check('learning_jobs_progress_chk', sql`${t.progress} is null or (${t.progress} >= 0 and ${t.progress} <= 1)`),
  uniqueIndex('learning_jobs_live_uq').on(t.tenantId, t.mediaId, t.kind).where(sql`${t.status} in ('queued','leased')`),
  index('learning_jobs_queue_idx').on(t.status, sql`${t.priority} desc`, t.notBefore, t.id).where(sql`${t.status} = 'queued'`),
  index('learning_jobs_tenant_idx').on(t.tenantId, sql`${t.createdAt} desc`),
]);

/**
 * Phase 9b (platform 0017): each transcoding worker as the API last heard it (GET config / claim / heartbeat carry
 * X-ECMS-Worker): the console's «معالجة الفيديو» shows it even while idle or after an API restart. No tenant data.
 */
export const learningWorkers = pgTable('learning_workers', {
  workerId: text().primaryKey(),
  version: text().notNull(),
  lastSeenAt: ts().notNull().defaultNow(),
  /** idle | working | paused (the API derives offline from last_seen_at) */
  state: text().notNull().default('idle'),
  pauseReason: text(),
  /** the last claim's capacity {freeDiskBytes, memAvailBytes, load1, ffmpeg} (≤ 1 KB) */
  capacity: jsonb().$type<Record<string, number | string>>(),
}, (t) => [
  check('learning_workers_state_chk', sql`${t.state} in ('idle','working','paused')`),
  check('learning_workers_id_chk', sql`${t.workerId} ~ '^[a-z0-9][a-z0-9-]{0,31}$' and char_length(${t.version}) <= 20 and char_length(coalesce(${t.pauseReason}, '')) <= 60`),
  check('learning_workers_capacity_chk', sql`${t.capacity} is null or octet_length(${t.capacity}::text) <= 1024`),
]);

/** Per center and Cairo day: storage, ESTIMATED egress (§12.4), play seconds, sessions, uploads, transcode seconds. Kept 400 days (R45). */
export const learningUsageDaily = pgTable('learning_usage_daily', {
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  day: day().notNull(),
  storageBytes: bigint({ mode: 'number' }).notNull().default(0),
  egressBytes: bigint({ mode: 'number' }).notNull().default(0),
  playSeconds: bigint({ mode: 'number' }).notNull().default(0),
  sessions: integer().notNull().default(0),
  uploadedBytes: bigint({ mode: 'number' }).notNull().default(0),
  transcodeSeconds: integer().notNull().default(0),
}, (t) => [primaryKey({ columns: [t.tenantId, t.day] }), index('learning_usage_daily_day_idx').on(t.day)]);

/* ------------------------------------------------------------------ «ECMS Pro» app (Phase 8, 0016_mobile_apps) */
/*
 * docs/PHASE8-APPS-PLAN.md §2.8 (contracts @ecms/shared mobile.ts, p8-0; the optional WP P8-A5). The phone directory of
 * «نسيت عنوان المركز؟»: which centers know a phone, and as what — keyed by the platform's keyed phoneHash() HMAC, never a
 * raw phone. CREATED NOW, FILLED ONLY when the platform setting `apps.directory` is on (a nightly diff job; OFF until the
 * DPIA update and the owner's and the lawyer's yes). It only SUGGESTS: each center's own sign-in decides. ecms_site_ro
 * reads none of it (a guarded REVOKE in the migration).
 */
export const appDirectory = pgTable('app_directory', {
  phoneHash: text().notNull(),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  kind: text().$type<'owner' | 'staff' | 'guardian' | 'student'>().notNull(),
  refreshedAt: ts().notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.phoneHash, t.tenantId, t.kind] }),
  index('app_directory_tenant_idx').on(t.tenantId),
  check('app_directory_kind_chk', sql`${t.kind} in ('owner','staff','guardian','student')`),
]);

/* ------------------------------------------------------------------ sales: a center's activity (0019_tenant_activity) */
/*
 * @ecms/shared sales.ts (owner decision 2026-10-24): what each center really did, read hourly from its OWN database
 * (platform/activity/center-activity.ts: a few COUNT / MIN, read-only) — counts only (`metrics`) and the first student,
 * group, attendance and payment ever seen (each kept at its earliest: a later read never moves it). One row per center
 * that was ever read (an active one); nothing personal. The console's centers list (registry `activity` / `activation`),
 * the center's «النشاط» card, the dashboard and the media buyer's funnel read it. ecms_site_ro reads none of it.
 */
export const tenantActivity = pgTable('tenant_activity', {
  tenantId: integer().primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  metrics: jsonb().$type<TenantActivityMetrics>().notNull(),
  firstStudentAt: ts(),
  firstGroupAt: ts(),
  firstAttendanceAt: ts(),
  firstPaymentAt: ts(),
  computedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('tenant_activity_metrics_chk', sql`jsonb_typeof(${t.metrics}) = 'object' and octet_length(${t.metrics}::text) <= 1024`),
]);

/* ------------------------------------------------------------------ center reset / delete (0020_tenant_wipes) */
/*
 * @ecms/shared center-wipe.ts (owner decision 2026-10-27): one row per wipe job of a center — the owner's «إعادة تهيئة
 * بيانات المركز», the console's «إعادة تهيئة» and «حذف المركز» (platform/wipe/**). The history of what was wiped, by whom
 * and why; the safety dump's record (its file name only, kept WIPE_DUMP_KEEP_DAYS days); what a resume after a crash or a
 * failure needs (`step`, `steps`, `collected`). At most one live (queued / running) job per center. `collected` holds no
 * personal data and no secret: the sequence floors, the token version floor, the owner's user id, the video prefixes (the
 * reset's owner hash waits in tenants.settings.pendingOwner, as provisioning's does). ecms_site_ro reads none of it.
 */
export interface TenantWipeCollected {
  /** the facts were read */
  at?: string;
  /** `<schema>.<sequence>` → last_value of the old database (the new ids start above every old one) */
  seqFloors?: Record<string, number>;
  /** max(users.token_version) + 1: the rebuilt owner's token_version */
  tokenVersionFloor?: number;
  ownerUserId?: number;
  /** `lrn/v/<32 hex>/` of the center's videos (their keys carry no center id: read before the drop) */
  videoPrefixes?: string[];
  /** the center's database did not exist (a failed center): nothing to dump or drop */
  missingDb?: boolean;
}

export const tenantWipes = pgTable('tenant_wipes', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  /** no action on delete: a delete archives the row, never removes it */
  tenantId: integer().notNull().references(() => tenants.id),
  kind: text().$type<TenantWipeKind>().notNull(),
  /** `owner:<userId>` | `admin:<adminId>` */
  actor: text().notNull(),
  /** the console's typed reason (2–500); null for the owner's reset */
  reason: text(),
  /** the center's status before the job (put back when it fails before the drop; a reset ends in it) */
  prevStatus: text().notNull(),
  state: text().$type<TenantWipeState>().notNull().default('queued'),
  step: text().$type<TenantWipeStep>(),
  steps: jsonb().$type<{ step: TenantWipeStep; state: TenantWipeStepState; at: string | null }[]>().notNull().default([]),
  collected: jsonb().$type<TenantWipeCollected>().notNull().default({}),
  counts: jsonb().$type<TenantWipeResultCounts>().notNull().default({}),
  /** the safety dump's base name in WIPE_DUMP_DIR (never a path) */
  dumpFile: text(),
  dumpBytes: bigint({ mode: 'number' }),
  dumpExpiresAt: ts(),
  dumpDeletedAt: ts(),
  /** the storage purge's re-check (late uploads): the hourly job lists the center's prefixes again after it */
  recheckAt: ts(),
  /** the last failure (no personal data) */
  error: text(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
  finishedAt: ts(),
}, (t) => [
  check('tenant_wipes_kind_chk', sql`${t.kind} in ('reset','delete')`),
  check('tenant_wipes_state_chk', sql`${t.state} in ('queued','running','done','failed')`),
  check('tenant_wipes_actor_chk', sql`${t.actor} ~ '^(owner|admin):[0-9]{1,10}$'`),
  check('tenant_wipes_reason_chk', sql`${t.reason} is null or char_length(${t.reason}) between 2 and 500`),
  check('tenant_wipes_dump_file_chk', sql`${t.dumpFile} is null or ${t.dumpFile} ~ '^ecms_[a-z0-9_]{1,60}[.]w[0-9]{1,10}[.][0-9]{8}T[0-9]{6}Z[.]dump$'`),
  uniqueIndex('tenant_wipes_live_uq').on(t.tenantId).where(sql`${t.state} in ('queued','running')`),
  index('tenant_wipes_tenant_idx').on(t.tenantId, sql`${t.id} desc`),
  index('tenant_wipes_dump_expiry_idx').on(t.dumpExpiresAt).where(sql`${t.dumpFile} is not null and ${t.dumpDeletedAt} is null`),
]);
