/**
 * A student's private results link (marks «الدرجات»): `https://<slug>.<TENANT_BASE_DOMAIN>/s/<token>`, on the center's
 * own subdomain like a receipt's QR (receipt-link.ts), so a link sent on WhatsApp keeps working when a custom domain
 * lapses. The token is students.results_token (22 base64url characters, RESULTS_TOKEN_RE).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { teacherFilter } from '../attendance/session-cards.js';
import { receiptLinkBase } from '../billing/receipt-link.js';
import { one } from '../billing/sql.js';

/** 128 random bits as 22 base64url characters. */
export function newResultsToken(): string {
  return randomBytes(16).toString('base64url');
}

export function resultsPublicUrl(tenant: Pick<TenantRecord, 'slug'>, token: string): string {
  return `${receiptLinkBase(tenant)}/s/${token}`;
}

/**
 * May a teacher-limited user hand out this student's results link (it opens every subject of the student)? Only for a
 * student of theirs: an enrollment in one of their groups (any state), an attendance row on one of their sessions (their
 * group's, or one they took as a substitute: teacherFilter), or a result in an exam of one of their groups. The sheets
 * that carry links are scoped already (the attendance sheet by its session, the exam sheet by its exam's group).
 */
export async function teacherHasStudent(conn: TenantConn, studentId: number, teacherId: number): Promise<boolean> {
  const r = await one<{ yes: boolean }>(conn, sql`
    select (
      exists (select 1 from enrollments e join groups g on g.id = e.group_id where e.student_id = ${studentId} and g.teacher_id = ${teacherId})
      or exists (select 1 from attendance a join class_sessions s on s.id = a.session_id join groups g on g.id = s.group_id
        where a.student_id = ${studentId} and ${teacherFilter(teacherId)})
      or exists (select 1 from exam_results r join exams x on x.id = r.exam_id join groups g on g.id = x.group_id
        where r.student_id = ${studentId} and g.teacher_id = ${teacherId})
    ) as yes`);
  return !!r?.yes;
}
