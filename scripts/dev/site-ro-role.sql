-- LOCAL DEVELOPMENT ONLY (the docker Postgres on 5433): creates the ecms-site renderer role `ecms_site_ro` as a LOGIN
-- role with a development password, so dev and CI exercise the same grants as production, then applies the grants
-- with site-ro-grants.sql. NEVER run it on a shared or production server — there the role is a one-time DBA step and
-- only scripts/dev/site-ro-grants.sql (no role, no password) is applied. It refuses to run without `-v dev=1`.
-- deploy/local-init.sql (owned by infra) runs only when the docker volume is created, so this is a separate script.
-- Run it as the docker superuser, against the platform database you use (any number of times):
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d <platform db> -v ON_ERROR_STOP=1 -v dev=1 -f scripts/dev/site-ro-role.sql
-- The site process then connects with SITE_DATABASE_URL=postgres://ecms_site_ro:ecms_site_dev_pw@localhost:5433/<platform db>.
\if :{?dev}
\else
	\echo 'site-ro-role.sql creates a LOGIN role with a development password (local docker only): run it with -v dev=1, or apply scripts/dev/site-ro-grants.sql'
	\quit
\endif
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecms_site_ro') THEN
		CREATE ROLE ecms_site_ro LOGIN PASSWORD 'ecms_site_dev_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5;
	END IF;
END $$;
\ir site-ro-grants.sql
