/**
 * A student's results «الدرجات» (marks.ts): one card per (subject, teacher) of the groups the student attended or was
 * examined in during the period, with the attendance rate, the recitation / homework / exam averages (Σ scores ÷ Σ
 * maximums) and their ratings, the latest sessions with their marks and the published exams. Built once, used by the
 * public page (`/s/<token>`, a whitelist) and the student page's «الدرجات» tab.
 *
 * Period: the academic year when it is configured and has started (to today at the latest), else the last
 * MARKS_LIMITS.recentDays days. Rules:
 * - cancelled sessions never count;
 * - the attendance rate counts the student's own groups only (enrollment_id set): (present + late + covered) ÷ all own
 *   marks, the same rule as the student page and the dashboard; visits to other groups are listed («في مجموعة أخرى»)
 *   and their marks count in the averages, but not in the rate;
 * - an absence covered by another group's session of the same lesson (ecms_covered_by) is not listed (the visit is);
 * - exams: published only; an absence is listed as «غائب» and not counted in the average.
 */
import { sql } from 'drizzle-orm';
import {
  MARKS_LIMITS, addDays, cairoToday, markPercent, markRating, renderableLogo, toHundredths,
  type AttendanceStatus, type Lang, type MarkValue, type PublicResultsData, type ResultsAverage, type ResultsExam, type ResultsSession,
  type ResultsSubject,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { loadCenter, one, rows, type CenterRow } from '../billing/sql.js';

export interface ResultsStudent {
  id: number;
  code: string;
  name: string;
  grade: string | null;
  active: boolean;
  resultsToken: string;
}

interface SessionSqlRow {
  subjectId: number;
  teacherId: number;
  subject: string | null;
  teacher: string | null;
  date: string;
  startTime: string;
  sessionId: number;
  lessonNo: number | null;
  status: AttendanceStatus;
  covered: boolean;
  own: boolean;
  recitationScore: number | null;
  recitationMax: number | null;
  homeworkScore: number | null;
  homeworkMax: number | null;
}

interface ExamSqlRow {
  subjectId: number;
  teacherId: number;
  subject: string | null;
  teacher: string | null;
  title: string;
  date: string;
  max: number;
  score: number | null;
  absent: boolean;
}

/** The period the page covers (see the module comment). */
export function resultsPeriod(center: Pick<CenterRow, 'academicYearStart' | 'academicYearEnd'>, today: string = cairoToday()): PublicResultsData['period'] {
  const start = center.academicYearStart;
  const end = center.academicYearEnd;
  if (start && end && start <= today && start <= end) return { from: start, to: end < today ? end : today, academicYear: true };
  return { from: addDays(today, -MARKS_LIMITS.recentDays), to: today, academicYear: false };
}

/** Σ scores ÷ Σ maximums of some marks (integer hundredths), or null without any. */
export function averageOf(marks: readonly MarkValue[]): ResultsAverage | null {
  if (!marks.length) return null;
  const score = marks.reduce((a, m) => a + toHundredths(m.score), 0) / 100;
  const max = marks.reduce((a, m) => a + toHundredths(m.max), 0) / 100;
  const percent = markPercent(score, max);
  const rating = markRating(score, max);
  if (percent === null || rating === null) return null;
  return { score, max, percent, rating, count: marks.length };
}

const mark = (score: number | null, max: number | null): MarkValue | null =>
  score === null || max === null ? null : { score: Number(score), max: Number(max) };

const nameExpr = (lang: Lang, ar: string, en: string) => (lang === 'en' ? sql.raw(`coalesce(${en}, ${ar})`) : sql.raw(ar));

/** The student by results token (public page) or id (staff); null when there is none. */
export async function resultsStudent(conn: TenantConn, by: { token: string } | { id: number }, lang: Lang): Promise<ResultsStudent | null> {
  const where = 'token' in by ? sql`st.results_token = ${by.token}` : sql`st.id = ${by.id}`;
  return (await one<ResultsStudent>(conn, sql`
    select st.id, st.code, ${nameExpr(lang, 'st.name_ar', 'st.name_en')} as name, ${nameExpr(lang, 'gr.name_ar', 'gr.name_en')} as grade,
      st.active, st.results_token as "resultsToken"
    from students st left join grades gr on gr.id = st.grade_id
    where ${where}`)) ?? null;
}

/**
 * The cards of a student's results. `teacherId` (a teacher-limited staff user) keeps the cards of that teacher's
 * groups only; the public page passes null.
 */
export async function buildResults(
  conn: TenantConn, student: Pick<ResultsStudent, 'id' | 'code' | 'name' | 'grade'>, lang: Lang, opts: { teacherId: number | null; today?: string } = { teacherId: null },
): Promise<PublicResultsData> {
  const center = await loadCenter(conn);
  const period = resultsPeriod(center, opts.today);
  const teacherOnly = opts.teacherId === null ? sql`true` : sql`g.teacher_id = ${opts.teacherId}`;
  const subject = nameExpr(lang, 'sub.name_ar', 'sub.name_en');
  const teacher = lang === 'en'
    ? sql`case t.title when 'mr' then 'Mr. ' when 'ms' then 'Ms. ' when 'dr' then 'Dr. ' else '' end || coalesce(t.name_en, t.name_ar)`
    : sql`case t.title when 'mr' then 'أ. ' when 'ms' then 'أ. ' when 'dr' then 'د. ' else '' end || t.name_ar`;

  const [sessions, exams] = await Promise.all([
    rows<SessionSqlRow>(conn, sql`
      select g.subject_id as "subjectId", g.teacher_id as "teacherId", ${subject} as subject, ${teacher} as teacher,
        s.date, to_char(s.start_time, 'HH24:MI') as "startTime", s.id as "sessionId", s.lesson_no as "lessonNo", a.status,
        (a.status = 'absent' and ecms_covered_by(a.student_id, a.session_id) is not null) as covered,
        (a.enrollment_id is not null) as own,
        a.recitation_score as "recitationScore", a.recitation_max as "recitationMax",
        a.homework_score as "homeworkScore", a.homework_max as "homeworkMax"
      from attendance a
      join class_sessions s on s.id = a.session_id
      join groups g on g.id = s.group_id
      join subjects sub on sub.id = g.subject_id
      join teachers t on t.id = g.teacher_id
      where a.student_id = ${student.id} and s.state <> 'cancelled'
        and s.date between ${period.from}::date and ${period.to}::date and ${teacherOnly}
      order by s.date desc, s.start_time desc, s.id desc`),
    rows<ExamSqlRow>(conn, sql`
      select g.subject_id as "subjectId", g.teacher_id as "teacherId", ${subject} as subject, ${teacher} as teacher,
        x.title, x.exam_date as date, x.max_score as max, r.score, r.absent
      from exam_results r
      join exams x on x.id = r.exam_id
      join groups g on g.id = x.group_id
      join subjects sub on sub.id = g.subject_id
      join teachers t on t.id = g.teacher_id
      where r.student_id = ${student.id} and x.published_at is not null and (r.score is not null or r.absent)
        and x.exam_date between ${period.from}::date and ${period.to}::date and ${teacherOnly}
      order by x.exam_date desc, x.id desc`),
  ]);

  interface Card {
    subject: string | null;
    teacher: string | null;
    sessions: SessionSqlRow[];
    exams: ExamSqlRow[];
  }
  const cards = new Map<string, Card>();
  const card = (r: { subjectId: number; teacherId: number; subject: string | null; teacher: string | null }): Card => {
    const key = `${r.subjectId}-${r.teacherId}`;
    let c = cards.get(key);
    if (!c) cards.set(key, (c = { subject: r.subject, teacher: r.teacher, sessions: [], exams: [] }));
    return c;
  };
  for (const r of sessions) card(r).sessions.push(r);
  for (const r of exams) card(r).exams.push(r);

  const subjects: ResultsSubject[] = [...cards.values()].map((c) => {
    const own = c.sessions.filter((r) => r.own);
    const attended = own.filter((r) => r.status === 'present' || r.status === 'late' || r.covered).length;
    const recitation = c.sessions.map((r) => mark(r.recitationScore, r.recitationMax)).filter((m): m is MarkValue => !!m);
    const homework = c.sessions.map((r) => mark(r.homeworkScore, r.homeworkMax)).filter((m): m is MarkValue => !!m);
    const scored = c.exams.filter((x) => x.score !== null).map((x) => ({ score: Number(x.score), max: Number(x.max) }));
    const listed: ResultsSession[] = c.sessions.filter((r) => !r.covered).slice(0, MARKS_LIMITS.latestSessions).map((r) => ({
      date: r.date, lessonNo: r.lessonNo, status: r.status, recitation: mark(r.recitationScore, r.recitationMax),
      homework: mark(r.homeworkScore, r.homeworkMax), otherGroup: !r.own,
    }));
    const examResults: ResultsExam[] = c.exams.map((x) => ({
      title: x.title, date: x.date, max: Number(x.max), score: x.score === null ? null : Number(x.score), absent: x.absent,
      percent: x.score === null ? null : markPercent(Number(x.score), Number(x.max)),
      rating: x.score === null ? null : markRating(Number(x.score), Number(x.max)),
    }));
    return {
      subject: c.subject, teacher: c.teacher,
      attendanceRate: own.length ? Math.floor((attended * 1000) / own.length) / 10 : null,
      attended, marked: own.length,
      recitation: averageOf(recitation), homework: averageOf(homework), exams: averageOf(scored),
      sessions: listed, examResults,
    };
  });
  const collator = new Intl.Collator(lang === 'en' ? 'en' : 'ar');
  subjects.sort((a, b) => collator.compare(a.subject ?? '', b.subject ?? '') || collator.compare(a.teacher ?? '', b.teacher ?? ''));

  return {
    center: { nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl) },
    student: { code: student.code, name: student.name, grade: student.grade },
    period,
    subjects,
  };
}

/** GET /api/public/results/:token: the whitelisted results, or null for an unknown token or an archived student. */
export async function publicResultsData(conn: TenantConn, token: string, lang: Lang): Promise<PublicResultsData | null> {
  const student = await resultsStudent(conn, { token }, lang);
  if (!student || !student.active) return null;
  return buildResults(conn, student, lang, { teacherId: null });
}
