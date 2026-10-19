-- Phase 7 tracking (docs/PHASE7-PLAN.md §B and §C.1 «0011_tracking»; WP P7-B). 0010 is the media WP's (0010_media);
-- the two ship together in R3 and are independent (no shared table). EXPAND-ONLY (the previous release reads none of it):
--   leads.event_id   — the lead's generate_lead id (`ld.<base64url 22>`, answered to site.js so the browser's Lead /
--                      SubmitForm carries the same id as the server's); unique (leads_event_id_uq), null on older rows;
--   leads.utm_first, signups.utm_first — the first touch site.js kept (analytics consent only);
--   signups.ad_ctx   — the consent cookie and the consented ad ids at /signup start (never an IP address), for the
--                      server's sign_up / trial_start / purchase (@ecms/shared tracking.ts TrackingAdContext);
--   platform_secrets_key_chk — widened with `tiktok.events_token` (the TikTok Events API token);
--   ecms_utm_channel(jsonb) — google / meta / tiktok / other / direct of a utm object (the console's «المصدر», the
--                      dashboard's by-source card): the rules of @ecms/shared utmChannel(), IMMUTABLE.
-- Grants: none. ecms_site_ro reads neither leads, signups nor platform_secrets (0002), and new columns inherit nothing.
-- Safe to run again: IF NOT EXISTS everywhere, the check replaced only while it lacks the new key, CREATE OR REPLACE.
-- Locks: the new columns and the unique index take ACCESS EXCLUSIVE on leads and signups, the check on platform_secrets
--   (constant-free nullable columns: no rewrite; the index is built over NULLs only). All three are taken FIRST,
--   together, with NOWAIT and retried (the pattern of 0002 / 0005 / 0007 / 0008; a failed try releases them): live
--   requests are never queued behind the migration. After 60 s of tries it waits (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "leads" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "signups" IN ACCESS EXCLUSIVE MODE NOWAIT;
			LOCK TABLE "platform_secrets" IN ACCESS EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "leads" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "signups" IN ACCESS EXCLUSIVE MODE;
				LOCK TABLE "platform_secrets" IN ACCESS EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "event_id" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "utm_first" jsonb;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN IF NOT EXISTS "utm_first" jsonb;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN IF NOT EXISTS "ad_ctx" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leads_event_id_uq" ON "leads" USING btree ("event_id");--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		 WHERE conname = 'platform_secrets_key_chk' AND conrelid = '"platform_secrets"'::regclass
		   AND pg_get_constraintdef(oid) LIKE '%tiktok.events_token%'
	) THEN
		ALTER TABLE "platform_secrets" DROP CONSTRAINT IF EXISTS "platform_secrets_key_chk";
		ALTER TABLE "platform_secrets" ADD CONSTRAINT "platform_secrets_key_chk"
			CHECK ("platform_secrets"."key" in ('odoo.secret','odoo.callback_secret','ga4.api_secret','meta.capi_token','tiktok.events_token'));
	END IF;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ecms_utm_channel(u jsonb) RETURNS text
	LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
	SELECT CASE
		WHEN u IS NULL OR jsonb_typeof(u) <> 'object' THEN 'direct'
		WHEN coalesce(btrim(u ->> 'gclid'), '') <> '' OR coalesce(btrim(u ->> 'gbraid'), '') <> '' OR coalesce(btrim(u ->> 'wbraid'), '') <> '' THEN 'google'
		WHEN coalesce(btrim(u ->> 'fbclid'), '') <> '' THEN 'meta'
		WHEN coalesce(btrim(u ->> 'ttclid'), '') <> '' THEN 'tiktok'
		WHEN lower(btrim(u ->> 'source')) IN ('google', 'adwords', 'googleads', 'google_ads', 'youtube', 'gads') THEN 'google'
		WHEN lower(btrim(u ->> 'source')) IN ('facebook', 'fb', 'instagram', 'ig', 'meta', 'messenger', 'audience_network', 'an') THEN 'meta'
		WHEN lower(btrim(u ->> 'source')) IN ('tiktok', 'tt', 'tiktok_ads') THEN 'tiktok'
		WHEN coalesce(btrim(u ->> 'source'), '') <> '' OR coalesce(btrim(u ->> 'medium'), '') <> '' OR coalesce(btrim(u ->> 'campaign'), '') <> ''
			OR coalesce(btrim(u ->> 'term'), '') <> '' OR coalesce(btrim(u ->> 'content'), '') <> '' THEN 'other'
		ELSE 'direct'
	END
$$;
