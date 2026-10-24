-- «التعلّم», the second Phase 10 review (fix group F2): a video whose renditions no longer fit the center's learning
-- storage at the worker's probe fails with its OWN code `storage_full` («امتلأت مساحة التعلّم…», @ecms/shared
-- LRN_MEDIA_FAILURES) instead of `too_large` (the source's size limit), and keeps its original for the usual 7 days so a
-- retry works once the center has room. Tenant migration 0020. EXPAND-ONLY: lrn_media_failure_chk widened by one value
-- — every existing row satisfies it, the previous release never writes the new value (a row it reads with it shows the
-- failure without words: the rollback note in docs/OPS.md §16), no data is written.
-- Safe to run again: the check is replaced only while it lacks the new value.
-- Locks: the check replacement takes ACCESS EXCLUSIVE on lrn_media (a catalog change + the short validation of the
-- replaced check: the table is small) — taken FIRST with NOWAIT and retried every 50 ms (the pattern of 0010 / 0014 /
-- 0017 / 0019): live requests are never queued behind the migration. After 60 s of tries it waits for them (bounded by
-- the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "lrn_media" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "lrn_media" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'lrn_media_failure_chk' AND conrelid = '"lrn_media"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%''storage_full''%'
	) THEN
		ALTER TABLE "lrn_media" DROP CONSTRAINT IF EXISTS "lrn_media_failure_chk";
		ALTER TABLE "lrn_media" ADD CONSTRAINT "lrn_media_failure_chk"
			CHECK ("lrn_media"."failure" is null or "lrn_media"."failure" in ('not_video','no_video','unsupported','too_small','too_long','too_large','encode','resources','disk','upload','timeout','key_store','storage_full'));
	END IF;
END $$;
