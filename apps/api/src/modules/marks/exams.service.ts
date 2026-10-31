/**
 * Exams «الاختبارات» (@ecms/shared marks.ts; docs/CONTRACTS.md «Marks»): one exam per group, created at once in
 * several equivalent groups (same teacher, subject and grade: they share a `series_key`), its sheet (the members on
 * the exam date plus anyone who already has a result), the batched results save under the exam's row lock, and
 * publishing — students and guardians never see an exam that is not published.
 *
 * Teacher scope: a teacher-limited user only reaches exams of their own groups (the GROUP's teacher, never a session
 * substitute); anything else is a 404, like the engine's record rule on the `exam` model.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import {
  EXAM_ERRORS, EXAM_KINDS, cairoToday, canLogReminder, canSendResults,
  type AttendanceStatus, type CreateExamsResponse, type ExamGroupOption, type ExamPublishResponse, type ExamResultRejectCode, type ExamSheet,
  type ExamSheetRow, type Lang, type PermUser, type ReminderKind, type ReminderLastWa, type SaveExamResultsResponse,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { apiError, tableError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { diffChanges } from '../../registry/write/audit.js';
import { subjectName, teacherName } from '../attendance/session-cards.js';
import { audit } from '../billing/ledger.js';
import { one, pgArray, rows, toIso } from '../billing/sql.js';
import { hasTwoDecimals, type CreateExamsInput, type SaveExamResultsInput } from './exams.schemas.js';
import { resultsPublicUrl } from './results-link.js';
import { membersOn } from './roster.js';
import { runWaAutoHook } from '../../whatsapp/contracts.js';
import { portalPushEvent } from '../push/hooks.js';
import { lastWaSql, sentOk, withLastWaKinds } from '../reminders/reminders.service.js';

export interface Actor {
  userId: number | null;
  ip: string | null;
}

/** In a teacher-limited user's scope (alias g = groups): the group's own teacher; null = everything. */
const inScope = (teacherId: number | null): SQL => (teacherId === null ? sql`true` : sql`g.teacher_id = ${teacherId}`);

/** Grade name in the UI language (alias gr = grades). */
const gradeName = (lang: Lang): SQL => (lang === 'en' ? sql`coalesce(gr.name_en, gr.name_ar)` : sql`gr.name_ar`);

export const examNotFound = () => tableError(EXAM_ERRORS, 'exam_not_found');
const groupNotFound = () => apiError(404, 'group_not_found', { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' });

/* ------------------------------------------------------------------ equivalent groups */

/**
 * GET API.exams.groups?groupId= — the group itself first, then the other groups of the same teacher, subject and grade
 * in the user's scope; closed and archived groups are left out (an exam cannot be created in them). 404 when the group
 * does not exist or is outside the scope.
 */
export async function examGroups(conn: TenantConn, groupId: number, teacherId: number | null, lang: Lang): Promise<ExamGroupOption[]> {
  const g0 = await one<{ id: number }>(conn, sql`select g.id from groups g where g.id = ${groupId} and ${inScope(teacherId)}`);
  if (!g0) throw groupNotFound();
  const today = cairoToday();
  return rows<ExamGroupOption>(conn, sql`
    with g0 as (select id, teacher_id, subject_id, grade_id from groups where id = ${groupId})
    select g.id as "groupId", g.name, ${subjectName(lang)} as subject, ${gradeName(lang)} as grade, ${teacherName(lang)} as teacher,
      (g.id = g0.id) as current,
      (select count(*)::int from (${membersOn(sql`g.id`, today)}) m) as members
    from g0
    join groups g on g.teacher_id = g0.teacher_id and g.subject_id = g0.subject_id and g.grade_id = g0.grade_id
    left join subjects sub on sub.id = g.subject_id
    left join grades gr on gr.id = g.grade_id
    left join teachers t on t.id = g.teacher_id
    where g.state <> 'closed' and g.active and ${inScope(teacherId)}
    order by (g.id = g0.id) desc, g.name, g.id`);
}

/* ------------------------------------------------------------------ create */

/**
 * POST API.exams.create — the same exam in every requested group, one `series_key` for all the copies. Every group must
 * be in the user's scope, open (not closed, not archived) and equivalent to the first one (same teacher, subject and
 * grade): otherwise 422 exam_groups_invalid (details.groupIds) and nothing is created. Each copy is audited.
 * Phase 9 (L-Q1's create helper): `opts.seriesKey` adds the copies to an EXISTING series (a quiz linked to «الاختبارات»
 * that gains a group keeps one series for its exams; learning/quiz/exam-link.ts checks the equivalence with the series'
 * groups itself); absent = a new series, exactly as before.
 */
export async function createExams(
  tx: TenantConn, input: CreateExamsInput, teacherId: number | null, actor: Actor, opts: { seriesKey?: string } = {},
): Promise<CreateExamsResponse> {
  // FOR SHARE: a group cannot be closed or re-assigned while its exam is created
  const groups = await rows<{ id: number; name: string; teacherId: number; subjectId: number; gradeId: number; state: string; active: boolean }>(tx, sql`
    select g.id, g.name, g.teacher_id as "teacherId", g.subject_id as "subjectId", g.grade_id as "gradeId", g.state, g.active
    from groups g where g.id = any(${pgArray(input.groupIds)}::int[]) and ${inScope(teacherId)}
    order by g.id
    for share of g`);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const first = byId.get(input.groupIds[0]!);
  const invalid = input.groupIds.filter((id) => {
    const g = byId.get(id);
    return !g || !first || g.state === 'closed' || !g.active
      || g.teacherId !== first.teacherId || g.subjectId !== first.subjectId || g.gradeId !== first.gradeId;
  });
  if (invalid.length) throw tableError(EXAM_ERRORS, 'exam_groups_invalid', { groupIds: invalid });

  const seriesKey = opts.seriesKey ?? randomUUID();
  const created = await rows<{ id: number; groupId: number }>(tx, sql`
    insert into exams (group_id, title, exam_date, max_score, series_key, notes, created_by, updated_by)
    select v.group_id, ${input.title}, ${input.examDate}::date, ${input.maxScore}::numeric, ${seriesKey}::uuid, ${input.notes},
      ${actor.userId}::int, ${actor.userId}::int
    from unnest(${pgArray(input.groupIds)}::int[]) with ordinality as v(group_id, n)
    order by v.n
    returning id, group_id as "groupId"`);
  const idOf = new Map(created.map((c) => [c.groupId, c.id]));
  const exams = input.groupIds.map((groupId) => ({ id: idOf.get(groupId)!, groupId, groupName: byId.get(groupId)!.name }));
  for (const e of exams) {
    await audit(tx, {
      userId: actor.userId, model: 'exam', recordId: e.id, action: 'create', ip: actor.ip,
      changes: diffChanges(null, {
        title: input.title, groupId: e.groupId, examDate: input.examDate, maxScore: input.maxScore, notes: input.notes, seriesKey,
      }),
    });
  }
  return { seriesKey, exams };
}

/* ------------------------------------------------------------------ the sheet */

/** What the user may see on the sheet besides the roster (the same switches as the attendance sheet). */
export interface ExamSheetVisibility {
  /** phones / guardian (student:read) */
  contacts: boolean;
  /** the signed-in user: results links (result:send) and lastSent (the kinds they may log) */
  user: PermUser;
  tenant: Pick<TenantRecord, 'slug'>;
}

type ExamHead = ExamSheet['exam'];

type SheetSqlRow = Omit<ExamSheetRow, 'resultsUrl' | 'lastSent' | 'lastWa'> & {
  resultsToken: string;
  sentExam: Date | string | null;
  sentExamStudent: Date | string | null;
  waExam: ReminderLastWa | null;
  waExamStudent: ReminderLastWa | null;
};

/** GET API.exams.sheet(id) — 404 exam_not_found when the exam does not exist or is outside the teacher's scope. */
export async function examSheet(
  conn: TenantConn, examId: number, teacherId: number | null, lang: Lang, see: ExamSheetVisibility,
): Promise<ExamSheet> {
  const head = await one<Omit<ExamHead, 'publishedAt'> & { publishedAt: Date | string | null }>(conn, sql`
    select x.id, x.group_id as "groupId", g.name as "groupName", ${subjectName(lang)} as subject, sub.name_ar as "subjectAr",
      ${gradeName(lang)} as grade, ${teacherName(lang)} as teacher, x.title, x.exam_date as "examDate", x.max_score as "maxScore",
      x.notes, x.series_key as "seriesKey", x.published_at as "publishedAt", pu.name as "publishedBy",
      (select s.id from class_sessions s where s.group_id = x.group_id and s.date = x.exam_date and s.state <> 'cancelled'
        order by s.start_time, s.id limit 1) as "sessionId"
    from exams x
    join groups g on g.id = x.group_id
    left join subjects sub on sub.id = g.subject_id
    left join grades gr on gr.id = g.grade_id
    left join teachers t on t.id = g.teacher_id
    left join users pu on pu.id = x.published_by
    where x.id = ${examId} and ${inScope(teacherId)}`);
  if (!head) throw examNotFound();

  const [siblings, list] = await Promise.all([
    rows<{ id: number; groupId: number; groupName: string; publishedAt: Date | string | null }>(conn, sql`
      select x.id, x.group_id as "groupId", g.name as "groupName", x.published_at as "publishedAt"
      from exams x join groups g on g.id = x.group_id
      where x.series_key = ${head.seriesKey}::uuid and x.id <> ${examId} and ${inScope(teacherId)}
      order by g.name, x.id`),
    rows<SheetSqlRow>(conn, sql`
      with members as (${membersOn(head.groupId, head.examDate)}),
      res as (select student_id, score, absent, note from exam_results where exam_id = ${examId}),
      ids as (select student_id from members union select student_id from res),
      day as (select s.id from class_sessions s where s.group_id = ${head.groupId} and s.date = ${head.examDate}::date and s.state <> 'cancelled')
      select st.id as "studentId", st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.name_ar as "nameAr",
        ${see.contacts
          ? sql`st.phone, st.guardian_phone as "guardianPhone", st.guardian_name as "guardianName", st.whatsapp,`
          : sql`null as phone, null as "guardianPhone", null as "guardianName", null as whatsapp,`}
        (m.student_id is not null) as member,
        (select a.status from attendance a join class_sessions s on s.id = a.session_id
          where a.student_id = st.id and a.session_id in (select id from day) order by s.start_time, s.id limit 1) as attendance,
        r.score, coalesce(r.absent, false) as absent, r.note, st.results_token as "resultsToken",
        (select max(l.sent_at) from reminder_log l where l.kind = 'exam' and l.student_id = st.id and l.ref->>'examId' = ${String(examId)} and ${sentOk('l')}) as "sentExam",
        (select max(l.sent_at) from reminder_log l where l.kind = 'exam_student' and l.student_id = st.id and l.ref->>'examId' = ${String(examId)} and ${sentOk('l')}) as "sentExamStudent",
        ${lastWaSql((r) => sql`${sql.raw(r)}.kind = 'exam' and ${sql.raw(r)}.student_id = st.id and ${sql.raw(r)}.ref->>'examId' = ${String(examId)}`)} as "waExam",
        ${lastWaSql((r) => sql`${sql.raw(r)}.kind = 'exam_student' and ${sql.raw(r)}.student_id = st.id and ${sql.raw(r)}.ref->>'examId' = ${String(examId)}`)} as "waExamStudent"
      from ids
      join students st on st.id = ids.student_id
      left join members m on m.student_id = st.id
      left join res r on r.student_id = st.id
      order by (m.student_id is null), st.name_ar, st.id`),
  ]);

  const mayLink = canSendResults(see.user);
  const loggable = EXAM_KINDS.filter((k) => canLogReminder(see.user, k));
  return {
    exam: { ...head, publishedAt: toIso(head.publishedAt) },
    siblings: siblings.map((s) => ({ ...s, publishedAt: toIso(s.publishedAt) })),
    rows: list.map(({ resultsToken, sentExam, sentExamStudent, waExam, waExamStudent, ...r }) => {
      const sent: Partial<Record<ReminderKind, string | null>> = { exam: toIso(sentExam), exam_student: toIso(sentExamStudent) };
      const wa: Partial<Record<ReminderKind, ReminderLastWa | null>> = { exam: waExam, exam_student: waExamStudent };
      const lastSent: Partial<Record<ReminderKind, string>> = {};
      const lastWa: Partial<Record<ReminderKind, ReminderLastWa>> = {};
      for (const k of loggable) {
        const at = sent[k];
        if (at) lastSent[k] = at;
        const w = wa[k];
        if (w) lastWa[k] = w;
      }
      return withLastWaKinds({ ...r, attendance: r.attendance as AttendanceStatus | null, resultsUrl: mayLink ? resultsPublicUrl(see.tenant, resultsToken) : null, lastSent }, lastWa);
    }),
  };
}

/* ------------------------------------------------------------------ results */

/** The exam row, locked (first in the lock order of every exam write); 404 outside the teacher's scope. */
async function lockExam(tx: TenantConn, examId: number, teacherId: number | null) {
  const x = await one<{ id: number; groupId: number; examDate: string; maxScore: number; publishedAt: Date | string | null; publishedBy: number | null }>(tx, sql`
    select x.id, x.group_id as "groupId", x.exam_date as "examDate", x.max_score as "maxScore", x.published_at as "publishedAt",
      x.published_by as "publishedBy"
    from exams x join groups g on g.id = x.group_id
    where x.id = ${examId} and ${inScope(teacherId)}
    for update of x`);
  if (!x) throw examNotFound();
  return x;
}

/** Last row per student wins (a double save in the UI must not fail the batch). */
function dedupe<T extends { studentId: number }>(list: readonly T[]): T[] {
  const m = new Map<number, T>();
  for (const x of list) m.set(x.studentId, x);
  return [...m.values()];
}

/**
 * PUT API.exams.results(id) — up to MARKS_LIMITS.examResultsMax rows, under the exam's row lock (so the maximum checked
 * here is the one stored: lowering it waits for this save, and this save for it). Per row:
 * - not a member on the exam date and no result yet → rejected `not_on_sheet`;
 * - absent and a score → `absent_with_score`; a score < 0, over the maximum or with more than 2 decimals → `out_of_range`;
 * - an omitted `note` keeps the stored one (null / '' clears it): the reception screen sends the score alone;
 * - no score, not absent and no note (the one sent, or the stored one kept) → the student's result is deleted;
 * - anything else is stored (marked_by = the user; an unchanged row is not rewritten).
 * The other rows are saved whatever is rejected.
 */
export async function saveExamResults(
  tx: TenantConn, examId: number, input: SaveExamResultsInput['results'], teacherId: number | null, actor: Actor,
): Promise<SaveExamResultsResponse> {
  const x = await lockExam(tx, examId, teacherId);
  const all = dedupe(input);
  const rejected: { studentId: number; code: ExamResultRejectCode }[] = [];
  if (!all.length) return { saved: 0, removed: 0, rejected, maxScore: x.maxScore };

  const onSheet = new Set((await rows<{ studentId: number }>(tx, sql`
    select student_id as "studentId" from (${membersOn(x.groupId, x.examDate)}) m
    where m.student_id = any(${pgArray(all.map((r) => r.studentId))}::int[])
    union
    select student_id from exam_results where exam_id = ${examId} and student_id = any(${pgArray(all.map((r) => r.studentId))}::int[])`)).map((r) => r.studentId));

  // an omitted note keeps the stored one (read under the exam lock): the reception screen sends only the score
  const noNote = all.filter((r) => r.note === undefined).map((r) => r.studentId);
  const storedNotes = new Map(!noNote.length ? [] : (await rows<{ studentId: number; note: string | null }>(tx, sql`
    select student_id as "studentId", note from exam_results where exam_id = ${examId} and student_id = any(${pgArray(noNote)}::int[])`))
    .map((r) => [r.studentId, r.note]));

  const keep: { studentId: number; score: number | null; absent: boolean; note: string | null }[] = [];
  const drop: number[] = [];
  for (const r of all) {
    if (!onSheet.has(r.studentId)) {
      rejected.push({ studentId: r.studentId, code: 'not_on_sheet' });
      continue;
    }
    if (r.absent && r.score !== null) {
      rejected.push({ studentId: r.studentId, code: 'absent_with_score' });
      continue;
    }
    if (r.score !== null && (r.score < 0 || r.score > x.maxScore || !hasTwoDecimals(r.score))) {
      rejected.push({ studentId: r.studentId, code: 'out_of_range' });
      continue;
    }
    const note = (r.note === undefined ? storedNotes.get(r.studentId) : r.note)?.trim() || null;
    if (r.score === null && !r.absent && note === null) drop.push(r.studentId);
    else keep.push({ studentId: r.studentId, score: r.score === null ? null : Math.round(r.score * 100) / 100, absent: r.absent, note });
  }

  let removed = 0;
  if (drop.length) {
    const del = await rows<{ id: number }>(tx, sql`
      delete from exam_results where exam_id = ${examId} and student_id = any(${pgArray(drop)}::int[]) returning id`);
    removed = del.length;
  }
  if (keep.length) {
    // when an offline operation says it happened, so an online save after it reads as newer
    const off = maybeCtx()?.offline;
    const stamp = off ? sql`${off.at.toISOString()}::timestamptz` : sql`now()`;
    await tx.execute(sql`
      insert into exam_results (exam_id, student_id, score, absent, note, marked_by, updated_at)
      select ${examId}, v.student_id, v.score, v.absent, v.note, ${actor.userId}::int, ${stamp}
      from unnest(${pgArray(keep.map((k) => k.studentId))}::int[], ${pgArray(keep.map((k) => k.score))}::numeric[],
                  ${pgArray(keep.map((k) => k.absent))}::boolean[], ${pgArray(keep.map((k) => k.note))}::text[]) as v(student_id, score, absent, note)
      on conflict (exam_id, student_id) do update set
        score = excluded.score, absent = excluded.absent, note = excluded.note, marked_by = excluded.marked_by, updated_at = ${stamp}
      where (exam_results.score, exam_results.absent, exam_results.note) is distinct from (excluded.score, excluded.absent, excluded.note)`);
  }
  return { saved: keep.length, removed, rejected, maxScore: x.maxScore };
}

/* ------------------------------------------------------------------ publish */

/**
 * POST (publish = true) / DELETE (false) API.exams.publish(id) — «نشر النتائج» / «إلغاء النشر». Publishing an exam that
 * is already published keeps its first date and publisher; both directions are idempotent. Audited as an update of
 * publishedAt / publishedBy.
 */
export async function setExamPublished(
  tx: TenantConn, examId: number, publish: boolean, teacherId: number | null, actor: Actor,
): Promise<ExamPublishResponse> {
  const x = await lockExam(tx, examId, teacherId);
  const was = toIso(x.publishedAt);
  const changed = publish ? was === null : was !== null;
  if (changed) {
    const r = await one<{ publishedAt: Date | string | null; publishedBy: number | null }>(tx, sql`
      update exams set
        published_at = ${publish ? sql`now()` : sql`null`}, published_by = ${publish ? actor.userId : null}::int,
        updated_at = now(), updated_by = ${actor.userId}::int
      where id = ${examId}
      returning published_at as "publishedAt", published_by as "publishedBy"`);
    await audit(tx, {
      userId: actor.userId, model: 'exam', recordId: examId, action: 'update', ip: actor.ip,
      changes: { publishedAt: [was, toIso(r!.publishedAt)], publishedBy: [x.publishedBy, r!.publishedBy] },
    });
    // Phase 5 seam (whatsapp/contracts.ts; a no-op until M2 registers its automatic sends)
    if (publish) await runWaAutoHook('onExamPublished', tx, { examId, userId: actor.userId });
    // Phase 8 (P8-A3): the portal's `exam.results_published` to the followers of every student with a result (a no-op unless the app's push is on)
    if (publish) await portalPushEvent(tx, { kind: 'exam.results_published', studentIds: [], params: { examId }, key: `exam.results_published:${examId}` });
  }
  const now = await one<{ publishedAt: Date | string | null; publishedBy: string | null }>(tx, sql`
    select x.published_at as "publishedAt", u.name as "publishedBy" from exams x left join users u on u.id = x.published_by where x.id = ${examId}`);
  return { publishedAt: toIso(now!.publishedAt), publishedBy: now!.publishedBy };
}

/* ------------------------------------------------------------------ engine hooks (exams.hooks.ts) */

/**
 * The highest score entered in the exam, or null. Called by the `exam` beforeUpdate hook with the exam row already
 * locked by the engine (updateRecord locks the record first), so no results save can slip in between.
 */
export async function highestScore(tx: TenantConn, examId: number): Promise<number | null> {
  const r = await one<{ highest: number | null }>(tx, sql`select max(score) as highest from exam_results where exam_id = ${examId}`);
  return r?.highest ?? null;
}
