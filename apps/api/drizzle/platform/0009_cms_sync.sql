-- cms-sync's fingerprints (Phase 6 WP-C, docs/PHASE6-MARKETING-PLAN.md «C — content shipping»; cli/cms-sync.ts).
-- New table only (expand-only: the previous release never reads it):
--   cms_sync_state — one row per CMS item (page, global, post, category) the sync wrote, or found untouched and equal to
--     the seed: the item's natural key, the row it was taken of and the sha256 of its synced state as stored right after.
--     An item whose state still hashes to it was not changed since (the sync's «content last written by the seed or by
--     this tool» rule).
-- Grants: the renderer role ecms_site_ro (when it exists) gets nothing of it (a guarded REVOKE, even after a stray
--   GRANT).
-- Safe to run again: IF NOT EXISTS, the REVOKE is idempotent.
-- Locks: none on existing tables (no foreign key): nothing live waits for this migration.
CREATE TABLE IF NOT EXISTS "cms_sync_state" (
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"row_id" integer,
	"hash" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cms_sync_state_pk" PRIMARY KEY("kind","key"),
	CONSTRAINT "cms_sync_state_kind_chk" CHECK ("cms_sync_state"."kind" in ('page','global','post','category'))
);--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "cms_sync_state" FROM ecms_site_ro;
	END IF;
END $$;
