-- Reception screen «شاشة الاستقبال» and the self check-in device «جهاز الحضور الذاتي» (@ecms/shared pos.ts).
-- center_settings.self_checkin_before_min: the kiosk takes a check-in from this many minutes before a session starts
--   (default 30, checked 0–180; added NOT VALID, then validated: every existing row has the default).
-- Indexes: payments (received_by, created_at) and refunds (paid_by, created_at) for «ملخص اليوم» (a cashier's day);
--   lower(students.code) for the scan lookup and the kiosk (codes match case-insensitively).
-- Data: the system role `kiosk` «جهاز الحضور الذاتي» with only kiosk:checkin, as SEEDED_ROLES has it for new centers.
--   ON CONFLICT (key) DO NOTHING: a role a center already named `kiosk` is left exactly as it is. Only in a center
--   already seeded (its `owner` role exists): a new center runs the migrations before its seed, which then adds every
--   system role in SEEDED_ROLES order (the owner first, the kiosk last).
-- Safe to run again: IF NOT EXISTS everywhere, the constraint checked first, the role inserted only when missing.
-- Locks: as 0010_marks, the existing tables this migration changes are taken all at once, first, before anything else:
--   center_settings in ACCESS EXCLUSIVE (the column add), students, payments and refunds in SHARE (what CREATE INDEX
--   takes: writes wait, reads go on). The app locks students then writes payments / refunds (collect, refund) and reads
--   center_settings inside those transactions; taking the four one by one, statement after statement, could hold one
--   while waiting for another that a live transaction holds. Each try takes all four with NOWAIT and gives every one
--   back when any is busy (the subtransaction rolls back), so no lock cycle can form and live requests are never queued
--   behind a half-held set. After 60 s of tries it waits for them in order instead (bounded by the migrator's
--   lock_timeout): a busy center then fails cleanly and the migration can be run again. roles is only inserted into
--   (ROW EXCLUSIVE, which no app path conflicts with). Harmless on a rerun.
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "center_settings" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "students", "payments", "refunds" IN SHARE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "center_settings" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "students", "payments", "refunds" IN SHARE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "center_settings" ADD COLUMN IF NOT EXISTS "self_checkin_before_min" smallint DEFAULT 30 NOT NULL;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'center_settings_self_checkin_chk' AND conrelid = 'center_settings'::regclass) THEN
		ALTER TABLE "center_settings" ADD CONSTRAINT "center_settings_self_checkin_chk" CHECK ("center_settings"."self_checkin_before_min" >= 0 and "center_settings"."self_checkin_before_min" <= 180) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "center_settings" VALIDATE CONSTRAINT "center_settings_self_checkin_chk";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_received_by_created_idx" ON "payments" USING btree ("received_by","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refunds_paid_by_created_idx" ON "refunds" USING btree ("paid_by","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "students_code_lower_idx" ON "students" USING btree (lower("code"));--> statement-breakpoint
INSERT INTO roles (key, name_ar, name_en, permissions, is_system)
SELECT 'kiosk', 'جهاز الحضور الذاتي', 'Self check-in kiosk', ARRAY['kiosk:checkin']::text[], true
WHERE EXISTS (SELECT 1 FROM roles WHERE key = 'owner')
ON CONFLICT (key) DO NOTHING;
