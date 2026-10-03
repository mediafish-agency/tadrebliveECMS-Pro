-- Custom-domain claims are bound to the claiming center (review findings 15/18). Additive and safe on a live DB:
-- the new column is nullable without a default (no table rewrite; existing rows keep NULL, tokens are assigned
-- by the API on first use), and the old global unique index is dropped only after its replacements exist.
ALTER TABLE "tenant_domains" ADD COLUMN IF NOT EXISTS "verify_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tenant_domains_verified_domain_uq" ON "tenant_domains" USING btree ("domain") WHERE "tenant_domains"."verified_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tenant_domains_domain_tenant_uq" ON "tenant_domains" USING btree ("domain","tenant_id");--> statement-breakpoint
DROP INDEX IF EXISTS "tenant_domains_domain_uq";
