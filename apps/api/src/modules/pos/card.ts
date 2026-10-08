/**
 * GET /api/pos/students/:id — the reception screen's student card (pos.ts PosStudentCard): the student, their groups,
 * today's sessions with their own mark (the attendance tab and the marks tab), the exams of the last
 * POS_LIMITS.examDays days (exam:mark) and the money (canSeeBalances). Everything is scoped like the sheets it stands
 * for: a teacher-limited user gets their own groups' sessions (or those they substitute) and exams only, and never money.
 */
import { sql } from 'drizzle-orm';
import {
  POS_LIMITS, addDays, cairoToday,
  type AttendanceStatus, type CoveredBy, type Lang, type PosCandidate, type PosExam, type PosGroup, type PosLastPayment, type PosMoney,
  type PosSession, type PosSessionPhase, type PosStudentCard,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { sessionMarksSettings } from '../attendance/attendance.service.js';
import { sessionCards, subjectName, teacherFilter, teacherName } from '../attendance/session-cards.js';
import { studentInstallments } from '../billing/account.js';
import { studentBalance } from '../billing/ledger.js';
import { refreshMonthlyChargesQuietly } from '../billing/plans.js';
import { loadCenter, one, pgArray, rows, toIso } from '../billing/sql.js';
import { ensureTodayOnce } from '../groups/sessions.js';
import { membersOn } from '../marks/roster.js';
import { candidateCols } from './lookup.js';

export interface CardOptions {
  lang: Lang;
  /** teacherScope(): the teacher a teacher-limited user is limited to, else null */
  teacherId: number | null;
  /** student:read: phones and the guardian */
  contacts: boolean;
  /** exam:mark: the exams tab */
  exams: boolean;
  /** canSeeBalances: the money */
  money: boolean;
  /** the center (today's sessions are generated once per center and day) */
  tenantId: number;
  now?: Date;
}

const CAIRO_CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** قادمة / جارية الآن / انتهت / ملغاة — the web's sessionPhase rule, on the server's clock in Cairo time. */
export function posPhase(s: { date: string; startTime: string; endTime: string; state: string }, today: string, now: Date): PosSessionPhase {
  if (s.state === 'cancelled') return 'cancelled';
  if (s.date < today) return 'done';
  if (s.date > today) return 'upcoming';
  const time = CAIRO_CLOCK.format(now);
  if (time < s.startTime.slice(0, 5)) return 'upcoming';
  if (time < s.endTime.slice(0, 5)) return 'live';
  return 'done';
}

/** The student as a candidate (also the lookup's inline card). */
export function cardStudent(conn: TenantConn, studentId: number, lang: Lang, contacts: boolean): Promise<PosCandidate | undefined> {
  return one<PosCandidate>(conn, sql`
    select ${candidateCols(lang, contacts)} from students st left join grades gr on gr.id = st.grade_id where st.id = ${studentId}`);
}

interface MarkRow {
  sessionId: number;
  member: boolean;
  status: AttendanceStatus | null;
  checkInAt: Date | string | null;
  recitationScore: number | null;
  recitationMax: number | null;
  homeworkScore: number | null;
  homeworkMax: number | null;
  covSessionId: number | null;
  covGroupName: string | null;
  covDate: string | null;
  covStartTime: string | null;
  covLessonNo: number | null;
  covInScope: boolean | null;
}

/** The card of `student` (already loaded and allowed). */
export async function studentCard(conn: TenantConn, student: PosCandidate, o: CardOptions): Promise<PosStudentCard> {
  const now = o.now ?? new Date();
  const today = cairoToday(now);
  const sid = student.id;
  await ensureTodayOnce(conn, o.tenantId, today);
  if (o.money) await refreshMonthlyChargesQuietly(conn, { studentId: sid });

  const [center, groups, cards, exams, money] = await Promise.all([
    loadCenter(conn),
    rows<PosGroup>(conn, sql`
      select g.id, g.name, ${subjectName(o.lang)} as subject, ${teacherName(o.lang)} as teacher, e.state as "enrollmentState"
      from enrollments e join groups g on g.id = e.group_id
      left join subjects sub on sub.id = g.subject_id left join teachers t on t.id = g.teacher_id
      where e.student_id = ${sid} and e.state in ('active', 'waitlist', 'suspended')
        ${o.teacherId !== null ? sql`and g.teacher_id = ${o.teacherId}` : sql``}
      order by (e.state = 'active') desc, g.name, g.id`),
    // today's sessions in scope where the student is a member today (the sheet's rule) or already holds a mark
    sessionCards(conn, sql`s.date = ${today}::date and ${teacherFilter(o.teacherId)}
      and (${sid} in (${membersOn(sql`s.group_id`, sql`s.date`)})
        or exists (select 1 from attendance a where a.session_id = s.id and a.student_id = ${sid}))`, o.lang),
    o.exams ? examsOf(conn, sid, today, o.teacherId, o.lang) : Promise.resolve([]),
    o.money ? moneyOf(conn, sid) : Promise.resolve(null),
  ]);

  const marks = !cards.length ? [] : await rows<MarkRow>(conn, sql`
    select x.id as "sessionId", m.member, a.status, a.check_in_at as "checkInAt",
      a.recitation_score as "recitationScore", a.recitation_max as "recitationMax",
      a.homework_score as "homeworkScore", a.homework_max as "homeworkMax",
      cov.id as "covSessionId", cg.name as "covGroupName", cov.date as "covDate", to_char(cov.start_time, 'HH24:MI') as "covStartTime",
      cov.lesson_no as "covLessonNo",
      ${o.teacherId === null ? sql`true` : sql`(cg.teacher_id = ${o.teacherId} or cov.teacher_id = ${o.teacherId})`} as "covInScope"
    from class_sessions x
    cross join lateral (select ${sid} in (${membersOn(sql`x.group_id`, sql`x.date`)}) as member) m
    left join attendance a on a.session_id = x.id and a.student_id = ${sid}
    -- «حضر في مجموعة أخرى» (members only; their own present / late / excused mark wins inside ecms_covered_by)
    left join class_sessions cov on m.member and cov.id = ecms_covered_by(${sid}, x.id)
    left join groups cg on cg.id = cov.group_id
    where x.id = any(${pgArray(cards.map((c) => c.id))}::int[])`);
  const markOf = new Map(marks.map((r) => [r.sessionId, r]));

  const sessions = cards.map((c): PosSession => {
    const m = markOf.get(c.id);
    return {
      sessionId: c.id, groupId: c.groupId, groupName: c.groupName, subject: c.subject, teacher: c.teacher, room: c.room,
      date: c.date, startTime: c.startTime, endTime: c.endTime, startsAt: toIso(c.startsAt)!, state: c.state,
      phase: posPhase(c, today, now), lessonNo: c.lessonNo,
      member: m?.member ?? false, status: m?.status ?? null, checkInAt: toIso(m?.checkInAt ?? null),
      recitationScore: m?.recitationScore ?? null, recitationMax: m?.recitationMax ?? null,
      homeworkScore: m?.homeworkScore ?? null, homeworkMax: m?.homeworkMax ?? null,
      coveredBy: m ? coveredBy(m) : null,
    };
  });

  return {
    student, today, now: now.toISOString(), groups, sessions,
    marks: sessionMarksSettings(center), lateAfterMin: center.lateAfterMin, exams, money,
  };
}

function coveredBy(m: MarkRow): CoveredBy | null {
  if (m.covSessionId === null || !m.member) return null;
  const visible = !!m.covInScope;
  return {
    sessionId: visible ? m.covSessionId : null, groupName: visible ? m.covGroupName : null, hidden: !visible,
    date: m.covDate!, startTime: m.covStartTime!, lessonNo: m.covLessonNo!,
  };
}

/**
 * Exams of the student's groups dated in the last POS_LIMITS.examDays days (today included), where the student is a
 * member on the exam date or already has a result; a teacher-limited user: their own groups (the exam sheet's scope).
 */
async function examsOf(conn: TenantConn, sid: number, today: string, teacherId: number | null, lang: Lang): Promise<PosExam[]> {
  const list = await rows<PosExam>(conn, sql`
    select x.id as "examId", x.group_id as "groupId", g.name as "groupName", ${subjectName(lang)} as subject, x.title,
      x.exam_date as "examDate", x.max_score::float8 as "maxScore",
      x.published_at as "publishedAt",
      ${sid} in (${membersOn(sql`x.group_id`, sql`x.exam_date`)}) as member,
      r.score::float8 as score, coalesce(r.absent, false) as absent, r.note
    from exams x join groups g on g.id = x.group_id
    left join subjects sub on sub.id = g.subject_id
    left join exam_results r on r.exam_id = x.id and r.student_id = ${sid}
    where x.exam_date between ${addDays(today, -(POS_LIMITS.examDays - 1))}::date and ${today}::date
      ${teacherId !== null ? sql`and g.teacher_id = ${teacherId}` : sql``}
      and (r.id is not null or ${sid} in (${membersOn(sql`x.group_id`, sql`x.exam_date`)}))
    order by x.exam_date desc, x.id desc`);
  return list.map((x) => ({ ...x, publishedAt: toIso(x.publishedAt) }));
}

/** Balance, the charges still open (FIFO order) and the last payment. */
async function moneyOf(conn: TenantConn, sid: number): Promise<PosMoney> {
  const [balance, installments, last] = await Promise.all([
    studentBalance(conn, sid),
    studentInstallments(conn, sid, { openOnly: true }),
    one<PosLastPayment & { createdAt: Date | string }>(conn, sql`
      select id, receipt_no as "receiptNo", amount::float8 as amount, method, payment_date as "paymentDate", created_at as "createdAt", state
      from payments where student_id = ${sid} order by created_at desc, id desc limit 1`),
  ]);
  return { balance, installments, lastPayment: last ? { ...last, createdAt: toIso(last.createdAt)! } : null };
}
