/**
 * Guests on an attendance sheet — a student from another group (or a member whose enrollment is not running) marked on
 * a session as a FREE make-up visit (settlement.ts never charges them) — and the sessions running in parallel with it.
 *
 * «A session with several groups» is not modelled: it is inferred as other groups' sessions on the same date whose
 * times overlap and that have the same effective teacher (session substitute, else the group's) or the same effective
 * room. Two times overlap when each starts before the other ends (back-to-back sessions do not).
 *
 * Scope: a teacher-limited user only reaches sessions of their own groups (or where they substitute); any OTHER
 * session or group in a result is `hidden` (no ids, names, subject, teacher or room — the UI says «مجموعة أخرى»).
 * Nothing here carries money.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  GUEST_WARNING_CODES, cairoToday, toLatinDigits, weekdayOf,
  type CoveredBy, type GuestCheckResponse, type GuestLessonInfo, type RejectedMark, type GuestConflict, type GuestMarkedElsewhere, type GuestOwnGroup,
  type GuestWarningCode, type Lang, type L, type OverlapSession, type ParallelSession,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { subjectName, teacherFilter, teacherName } from './session-cards.js';
import { sessionCancelled, sessionNotFound } from './settlement.js';

export const GUEST_MSG = {
  studentNotFound: { ar: 'هذا الطالب غير موجود', en: 'Student not found' },
  studentArchived: { ar: 'هذا الطالب مؤرشف، استعده من الأرشيف أولًا', en: 'This student is archived' },
  studentInactive: { ar: 'هذا الطالب غير مستمر (موقوف أو منسحب أو متخرج)', en: 'This student is not active' },
} satisfies Record<string, L>;

export const studentNotFound = () => apiError(404, 'student_not_found', GUEST_MSG.studentNotFound);
export const studentArchived = () => apiError(409, 'student_archived', GUEST_MSG.studentArchived);
export const studentInactive = () => apiError(409, 'student_inactive', GUEST_MSG.studentInactive);

const gradeName = (lang: Lang): SQL => (lang === 'en' ? sql`coalesce(gr.name_en, gr.name_ar)` : sql`coalesce(gr.short_ar, gr.name_ar)`);

/** In the user's scope (aliases x = class_sessions, g = groups): own group or substitute; null = everything. */
const inScope = (teacherId: number | null): SQL => (teacherId === null ? sql`true` : sql`(g.teacher_id = ${teacherId} or x.teacher_id = ${teacherId})`);

/** OverlapSession columns of a session x of group g (+ "inScope"). */
const overlapCols = (lang: Lang, teacherId: number | null): SQL => sql`
  ${inScope(teacherId)} as "inScope", x.id as "sessionId", x.group_id as "groupId", g.name as "groupName", x.date,
  to_char(x.start_time, 'HH24:MI') as "startTime", to_char(x.end_time, 'HH24:MI') as "endTime",
  ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher, r.name as room`;

const overlapJoins = sql`
  join groups g on g.id = x.group_id
  left join subjects sub on sub.id = g.subject_id
  left join teachers t on t.id = coalesce(x.teacher_id, g.teacher_id)
  left join rooms r on r.id = coalesce(x.room_id, g.room_id)`;

type ScopedRow<T extends OverlapSession> = Omit<T, 'hidden'> & { inScope: boolean };

/** Out of scope: keep the date and times only. */
function mask<T extends OverlapSession>(r: ScopedRow<T>): T {
  const { inScope: visible, ...rest } = r;
  return (visible
    ? { ...rest, hidden: false }
    : { ...rest, sessionId: null, groupId: null, groupName: null, subject: null, teacher: null, room: null, hidden: true }) as unknown as T;
}

/**
 * Other groups' sessions on the same date overlapping `sessionId` in time (cancelled ones excluded) with the same
 * effective teacher or room. `filter` drops those outside a teacher-limited user's scope (sheet header); `mask`
 * keeps them hidden (guest check: the warning still counts them).
 */
export async function parallelSessions(
  conn: TenantConn, sessionId: number, teacherId: number | null, lang: Lang, scope: 'filter' | 'mask',
): Promise<ParallelSession[]> {
  const list = await rows<ScopedRow<ParallelSession>>(conn, sql`
    with cur as (
      select s.id, s.group_id, s.date, s.start_time, s.end_time,
        coalesce(s.teacher_id, g.teacher_id) as teacher_id, coalesce(s.room_id, g.room_id) as room_id
      from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId}
    )
    select ${overlapCols(lang, teacherId)},
      coalesce(coalesce(x.teacher_id, g.teacher_id) = cur.teacher_id, false) as "sameTeacher",
      coalesce(coalesce(x.room_id, g.room_id) = cur.room_id, false) as "sameRoom"
    from cur
    join class_sessions x on x.date = cur.date and x.id <> cur.id and x.group_id <> cur.group_id and x.state <> 'cancelled'
      and x.start_time < cur.end_time and cur.start_time < x.end_time
    ${overlapJoins}
    where (coalesce(x.teacher_id, g.teacher_id) = cur.teacher_id or coalesce(x.room_id, g.room_id) = cur.room_id)
      ${scope === 'filter' && teacherId !== null ? sql`and ${inScope(teacherId)}` : sql``}
    order by x.start_time, g.name, x.id`);
  return list.map(mask);
}

interface CurrentSession {
  id: number;
  groupId: number;
  date: string;
  startTime: string;
  endTime: string;
  state: string;
  subjectId: number;
  gradeId: number;
  /** the group's teacher (equivalent groups: same teacher, subject and grade) */
  groupTeacherId: number;
  lessonNo: number | null;
  subject: string | null;
  grade: string | null;
}

interface StudentRow {
  id: number;
  code: string;
  name: string;
  nameAr: string;
  phone: string | null;
  guardianPhone: string | null;
  guardianName: string | null;
  whatsapp: string | null;
  gradeId: number | null;
  grade: string | null;
  status: string;
  active: boolean;
}

/** Scan text / typed code → the code as stored: Arabic-Indic digits read as Latin, trimmed. */
export const normalizeCode = (raw: string): string => toLatinDigits(raw).trim();

/** By id, or by code: the exact code first (unique index), then case-insensitively («st00012» typed for ST00012). */
async function findStudent(conn: TenantConn, q: { studentId?: number; code?: string }, lang: Lang): Promise<StudentRow | undefined> {
  const find = (where: SQL) => one<StudentRow>(conn, sql`
    select st.id, st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.name_ar as "nameAr",
      st.phone, st.guardian_phone as "guardianPhone", st.guardian_name as "guardianName", st.whatsapp,
      st.grade_id as "gradeId", ${gradeName(lang)} as grade, st.status, st.active
    from students st left join grades gr on gr.id = st.grade_id
    where ${where}
    order by st.id limit 1`);
  if (q.studentId != null) return find(sql`st.id = ${q.studentId}`);
  const code = normalizeCode(q.code ?? '');
  return (await find(sql`st.code = ${code}`)) ?? find(sql`lower(st.code) = lower(${code})`);
}

/**
 * GET /api/sessions/:id/guest-check — the student (by id, or by code / scan text) and what the user should know before
 * marking them on this session as a guest. 404 unknown session (or outside the teacher's scope) / student; 409
 * cancelled session, archived or inactive student. A member gets `memberState: 'member'` and no warnings.
 * `contacts`: the user may read students (`student:read`) — otherwise the phones and guardian name are null, exactly
 * like the sheet's rows.
 */
export async function guestCheck(
  conn: TenantConn, sessionId: number, q: { studentId?: number; code?: string }, teacherId: number | null, lang: Lang,
  opts: { contacts: boolean } = { contacts: true },
): Promise<GuestCheckResponse> {
  const cur = await one<CurrentSession>(conn, sql`
    select s.id, s.group_id as "groupId", s.date, to_char(s.start_time, 'HH24:MI') as "startTime",
      to_char(s.end_time, 'HH24:MI') as "endTime", s.state, g.subject_id as "subjectId", g.grade_id as "gradeId",
      g.teacher_id as "groupTeacherId", s.lesson_no as "lessonNo", ${subjectName(lang)} as subject, ${gradeName(lang)} as grade
    from class_sessions s join groups g on g.id = s.group_id
    left join subjects sub on sub.id = g.subject_id left join grades gr on gr.id = g.grade_id
    where s.id = ${sessionId} and ${teacherFilter(teacherId)}`);
  if (!cur) throw sessionNotFound();
  if (cur.state === 'cancelled') throw sessionCancelled();

  const st = await findStudent(conn, q, lang);
  if (!st) throw studentNotFound();
  if (!st.active) throw studentArchived();
  if (st.status !== 'active') throw studentInactive();
  const { gradeId: studentGradeId, status: _s, active: _a, ...found } = st;
  const student = opts.contacts ? found : { ...found, phone: null, guardianPhone: null, guardianName: null, whatsapp: null };
  const target = { subject: cur.subject, grade: cur.grade };

  // the enrollment in this group that says most: running on the session date, then open ones, then the latest
  const enr = await one<{ state: GuestCheckResponse['enrollmentState']; covers: boolean }>(conn, sql`
    select e.state, (e.state = 'active' and e.start_date <= ${cur.date}::date and (e.end_date is null or e.end_date >= ${cur.date}::date)) as covers
    from enrollments e where e.group_id = ${cur.groupId} and e.student_id = ${st.id}
    order by covers desc, (e.state in ('active', 'suspended', 'waitlist')) desc, e.id desc limit 1`);
  if (enr?.covers) {
    return {
      student, memberState: 'member', enrollmentState: null, target, groups: [], conflicts: [], markedElsewhere: [], parallelSessions: [],
      lessonAttended: [], lesson: null, warnings: [],
    };
  }

  const overlaps = (alias: string) => sql`${sql.raw(alias)}.start_time < ${cur.endTime}::time and ${cur.startTime}::time < ${sql.raw(alias)}.end_time`;
  /** the student's active enrollment in group `groupRef` running on the session date */
  const enrolledOnDate = (groupRef: SQL) => sql`exists (
    select 1 from enrollments e where e.group_id = ${groupRef} and e.student_id = ${st.id} and e.state = 'active'
      and e.start_date <= ${cur.date}::date and (e.end_date is null or e.end_date >= ${cur.date}::date))`;

  /** a group equivalent to this session's (alias g): same group teacher, subject and grade — the same lessons */
  const equivalentGroup = sql`g.teacher_id = ${cur.groupTeacherId} and g.subject_id = ${cur.subjectId} and g.grade_id = ${cur.gradeId}`;
  /** a session (alias x) of this lesson: same number, not cancelled, within 90 days (numbers restart every year) */
  const sameLesson = sql`x.lesson_no = ${cur.lessonNo}::smallint and x.state <> 'cancelled'
    and x.date between ${cur.date}::date - 90 and ${cur.date}::date + 90`;
  const none = Promise.resolve([]);

  const [groups, sessionConflicts, slotConflicts, markedElsewhere, parallel, lessonOwn, lessonAttended] = await Promise.all([
    // the student's own active groups (this one excluded), compared with this group
    rows<ScopedGroup>(conn, sql`
      select ${teacherId === null ? sql`true` : sql`g.teacher_id = ${teacherId}`} as "inScope", g.id as "groupId", g.name,
        ${subjectName(lang)} as subject, ${gradeName(lang)} as grade,
        (g.subject_id = ${cur.subjectId}) as "sameSubject", (g.grade_id = ${cur.gradeId}) as "sameGrade",
        (${equivalentGroup}) as equivalent
      from groups g left join subjects sub on sub.id = g.subject_id left join grades gr on gr.id = g.grade_id
      where g.id <> ${cur.groupId} and g.state <> 'closed' and g.active
        and exists (select 1 from enrollments e where e.group_id = g.id and e.student_id = ${st.id} and e.state = 'active'
          and (e.end_date is null or e.end_date >= ${cur.date}::date))
      order by g.name, g.id`),
    // time_conflict: a session of one of the student's groups overlapping this one
    rows<ScopedRow<GuestConflict>>(conn, sql`
      select ${overlapCols(lang, teacherId)}, 'session' as source
      from class_sessions x ${overlapJoins}
      where x.date = ${cur.date}::date and x.group_id <> ${cur.groupId} and x.state <> 'cancelled' and ${overlaps('x')}
        and ${enrolledOnDate(sql`x.group_id`)}
      order by x.start_time, g.name, x.id`),
    // time_conflict: a weekly slot of one of the student's groups on this date whose session is not generated yet
    // (same rules as ensureSessionsForDate: active group running on the date, not a holiday, no session on the slot).
    // Only today and later: past days are history (generation never back-fills them; today's schedule says nothing
    // about what a group did then).
    cur.date < cairoToday() ? Promise.resolve([]) : rows<ScopedRow<GuestConflict>>(conn, sql`
      select ${teacherId === null ? sql`true` : sql`g.teacher_id = ${teacherId}`} as "inScope", null::int as "sessionId", g.id as "groupId",
        g.name as "groupName", ${cur.date}::date as "date", to_char((sl->>'start')::time, 'HH24:MI') as "startTime",
        to_char((sl->>'end')::time, 'HH24:MI') as "endTime", ${subjectName(lang)} as subject, ${teacherName(lang)} as teacher,
        r.name as room, 'schedule' as source
      from groups g
      cross join lateral jsonb_array_elements(g.schedule) sl
      left join subjects sub on sub.id = g.subject_id
      left join teachers t on t.id = g.teacher_id
      left join rooms r on r.id = coalesce(nullif(sl->>'roomId', '')::int, g.room_id)
      where g.id <> ${cur.groupId} and g.state = 'active' and g.active
        and (sl->>'day')::int = ${weekdayOf(cur.date)}
        and g.start_date <= ${cur.date}::date and (g.end_date is null or g.end_date >= ${cur.date}::date)
        and not exists (select 1 from center_settings c where c.id = 1 and ${cur.date}::date = any(c.holidays))
        and not exists (select 1 from class_sessions x where x.group_id = g.id and x.date = ${cur.date}::date and x.start_time = (sl->>'start')::time)
        and (sl->>'start')::time < ${cur.endTime}::time and ${cur.startTime}::time < (sl->>'end')::time
        and ${enrolledOnDate(sql`g.id`)}
      order by (sl->>'start')::time, g.name, g.id`),
    // already_marked_elsewhere: present / late the same day in an overlapping session (absent / excused = not there)
    rows<ScopedRow<GuestMarkedElsewhere>>(conn, sql`
      select ${overlapCols(lang, teacherId)}, a.status
      from attendance a join class_sessions x on x.id = a.session_id ${overlapJoins}
      where a.student_id = ${st.id} and a.session_date = ${cur.date}::date and a.session_id <> ${cur.id}
        and a.status in ('present', 'late') and x.state <> 'cancelled' and ${overlaps('x')}
      order by x.start_time, x.id`),
    parallelSessions(conn, cur.id, teacherId, lang, 'mask'),
    // lesson: the student's own equivalent group's session of this lesson (the one this visit will cover), nearest first
    cur.lessonNo === null ? none : rows<Omit<CoveredBy, 'hidden'> & { inScope: boolean }>(conn, sql`
      select ${inScope(teacherId)} as "inScope", x.id as "sessionId", g.name as "groupName", x.date,
        to_char(x.start_time, 'HH24:MI') as "startTime", x.lesson_no as "lessonNo"
      from class_sessions x join groups g on g.id = x.group_id
      where ${sameLesson} and g.id <> ${cur.groupId} and ${equivalentGroup}
        and exists (select 1 from enrollments e where e.group_id = g.id and e.student_id = ${st.id} and e.state = 'active'
          and e.start_date <= x.date and (e.end_date is null or e.end_date >= x.date))
      order by abs(x.date - ${cur.date}::date), x.date, x.id
      limit 1`),
    // lesson_already_attended: present / late in a session of this lesson (any equivalent group, this one included)
    cur.lessonNo === null ? none : rows<ScopedRow<GuestMarkedElsewhere>>(conn, sql`
      select ${overlapCols(lang, teacherId)}, a.status
      from attendance a join class_sessions x on x.id = a.session_id ${overlapJoins}
      where a.student_id = ${st.id} and a.status in ('present', 'late') and x.id <> ${cur.id} and ${sameLesson} and ${equivalentGroup}
      order by x.date desc, x.id`),
  ]);

  const ownGroups = groups.map(maskGroup);
  const conflicts = [...sessionConflicts, ...slotConflicts].map((r) => mask<GuestConflict>(r))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const marked = markedElsewhere.map((r) => mask<GuestMarkedElsewhere>(r));
  const attended = lessonAttended.map((r) => mask<GuestMarkedElsewhere>(r));
  const lesson = lessonInfo(cur.lessonNo, groups.some((g) => g.equivalent), lessonOwn[0]);

  const w = new Set<GuestWarningCode>([enr ? 'inactive_member' : 'not_enrolled']);
  if (conflicts.length) w.add('time_conflict');
  if (marked.length) w.add('already_marked_elsewhere');
  if (attended.length) w.add('lesson_already_attended');
  if (ownGroups.length) {
    if (!ownGroups.some((g) => g.sameSubject)) w.add('other_subject');
    if (!ownGroups.some((g) => g.sameGrade)) w.add('other_grade');
  } else if (studentGradeId != null && studentGradeId !== cur.gradeId) {
    // no group to compare with: the student's own grade
    w.add('other_grade');
  }
  if (parallel.length) w.add('parallel_session');

  return {
    student,
    memberState: enr ? 'inactive_member' : 'not_member',
    enrollmentState: enr?.state ?? null,
    target,
    groups: ownGroups,
    conflicts,
    markedElsewhere: marked,
    parallelSessions: parallel,
    lessonAttended: attended,
    lesson,
    warnings: GUEST_WARNING_CODES.filter((c) => w.has(c)),
  };
}

/**
 * What this visit means for the student's own group: none of their groups is equivalent → it will not count; this
 * session has no lesson number → number it first; their equivalent group has a session of this lesson → it counts for
 * that one (masked outside a teacher's scope); otherwise it will count once one is numbered so.
 */
function lessonInfo(
  lessonNo: number | null, hasEquivalent: boolean, own: (Omit<CoveredBy, 'hidden'> & { inScope: boolean }) | undefined,
): GuestLessonInfo {
  if (!hasEquivalent) return { kind: 'not_equivalent' };
  if (lessonNo === null) return { kind: 'no_number' };
  if (!own) return { kind: 'pending', lessonNo };
  const { inScope: visible, ...session } = own;
  return {
    kind: 'counts', lessonNo,
    session: visible ? { ...session, hidden: false } : { ...session, sessionId: null, groupName: null, hidden: true },
  };
}

type ScopedGroup = Omit<GuestOwnGroup, 'hidden'> & { inScope: boolean };

function maskGroup(g: ScopedGroup): GuestOwnGroup {
  const { inScope: visible, ...rest } = g;
  return visible ? { ...rest, hidden: false } : { ...rest, groupId: null, name: null, subject: null, hidden: true };
}

interface GuestRow {
  id: number;
  active: boolean;
  status: string;
  member: boolean;
  marked: boolean;
}

/**
 * Sheet save guard (inside the save transaction, after the session row lock): a mark for a student who is not a member
 * of the session's group on its date and has no mark on this session yet is a NEW guest. New guests that are archived
 * or not active are refused (student_archived / student_inactive), and the others must be in `confirmed`
 * (guest_unconfirmed) — a mistyped scan never adds a stray student. Re-saving a sheet with existing guests passes.
 * Returns the refused marks; the caller saves the rest (one bad row never blocks the sheet).
 */
export async function rejectedGuests(
  tx: TenantConn, s: { id: number; groupId: number; date: string }, studentIds: readonly number[], confirmed: ReadonlySet<number>,
): Promise<RejectedMark[]> {
  return (await classifyGuests(tx, s, studentIds, confirmed)).rejected;
}

/** rejectedGuests, plus the NEW guests that pass (confirmed, active, not marked on this session before). */
export async function classifyGuests(
  tx: TenantConn, s: { id: number; groupId: number; date: string }, studentIds: readonly number[], confirmed: ReadonlySet<number>,
): Promise<{ rejected: RejectedMark[]; newGuests: number[] }> {
  if (!studentIds.length) return { rejected: [], newGuests: [] };
  const list = await rows<GuestRow>(tx, sql`
    select st.id, st.active, st.status,
      exists (select 1 from enrollments e where e.group_id = ${s.groupId} and e.student_id = st.id and e.state = 'active'
        and e.start_date <= ${s.date}::date and (e.end_date is null or e.end_date >= ${s.date}::date)) as member,
      exists (select 1 from attendance a where a.session_id = ${s.id} and a.student_id = st.id) as marked
    from students st where st.id = any(${pgArray(studentIds)}::int[])`);
  const out: RejectedMark[] = [];
  const newGuests: number[] = [];
  for (const r of list) {
    if (r.member || r.marked) continue;
    if (!r.active) out.push({ studentId: r.id, code: 'student_archived' });
    else if (r.status !== 'active') out.push({ studentId: r.id, code: 'student_inactive' });
    else if (!confirmed.has(r.id)) out.push({ studentId: r.id, code: 'guest_unconfirmed' });
    else newGuests.push(r.id);
  }
  return { rejected: out.sort((a, b) => a.studentId - b.studentId), newGuests: newGuests.sort((a, b) => a - b) };
}
