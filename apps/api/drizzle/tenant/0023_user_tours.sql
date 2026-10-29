-- «الجولة الإرشادية» (docs/TOURS.md; @ecms/shared tours.ts TourState): the guided tours' per-person state. Tenant
-- migration 0023 (written as 0022; renumbered at the merge with inventory's 0022_inventory — this file, its snapshot and
-- its journal entry moved together, its `when` stays after 0022's). EXPAND-ONLY: two new jsonb columns with a constant default ('{}' = automatic tours on, nothing
-- seen) — the previous release reads neither (user_settings is read with select *, and normalizeUserSettings keeps known
-- keys only), so a rollback is the symlink switch.
--   user_settings.tours      UserSettings.tours (PATCH /api/settings/me)
--   portal_identities.tours  the portal's tours (PATCH /api/portal/me/tours)
-- The owner's rule for existing accounts: an account created MORE THAN 30 DAYS before this migration gets
-- `{"auto": false, "invite": "pending"}` — a one-time «جديد: الجولة الإرشادية» invitation and the «؟» button, no
-- screen tour starting by itself; newer accounts (every center that came from the ads) behave like new users. A user
-- without a user_settings row gets one (every other column at its default, which is what a missing row means).
-- The marking runs in the same block as the column it fills, only when that column is added: running the file again
-- (IF NOT EXISTS) changes nothing, and accounts created after the migration are never marked.
-- Locks: each ALTER takes ACCESS EXCLUSIVE on its table for a catalog-only change (a constant default needs no rewrite)
-- — taken FIRST with NOWAIT and retried every 50 ms (the pattern of 0010 / 0014 / 0017 / 0019 / 0020 / 0021): live
-- requests (sign-in reads user_settings, every portal request reads portal_identities) are never queued behind it.
-- After 60 s of tries it waits for them (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "user_settings" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "user_settings" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'user_settings' AND column_name = 'tours') THEN
		ALTER TABLE "user_settings" ADD COLUMN "tours" jsonb DEFAULT '{}'::jsonb NOT NULL;
		INSERT INTO "user_settings" ("user_id", "tours")
			SELECT u."id", '{"auto": false, "invite": "pending"}'::jsonb FROM "users" u
			WHERE u."created_at" < now() - interval '30 days'
			ON CONFLICT ("user_id") DO UPDATE SET "tours" = EXCLUDED."tours";
	END IF;
END $$;--> statement-breakpoint
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "portal_identities" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "portal_identities" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'portal_identities' AND column_name = 'tours') THEN
		ALTER TABLE "portal_identities" ADD COLUMN "tours" jsonb DEFAULT '{}'::jsonb NOT NULL;
		UPDATE "portal_identities" SET "tours" = '{"auto": false, "invite": "pending"}'::jsonb
			WHERE "created_at" < now() - interval '30 days';
	END IF;
END $$;
