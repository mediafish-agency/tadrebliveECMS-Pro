-- Local development: the read-only role of the ecms-site renderer (docs/SAAS-DESIGN.md §2.1 "Read-only role for
-- ecms-site"), so dev and CI exercise the same grants as production. In production this is a one-time DBA step on
-- the shared server (CREATE ROLE, one pg_hba.conf line, SELECT pg_reload_conf() — never a restart).
-- deploy/local-init.sql (owned by infra) runs only when the docker volume is created, so this is a separate script.
-- Run it as the docker superuser, against the platform database you use (any number of times):
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d ecms_platform -v ON_ERROR_STOP=1 -f scripts/dev/site-ro-role.sql
-- It also (re)applies the guarded grants of platform migration 0002_sales_cms: when 0002 ran before the role existed
-- its grant block did nothing. The site process connects with SITE_DATABASE_URL=postgres://ecms_site_ro:…@…/ecms_platform.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		CREATE ROLE ecms_site_ro LOGIN PASSWORD 'ecms_site_dev_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5;
	END IF;
END $$;
ALTER ROLE ecms_site_ro SET default_transaction_read_only = on;
ALTER ROLE ecms_site_ro SET statement_timeout = '5s';
DO $$
BEGIN
	EXECUTE format('GRANT CONNECT ON DATABASE %I TO ecms_site_ro', current_database());
	IF to_regclass('public.site_state') IS NOT NULL THEN -- migration 0002 has run here
		GRANT USAGE ON SCHEMA public TO ecms_site_ro;
		GRANT SELECT ON "cms_pages", "cms_page_versions", "cms_globals", "cms_posts", "cms_categories", "cms_redirects", "cms_media",
			"plans", "plan_prices", "site_state", "platform_settings" TO ecms_site_ro;
		GRANT SELECT ("id", "slug", "status", "access", "name_ar", "name_en") ON "tenants" TO ecms_site_ro;
		GRANT SELECT ("domain", "tenant_id", "verified_at") ON "tenant_domains" TO ecms_site_ro;
	ELSE
		RAISE NOTICE 'platform migration 0002 has not run in %: role created, grants come with the migration', current_database();
	END IF;
END $$;
