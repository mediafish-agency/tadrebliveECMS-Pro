-- «الصورة الشخصية» (docs/CONTRACTS.md «الصورة الشخصية»; @ecms/shared people.ts): every center user edits their own name
-- and photo, shown as their avatar across the center app — and, for a user linked to a teacher, in the student / guardian
-- portal once the teacher consented. Tenant migration 0021. EXPAND-ONLY: three new nullable columns on users and two
-- checks every existing row satisfies (all three are null) — the previous release reads none of them, so a rollback is
-- the symlink switch (photos simply stop showing); no data is written.
--   users.avatar_path: the 256 px WebP's public path `/files/t<id>/u/<aa>/<hex64>-256.webp` (its 64 px twin `-64.webp`
--     beside it; a random 256-bit name per upload, modules/users/avatar-storage.ts) — users_avatar_path_chk keeps
--     anything else out (no other directory, type, size or `..`);
--   users.avatar_portal_consent_at / _by: the portal consent's stamp (the user, or an admin «بموافقة المدرس»);
--     users_avatar_consent_chk: no consent without a photo.
-- Safe to run again: IF NOT EXISTS for the columns, each check added only while pg_constraint lacks it.
-- Locks: the column additions and the checks take ACCESS EXCLUSIVE on users (catalog changes + the short validation of
-- the checks: the table is small) — taken FIRST with NOWAIT and retried every 50 ms (the pattern of 0010 / 0014 / 0017 /
-- 0019 / 0020): live requests (every signed-in request reads users) are never queued behind the migration. After 60 s
-- of tries it waits for them (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_path" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_portal_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_portal_consent_by" integer;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_avatar_path_chk' AND conrelid = '"users"'::regclass) THEN
		ALTER TABLE "users" ADD CONSTRAINT "users_avatar_path_chk"
			CHECK ("users"."avatar_path" is null or "users"."avatar_path" ~ '^/files/t[1-9][0-9]{0,9}/u/[0-9a-f]{2}/[0-9a-f]{64}-256\.webp$');
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_avatar_consent_chk' AND conrelid = '"users"'::regclass) THEN
		ALTER TABLE "users" ADD CONSTRAINT "users_avatar_consent_chk"
			CHECK ("users"."avatar_portal_consent_at" is null or "users"."avatar_path" is not null);
	END IF;
END $$;
