-- «تعديل الخطة» (billing/plan-edit.ts, 2026-11-12): student_plans.terms_from — the first month a plan's current amount /
-- discount apply from (null = since its start; set by an edit). Tenant migration 0028. EXPAND-ONLY: one nullable column
-- with no default (a catalog change, no table rewrite); the previous release never reads it, so a rollback is the
-- symlink switch. Safe to run again (IF NOT EXISTS).
ALTER TABLE "student_plans" ADD COLUMN IF NOT EXISTS "terms_from" date;
