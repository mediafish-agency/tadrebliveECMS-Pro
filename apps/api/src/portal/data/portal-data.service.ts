/**
 * The guardian's / student's data (A7; docs/SAAS-DESIGN.md §7 «Data»): the builders of the whitelisted DTOs of
 * @ecms/shared portal.ts. Each one reads ONE student the caller already proved the phone sees (PortalDataController
 * checks the live set first) and selects only the columns its DTO names — never a phone, a guardian, a note, a national
 * ID, a token other than a receipt's own `/r/` link (money only), a teacher's id / phone / share, or another student.
 *   - names, grades, subjects in the request language; a teacher only as its display name («أ. أحمد سمير»);
 *   - attendance: the effective status (an absence made up in another group's session of the same lesson is
 *     `covered`, ecms_covered_by), visits to other groups flagged, newest first, PORTAL_LIMITS.attendancePageSize a page;
 *   - marks: «التسميع» / «الواجب» of the results period (buildResults' period), newest first;
 *   - exams: PUBLISHED only (published_at), newest first;
 *   - results: modules/marks/results.ts buildResults (teacherId null) = the `/s/<token>` page's PublicResultsData;
 *   - overview: own-group attendance of the results period (buildResults' rule: present + late + covered over every own
 *     mark, truncated to one decimal) and the next session; a section the center switched off is left out of it;
 *   - schedule: the ACTIVE enrollments' groups with their weekly slots and the next sessions of those groups;
 *   - LMS: the subscriptions of the center's current LMS scope as month / course / status only;
 *   - balance and receipts: only with showMoney (the controller refuses otherwise); receipts carry the absolute public
 *     link `https://<center>/r/<token>` (the printed QR's).
 * Nothing here writes, except the access log row the controller appends. No monthly-charge refresh, no session
 * generation: the portal only reads (a read_only center's portal stays open).
 */
import { sql } from 'drizzle-orm';
import {
  PORTAL_LIMITS, cairoToday, markPercent, markRating, renderableLogo,
  type Lang, type MarkValue, type PortalAttendanceResponse, type PortalAttendanceRow, type PortalBalanceResponse, type PortalChild,
  type PortalChildrenResponse, type PortalExamsResponse, type PortalLmsResponse, type PortalMarksResponse, type PortalOverview,
  type PortalReceiptsResponse, type PortalResultsResponse, type PortalScheduleResponse, type PortalSectionsView, type PortalSessionRef,
  type PortalScheduleGroup, type LmsSyncStatus,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { subjectName, teacherName } from '../../modules/attendance/session-cards.js';
import { studentBalance } from '../../modules/billing/ledger.js';
import { receiptPublicUrl } from '../../modules/billing/receipt-link.js';
import { loadCenter, one, pgArray, rows } from '../../modules/billing/sql.js';
import { buildResults, resultsPeriod } from '../../modules/marks/results.js';
import type { PortalSettingsRow } from '../contracts.js';
import { portalError } from '../portal-http.js';
import type { PortalLink } from './access.service.js';

/** Caps of the lists that are not paged (the newest rows; a family never needs more on a phone). */
export const PORTAL_LIST_CAPS = { marks: 200, exams: 100, receipts: 100, lms: 36, upcoming: 10 } as const;

/** What a section needs from the request. */
export interface PortalReadScope {
  conn: TenantConn;
  lang: Lang;
  settings: PortalSettingsRow;
  tenant: Pick<TenantRecord, 'slug' | 'nameAr' | 'nameEn'>;
  now?: Date;
}

/**
 * The sections as the portal shows them. The money pair appears ONLY while the center shows money: with `showMoney`
 * off the keys `balance` / `receipts` are absent (forbiddenPortalKeys counts them as money keys; absent reads as off).
 */
export function portalSections(settings: Pick<PortalSettingsRow, 'sections' | 'showMoney'>): PortalSectionsView {
  const s = settings.sections ?? {};
  const view = {
    attendance: s.attendance !== false, marks: s.marks !== false, results: s.results !== false, exams: s.exams !== false,
    schedule: s.schedule !== false, lms: s.lms !== false,
  };
  return (settings.showMoney ? { ...view, balance: true, receipts: true } : view) as PortalSectionsView;
}

/* ------------------------------------------------------------------ SQL fragments */

const lname = (lang: Lang, ar: string, en: string) => (lang === 'en' ? sql.raw(`coalesce(${en}, ${ar})`) : sql.raw(ar));
const mark = (score: number | null, max: number | null): MarkValue | null =>
  score === null || max === null ? null : { score: Number(score), max: Number(max) };
/** a session's local end in Cairo is still ahead (a session running now counts as the next one) */
const notOver = sql`(s.date + s.end_time) > (now() at time zone 'Africa/Cairo')`;

interface ChildRow {
  id: number;
  code: string;
  name: string;
  grade: string | null;
}

async function childRows(conn: TenantConn, ids: readonly number[], lang: Lang): Promise<ChildRow[]> {
  if (!ids.length) return [];
  return rows<ChildRow>(conn, sql`
    select st.id, st.code, ${lname(lang, 'st.name_ar', 'st.name_en')} as name, ${lname(lang, 'gr.name_ar', 'gr.name_en')} as grade
    from students st left join grades gr on gr.id = st.grade_id
    where st.id = any(${pgArray(ids)}::int[])`);
}

const toChild = (r: ChildRow, via: PortalLink['via']): PortalChild => ({ id: r.id, code: r.code, name: r.name, grade: r.grade ?? null, via });

/* ------------------------------------------------------------------ children */

export async function childrenOf(scope: PortalReadScope, links: readonly PortalLink[]): Promise<PortalChildrenResponse> {
  const [students, center] = await Promise.all([childRows(scope.conn, links.map((l) => l.studentId), scope.lang), loadCenter(scope.conn)]);
  const byId = new Map(students.map((s) => [s.id, s]));
  return {
    children: links.flatMap((l) => {
      const s = byId.get(l.studentId);
      return s ? [toChild(s, l.via)] : [];
    }),
    sections: portalSections(scope.settings),
    center: { nameAr: center.nameAr || scope.tenant.nameAr, nameEn: center.nameEn ?? scope.tenant.nameEn ?? null, logoUrl: renderableLogo(center.logoUrl) },
  };
}

/* ------------------------------------------------------------------ overview */

export async function overviewOf(scope: PortalReadScope, link: PortalLink): Promise<PortalOverview> {
  const { conn, lang } = scope;
  const sections = portalSections(scope.settings);
  const [students, center] = await Promise.all([childRows(conn, [link.studentId], lang), loadCenter(conn)]);
  const student = students[0];
  if (!student) throw portalError('portal_student_not_found'); // deleted between the guard and this read
  const period = resultsPeriod(center, cairoToday(scope.now));
  const [rate, next] = await Promise.all([
    sections.attendance
      ? one<{ attended: number; marked: number }>(conn, sql`
        select count(*) filter (where a.status in ('present', 'late')
            or (a.status = 'absent' and ecms_covered_by(a.student_id, a.session_id) is not null))::int as attended,
          count(*)::int as marked
        from attendance a join class_sessions s on s.id = a.session_id
        where a.student_id = ${link.studentId} and a.enrollment_id is not null and s.state <> 'cancelled'
          and s.date between ${period.from}::date and ${period.to}::date`)
      : Promise.resolve(undefined),
    sections.schedule ? upcomingSessions(scope, link.studentId, 1) : Promise.resolve([]),
  ]);
  const attended = rate?.attended ?? 0;
  const marked = rate?.marked ?? 0;
  return {
    student: toChild(student, link.via),
    attendanceRate: marked ? Math.floor((attended * 1000) / marked) / 10 : null,
    attended,
    marked,
    nextSession: next[0] ?? null,
    sections,
  };
}

/* ------------------------------------------------------------------ schedule */

/** The next not-cancelled sessions of the groups the student is an ACTIVE member of on the session's date. */
async function upcomingSessions(scope: PortalReadScope, studentId: number, limit: number): Promise<PortalSessionRef[]> {
  const { lang } = scope;
  const today = cairoToday(scope.now);
  return rows<PortalSessionRef>(scope.conn, sql`
    select s.date, to_char(s.start_time, 'HH24:MI') as "startTime", to_char(s.end_time, 'HH24:MI') as "endTime", g.name as "group",
      ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher, s.lesson_no as "lessonNo", r.name as room
    from enrollments e
    join class_sessions s on s.group_id = e.group_id and s.date >= greatest(e.start_date, ${today}::date)
      and (e.end_date is null or s.date <= e.end_date)
    join groups g on g.id = s.group_id
    left join subjects sub on sub.id = g.subject_id
    left join teachers t on t.id = coalesce(s.teacher_id, g.teacher_id)
    left join rooms r on r.id = coalesce(s.room_id, g.room_id)
    where e.student_id = ${studentId} and e.state = 'active' and s.state = 'scheduled' and ${notOver}
    order by s.date, s.start_time, s.id
    limit ${limit}`);
}

export async function scheduleOf(scope: PortalReadScope, studentId: number): Promise<PortalScheduleResponse> {
  const { lang } = scope;
  const today = cairoToday(scope.now);
  const [groups, upcoming] = await Promise.all([
    rows<PortalScheduleGroup>(scope.conn, sql`
      select g.name as "group", ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher, e.start_date as "startDate",
        coalesce((
          select jsonb_agg(jsonb_build_object('day', (x->>'day')::int, 'start', x->>'start', 'end', x->>'end', 'room', coalesce(rx.name, rg.name))
            order by (x->>'day')::int, x->>'start')
          from jsonb_array_elements(case when jsonb_typeof(g.schedule) = 'array' then g.schedule else '[]'::jsonb end) x
          left join rooms rx on rx.id = case when jsonb_typeof(x->'roomId') = 'number' then (x->>'roomId')::int end
        ), '[]'::jsonb) as slots
      from enrollments e
      join groups g on g.id = e.group_id
      left join subjects sub on sub.id = g.subject_id
      left join teachers t on t.id = g.teacher_id
      left join rooms rg on rg.id = g.room_id
      where e.student_id = ${studentId} and e.state = 'active' and (e.end_date is null or e.end_date >= ${today}::date)
      order by g.name, g.id`),
    upcomingSessions(scope, studentId, PORTAL_LIST_CAPS.upcoming),
  ]);
  return {
    groups: groups.map((g) => ({
      group: g.group, subject: g.subject ?? null, teacher: g.teacher ?? null, startDate: g.startDate ?? null,
      slots: (g.slots ?? []).map((x) => ({ day: Number(x.day), start: String(x.start ?? ''), end: String(x.end ?? ''), room: x.room ?? null })),
    })),
    upcoming,
  };
}

/* ------------------------------------------------------------------ attendance */

export async function attendanceOf(scope: PortalReadScope, studentId: number, page: number): Promise<PortalAttendanceResponse> {
  const { conn, lang } = scope;
  const size = PORTAL_LIMITS.attendancePageSize;
  const [count, list] = await Promise.all([
    one<{ total: number }>(conn, sql`
      select count(*)::int as total from attendance a join class_sessions s on s.id = a.session_id
      where a.student_id = ${studentId} and s.state <> 'cancelled'`),
    rows<PortalAttendanceRow>(conn, sql`
      select s.date, to_char(s.start_time, 'HH24:MI') as "startTime", g.name as "group", ${subjectName(lang)} as subject,
        ${teacherName(lang)} as teacher, s.lesson_no as "lessonNo",
        case when a.status = 'absent' and ecms_covered_by(a.student_id, a.session_id) is not null then 'covered' else a.status end as status,
        (a.enrollment_id is null) as "otherGroup"
      from attendance a
      join class_sessions s on s.id = a.session_id
      join groups g on g.id = s.group_id
      left join subjects sub on sub.id = g.subject_id
      left join teachers t on t.id = coalesce(s.teacher_id, g.teacher_id)
      where a.student_id = ${studentId} and s.state <> 'cancelled'
      order by s.date desc, s.start_time desc, s.id desc
      limit ${size} offset ${(page - 1) * size}`),
  ]);
  return { rows: list, page, total: count?.total ?? 0 };
}

/* ------------------------------------------------------------------ marks, exams, results */

interface MarkSqlRow {
  date: string;
  lessonNo: number | null;
  subject: string | null;
  teacher: string | null;
  recitationScore: number | null;
  recitationMax: number | null;
  homeworkScore: number | null;
  homeworkMax: number | null;
}

export async function marksOf(scope: PortalReadScope, studentId: number): Promise<PortalMarksResponse> {
  const { conn, lang } = scope;
  const period = resultsPeriod(await loadCenter(conn), cairoToday(scope.now));
  const r = await rows<MarkSqlRow>(conn, sql`
    select s.date, s.lesson_no as "lessonNo", ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher,
      a.recitation_score as "recitationScore", a.recitation_max as "recitationMax", a.homework_score as "homeworkScore", a.homework_max as "homeworkMax"
    from attendance a
    join class_sessions s on s.id = a.session_id
    join groups g on g.id = s.group_id
    left join subjects sub on sub.id = g.subject_id
    left join teachers t on t.id = coalesce(s.teacher_id, g.teacher_id)
    where a.student_id = ${studentId} and s.state <> 'cancelled' and (a.recitation_score is not null or a.homework_score is not null)
      and s.date between ${period.from}::date and ${period.to}::date
    order by s.date desc, s.start_time desc, s.id desc
    limit ${PORTAL_LIST_CAPS.marks}`);
  return {
    rows: r.map((x) => ({
      date: x.date, lessonNo: x.lessonNo, subject: x.subject ?? null, teacher: x.teacher ?? null,
      recitation: mark(x.recitationScore, x.recitationMax), homework: mark(x.homeworkScore, x.homeworkMax),
    })),
  };
}

export async function examsOf(scope: PortalReadScope, studentId: number): Promise<PortalExamsResponse> {
  const { lang } = scope;
  const r = await rows<{ title: string; date: string; subject: string | null; teacher: string | null; max: number; score: number | null; absent: boolean }>(scope.conn, sql`
    select x.title, x.exam_date as date, ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher, x.max_score as max, er.score, er.absent
    from exam_results er
    join exams x on x.id = er.exam_id
    join groups g on g.id = x.group_id
    left join subjects sub on sub.id = g.subject_id
    left join teachers t on t.id = g.teacher_id
    where er.student_id = ${studentId} and x.published_at is not null and (er.score is not null or er.absent)
    order by x.exam_date desc, x.id desc
    limit ${PORTAL_LIST_CAPS.exams}`);
  return {
    rows: r.map((x) => {
      const score = x.score === null ? null : Number(x.score);
      const max = Number(x.max);
      return {
        title: x.title, date: x.date, subject: x.subject ?? null, teacher: x.teacher ?? null, max, score, absent: x.absent,
        percent: score === null ? null : markPercent(score, max), rating: score === null ? null : markRating(score, max),
      };
    }),
  };
}

/** Exactly the `/s/<token>` page's whitelist (buildResults with teacherId null), for this student. */
export async function resultsOf(scope: PortalReadScope, studentId: number): Promise<PortalResultsResponse> {
  const [student] = await childRows(scope.conn, [studentId], scope.lang);
  if (!student) throw portalError('portal_student_not_found');
  return buildResults(scope.conn, { id: student.id, code: student.code, name: student.name, grade: student.grade }, scope.lang, {
    teacherId: null, ...(scope.now ? { today: cairoToday(scope.now) } : {}),
  });
}

/* ------------------------------------------------------------------ LMS */

export async function lmsOf(scope: PortalReadScope, studentId: number): Promise<PortalLmsResponse> {
  const { lang } = scope;
  const r = await rows<{ month: string; course: string | null; status: LmsSyncStatus }>(scope.conn, sql`
    select to_char(r.period_month, 'YYYY-MM') as month, coalesce(r.course_name, ${subjectName(lang)}) as course, r.status
    from lms_settings ls
    join lms_subscriptions r on r.student_id = ${studentId} and r.environment = ls.environment and r.instance_id = ls.instance_id
    left join subjects sub on sub.id = r.subject_id
    where ls.id = 1
    order by r.period_month desc, r.id desc
    limit ${PORTAL_LIST_CAPS.lms}`);
  return { rows: r.map((x) => ({ month: x.month, course: x.course ?? null, status: x.status })) };
}

/* ------------------------------------------------------------------ money (showMoney only) */

export async function balanceOf(scope: PortalReadScope, studentId: number): Promise<PortalBalanceResponse> {
  const b = await studentBalance(scope.conn, studentId);
  return { dueNow: b.dueNow, overdue: b.overdue, totalOpen: b.totalOpen, nextDue: b.nextDue ?? null, credit: b.credit };
}

export async function receiptsOf(scope: PortalReadScope, studentId: number): Promise<PortalReceiptsResponse> {
  const r = await rows<{ receiptNo: string; date: string; amount: number; method: string; state: string; token: string }>(scope.conn, sql`
    select p.receipt_no as "receiptNo", p.payment_date as date, p.amount, p.method, p.state, p.public_token as token
    from payments p
    where p.student_id = ${studentId}
    order by p.payment_date desc, p.id desc
    limit ${PORTAL_LIST_CAPS.receipts}`);
  return {
    rows: r.map((x) => ({
      receiptNo: x.receiptNo, date: x.date, amount: Number(x.amount), method: x.method, state: x.state,
      receiptUrl: receiptPublicUrl(scope.tenant, x.token),
    })),
  };
}
