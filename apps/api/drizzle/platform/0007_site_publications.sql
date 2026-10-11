-- Phase 3 center websites (docs/SAAS-DESIGN.md §2.3; p3-0). The design's planned `0004_site_publications` ships as 0007
-- (0003 = the OTP SMS template, 0004 = signups.lang, 0005 = Odoo billing, 0006 = the help-text hotfix).
-- New tables only (expand-only: the previous release never reads them):
--   site_publications — one row per center that published its site: `payload` (@ecms/shared CenterSitePayload; the API
--     caps its compact JSON at 512 KB) with a looser backstop CHECK on the stored jsonb, 1 MiB (pg_column_size: jsonb is
--     12–22% bigger on a real snapshot, up to twice on tiny objects), the previous payload / version kept for a one-step rollback (a rollback is a
--     new version: versions only grow), `published` false = `/` stays the SPA; site_refresh_queue — the data refresher's
--     durable dirty marks (one row per center, the oldest mark kept).
-- Grants: the renderer role ecms_site_ro (when it exists; a one-time DBA step, re-applied by scripts/dev/site-ro-grants.sql)
--   may SELECT only the live columns of site_publications (tenant_id, version, published, payload, published_at,
--   data_refreshed_at) — never prev_payload — and nothing of site_refresh_queue (a guarded REVOKE, even after a stray
--   GRANT). site_state rows `t:<tenantId>` are data (A5 upserts them at publish); 0002 already granted site_state.
-- Safe to run again: IF NOT EXISTS everywhere, constraints checked first, the grants are idempotent.
-- Locks: the two new foreign keys reference tenants, and adding one takes SHARE ROW EXCLUSIVE on it. It is taken first,
--   with NOWAIT and retried (the pattern of 0002 / 0005): live requests are never queued behind the migration; SHARE ROW
--   EXCLUSIVE blocks writes to tenants for the migration's (short) transaction, never reads. After 60 s of tries it waits
--   (bounded by the migrator's lock_timeout).
DO $$
DECLARE
	tries integer := 0;
BEGIN
	LOOP
		BEGIN
			LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
			EXIT;
		EXCEPTION WHEN lock_not_available THEN
			tries := tries + 1;
			IF tries >= 1200 THEN
				LOCK TABLE "tenants" IN SHARE ROW EXCLUSIVE MODE;
				EXIT;
			END IF;
			PERFORM pg_sleep(0.05);
		END;
	END LOOP;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_publications" (
	"tenant_id" integer PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"payload" jsonb,
	"payload_bytes" integer DEFAULT 0 NOT NULL,
	"prev_version" integer,
	"prev_payload" jsonb,
	"published_at" timestamp with time zone,
	"data_refreshed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_publications_payload_size_chk" CHECK ("site_publications"."payload" is null or pg_column_size("site_publications"."payload") <= 1048576),
	CONSTRAINT "site_publications_prev_size_chk" CHECK ("site_publications"."prev_payload" is null or pg_column_size("site_publications"."prev_payload") <= 1048576),
	CONSTRAINT "site_publications_published_chk" CHECK (not "site_publications"."published" or "site_publications"."payload" is not null),
	CONSTRAINT "site_publications_version_chk" CHECK ("site_publications"."version" >= 0 and ("site_publications"."prev_version" is null or "site_publications"."prev_version" < "site_publications"."version"))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_refresh_queue" (
	"tenant_id" integer PRIMARY KEY NOT NULL,
	"dirty_since" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"last_error" text
);--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_publications_tenant_id_tenants_id_fk' AND conrelid = '"site_publications"'::regclass) THEN
		ALTER TABLE "site_publications" ADD CONSTRAINT "site_publications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_refresh_queue_tenant_id_tenants_id_fk' AND conrelid = '"site_refresh_queue"'::regclass) THEN
		ALTER TABLE "site_refresh_queue" ADD CONSTRAINT "site_refresh_queue_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_refresh_queue_dirty_idx" ON "site_refresh_queue" USING btree ("dirty_since");--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		REVOKE ALL ON "site_publications", "site_refresh_queue" FROM ecms_site_ro;
		GRANT SELECT ("tenant_id", "version", "published", "payload", "published_at", "data_refreshed_at") ON "site_publications" TO ecms_site_ro;
	END IF;
END $$;
