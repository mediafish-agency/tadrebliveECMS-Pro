-- «التعلّم» Phase 9b, protected video (P2): the transcoding workers and the job's live state (contracts @ecms/shared
-- learning/{worker-protocol,dto}.ts, p9b-0; docs/CONTRACTS.md «Phase 9b — step 0»). Platform migration 0017 (0016 is
-- Phase 8's mobile_apps, on its own branch p8-0: never reused). EXPAND-ONLY: one new table and new constant-default /
-- nullable columns of learning_jobs (P2's data: no P1 code reads or writes either), so the previous release is
-- unaffected and a rollback is the symlink switch:
--   learning_workers   each worker as the API last heard it (X-ECMS-Worker on GET config / claim / heartbeat): the
--                      console's «معالجة الفيديو» shows it while idle and after an API restart; no tenant data;
--   learning_jobs      + rendition, paused, pause_reason (≤ 60), heartbeat_at, active_sec (the ACTIVE encode seconds,
--                      pauses excluded: the throughput, the ETA and the 24-hour fairness of the claim read them).
-- Grants: the renderer role ecms_site_ro (when it exists) gets nothing of the new table (a guarded REVOKE).
-- Safe to run again: IF NOT EXISTS everywhere, constraints checked first, the REVOKE is idempotent.
-- Locks: learning_jobs takes ACCESS EXCLUSIVE (column additions; an empty or tiny table until P2 runs). It is taken
--   FIRST with NOWAIT and retried every 50 ms (the pattern of 0002 … 0015): live requests are never queued behind the
--   migration. After 60 s of tries it waits (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "learning_jobs" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "learning_jobs" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learning_workers" (
	"worker_id" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" text DEFAULT 'idle' NOT NULL,
	"pause_reason" text,
	"capacity" jsonb,
	CONSTRAINT "learning_workers_state_chk" CHECK ("learning_workers"."state" in ('idle','working','paused')),
	CONSTRAINT "learning_workers_id_chk" CHECK ("learning_workers"."worker_id" ~ '^[a-z0-9][a-z0-9-]{0,31}$' and char_length("learning_workers"."version") <= 20 and char_length(coalesce("learning_workers"."pause_reason", '')) <= 60),
	CONSTRAINT "learning_workers_capacity_chk" CHECK ("learning_workers"."capacity" is null or octet_length("learning_workers"."capacity"::text) <= 1024)
);--> statement-breakpoint
ALTER TABLE "learning_jobs" ADD COLUMN IF NOT EXISTS "rendition" text;--> statement-breakpoint
ALTER TABLE "learning_jobs" ADD COLUMN IF NOT EXISTS "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_jobs" ADD COLUMN IF NOT EXISTS "pause_reason" text;--> statement-breakpoint
ALTER TABLE "learning_jobs" ADD COLUMN IF NOT EXISTS "heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "learning_jobs" ADD COLUMN IF NOT EXISTS "active_sec" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'learning_jobs_pause_chk' AND conrelid = '"learning_jobs"'::regclass) THEN
		ALTER TABLE "learning_jobs" ADD CONSTRAINT "learning_jobs_pause_chk" CHECK (char_length(coalesce("learning_jobs"."pause_reason", '')) <= 60 and "learning_jobs"."active_sec" >= 0);
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "learning_workers" FROM ecms_site_ro;
	END IF;
END $$;
