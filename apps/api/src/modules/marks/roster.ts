/**
 * Who belongs on a group's sheet on a given day: an ACTIVE enrollment in the group whose period covers the day. The same
 * member rule as the attendance sheet (attendance.service.ts `enr`, guests.ts, removeGuestMark), as one SQL helper the
 * exam sheet and the exam results save share.
 */
import { sql, type SQL } from 'drizzle-orm';

/**
 * `select student_id …` of the group's members on `date`: a subquery for `in (…)`, a CTE body or a `union`.
 * `groupId` / `date` are values (bound as parameters) or SQL expressions (e.g. sql`x.group_id`, sql`x.exam_date`).
 */
export function membersOn(groupId: number | SQL, date: string | SQL): SQL {
  return sql`
    select e.student_id from enrollments e
    where e.group_id = ${groupId} and e.state = 'active'
      and e.start_date <= ${date}::date and (e.end_date is null or e.end_date >= ${date}::date)`;
}
