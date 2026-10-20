-- «إغلاق محليًا» (the console's close-missing invoice action; @ecms/shared saas-billing.ts SAAS_INVOICE_CANCEL_REASONS,
-- SAAS_CLOSE_MISSING_REFUSALS). An admin closes, in ECMS only, a live invoice Odoo no longer has — a fresh get_invoice
-- answered exactly 404 invoice_not_found (the move was deleted by hand in Odoo) — through the same void path as a
-- confirmed cancel (apply.ts applyVoided), with its own cancel reason. EXPAND-ONLY (the previous release never writes the
-- new value, and reads cancel_reason as a plain text):
--   billing_invoices_cancel_reason_chk  + missing_in_odoo.
-- Grants: none (ecms_site_ro reads no billing table, 0005).
-- Safe to run again: the check is replaced only while it lacks the new value.
-- Locks: the widened check takes ACCESS EXCLUSIVE on billing_invoices (a small table: the validation is short). It is
--   taken FIRST with NOWAIT and retried (the pattern of 0002 / 0005 / 0007 / 0008 / 0011 / 0012; a failed try releases
--   it): live requests are never queued behind the migration. After 60 s of tries it waits (bounded by the migrator's
--   lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "billing_invoices" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "billing_invoices" IN ACCESS EXCLUSIVE MODE;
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
		 WHERE conname = 'billing_invoices_cancel_reason_chk' AND conrelid = '"billing_invoices"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%missing_in_odoo%'
	) THEN
		ALTER TABLE "billing_invoices" DROP CONSTRAINT IF EXISTS "billing_invoices_cancel_reason_chk";
		ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_cancel_reason_chk"
			CHECK ("billing_invoices"."cancel_reason" is null or "billing_invoices"."cancel_reason" in ('lock','plan_change','env_switch','admin','owner','odoo','mode_switch','missing_in_odoo'));
	END IF;
END $$;
