-- data, forward-fix only (no down migration). Formal Arabic (docs/ARABIC-STYLE.md) for the defaults the provisioning
-- seed wrote in colloquial Egyptian Arabic. Only a row that still holds the old seeded text is changed, and only that
-- text: anything a center edited or created itself stays as it is. Display names only: no money, no keys, no codes,
-- no ids. students.search_text is generated from student data only and is not affected.
-- 1. grades: the KG names and the short names (old → new: LEGACY_GRADE_NAMES in @ecms/shared, which import keeps
--    accepting), on the seeded stage. A name is not renamed if another grade already has the new one (no duplicates).
-- 2. payment_plans: «الكورس كامل» → «الدورة كاملة» (LEGACY_PLAN_NAMES), on the seeded full-course plan, same guard.
-- 3. roles: the seeded system roles' Arabic names (SEEDED_ROLES), matched by key and the old name.
-- 4. center_settings: a WhatsApp template saved equal to the old default (compared the way the web compares it: CRLF
--    → LF, trimmed) goes back to null, i.e. «follow the default», which is now the formal text. The defaults
--    themselves are not stored (shared/src/reminders.ts).
-- Idempotent: once renamed, the old texts no longer match; a second run changes nothing.
UPDATE grades g SET name_ar = v.new_name
FROM (VALUES
	('kg', 'روضة أولى', 'رياض الأطفال - المستوى الأول'),
	('kg', 'روضة تانية', 'رياض الأطفال - المستوى الثاني')
) AS v(stage, old_name, new_name)
WHERE g.stage = v.stage AND g.name_ar = v.old_name
	AND NOT EXISTS (SELECT 1 FROM grades x WHERE x.name_ar = v.new_name);--> statement-breakpoint
UPDATE grades g SET short_ar = v.new_name
FROM (VALUES
	('primary', 'أولى ابتدائي', 'الأول الابتدائي'),
	('primary', 'تانية ابتدائي', 'الثاني الابتدائي'),
	('primary', 'تالتة ابتدائي', 'الثالث الابتدائي'),
	('primary', 'رابعة ابتدائي', 'الرابع الابتدائي'),
	('primary', 'خامسة ابتدائي', 'الخامس الابتدائي'),
	('primary', 'سادسة ابتدائي', 'السادس الابتدائي'),
	('preparatory', 'أولى إعدادي', 'الأول الإعدادي'),
	('preparatory', 'تانية إعدادي', 'الثاني الإعدادي'),
	('preparatory', 'تالتة إعدادي', 'الثالث الإعدادي'),
	('secondary', 'أولى ثانوي', 'الأول الثانوي'),
	('secondary', 'تانية ثانوي', 'الثاني الثانوي'),
	('secondary', 'تالتة ثانوي', 'الثالث الثانوي')
) AS v(stage, old_name, new_name)
WHERE g.stage = v.stage AND g.short_ar = v.old_name
	AND NOT EXISTS (SELECT 1 FROM grades x WHERE x.short_ar = v.new_name);--> statement-breakpoint
UPDATE payment_plans p SET name_ar = 'الدورة كاملة'
WHERE p.type = 'full_course' AND p.name_ar = 'الكورس كامل'
	AND NOT EXISTS (SELECT 1 FROM payment_plans x WHERE x.name_ar = 'الدورة كاملة');--> statement-breakpoint
UPDATE roles r SET name_ar = v.new_name
FROM (VALUES
	('owner', 'مدير السنتر', 'المالك'),
	('admin', 'مدير', 'مدير المركز'),
	('secretary', 'سكرتارية', 'السكرتير'),
	('accountant', 'محاسب', 'المحاسب'),
	('teacher', 'مدرس', 'المدرس'),
	('assistant', 'مساعد', 'المساعد')
) AS v(key, old_name, new_name)
WHERE r.key = v.key AND r.is_system AND r.name_ar = v.old_name;--> statement-breakpoint
UPDATE center_settings SET wa_absence_template = NULL
WHERE regexp_replace(regexp_replace(wa_absence_template, E'\r\n?', E'\n', 'g'), '^\s+|\s+$', '', 'g') = 'السلام عليكم يا فندم،' || E'\n' || 'بنبلغ حضرتك بغياب {student} عن حصة {group} يوم {day} {date} الساعة {time}.' || E'\n' || 'ياريت تطمنونا، ولو في أي ظرف بلغونا.' || E'\n' || '{center}';--> statement-breakpoint
UPDATE center_settings SET wa_due_template = NULL
WHERE regexp_replace(regexp_replace(wa_due_template, E'\r\n?', E'\n', 'g'), '^\s+|\s+$', '', 'g') = 'السلام عليكم يا فندم،' || E'\n' || 'بنفكّر حضرتك إن على {student} مصاريف مستحقة بقيمة {amount} من يوم {due_date}.' || E'\n' || 'ياريت تتفضلوا بالدفع في أقرب وقت، ولو دفعتوا خلاص فمتشكرين جدًا ومعلش على الإزعاج.' || E'\n' || '{center}';
