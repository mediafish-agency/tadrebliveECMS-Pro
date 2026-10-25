-- Sales: a center's activity (@ecms/shared sales.ts; owner decision 2026-10-24; docs/CONTRACTS.md «Sales — the
-- new-trial alert and activation tracking»). Platform migration 0019. EXPAND-ONLY: one new table that the previous release
-- never reads — a rollback is the symlink switch.
--   tenant_activity  one row per center that was read (an active one): `metrics` (counts only: students, groups,
--                    sessions taken, attendance marks, payments), the first student / group / attendance / payment ever
--                    seen and when it was read (`computed_at`). Written hourly, and right after a center is created, by
--                    platform/activity/center-activity.ts from the center's OWN database (read-only); nothing personal.
-- The platform setting `sales` (the new-trial alert) needs no migration (a missing row reads as the default: off).
-- Grants: the renderer role ecms_site_ro (when it exists) gets nothing of tenant_activity (a guarded REVOKE, even after a
--   stray GRANT).
-- Safe to run again: IF NOT EXISTS, the foreign key checked first, the REVOKE is idempotent.
-- Locks: the new foreign key takes SHARE ROW EXCLUSIVE on tenants. It is taken FIRST with NOWAIT and retried every 50 ms
--   (the pattern of 0002 / 0005 / 0007 / 0008 / 0011 / 0015 / 0016): live requests are never queued behind the migration.
--   After 60 s of tries it waits (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tenant_activity" (
	"tenant_id" integer PRIMARY KEY NOT NULL,
	"metrics" jsonb NOT NULL,
	"first_student_at" timestamp with time zone,
	"first_group_at" timestamp with time zone,
	"first_attendance_at" timestamp with time zone,
	"first_payment_at" timestamp with time zone,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_activity_metrics_chk" CHECK (jsonb_typeof("tenant_activity"."metrics") = 'object' and octet_length("tenant_activity"."metrics"::text) <= 1024)
);--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_activity_tenant_id_tenants_id_fk' AND conrelid = '"tenant_activity"'::regclass) THEN
		ALTER TABLE "tenant_activity" ADD CONSTRAINT "tenant_activity_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "tenant_activity" FROM ecms_site_ro;
	END IF;
END $$;
