-- Sales & marketing «اشتراك المركز» + the CMS (docs/SAAS-DESIGN.md §2.1; @ecms/shared commerce.ts, cms.ts, platform-settings.ts).
-- tenants: access (full | read_only | billing_only; written only by the subscription service), source (console | signup),
--   signup_id. The legacy `plan` column stays (expand-only): every new row gets 'trial' and nothing reads it.
-- platform_admins: role (owner | sales | support | accounting | content; existing admins become owners through the
--   column default), phone, the TOTP columns used from Phase 2.
-- New tables: platform_settings (no secrets: the renderer role reads it), platform_secrets (sealed, write-only), plans,
--   plan_prices (VAT included; one active price per plan and period), subscriptions (one per center) +
--   subscription_events (append-only: an UPDATE raises), signups (integer id for the engine + public_id uuid for the
--   public API), otp_challenges (hashes only, never a phone or a code), auth_handoffs, leads (+ lead_number_seq) +
--   lead_activities, cms_pages + cms_page_versions (immutable), cms_globals, cms_categories, cms_media, cms_posts,
--   cms_redirects (integer id for the engine + unique from_path), site_state, web_vitals_daily, platform_metrics_daily,
--   ops_alerts (one open row per kind + subject).
-- Search: ecms_norm() is the tenant databases' function, copied here byte for byte (leads and posts get a generated
--   search_text); trigram indexes only when pg_trgm could be installed (it is a trusted extension: the database owner
--   may create it; any failure — no privilege, contrib package missing — is a warning: search still works, unindexed).
-- Data: the founding cutoff (written once), the default platform_settings rows (= DEFAULT_PLATFORM_SETTINGS), the plans
--   `standard` (billable, public, 14-day trial, no price yet: /pricing shows «تواصل معنا») and `founding` (free, hidden),
--   the renderer's `platform` epoch, and a founding subscription (+ a backfill_founding event) for every center that is
--   not archived, was created before the cutoff and has none. A center created later (e.g. by an older release after
--   a rollback) is never stamped founding: the API's startup check raises `tenant_without_subscription` instead.
-- Grants: when the read-only renderer role ecms_site_ro exists (a one-time DBA step; locally
--   scripts/dev/site-ro-role.sql; re-applied by scripts/dev/site-ro-grants.sql), SELECT on the published content, the plans and platform_settings, and only the
--   columns (id, slug, status, access, name_ar, name_en) of tenants and (domain, tenant_id, verified_at) of
--   tenant_domains (tenants.settings and owner_phone stay hidden). Nothing on platform_secrets, signups, leads or OTP.
-- Safe to run again: IF NOT EXISTS everywhere, constraints and triggers checked first, ON CONFLICT DO NOTHING.
-- Locks: tenants and platform_admins (the two existing tables this migration alters and the new foreign keys point at)
--   are taken together, first, with NOWAIT and retried (the pattern of tenant migrations 0010 / 0011): the migration
--   never holds one while waiting for the other, and live requests are never queued behind a half-held set. After 60 s
--   of tries it waits for them in order (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "tenants", "platform_admins" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "tenants", "platform_admins" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
DO $$
BEGIN
	CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN -- no privilege, or the contrib package is not installed on the server (58P01 / 0A000)
	RAISE WARNING 'pg_trgm unavailable in %: % (lead and help search run without a trigram index)', current_database(), SQLERRM;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ecms_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(translate(regexp_replace(coalesce(t, ''), '[\u064B-\u065F\u0670\u0640]', '', 'g'),
    'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫٬', 'اااايهوي01234567890123456789.,'))
$$;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."lead_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "role" text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "phone" text;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "totp_sealed" text;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "totp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "recovery_hashes" text[];--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "access" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'console' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "signup_id" integer;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_admins_role_chk' AND conrelid = '"platform_admins"'::regclass) THEN
		ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_role_chk" CHECK ("platform_admins"."role" in ('owner','sales','support','accounting','content')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "platform_admins" VALIDATE CONSTRAINT "platform_admins_role_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_access_chk' AND conrelid = '"tenants"'::regclass) THEN
		ALTER TABLE "tenants" ADD CONSTRAINT "tenants_access_chk" CHECK ("tenants"."access" in ('full','read_only','billing_only')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "tenants" VALIDATE CONSTRAINT "tenants_access_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_source_chk' AND conrelid = '"tenants"'::regclass) THEN
		ALTER TABLE "tenants" ADD CONSTRAINT "tenants_source_chk" CHECK ("tenants"."source" in ('console','signup')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "tenants" VALIDATE CONSTRAINT "tenants_source_chk";--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_handoffs" (
	"jti_hash" text PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"user_login" text NOT NULL,
	"signup_id" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_categories" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"icon" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "cms_categories_kind_chk" CHECK ("cms_categories"."kind" in ('blog','help'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_globals" (
	"key" text PRIMARY KEY NOT NULL,
	"draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"draft_rev" integer DEFAULT 1 NOT NULL,
	"draft_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"draft_updated_by" integer,
	"published" jsonb,
	"published_at" timestamp with time zone,
	"published_by" integer,
	CONSTRAINT "cms_globals_key_chk" CHECK ("cms_globals"."key" in ('nav','footer','seo_defaults','announcement','consent_texts','contact','social','signup_texts'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_media" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_media_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"sha256" text NOT NULL,
	"mime" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"og_variant" jsonb,
	"alt" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"focal" jsonb,
	"source" text DEFAULT 'upload' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "cms_media_sha256_unique" UNIQUE("sha256"),
	CONSTRAINT "cms_media_mime_chk" CHECK ("cms_media"."mime" in ('image/png','image/jpeg','image/webp')),
	CONSTRAINT "cms_media_source_chk" CHECK ("cms_media"."source" in ('upload','youtube_poster'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_page_versions" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_page_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"page_id" integer NOT NULL,
	"version_no" integer NOT NULL,
	"doc" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" integer,
	"note" text
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_pages" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_pages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"kind" text NOT NULL,
	"title" jsonb NOT NULL,
	"nav" jsonb DEFAULT '{"header":false,"footer":false,"order":0}'::jsonb NOT NULL,
	"langs" text[] DEFAULT '{ar,en}'::text[] NOT NULL,
	"draft" jsonb DEFAULT '{"sections":[],"seo":{"title":{"ar":"","en":""},"description":{"ar":"","en":""},"ogImageMediaId":null,"noindex":false}}'::jsonb NOT NULL,
	"draft_rev" integer DEFAULT 1 NOT NULL,
	"draft_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"draft_updated_by" integer,
	"published_version_id" integer,
	"publish_at" timestamp with time zone,
	"legal_version" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cms_pages_slug_unique" UNIQUE("slug"),
	CONSTRAINT "cms_pages_kind_chk" CHECK ("cms_pages"."kind" in ('home','features','feature','pricing','contact','demo','about','legal','landing','system_404','system_500','standard')),
	CONSTRAINT "cms_pages_status_chk" CHECK ("cms_pages"."status" in ('draft','published','scheduled','archived')),
	CONSTRAINT "cms_pages_draft_size_chk" CHECK (octet_length("cms_pages"."draft"::text) <= 262144)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_posts" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_posts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"category_id" integer,
	"title" jsonb NOT NULL,
	"excerpt" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"body_md" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"body_published" jsonb,
	"cover_media_id" integer,
	"author_name" jsonb,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"seo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"langs" text[] DEFAULT '{ar,en}'::text[] NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"draft_rev" integer DEFAULT 1 NOT NULL,
	"publish_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"featured" boolean DEFAULT false NOT NULL,
	"search_text" text GENERATED ALWAYS AS (ecms_norm(coalesce(title ->> 'ar','') || ' ' || coalesce(title ->> 'en','') || ' ' || coalesce(excerpt ->> 'ar','') || ' ' || coalesce(excerpt ->> 'en','') || ' ' || coalesce(body_published ->> 'ar','') || ' ' || coalesce(body_published ->> 'en',''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer,
	CONSTRAINT "cms_posts_kind_chk" CHECK ("cms_posts"."kind" in ('blog','help')),
	CONSTRAINT "cms_posts_status_chk" CHECK ("cms_posts"."status" in ('draft','scheduled','published','archived'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cms_redirects" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "cms_redirects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"code" smallint DEFAULT 301 NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cms_redirects_from_path_unique" UNIQUE("from_path"),
	CONSTRAINT "cms_redirects_code_chk" CHECK ("cms_redirects"."code" in (301, 302)),
	CONSTRAINT "cms_redirects_from_chk" CHECK ("cms_redirects"."from_path" like '/%')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_activities" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "lead_activities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"lead_id" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"admin_id" integer,
	"kind" text NOT NULL,
	"body" text,
	"due_at" timestamp with time zone,
	CONSTRAINT "lead_activities_kind_chk" CHECK ("lead_activities"."kind" in ('note','call','whatsapp','status','demo'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leads" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "leads_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"number" text DEFAULT 'L-' || lpad(nextval('lead_number_seq')::text, 6, '0') NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"name" text NOT NULL,
	"phone_e164" text,
	"email" text,
	"center_name" text,
	"governorate" text,
	"students_range" text,
	"message" text,
	"preferred_time" text,
	"source_path" text,
	"utm" jsonb,
	"lang" text DEFAULT 'ar' NOT NULL,
	"consent" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"assigned_to" integer,
	"next_follow_up_at" timestamp with time zone,
	"tenant_id" integer,
	"signup_id" integer,
	"ip_hash" text,
	"search_text" text GENERATED ALWAYS AS (ecms_norm(coalesce(number,'') || ' ' || name || ' ' || coalesce(phone_e164,'') || ' ' || coalesce(email,'') || ' ' || coalesce(center_name,''))) STORED,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leads_number_unique" UNIQUE("number"),
	CONSTRAINT "leads_kind_chk" CHECK ("leads"."kind" in ('demo','contact','pricing','assisted_signup','signup_abandoned')),
	CONSTRAINT "leads_status_chk" CHECK ("leads"."status" in ('new','contacted','demo_scheduled','qualified','won','lost','spam')),
	CONSTRAINT "leads_lang_chk" CHECK ("leads"."lang" in ('ar','en'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_alerts" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "ops_alerts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"acked_by" integer,
	"acked_at" timestamp with time zone,
	CONSTRAINT "ops_alerts_severity_chk" CHECK ("ops_alerts"."severity" in ('info','warning','critical'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" text NOT NULL,
	"tenant_id" integer,
	"phone_hash" text NOT NULL,
	"code_hmac" text NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"max_attempts" smallint DEFAULT 5 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"send_count" smallint DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"channel" text,
	"delivery_status" text,
	"delivery_reason" text,
	"ip_hash" text,
	"verified_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "otp_challenges_purpose_chk" CHECK ("otp_challenges"."purpose" in ('signup','find_center','portal_login')),
	CONSTRAINT "otp_challenges_channel_chk" CHECK ("otp_challenges"."channel" is null or "otp_challenges"."channel" in ('sms','whatsapp'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_metrics_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"metrics" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_secrets" (
	"key" text PRIMARY KEY NOT NULL,
	"sealed" text NOT NULL,
	"kid" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer,
	CONSTRAINT "platform_secrets_key_chk" CHECK ("platform_secrets"."key" in ('odoo.secret','odoo.callback_secret','ga4.api_secret','meta.capi_token'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plan_prices" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "plan_prices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_id" integer NOT NULL,
	"period" text NOT NULL,
	"amount_gross" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'EGP' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"valid_from" date DEFAULT current_date NOT NULL,
	"odoo_product_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_prices_period_chk" CHECK ("plan_prices"."period" in ('month','year')),
	CONSTRAINT "plan_prices_amount_chk" CHECK ("plan_prices"."amount_gross" > 0),
	CONSTRAINT "plan_prices_currency_chk" CHECK ("plan_prices"."currency" = 'EGP')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plans" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "plans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"tagline" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"billable" boolean DEFAULT true NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"trial_days" smallint DEFAULT 14 NOT NULL,
	"highlight" boolean DEFAULT false NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_code_unique" UNIQUE("code"),
	CONSTRAINT "plans_code_chk" CHECK ("plans"."code" ~ '^[a-z][a-z0-9_]{1,30}$'),
	CONSTRAINT "plans_trial_days_chk" CHECK ("plans"."trial_days" >= 0 and "plans"."trial_days" <= 90)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscriptions" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "subscriptions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" integer NOT NULL,
	"plan_id" integer NOT NULL,
	"billing_mode" text NOT NULL,
	"price_id" integer,
	"next_price_id" integer,
	"period" text,
	"state" text NOT NULL,
	"trial_ends_at" date,
	"current_period_start" date,
	"current_period_end" date,
	"grace_ends_at" date,
	"read_only_ends_at" date,
	"locked_ends_at" date,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"exempt_until" date,
	"pay_offered_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_tenant_id_unique" UNIQUE("tenant_id"),
	CONSTRAINT "subscriptions_billing_mode_chk" CHECK ("subscriptions"."billing_mode" in ('free','invoice')),
	CONSTRAINT "subscriptions_period_chk" CHECK ("subscriptions"."period" is null or "subscriptions"."period" in ('month','year')),
	CONSTRAINT "subscriptions_state_chk" CHECK ("subscriptions"."state" in ('trialing','active','past_due','read_only','locked','cancelled','ended')),
	CONSTRAINT "subscriptions_period_order_chk" CHECK ("subscriptions"."current_period_end" is null or "subscriptions"."current_period_start" is null or "subscriptions"."current_period_end" >= "subscriptions"."current_period_start")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "signups" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "signups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"public_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'started' NOT NULL,
	"phone_e164" text NOT NULL,
	"owner_name" text,
	"center_name_ar" text,
	"center_name_en" text,
	"slug" text,
	"slug_reserved_until" timestamp with time zone,
	"governorate" text,
	"students_range" text,
	"plan_code" text,
	"period_pref" text,
	"consents" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"utm" jsonb,
	"cid" text,
	"lead_id" integer,
	"tenant_id" integer,
	"ip_hash" text,
	"error" text,
	"owner_password_hash" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signups_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "signups_status_chk" CHECK ("signups"."status" in ('started','otp_sent','verified','awaiting_approval','provisioning','done','failed','rejected','expired')),
	CONSTRAINT "signups_period_pref_chk" CHECK ("signups"."period_pref" is null or "signups"."period_pref" in ('month','year'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_state" (
	"scope_key" text PRIMARY KEY NOT NULL,
	"epoch" bigint DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscription_events" (
	"id" bigint PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "subscription_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"subscription_id" integer NOT NULL,
	"tenant_id" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"from_state" text,
	"to_state" text,
	"actor" text DEFAULT 'system' NOT NULL,
	"reason" text,
	"shadow" boolean DEFAULT false NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "web_vitals_daily" (
	"day" date NOT NULL,
	"host_kind" text NOT NULL,
	"page_type" text NOT NULL,
	"metric" text NOT NULL,
	"p75" double precision NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "web_vitals_daily_day_host_kind_page_type_metric_pk" PRIMARY KEY("day","host_kind","page_type","metric"),
	CONSTRAINT "web_vitals_daily_host_chk" CHECK ("web_vitals_daily"."host_kind" in ('platform','center')),
	CONSTRAINT "web_vitals_daily_metric_chk" CHECK ("web_vitals_daily"."metric" in ('LCP','CLS','INP'))
);--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_handoffs_tenant_id_tenants_id_fk' AND conrelid = '"auth_handoffs"'::regclass) THEN
		ALTER TABLE "auth_handoffs" ADD CONSTRAINT "auth_handoffs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_page_versions_page_id_cms_pages_id_fk' AND conrelid = '"cms_page_versions"'::regclass) THEN
		ALTER TABLE "cms_page_versions" ADD CONSTRAINT "cms_page_versions_page_id_cms_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."cms_pages"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_posts_category_id_cms_categories_id_fk' AND conrelid = '"cms_posts"'::regclass) THEN
		ALTER TABLE "cms_posts" ADD CONSTRAINT "cms_posts_category_id_cms_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."cms_categories"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_posts_cover_media_id_cms_media_id_fk' AND conrelid = '"cms_posts"'::regclass) THEN
		ALTER TABLE "cms_posts" ADD CONSTRAINT "cms_posts_cover_media_id_cms_media_id_fk" FOREIGN KEY ("cover_media_id") REFERENCES "public"."cms_media"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_activities_lead_id_leads_id_fk' AND conrelid = '"lead_activities"'::regclass) THEN
		ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_activities_admin_id_platform_admins_id_fk' AND conrelid = '"lead_activities"'::regclass) THEN
		ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_admin_id_platform_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."platform_admins"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_assigned_to_platform_admins_id_fk' AND conrelid = '"leads"'::regclass) THEN
		ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_to_platform_admins_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."platform_admins"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_tenant_id_tenants_id_fk' AND conrelid = '"leads"'::regclass) THEN
		ALTER TABLE "leads" ADD CONSTRAINT "leads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_signup_id_signups_id_fk' AND conrelid = '"leads"'::regclass) THEN
		ALTER TABLE "leads" ADD CONSTRAINT "leads_signup_id_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."signups"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ops_alerts_acked_by_platform_admins_id_fk' AND conrelid = '"ops_alerts"'::regclass) THEN
		ALTER TABLE "ops_alerts" ADD CONSTRAINT "ops_alerts_acked_by_platform_admins_id_fk" FOREIGN KEY ("acked_by") REFERENCES "public"."platform_admins"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plan_prices_plan_id_plans_id_fk' AND conrelid = '"plan_prices"'::regclass) THEN
		ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_tenant_id_tenants_id_fk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_plan_id_plans_id_fk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_price_id_plan_prices_id_fk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_id_plan_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."plan_prices"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_next_price_id_plan_prices_id_fk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_next_price_id_plan_prices_id_fk" FOREIGN KEY ("next_price_id") REFERENCES "public"."plan_prices"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'signups_tenant_id_tenants_id_fk' AND conrelid = '"signups"'::regclass) THEN
		ALTER TABLE "signups" ADD CONSTRAINT "signups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_events_subscription_id_subscriptions_id_fk' AND conrelid = '"subscription_events"'::regclass) THEN
		ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cms_categories_kind_slug_uq" ON "cms_categories" USING btree ("kind","slug");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cms_page_versions_page_no_uq" ON "cms_page_versions" USING btree ("page_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cms_posts_kind_slug_uq" ON "cms_posts" USING btree ("kind","slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cms_posts_status_idx" ON "cms_posts" USING btree ("kind","status","published_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_activities_lead_at_idx" ON "lead_activities" USING btree ("lead_id","at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_status_idx" ON "leads" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_phone_created_idx" ON "leads" USING btree ("phone_e164","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_ip_created_idx" ON "leads" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_follow_up_idx" ON "leads" USING btree ("next_follow_up_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_alerts_open_uq" ON "ops_alerts" USING btree ("kind","subject") WHERE "ops_alerts"."acked_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_alerts_last_idx" ON "ops_alerts" USING btree ("last_at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_challenges_phone_idx" ON "otp_challenges" USING btree ("phone_hash","created_at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_challenges_ip_idx" ON "otp_challenges" USING btree ("ip_hash","created_at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_challenges_purpose_idx" ON "otp_challenges" USING btree ("purpose","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_prices_active_uq" ON "plan_prices" USING btree ("plan_id","period") WHERE "plan_prices"."active";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_state_idx" ON "subscriptions" USING btree ("state");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_period_end_idx" ON "subscriptions" USING btree ("current_period_end");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_trial_ends_idx" ON "subscriptions" USING btree ("trial_ends_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signups_phone_created_idx" ON "signups" USING btree ("phone_e164","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "signups_open_slug_uq" ON "signups" USING btree ("slug") WHERE "signups"."status" in ('started','otp_sent','verified','awaiting_approval','provisioning');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_events_tenant_at_idx" ON "subscription_events" USING btree ("tenant_id","at" desc);--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
		CREATE INDEX IF NOT EXISTS leads_search_trgm ON leads USING gin (search_text gin_trgm_ops);
		CREATE INDEX IF NOT EXISTS cms_posts_search_trgm ON cms_posts USING gin (search_text gin_trgm_ops);
	END IF;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ecms_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'subscription_events_append_only' AND tgrelid = '"subscription_events"'::regclass) THEN
		CREATE TRIGGER subscription_events_append_only BEFORE UPDATE ON "subscription_events" FOR EACH ROW EXECUTE FUNCTION ecms_append_only();
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cms_page_versions_append_only' AND tgrelid = '"cms_page_versions"'::regclass) THEN
		CREATE TRIGGER cms_page_versions_append_only BEFORE UPDATE ON "cms_page_versions" FOR EACH ROW EXECUTE FUNCTION ecms_append_only();
	END IF;
END $$;--> statement-breakpoint
INSERT INTO "site_state" ("scope_key", "epoch") VALUES ('platform', 0) ON CONFLICT ("scope_key") DO NOTHING;--> statement-breakpoint
INSERT INTO "platform_settings" ("key", "value") VALUES ('founding_cutoff', to_jsonb(now())) ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "platform_settings" ("key", "value") VALUES
	('signup', '{"mode":"off","hourlyCap":5,"dailyCap":25}'),
	('lifecycle', '{"trialDays":14,"trialGraceDays":3,"paidGraceDays":7,"readOnlyDays":7,"lockedDays":30,"cancelledReadOnlyDays":30,"renewalLeadDaysMonthly":7,"renewalLeadDaysYearly":14,"offeredMinDays":3}'),
	('enforcement', '"off"'),
	('billing', '{"enabled":false,"testTenantIds":[]}'),
	('analytics', '{"ga4Id":null,"pixelId":null,"ga4Enabled":false,"metaEnabled":false}'),
	('otp', '{"ttlSec":300,"portalChannels":["whatsapp","sms"],"budgets":{"signup":300,"find_center":300,"portalPerCenterDaily":50},"alertAtPct":80,"smsTemplate":{"ar":"رمز التحقق في ECMS Pro هو {{code}}، وهو صالح لمدة 5 دقائق. لا تشارك هذا الرمز مع أحد.","en":"Your ECMS Pro verification code is {{code}}. It is valid for 5 minutes. Do not share it with anyone."}}'),
	('brand', '{"productName":{"ar":"ECMS Pro","en":"ECMS Pro"},"salesWhatsApp":null,"supportEmail":null}')
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "plans" ("code", "name", "tagline", "features", "billable", "is_public", "trial_days", "highlight", "sort") VALUES
	('standard', '{"ar":"الباقة الاحترافية","en":"Professional plan"}', '{"ar":"كل ما يحتاجه مركزك في نظام واحد","en":"Everything your center needs in one system"}', '[]', true, true, 14, true, 10),
	('founding', '{"ar":"باقة المراكز المؤسسة","en":"Founding centers"}', '{"ar":"للمراكز التي بدأت مع ECMS Pro","en":"For the centers that started with ECMS Pro"}', '[]', false, false, 0, false, 100)
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
WITH cutoff AS (
	SELECT ("value" #>> '{}')::timestamptz AS at FROM "platform_settings" WHERE "key" = 'founding_cutoff'
), founding AS (
	SELECT "id" FROM "plans" WHERE "code" = 'founding'
), created AS (
	INSERT INTO "subscriptions" ("tenant_id", "plan_id", "billing_mode", "state")
	SELECT t."id", f."id", 'free', 'active'
	FROM "tenants" t CROSS JOIN founding f CROSS JOIN cutoff c
	WHERE t."status" <> 'archived' AND t."created_at" < c.at
		AND NOT EXISTS (SELECT 1 FROM "subscriptions" s WHERE s."tenant_id" = t."id")
	ON CONFLICT ("tenant_id") DO NOTHING
	RETURNING "id", "tenant_id"
)
INSERT INTO "subscription_events" ("subscription_id", "tenant_id", "kind", "to_state", "actor", "reason")
SELECT "id", "tenant_id", 'backfill_founding', 'active', 'system', 'platform migration 0002: center created before the founding cutoff'
FROM created;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		BEGIN
			GRANT USAGE ON SCHEMA public TO ecms_site_ro;
		EXCEPTION WHEN insufficient_privilege THEN
			RAISE WARNING 'GRANT USAGE ON SCHEMA public TO ecms_site_ro needs the schema owner: ask the DBA';
		END;
		GRANT SELECT ON "cms_pages", "cms_page_versions", "cms_globals", "cms_posts", "cms_categories", "cms_redirects", "cms_media",
			"plans", "plan_prices", "site_state", "platform_settings" TO ecms_site_ro;
		GRANT SELECT ("id", "slug", "status", "access", "name_ar", "name_en") ON "tenants" TO ecms_site_ro;
		GRANT SELECT ("domain", "tenant_id", "verified_at") ON "tenant_domains" TO ecms_site_ro;
	END IF;
END $$;
