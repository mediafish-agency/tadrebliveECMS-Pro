-- «ECMS Pro» app (Phase 8, docs/PHASE8-APPS-PLAN.md §2.8, §2.9, §2.11, §2.12; contracts @ecms/shared mobile.ts, p8-0;
-- docs/CONTRACTS.md «Phase 8 — step 0»). Platform migration 0016 (the plan's provisional 0013: 0013 / 0014 are
-- invoice_close_missing / owner_password_reset, 0015 is Phase 9's learning). EXPAND-ONLY: the previous release reads no
-- new column or table, and the two widened checks only ADD a value — a rollback is the symlink switch.
--   otp_challenges.device_hash  an app request's X-ECMS-Device HMAC (the per-device code limits of §2.11), with its index;
--   otp_challenges_purpose_chk  widened with `app_find_center` (the app's «نسيت عنوان المركز؟»);
--   platform_secrets_key_chk    widened with `fcm.service_account` (FCM HTTP v1's credential: cli/push-credentials.ts);
--   app_directory               the optional phone directory of find-center (P8-A5): (phone_hash, tenant, kind), keyed
--                               HMACs only — CREATED NOW, filled only when the platform setting `apps.directory` is on.
-- The platform settings `apps` and `app_release` need no migration (a missing row reads as the default: nothing on).
-- Grants: the renderer role ecms_site_ro (when it exists) gets nothing of app_directory or otp_challenges (a guarded
--   REVOKE, even after a stray GRANT).
-- Safe to run again: IF NOT EXISTS everywhere, the checks replaced only while they lack the new value, constraints
--   checked first, the REVOKE is idempotent.
-- Locks: the column, the index and the check take ACCESS EXCLUSIVE on otp_challenges, the check on platform_secrets,
--   the new foreign key SHARE ROW EXCLUSIVE on tenants. All three are taken FIRST, together, with NOWAIT and retried
--   every 50 ms (the pattern of 0002 / 0005 / 0007 / 0008 / 0011 / 0015): live requests are never queued behind the
--   migration. After 60 s of tries it waits (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "otp_challenges" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "platform_secrets" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE;
				LOCK TABLE "otp_challenges" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "platform_secrets" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_directory" (
	"phone_hash" text NOT NULL,
	"tenant_id" integer NOT NULL,
	"kind" text NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_directory_phone_hash_tenant_id_kind_pk" PRIMARY KEY("phone_hash","tenant_id","kind"),
	CONSTRAINT "app_directory_kind_chk" CHECK ("app_directory"."kind" in ('owner','staff','guardian','student'))
);--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD COLUMN IF NOT EXISTS "device_hash" text;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_directory_tenant_id_tenants_id_fk' AND conrelid = '"app_directory"'::regclass) THEN
		ALTER TABLE "app_directory" ADD CONSTRAINT "app_directory_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_directory_tenant_idx" ON "app_directory" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_challenges_device_idx" ON "otp_challenges" USING btree ("device_hash","created_at" desc) WHERE "otp_challenges"."device_hash" is not null;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'otp_challenges_purpose_chk' AND conrelid = '"otp_challenges"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%app_find_center%'
	) THEN
		ALTER TABLE "otp_challenges" DROP CONSTRAINT IF EXISTS "otp_challenges_purpose_chk";
		ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_purpose_chk"
			CHECK ("otp_challenges"."purpose" in ('signup','find_center','portal_login','password_reset','app_find_center'));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'platform_secrets_key_chk' AND conrelid = '"platform_secrets"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%fcm.service_account%'
	) THEN
		ALTER TABLE "platform_secrets" DROP CONSTRAINT IF EXISTS "platform_secrets_key_chk";
		ALTER TABLE "platform_secrets" ADD CONSTRAINT "platform_secrets_key_chk"
			CHECK ("platform_secrets"."key" in ('odoo.secret','odoo.callback_secret','ga4.api_secret','meta.capi_token','tiktok.events_token','fcm.service_account'));
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "app_directory", "otp_challenges" FROM ecms_site_ro;
	END IF;
END $$;
