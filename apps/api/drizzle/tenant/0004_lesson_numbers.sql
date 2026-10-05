ALTER TABLE "class_sessions" ADD COLUMN "lesson_no" smallint;--> statement-breakpoint
CREATE INDEX "class_sessions_group_lesson_idx" ON "class_sessions" USING btree ("group_id","lesson_no");--> statement-breakpoint
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_lesson_no_chk" CHECK ("class_sessions"."lesson_no" > 0);--> statement-breakpoint
-- The same lesson attended in another group counts as attended. Session p_session (Y, the student's own group's
-- session) is COVERED for p_student when Y has a lesson number and the student is present / late in a session X of
-- ANOTHER group with the same teacher, subject and grade (the groups' own teacher_id, not a session substitute), the
-- same lesson number, X not cancelled, |X.date - Y.date| <= 90 days (lesson numbers restart every year). The student's
-- own present / late / excused mark on Y always wins (then NULL). Returns the covering session id (nearest date
-- first), or NULL. Derived at read time, never stored: the sheet, session cards, reminders, the dashboard and the
-- attendance model all call it. Lookups: groups_grade_subject_idx, class_sessions_group_lesson_idx,
-- attendance_session_student_uq.
CREATE OR REPLACE FUNCTION ecms_covered_by(p_student integer, p_session integer) RETURNS integer
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT x.id
  FROM class_sessions y
  JOIN groups gy ON gy.id = y.group_id
  JOIN groups gx ON gx.grade_id = gy.grade_id AND gx.subject_id = gy.subject_id AND gx.teacher_id = gy.teacher_id
    AND gx.id <> gy.id
  JOIN class_sessions x ON x.group_id = gx.id AND x.lesson_no = y.lesson_no AND x.state <> 'cancelled'
    AND x.date BETWEEN y.date - 90 AND y.date + 90
  JOIN attendance a ON a.session_id = x.id AND a.student_id = p_student AND a.status IN ('present', 'late')
  WHERE y.id = p_session AND y.lesson_no IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM attendance o
      WHERE o.session_id = y.id AND o.student_id = p_student AND o.status IN ('present', 'late', 'excused'))
  ORDER BY abs(x.date - y.date), x.date, x.start_time, x.id
  LIMIT 1
$$;
