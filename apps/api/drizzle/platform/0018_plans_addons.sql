-- Phase 10 «باقتان ومساحة إضافية» (docs/PHASE10-PLANS-PLAN.md; step 0 `p10-0`; @ecms/shared saas-plans.ts; the wire
-- contract docs/ODOO-ECMS-API.md v1.4). Two plans — «الباقة الأساسية» (code `standard`, no «التعلّم») and «باقة التعلّم»
-- (code `learning`, «التعلّم» + protected video + 5 GB) — and the add-on «مساحة تعلّم إضافية 5 جيجابايت». Platform
-- migration 0018 (0017 is Phase 9b's learning_workers). EXPAND-ONLY: the previous release runs on this schema (it reads
-- none of the new tables or columns; the widened checks and the narrowed index only allow more):
--   plans.entitlements            what a plan includes ({learning, video}; a missing key = false);
--   addons, addon_prices          the add-on catalog and its prices per unit (each price with its OWN mediafish product
--                                 code: no fallback to ECMS-STD-*);
--   subscription_addons           a subscription's packs: in force / for the next renewal / paid ahead;
--   billing_lines                 the 1–10 lines of a Phase 10 order (cart mode) or invoice-mode invoice; documents of
--                                 earlier releases have none (read as one plan line — NOT backfilled: a rollback's
--                                 rows would lack them anyway);
--   subscriptions.learning_grace_until, pending_plan_id, pending_from   the grace of the paying Basic centers; a paid
--                                 period of another plan that starts later (applied that day by the lifecycle tick);
--   billing_orders_kind_chk, billing_invoices_kind_chk   + change (an upgrade / packs bought mid-period, prorated);
--   billing_orders_cancel_reason_chk                     + repriced (an unpaid change order whose day is over);
--   billing_orders_live_period_uq                        redefined (same name) to leave `change` orders out: several
--                                 may start on one day. Every row the previous release writes is a non-change kind, so
--                                 the index guards for it exactly what it guarded; the issuer catches 23505 by its
--                                 code, never by the index name.
-- Data (each step guarded: a rerun changes nothing, and an admin's edit is never overwritten):
--   1. plans.entitlements: standard {learning: false, video: false}, founding (and a `learning` plan an admin may have
--      created before) {learning: true, video: true} — only while the column still holds its default `{}`;
--   2. the standard plan is renamed «الباقة الأساسية» / "Basic plan" (and loses the highlight) only while its name is
--      still 0002's «الباقة الاحترافية» / "Professional plan"; its tagline only while it is 0002's or the CMS seed's
--      (cms/seed/plans.ts PLAN_TAGLINE_0002 / PLAN_TAGLINE_P6); its features are kept (they are the Basic plan's);
--   3. the plan `learning` (inserted once: ON CONFLICT DO NOTHING; its texts = cms/seed/plans.ts LEARNING_PLAN_*, the
--      features with the approved protected-video line: protected video is offered since 2026-10-23) with the standard
--      plan's trial days, after it in
--      the order, highlighted, public, limits {learningStorageBytes: 5 GiB}; its prices 1,640 / 16,400 EGP with the
--      product codes ECMS-LRN-M / ECMS-LRN-Y — only while it has no price row;
--   4. the add-on `learning_storage_5gb` (+5 GiB of learningStorageBytes per pack, requires `learning`, at most 20) and
--      its prices 150 / 1,500 EGP with ECMS-STG5-M / ECMS-STG5-Y — once;
--   (the platform site epoch is NOT bumped here: the release's `cms-sync --apply` of the pricing / landing / features
--   pages bumps it and purges the renderer — docs/PHASE10-PLANS-PLAN.md «Rollout»);
--   5. trials → the Learning plan (decision 5): every invoiced subscription on `standard` that never had a paid period
--      (current_period_end null) and has no live or paid invoice / order (those keep the plan they are paying for),
--      with a subscription_events `note` (reason plan_migrated);
--   6. the grace (decision 6): every invoiced subscription on `standard` with a paid period ending today or later, of a
--      center the platform setting `learning` lists today (allCenters, or its id in tenantIds), keeps «التعلّم» through
--      its current_period_end (learning_grace_until; a `note` with reason learning_grace). Founding centers need none
--      (their plan includes it).
-- Grants: the renderer role ecms_site_ro (when it exists) may SELECT addons and addon_prices (the pricing page's pack
--   line), nothing of subscription_addons or billing_lines (a guarded block; scripts/dev/site-ro-grants.sql mirrors it).
-- Safe to run again: IF NOT EXISTS everywhere, constraints checked first (a widened check is replaced only while it lacks
--   its new value, the index only while its definition lacks `change`), every data step guarded as above.
-- Locks: the new columns, the widened checks and the index take ACCESS EXCLUSIVE on plans, subscriptions,
--   billing_invoices and billing_orders; the new foreign keys take SHARE ROW EXCLUSIVE on tenants and plan_prices. All
--   six are taken FIRST, together, with NOWAIT and retried every 50 ms (the pattern of 0002 … 0017; a failed try releases
--   them): live requests are never queued behind a half-held set. After 60 s of tries it waits (bounded by the
--   migrator's lock_timeout). The tables are small: the check validations and the index build are short.
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "plans", "subscriptions", "billing_invoices", "billing_orders" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "tenants", "plan_prices" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "plans", "subscriptions", "billing_invoices", "billing_orders" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "tenants", "plan_prices" IN SHARE ROW EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "addons" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "addons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"limit_key" text NOT NULL,
	"unit_value" bigint NOT NULL,
	"requires_entitlement" text,
	"max_quantity" smallint DEFAULT 20 NOT NULL,
	"is_public" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "addons_code_unique" UNIQUE("code"),
	CONSTRAINT "addons_code_chk" CHECK ("addons"."code" ~ '^[a-z][a-z0-9_]{1,30}$'),
	CONSTRAINT "addons_limit_key_chk" CHECK ("addons"."limit_key" in ('siteMediaBytes','siteMediaCount','learningStorageBytes','learningBandwidthBytes','learningMaxSourceBytes','learningMaxVideoMinutes','learningTranscodeMinutes')),
	CONSTRAINT "addons_unit_chk" CHECK ("addons"."unit_value" > 0),
	CONSTRAINT "addons_requires_chk" CHECK ("addons"."requires_entitlement" is null or "addons"."requires_entitlement" in ('learning','video')),
	CONSTRAINT "addons_max_quantity_chk" CHECK ("addons"."max_quantity" between 1 and 100)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "addon_prices" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "addon_prices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"addon_id" integer NOT NULL,
	"period" text NOT NULL,
	"amount_gross" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'EGP' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"valid_from" date DEFAULT current_date NOT NULL,
	"odoo_product_code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "addon_prices_period_chk" CHECK ("addon_prices"."period" in ('month','year')),
	CONSTRAINT "addon_prices_amount_chk" CHECK ("addon_prices"."amount_gross" > 0),
	CONSTRAINT "addon_prices_currency_chk" CHECK ("addon_prices"."currency" = 'EGP'),
	CONSTRAINT "addon_prices_product_code_chk" CHECK ("addon_prices"."odoo_product_code" ~ '^[A-Z0-9-]{1,32}$')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscription_addons" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "subscription_addons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"subscription_id" integer NOT NULL,
	"tenant_id" integer NOT NULL,
	"addon_id" integer NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"next_quantity" integer,
	"pending_quantity" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_addons_quantity_chk" CHECK ("subscription_addons"."quantity" between 0 and 100 and ("subscription_addons"."next_quantity" is null or "subscription_addons"."next_quantity" between 0 and 100) and ("subscription_addons"."pending_quantity" is null or "subscription_addons"."pending_quantity" between 0 and 100))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "billing_lines" (
	"id" bigint PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "billing_lines_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"order_id" integer,
	"invoice_id" integer,
	"line_no" smallint NOT NULL,
	"kind" text NOT NULL,
	"plan_id" integer,
	"price_id" integer,
	"addon_id" integer,
	"addon_price_id" integer,
	"product_code" text NOT NULL,
	"period" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_gross" numeric(12, 2) NOT NULL,
	"amount_gross" numeric(12, 2) NOT NULL,
	"list_gross" numeric(12, 2) NOT NULL,
	"prorated" boolean DEFAULT false NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"days" integer,
	"period_days" integer,
	"description" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_lines_owner_chk" CHECK (num_nonnulls("billing_lines"."order_id", "billing_lines"."invoice_id") = 1),
	CONSTRAINT "billing_lines_line_no_chk" CHECK ("billing_lines"."line_no" between 1 and 10),
	CONSTRAINT "billing_lines_kind_chk" CHECK (("billing_lines"."kind" = 'plan' and "billing_lines"."plan_id" is not null and "billing_lines"."price_id" is not null and "billing_lines"."addon_id" is null and "billing_lines"."addon_price_id" is null) or ("billing_lines"."kind" = 'addon' and "billing_lines"."addon_id" is not null and "billing_lines"."addon_price_id" is not null and "billing_lines"."plan_id" is null and "billing_lines"."price_id" is null)),
	CONSTRAINT "billing_lines_product_code_chk" CHECK ("billing_lines"."product_code" ~ '^[A-Z0-9-]{1,32}$'),
	CONSTRAINT "billing_lines_period_chk" CHECK ("billing_lines"."period" in ('month','year')),
	CONSTRAINT "billing_lines_quantity_chk" CHECK ("billing_lines"."quantity" between 1 and 100),
	CONSTRAINT "billing_lines_amount_chk" CHECK ("billing_lines"."unit_gross" > 0 and "billing_lines"."list_gross" > 0 and "billing_lines"."amount_gross" = round("billing_lines"."unit_gross" * "billing_lines"."quantity", 2)),
	CONSTRAINT "billing_lines_dates_chk" CHECK ("billing_lines"."period_end" >= "billing_lines"."period_start" and (not "billing_lines"."prorated" or ("billing_lines"."days" between 1 and "billing_lines"."period_days"))),
	CONSTRAINT "billing_lines_description_chk" CHECK (char_length(coalesce("billing_lines"."description"->>'ar', '')) between 1 and 512 and char_length(coalesce("billing_lines"."description"->>'en', '')) <= 512)
);--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "entitlements" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "learning_grace_until" date;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "pending_plan_id" integer;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "pending_from" date;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_prices_addon_id_addons_id_fk' AND conrelid = '"addon_prices"'::regclass) THEN
		ALTER TABLE "addon_prices" ADD CONSTRAINT "addon_prices_addon_id_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."addons"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_order_id_billing_orders_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_order_id_billing_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."billing_orders"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_invoice_id_billing_invoices_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_plan_id_plans_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_price_id_plan_prices_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_price_id_plan_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."plan_prices"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_addon_id_addons_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_addon_id_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."addons"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_lines_addon_price_id_addon_prices_id_fk' AND conrelid = '"billing_lines"'::regclass) THEN
		ALTER TABLE "billing_lines" ADD CONSTRAINT "billing_lines_addon_price_id_addon_prices_id_fk" FOREIGN KEY ("addon_price_id") REFERENCES "public"."addon_prices"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_addons_subscription_id_subscriptions_id_fk' AND conrelid = '"subscription_addons"'::regclass) THEN
		ALTER TABLE "subscription_addons" ADD CONSTRAINT "subscription_addons_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_addons_tenant_id_tenants_id_fk' AND conrelid = '"subscription_addons"'::regclass) THEN
		ALTER TABLE "subscription_addons" ADD CONSTRAINT "subscription_addons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_addons_addon_id_addons_id_fk' AND conrelid = '"subscription_addons"'::regclass) THEN
		ALTER TABLE "subscription_addons" ADD CONSTRAINT "subscription_addons_addon_id_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."addons"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_pending_plan_id_plans_id_fk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_pending_plan_id_plans_id_fk" FOREIGN KEY ("pending_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_entitlements_chk' AND conrelid = '"plans"'::regclass) THEN
		ALTER TABLE "plans" ADD CONSTRAINT "plans_entitlements_chk" CHECK (jsonb_typeof("plans"."entitlements") = 'object' and octet_length("plans"."entitlements"::text) <= 1024);
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_pending_chk' AND conrelid = '"subscriptions"'::regclass) THEN
		ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_pending_chk" CHECK (("subscriptions"."pending_plan_id" is null) = ("subscriptions"."pending_from" is null));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'billing_invoices_kind_chk' AND conrelid = '"billing_invoices"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%change%'
	) THEN
		ALTER TABLE "billing_invoices" DROP CONSTRAINT IF EXISTS "billing_invoices_kind_chk";
		ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_kind_chk"
			CHECK ("billing_invoices"."kind" in ('initial','renewal','reactivation','manual','change'));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'billing_orders_kind_chk' AND conrelid = '"billing_orders"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%change%'
	) THEN
		ALTER TABLE "billing_orders" DROP CONSTRAINT IF EXISTS "billing_orders_kind_chk";
		ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_kind_chk"
			CHECK ("billing_orders"."kind" in ('initial','renewal','reactivation','manual','change'));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'billing_orders_cancel_reason_chk' AND conrelid = '"billing_orders"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%repriced%'
	) THEN
		ALTER TABLE "billing_orders" DROP CONSTRAINT IF EXISTS "billing_orders_cancel_reason_chk";
		ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_cancel_reason_chk"
			CHECK ("billing_orders"."cancel_reason" is null or "billing_orders"."cancel_reason" in ('lock','plan_change','env_switch','admin','owner','odoo','mode_switch','expired','repriced'));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'billing_orders_live_period_uq' AND indexdef LIKE '%change%') THEN
		DROP INDEX IF EXISTS "billing_orders_live_period_uq";
		CREATE UNIQUE INDEX "billing_orders_live_period_uq" ON "billing_orders" USING btree ("environment","subscription_id","period_start")
			WHERE "billing_orders"."state" not in ('cancelled','expired','failed') and "billing_orders"."kind" <> 'change';
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "addon_prices_active_uq" ON "addon_prices" USING btree ("addon_id","period") WHERE "addon_prices"."active";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "billing_lines_order_uq" ON "billing_lines" USING btree ("order_id","line_no") WHERE "billing_lines"."order_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "billing_lines_invoice_uq" ON "billing_lines" USING btree ("invoice_id","line_no") WHERE "billing_lines"."invoice_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_addons_uq" ON "subscription_addons" USING btree ("subscription_id","addon_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_addons_tenant_idx" ON "subscription_addons" USING btree ("tenant_id");--> statement-breakpoint
-- data 1–4: the plans, the Learning plan and its prices, the storage pack and its prices (texts =
-- apps/api/src/cms/seed/plans.ts, pinned by test/platform/migration-0018.int.spec.ts)
DO $$
DECLARE
	learning_id integer;
	pack_id integer;
BEGIN
	UPDATE "plans" SET "entitlements" = '{"learning": false, "video": false}'::jsonb, "updated_at" = now()
	 WHERE "code" = 'standard' AND "entitlements" = '{}'::jsonb;
	UPDATE "plans" SET "entitlements" = '{"learning": true, "video": true}'::jsonb, "updated_at" = now()
	 WHERE "code" IN ('founding', 'learning') AND "entitlements" = '{}'::jsonb;
	UPDATE "plans" SET "name" = '{"ar": "الباقة الأساسية", "en": "Basic plan"}'::jsonb, "highlight" = false, "updated_at" = now()
	 WHERE "code" = 'standard' AND "name" = '{"ar": "الباقة الاحترافية", "en": "Professional plan"}'::jsonb;
	UPDATE "plans" SET "tagline" = '{"ar": "كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل", "en": "Everything your center needs to run students, attendance, payments and messages"}'::jsonb, "updated_at" = now()
	 WHERE "code" = 'standard' AND "tagline" IN (
		'{"ar": "كل ما يحتاجه مركزك في نظام واحد", "en": "Everything your center needs in one system"}'::jsonb,
		'{"ar": "كل مزايا ECMS Pro لمركزك", "en": "Every ECMS Pro feature for your center"}'::jsonb);

	INSERT INTO "plans" ("code", "name", "tagline", "features", "billable", "is_public", "trial_days", "highlight", "limits", "sort", "active", "entitlements")
	SELECT 'learning',
		'{"ar": "باقة التعلّم", "en": "Learning plan"}'::jsonb,
		'{"ar": "كل ما في الباقة الأساسية، ومعها التعلّم الإلكتروني لطلاب مركزك", "en": "Everything in the Basic plan, plus online learning for your students"}'::jsonb,
		'[{"icon": "layers", "text": {"ar": "كل ما في الباقة الأساسية", "en": "Everything in the Basic plan"}}, {"icon": "book-open", "text": {"ar": "مقررات ودروس واختبارات إلكترونية في بوابة المركز", "en": "Online courses, lessons and quizzes in the center’s portal"}}, {"icon": "calculator", "text": {"ar": "دروس نصية بمعادلات رياضية ورموز كيميائية", "en": "Text lessons with math equations and chemistry notation"}}, {"icon": "video", "text": {"ar": "ملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى", "en": "PDF files, and video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms"}}, {"icon": "shield-check", "text": {"ar": "فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو", "en": "Encrypted videos that do not play outside the student’s account; a moving watermark that reveals who leaked the video"}}, {"icon": "check-check", "text": {"ar": "اختبارات بتصحيح تلقائي", "en": "Auto-graded quizzes"}}, {"icon": "key-round", "text": {"ar": "يدخل الطالب برقم محموله أو بكوده ورقمه السري", "en": "Students sign in with their own mobile number or their code and PIN"}}, {"icon": "database", "text": {"ar": "5 جيجابايت لملفات التعلّم، ويمكن زيادتها بمساحة إضافية", "en": "5 GB for learning files, with extra storage when you need it"}}]'::jsonb,
		true, true, coalesce((SELECT "trial_days" FROM "plans" WHERE "code" = 'standard'), 14), true,
		'{"learningStorageBytes": 5368709120}'::jsonb, coalesce((SELECT "sort" FROM "plans" WHERE "code" = 'standard'), 10) + 10, true,
		'{"learning": true, "video": true}'::jsonb
	ON CONFLICT ("code") DO NOTHING;
	SELECT "id" INTO learning_id FROM "plans" WHERE "code" = 'learning';
	IF learning_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "plan_prices" WHERE "plan_id" = learning_id) THEN
		INSERT INTO "plan_prices" ("plan_id", "period", "amount_gross", "currency", "active", "odoo_product_code")
		VALUES (learning_id, 'month', 1640.00, 'EGP', true, 'ECMS-LRN-M'), (learning_id, 'year', 16400.00, 'EGP', true, 'ECMS-LRN-Y');
	END IF;

	INSERT INTO "addons" ("code", "name", "description", "limit_key", "unit_value", "requires_entitlement", "max_quantity", "is_public", "sort", "active")
	VALUES ('learning_storage_5gb',
		'{"ar": "مساحة تعلّم إضافية 5 جيجابايت", "en": "Extra learning storage 5 GB"}'::jsonb,
		'{"ar": "تضيف 5 جيجابايت إلى مساحة ملفات التعلّم في باقة التعلّم، وتتجدد مع اشتراك المركز.", "en": "Adds 5 GB to the learning files storage of the Learning plan, renewed with the center’s subscription."}'::jsonb,
		'learningStorageBytes', 5368709120, 'learning', 20, true, 10, true)
	ON CONFLICT ("code") DO NOTHING;
	SELECT "id" INTO pack_id FROM "addons" WHERE "code" = 'learning_storage_5gb';
	IF pack_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "addon_prices" WHERE "addon_id" = pack_id) THEN
		INSERT INTO "addon_prices" ("addon_id", "period", "amount_gross", "currency", "active", "odoo_product_code")
		VALUES (pack_id, 'month', 150.00, 'EGP', true, 'ECMS-STG5-M'), (pack_id, 'year', 1500.00, 'EGP', true, 'ECMS-STG5-Y');
	END IF;
END $$;--> statement-breakpoint
-- data 5: trials → the Learning plan (decision 5)
WITH "moved" AS (
	UPDATE "subscriptions" AS s SET "plan_id" = l."id", "version" = s."version" + 1, "updated_at" = now()
	  FROM "plans" AS l, "plans" AS b
	 WHERE l."code" = 'learning' AND b."code" = 'standard' AND s."plan_id" = b."id" AND s."billing_mode" = 'invoice'
	   AND s."current_period_end" IS NULL
	   AND NOT EXISTS (SELECT 1 FROM "billing_invoices" i WHERE i."subscription_id" = s."id" AND i."state" IN ('pending', 'open', 'paid'))
	   AND NOT EXISTS (SELECT 1 FROM "billing_orders" o WHERE o."subscription_id" = s."id" AND o."state" IN ('draft', 'awaiting_payment', 'pending', 'paid'))
	RETURNING s."id", s."tenant_id", s."state"
)
INSERT INTO "subscription_events" ("subscription_id", "tenant_id", "kind", "from_state", "to_state", "actor", "reason", "details")
SELECT "id", "tenant_id", 'note', "state", "state", 'system', 'plan_migrated', jsonb_build_object('from', 'standard', 'to', 'learning', 'migration', '0018')
  FROM "moved";--> statement-breakpoint
-- data 6: the grace of the paying Basic centers that have «التعلّم» today (decision 6)
WITH "setting" AS (
	SELECT "value" FROM "platform_settings" WHERE "key" = 'learning'
), "graced" AS (
	UPDATE "subscriptions" AS s SET "learning_grace_until" = s."current_period_end", "version" = s."version" + 1, "updated_at" = now()
	  FROM "plans" AS b
	 WHERE b."code" = 'standard' AND s."plan_id" = b."id" AND s."billing_mode" = 'invoice'
	   AND s."current_period_end" IS NOT NULL AND s."learning_grace_until" IS NULL
	   AND s."current_period_end" >= (now() AT TIME ZONE 'Africa/Cairo')::date
	   AND EXISTS (
		SELECT 1 FROM "setting" st
		 WHERE jsonb_typeof(st."value") = 'object'
		   AND (st."value"->'allCenters' = 'true'::jsonb
		        OR (jsonb_typeof(st."value"->'tenantIds') = 'array' AND st."value"->'tenantIds' @> jsonb_build_array(s."tenant_id"))))
	RETURNING s."id", s."tenant_id", s."state", s."learning_grace_until"
)
INSERT INTO "subscription_events" ("subscription_id", "tenant_id", "kind", "from_state", "to_state", "actor", "reason", "details")
SELECT "id", "tenant_id", 'note', "state", "state", 'system', 'learning_grace', jsonb_build_object('until', "learning_grace_until", 'migration', '0018')
  FROM "graced";--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "subscription_addons", "billing_lines" FROM ecms_site_ro;
		GRANT SELECT ON "addons", "addon_prices" TO ecms_site_ro;
	END IF;
END $$;
