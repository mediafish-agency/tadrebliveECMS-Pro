-- The signup's language becomes the new owner's language (docs/SAAS-DESIGN.md §5.4; AI_PROGRESS.md §6n): an owner who
-- signed up in English used to land in an Arabic center, because nothing kept the wizard's `lang`.
-- signups.lang (ar | en, NULL = unknown): written at «بياناتك» (the start request's `lang`) and again at «بيانات مركزك»
--   (the complete request's), then handed to TenantsService.create() — instant completion and assisted approval alike
--   — which seeds the owner's user_settings.lang with it. NULL on the rows written before this migration (or by the
--   previous release after a rollback): the owner then gets the default `ar`, exactly as before. Expand-only: a
--   nullable column (metadata only, no rewrite) and a CHECK added NOT VALID, then validated.
-- Data: an assisted request already waiting for approval keeps the visitor's language — its `assisted_signup` lead was
--   written with the request's language (the wizard sends it as Accept-Language), so that is copied onto the signup.
--   Only rows still NULL change.
-- Safe to run again: IF NOT EXISTS, the constraint checked first, the copy only onto NULL rows.
-- Locks: signups (the one existing table altered) is taken first, ACCESS EXCLUSIVE with NOWAIT and retried (the
--   pattern of 0002 and tenant migrations 0010 / 0011), so live signup requests are never queued behind a waiting
--   ALTER. After 60 s of tries it waits for it (bounded by the migrator's lock_timeout). leads is only read.
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "signups" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "signups" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN IF NOT EXISTS "lang" text;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'signups_lang_chk' AND conrelid = '"signups"'::regclass) THEN
		ALTER TABLE "signups" ADD CONSTRAINT "signups_lang_chk" CHECK ("signups"."lang" is null or "signups"."lang" in ('ar','en')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "signups" VALIDATE CONSTRAINT "signups_lang_chk";--> statement-breakpoint
UPDATE "signups" AS s
   SET "lang" = l."lang"
  FROM "leads" AS l
 WHERE l."id" = s."lead_id"
   AND l."signup_id" = s."id"
   AND l."kind" = 'assisted_signup'
   AND l."lang" IN ('ar', 'en')
   AND s."lang" IS NULL;
