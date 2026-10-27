-- The grants of the ecms-site renderer role `ecms_site_ro` on a platform database (docs/SAAS-DESIGN.md §2.1 "Read-only
-- role for ecms-site"): the same guarded block as platform migration 0002_sales_cms, for a database where 0002 ran
-- before the role existed (its grant block then did nothing). Grants only: it NEVER creates the role and holds no
-- password, so it is the file to (re)apply on the production server, where creating the role is a one-time DBA step
-- (CREATE ROLE … LOGIN PASSWORD …, one pg_hba.conf line, SELECT pg_reload_conf() — never a restart).
-- Run it as the platform database's owner (the grants) — the ALTER ROLE settings also need the role's owner or a
-- superuser and are only warned about otherwise — against the platform database, any number of times:
--   psql -d <platform db> -v ON_ERROR_STOP=1 -f scripts/dev/site-ro-grants.sql
-- Local development creates the role first with scripts/dev/site-ro-role.sql (which then runs this file).
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		RAISE NOTICE 'role ecms_site_ro does not exist: nothing granted in % (the DBA creates it first)', current_database();
		RETURN;
	END IF;
	BEGIN
		ALTER ROLE ecms_site_ro SET default_transaction_read_only = on;
		ALTER ROLE ecms_site_ro SET statement_timeout = '5s';
	EXCEPTION WHEN insufficient_privilege THEN
		RAISE WARNING 'ALTER ROLE ecms_site_ro (read-only, 5 s statement timeout) needs a superuser or the role owner: ask the DBA';
	END;
	EXECUTE format('GRANT CONNECT ON DATABASE %I TO ecms_site_ro', current_database());
	IF to_regclass('public.site_state') IS NULL THEN
		RAISE NOTICE 'platform migration 0002 has not run in %: the grants come with the migration', current_database();
		RETURN;
	END IF;
	BEGIN
		GRANT USAGE ON SCHEMA public TO ecms_site_ro;
	EXCEPTION WHEN insufficient_privilege THEN
		RAISE WARNING 'GRANT USAGE ON SCHEMA public TO ecms_site_ro needs the schema owner: ask the DBA';
	END;
	GRANT SELECT ON "cms_pages", "cms_page_versions", "cms_globals", "cms_posts", "cms_categories", "cms_redirects", "cms_media",
		"plans", "plan_prices", "site_state", "platform_settings" TO ecms_site_ro;
	GRANT SELECT ("id", "slug", "status", "access", "name_ar", "name_en") ON "tenants" TO ecms_site_ro;
	GRANT SELECT ("domain", "tenant_id", "verified_at") ON "tenant_domains" TO ecms_site_ro;
	-- Phase 3 (platform migration 0007): the published center sites, live columns only (never prev_payload); nothing of
	-- site_refresh_queue
	IF to_regclass('public.site_publications') IS NOT NULL THEN
		REVOKE ALL ON "site_publications", "site_refresh_queue" FROM ecms_site_ro;
		GRANT SELECT ("tenant_id", "version", "published", "payload", "published_at", "data_refreshed_at") ON "site_publications" TO ecms_site_ro;
	END IF;
	-- Phase 10 (platform migration 0018): the add-on catalog (the pricing page's pack line); nothing of a center's packs or
	-- of the billing lines
	IF to_regclass('public.addons') IS NOT NULL THEN
		GRANT SELECT ON "addons", "addon_prices" TO ecms_site_ro;
		REVOKE ALL ON "subscription_addons", "billing_lines" FROM ecms_site_ro;
	END IF;
	-- sales (platform migration 0019): nothing of a center's activity
	IF to_regclass('public.tenant_activity') IS NOT NULL THEN
		REVOKE ALL ON "tenant_activity" FROM ecms_site_ro;
	END IF;
	-- center reset / delete (platform migration 0020): nothing of the wipe jobs
	IF to_regclass('public.tenant_wipes') IS NOT NULL THEN
		REVOKE ALL ON "tenant_wipes" FROM ecms_site_ro;
	END IF;
END $$;
