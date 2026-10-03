-- Mirrors production: a non-superuser role with CREATEDB that owns ecms_* databases.
CREATE ROLE ecms_app LOGIN PASSWORD 'ecms_dev_pw' CREATEDB NOSUPERUSER NOCREATEROLE CONNECTION LIMIT 120;
ALTER ROLE ecms_app SET timezone = 'Africa/Cairo';
ALTER ROLE ecms_app SET statement_timeout = '30s';
CREATE DATABASE ecms_platform OWNER ecms_app TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8';
REVOKE ALL ON DATABASE ecms_platform FROM PUBLIC;
