-- Mirrors production: a non-superuser role with CREATEDB that owns ecms_* databases.
CREATE ROLE ecms_app LOGIN PASSWORD 'ecms_dev_pw' CREATEDB NOSUPERUSER NOCREATEROLE CONNECTION LIMIT 120;
ALTER ROLE ecms_app SET timezone = 'Africa/Cairo';
ALTER ROLE ecms_app SET statement_timeout = '30s';
CREATE DATABASE ecms_platform OWNER ecms_app TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8';
REVOKE ALL ON DATABASE ecms_platform FROM PUBLIC;
-- ecms-site's SELECT-only role (docs/OPS.md §12.1), as production has it: platform migration 0002 grants it what the
-- renderer reads. Development password; the same role scripts/dev/site-ro-role.sql creates on an existing volume.
CREATE ROLE ecms_site_ro LOGIN PASSWORD 'ecms_site_dev_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 5;
ALTER ROLE ecms_site_ro SET default_transaction_read_only = on;
ALTER ROLE ecms_site_ro SET statement_timeout = '5s';
-- CONNECT was revoked from PUBLIC above, and migration 0002 grants tables only (scripts/dev/site-ro-grants.sql grants it too)
GRANT CONNECT ON DATABASE ecms_platform TO ecms_site_ro;
