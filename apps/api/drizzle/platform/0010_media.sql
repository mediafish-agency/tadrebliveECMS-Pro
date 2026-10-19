-- The media platform (Phase 7 P7-C, docs/PHASE7-PLAN.md §C.1): self-hosted MP4 videos in the platform media library and
-- cms-sync's media step. EXPAND-ONLY:
--   cms_media.kind            text NOT NULL DEFAULT 'image' — 'image' | 'video' (every existing row is an image: the
--                             constant default fills them without a table rewrite);
--   cms_media.duration_ms     integer — a video's length (null for an image);
--   cms_media.poster_media_id integer → cms_media(id) ON DELETE SET NULL — a video's poster (an image item; counted as a
--                             use of that image, so it cannot be deleted while the video lives);
--   cms_media_mime_chk        + 'video/mp4';  cms_media_source_chk + 'cms_sync' (written by cli/cms-sync's media step);
--   cms_media_kind_chk        kind in ('image','video');
--   cms_media_kind_mime_chk   (kind = 'image') = (mime like 'image/%');
--   cms_media_video_chk       a video, and only a video, has a positive duration; only a video has a poster, never itself;
--   cms_sync_state_kind_chk   + 'media' (the fingerprint of an item the media step wrote: its alt text).
-- Every new or widened check is added NOT VALID, then validated (the existing rows all pass: images, no duration, no
-- poster). The previous release keeps working: it writes images only (kind defaults to 'image'), its old sources and
-- mimes are still allowed, and it never reads the new columns (ecms-site's old mediaView drops a video row).
-- Safe to run again: IF NOT EXISTS everywhere, every constraint checked first (a widened check is re-made only while it
-- does not yet allow the new value), VALIDATE is idempotent.
-- Locks: cms_media (columns, its own foreign key, checks) and cms_sync_state (its check) are taken FIRST, together,
--   ACCESS EXCLUSIVE with NOWAIT and retried (the pattern of 0002 / 0004 / 0008; a failed try releases both): a console
--   upload or an ecms-site snapshot read is never queued behind a waiting ALTER. After 60 s of tries it waits for them
--   (bounded by the migrator's lock_timeout). Both tables are small (hundreds of rows): the validations are instant.
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "cms_media" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "cms_sync_state" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "cms_media" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "cms_sync_state" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'image' NOT NULL;--> statement-breakpoint
ALTER TABLE "cms_media" ADD COLUMN IF NOT EXISTS "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "cms_media" ADD COLUMN IF NOT EXISTS "poster_media_id" integer;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_poster_media_id_cms_media_id_fk' AND conrelid = '"cms_media"'::regclass) THEN
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_poster_media_id_cms_media_id_fk" FOREIGN KEY ("poster_media_id") REFERENCES "public"."cms_media"("id") ON DELETE set null ON UPDATE no action NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_poster_media_id_cms_media_id_fk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_mime_chk' AND conrelid = '"cms_media"'::regclass AND pg_get_constraintdef(oid) LIKE '%video/mp4%') THEN
		ALTER TABLE "cms_media" DROP CONSTRAINT IF EXISTS "cms_media_mime_chk";
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_mime_chk" CHECK ("cms_media"."mime" in ('image/png','image/jpeg','image/webp','video/mp4')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_mime_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_source_chk' AND conrelid = '"cms_media"'::regclass AND pg_get_constraintdef(oid) LIKE '%cms_sync%') THEN
		ALTER TABLE "cms_media" DROP CONSTRAINT IF EXISTS "cms_media_source_chk";
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_source_chk" CHECK ("cms_media"."source" in ('upload','youtube_poster','cms_sync')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_source_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_kind_chk' AND conrelid = '"cms_media"'::regclass) THEN
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_kind_chk" CHECK ("cms_media"."kind" in ('image','video')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_kind_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_kind_mime_chk' AND conrelid = '"cms_media"'::regclass) THEN
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_kind_mime_chk" CHECK (("cms_media"."kind" = 'image') = ("cms_media"."mime" like 'image/%')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_kind_mime_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_media_video_chk' AND conrelid = '"cms_media"'::regclass) THEN
		ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_video_chk" CHECK (("cms_media"."kind" = 'video') = ("cms_media"."duration_ms" is not null) and ("cms_media"."duration_ms" is null or "cms_media"."duration_ms" > 0) and ("cms_media"."poster_media_id" is null or ("cms_media"."kind" = 'video' and "cms_media"."poster_media_id" <> "cms_media"."id"))) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_media" VALIDATE CONSTRAINT "cms_media_video_chk";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cms_sync_state_kind_chk' AND conrelid = '"cms_sync_state"'::regclass AND pg_get_constraintdef(oid) LIKE '%media%') THEN
		ALTER TABLE "cms_sync_state" DROP CONSTRAINT IF EXISTS "cms_sync_state_kind_chk";
		ALTER TABLE "cms_sync_state" ADD CONSTRAINT "cms_sync_state_kind_chk" CHECK ("cms_sync_state"."kind" in ('page','global','post','category','media')) NOT VALID;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "cms_sync_state" VALIDATE CONSTRAINT "cms_sync_state_kind_chk";
