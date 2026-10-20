-- «نسيت كلمة المرور؟» of a center OWNER (@ecms/shared owner-reset.ts; apps/api/src/auth/password-reset/**): the one-time
-- codes of the self-service password reset live with every other code in otp_challenges, as purpose `password_reset`
-- (this center's tenant_id, the number's phone_hash, the code's HMAC — never the code or the number). EXPAND-ONLY (the
-- previous release never writes the new value, and reads purpose as a plain text):
--   otp_challenges_purpose_chk  + password_reset.
-- Grants: none (ecms_site_ro reads no otp table).
-- Safe to run again: the check is replaced only while it lacks the new value.
-- Locks: the widened check takes ACCESS EXCLUSIVE on otp_challenges (a small table, purged after 7 days: the validation
--   is short). It is taken FIRST with NOWAIT and retried (the pattern of 0002 / 0005 / 0007 / 0008 / 0011 / 0012 / 0013;
--   a failed try releases it): live requests (sign-up and portal codes) are never queued behind the migration. After 60 s
--   of tries it waits (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "otp_challenges" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "otp_challenges" IN ACCESS EXCLUSIVE MODE;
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
		 WHERE conname = 'otp_challenges_purpose_chk' AND conrelid = '"otp_challenges"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%password_reset%'
	) THEN
		ALTER TABLE "otp_challenges" DROP CONSTRAINT IF EXISTS "otp_challenges_purpose_chk";
		ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_purpose_chk"
			CHECK ("otp_challenges"."purpose" in ('signup','find_center','portal_login','password_reset'));
	END IF;
END $$;
