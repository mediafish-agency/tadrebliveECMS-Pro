-- Hotfix (docs/QA.md, Q1): two seeded help articles quoted UI messages with their raw template placeholders, and the
-- live site shows them as they are: «تعديلات غير محفوظة: {{n}}» / “{{n}} unsaved changes” in take-attendance
-- (/help/attendance/take-attendance) and «أهلًا {{name}}» / “Welcome, {{name}}” in self-check-in-and-cards
-- (/help/attendance/self-check-in-and-cards). The seed was reworded (commit 7acaa33), but it only ever writes an empty
-- database (cms/seed/seed.ts), so a database seeded before keeps the old text; this migration moves it on.
-- Exact sentences, not whole bodies: each broken sentence the seed wrote (AR and EN) becomes the seed's corrected one,
-- in the draft (`body_md`) and the live copy (`body_published`) alike, wherever it still stands as written — a post an
-- editor changed elsewhere keeps every other change, and a sentence an editor already rewrote no longer matches and is
-- left alone. Only the languages that hold a broken sentence are rewritten. Posts keep no versions; `search_text` is a
-- generated column (it follows `body_published`). A changed draft moves `draft_rev` on, so an editor holding the old
-- draft gets 409 cms_stale_draft instead of saving the broken text back. When any post changed, the `platform` site
-- epoch moves on: a running ecms-site reloads within its 15 s poll (like the seed, no purge call: the migrator has no
-- site key). Data only (cms_posts and site_state rows; no lock on tenants or platform_admins: no NOWAIT preamble).
-- Idempotent: a second run matches nothing, changes nothing and leaves the epoch alone
-- (test/platform/migration-0006.int.spec.ts).
WITH "f" AS (
	-- the sentences as the seed wrote them, and as it writes them now (apps/api/src/cms/seed/content/help.ts)
	SELECT
		-- take-attendance
		'إن انقطع الاتصال تظهر «تعديلات غير محفوظة: {{n}}» ويعيد النظام المحاولة وحده.'::text AS "ar1",
		'إن انقطع الاتصال تظهر «تعديلات غير محفوظة» مع عددها، ويعيد النظام المحاولة وحده.'::text AS "ar1_fixed",
		'If the connection drops, “{{n}} unsaved changes” shows and the system retries on its own.'::text AS "en1",
		'If the connection drops, “unsaved changes” shows with their number and the system retries on its own.'::text AS "en1_fixed",
		-- self-check-in-and-cards
		'يمسح الطالب بطاقته، فيظهر «أهلًا {{name}}» ويُسجَّل حضوره في حصته الحالية.'::text AS "ar2",
		'يمسح الطالب بطاقته، فيرحّب به الجهاز باسمه ويُسجَّل حضوره في حصته الحالية.'::text AS "ar2_fixed",
		'The student scans it, sees “Welcome, {{name}}” and is checked in to their current session.'::text AS "en2",
		'The student scans it, is greeted by name and is checked in to their current session.'::text AS "en2_fixed"
), "hit" AS (
	-- the posts that still hold one of them, and where: the draft or the live copy, Arabic or English
	SELECT * FROM (
		SELECT p."id",
		       (strpos(p."body_md" ->> 'ar', f."ar1") > 0 OR strpos(p."body_md" ->> 'ar', f."ar2") > 0) IS TRUE AS "md_ar",
		       (strpos(p."body_md" ->> 'en', f."en1") > 0 OR strpos(p."body_md" ->> 'en', f."en2") > 0) IS TRUE AS "md_en",
		       (strpos(p."body_published" ->> 'ar', f."ar1") > 0 OR strpos(p."body_published" ->> 'ar', f."ar2") > 0) IS TRUE AS "pub_ar",
		       (strpos(p."body_published" ->> 'en', f."en1") > 0 OR strpos(p."body_published" ->> 'en', f."en2") > 0) IS TRUE AS "pub_en"
		  FROM "cms_posts" AS p, "f"
	) AS x
	 WHERE "md_ar" OR "md_en" OR "pub_ar" OR "pub_en"
), "fixed" AS (
	UPDATE "cms_posts" AS p SET
		"body_md" = CASE WHEN h."md_ar" OR h."md_en" THEN p."body_md" || jsonb_strip_nulls(jsonb_build_object(
			'ar', CASE WHEN h."md_ar" THEN replace(replace(p."body_md" ->> 'ar', f."ar1", f."ar1_fixed"), f."ar2", f."ar2_fixed") END,
			'en', CASE WHEN h."md_en" THEN replace(replace(p."body_md" ->> 'en', f."en1", f."en1_fixed"), f."en2", f."en2_fixed") END))
		ELSE p."body_md" END,
		"body_published" = CASE WHEN h."pub_ar" OR h."pub_en" THEN p."body_published" || jsonb_strip_nulls(jsonb_build_object(
			'ar', CASE WHEN h."pub_ar" THEN replace(replace(p."body_published" ->> 'ar', f."ar1", f."ar1_fixed"), f."ar2", f."ar2_fixed") END,
			'en', CASE WHEN h."pub_en" THEN replace(replace(p."body_published" ->> 'en', f."en1", f."en1_fixed"), f."en2", f."en2_fixed") END))
		ELSE p."body_published" END,
		"draft_rev" = p."draft_rev" + CASE WHEN h."md_ar" OR h."md_en" THEN 1 ELSE 0 END,
		"updated_at" = now()
	  FROM "hit" AS h, "f"
	 WHERE p."id" = h."id"
	RETURNING p."id"
)
INSERT INTO "site_state" ("scope_key", "epoch", "published_at")
SELECT 'platform', 1, now() WHERE EXISTS (SELECT 1 FROM "fixed")
ON CONFLICT ("scope_key") DO UPDATE SET "epoch" = "site_state"."epoch" + 1, "published_at" = now();
