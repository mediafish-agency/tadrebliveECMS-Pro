/**
 * Attendance (كشف الحضور): day cards, the sheet of one session, the batched save, and taking a guest off the sheet.
 * Save = one transaction: the guest guard (guests.ts), a single INSERT … SELECT FROM unnest(...) ON CONFLICT DO UPDATE,
 * the session marked done, then per-session plan charges (create / reopen / cancel) and credit application.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  MARK_FIELDS, POS_ERRORS, cairoToday, toHundredths,
  type AttendanceMark, type AttendanceSheet, type AttendanceSheetRow, type AttendanceStatus, type AttendanceWriteMode, type CheckInRequest,
  type CheckInResponse, type CheckInResult, type KeptMark, type Lang, type MarkField, type MarkRejectCode, type MarkRejected, type ReminderKind,
  type SaveAttendanceResponse, type SavedSessionMarks, type SessionCard, type SessionMarksSettings, type StudentSessionMarksRequest,
  type StudentSessionMarksResponse,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { apiError, tableError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { applyCredit, audit, lockStudents } from '../billing/ledger.js';
import { loadCenter, one, pgArray, rows, toIso, type CenterRow } from '../billing/sql.js';
import { resultsPublicUrl } from '../marks/results-link.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { notify, notifyBadges } from '../notifications/bus.js';
import { guestsJoined } from '../notifications/events.js';
import { membersOn } from '../marks/roster.js';
import { runWaAutoHook } from '../../whatsapp/contracts.js';
import { LATE_PUSH_DELAY_MS, portalPushEvent } from '../push/hooks.js';
import { lastWaSql, sentOk, withLastWaKinds } from '../reminders/reminders.service.js';
import { classifyGuests, parallelSessions, studentArchived, studentInactive, studentNotFound } from './guests.js';
import { sessionCoverage, suggestLessonNo } from './lessons.js';
import { sessionCards, teacherFilter, toCard } from './session-cards.js';
import { releaseMarkCharges, sessionCancelled, sessionNotFound as notFound, settleSessionCharges } from './settlement.js';

/** Cards for one day; missing sessions of active groups are generated first (idempotent). */
export async function dayCards(conn: TenantConn, date: string, teacherId: number | null, lang: Lang): Promise<SessionCard[]> {
  await ensureSessionsForDate(conn, date, teacherId);
  const cards = await sessionCards(conn, sql`s.date = ${date}::date and ${teacherFilter(teacherId)}`, lang);
  return cards.map(toCard);
}

/**
 * What the user may see on the sheet besides the roster: phones / guardian (`student:read`), balances (canSeeBalances),
 * the students' results links (`results`: the center whose link base to use, when the user may send results) and the
 * last WhatsApp message per kind about this session (`logKinds`: the kinds the user may log, canLogReminder).
 */
export interface SheetVisibility {
  contacts: boolean;
  balances: boolean;
  results?: Pick<TenantRecord, 'slug'> | null;
  logKinds?: readonly ReminderKind[];
}

/** The center's «الدرجات» settings as the sheet and the save use them. */
export function sessionMarksSettings(center: Pick<CenterRow, 'marksRecitationEnabled' | 'marksRecitationMax' | 'marksHomeworkEnabled' | 'marksHomeworkMax'>): SessionMarksSettings {
  return {
    recitation: { enabled: center.marksRecitationEnabled, max: Number(center.marksRecitationMax) },
    homework: { enabled: center.marksHomeworkEnabled, max: Number(center.marksHomeworkMax) },
  };
}

type SheetSqlRow = AttendanceSheetRow & {
  checkInAt: Date | string | null; resultsToken?: string | null; sent?: Record<string, string> | null; sentWa?: AttendanceSheetRow['lastWa'] | null;
};

export async function attendanceSheet(
  conn: TenantConn, sessionId: number, teacherId: number | null, lang: Lang, see: SheetVisibility = { contacts: true, balances: true },
): Promise<AttendanceSheet> {
  const logKinds = see.logKinds ?? [];
  const [card] = await sessionCards(conn, sql`s.id = ${sessionId} and ${teacherFilter(teacherId)}`, lang);
  if (!card) throw notFound();
  const [center, parallel, coverage, suggestedLessonNo, sheetRows] = await Promise.all([
    loadCenter(conn),
    parallelSessions(conn, sessionId, teacherId, lang, 'filter'),
    sessionCoverage(conn, sessionId, teacherId),
    suggestLessonNo(conn, sessionId),
    rows<SheetSqlRow>(conn, sql`
      with enr as (
        select e.id as enrollment_id, e.student_id from enrollments e
        where e.group_id = ${card.groupId} and e.state = 'active'
          and e.start_date <= ${card.date}::date and (e.end_date is null or e.end_date >= ${card.date}::date)
      ),
      marks as (
        select a.student_id, a.status, a.note, a.check_in_at, a.enrollment_id,
          a.recitation_score, a.recitation_max, a.homework_score, a.homework_max
        from attendance a where a.session_id = ${sessionId}
      ),
      ids as (select student_id from enr union select student_id from marks)
      select st.id as "studentId", st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.name_ar as "nameAr",
        ${see.contacts
          ? sql`st.phone, st.guardian_phone as "guardianPhone", st.guardian_name as "guardianName", st.whatsapp,`
          : sql`null as phone, null as "guardianPhone", null as "guardianName", null as whatsapp,`}
        coalesce(enr.enrollment_id, m.enrollment_id) as "enrollmentId", m.status, m.note, m.check_in_at as "checkInAt",
        ${see.balances ? sql`coalesce((select b.due_now from student_balances b where b.student_id = st.id), 0)::float8` : sql`0::float8`} as "balanceDue",
        (enr.student_id is null) as guest,
        m.recitation_score as "recitationScore", m.recitation_max as "recitationMax",
        m.homework_score as "homeworkScore", m.homework_max as "homeworkMax",
        ${see.results ? sql`st.results_token` : sql`null`} as "resultsToken",
        ${logKinds.length ? sql`(
          select jsonb_object_agg(x.kind, x.sent_at) from (
            select r.kind, max(r.sent_at) as sent_at from reminder_log r
            where r.student_id = st.id and r.kind = any(${pgArray(logKinds)}::text[]) and r.ref->>'sessionId' = ${String(sessionId)}
              and ${sentOk('r')}
            group by r.kind
          ) x)` : sql`null`} as sent,
        ${logKinds.length ? sql`(
          select jsonb_object_agg(k.kind, k.wa) from (
            select q.kind, ${lastWaSql((r) => sql`${sql.raw(r)}.kind = q.kind and ${sql.raw(r)}.student_id = st.id and ${sql.raw(r)}.ref->>'sessionId' = ${String(sessionId)}`)} as wa
            from unnest(${pgArray(logKinds)}::text[]) as q(kind)
          ) k where k.wa is not null)` : sql`null`} as "sentWa"
      from ids
      join students st on st.id = ids.student_id
      left join enr on enr.student_id = st.id
      left join marks m on m.student_id = st.id
      order by guest, st.name_ar`),
  ]);
  const { teacherId: _t, topic, startsAt, lessonNo, ...session } = card;
  // members who attended this lesson in another equivalent group (and have no present / late / excused mark here)
  const covered = new Map(coverage.map((c) => [c.studentId, c.coveredBy]));
  return {
    session: {
      ...session, topic, startsAt: toIso(startsAt)!, lateAfterMin: center.lateAfterMin, lessonNo, suggestedLessonNo, parallel,
      marks: sessionMarksSettings(center),
    },
    rows: sheetRows.map(({ resultsToken, sent, sentWa, ...r }) => withLastWaKinds({
      ...r,
      checkInAt: toIso(r.checkInAt),
      coveredBy: r.guest ? null : (covered.get(r.studentId) ?? null),
      resultsUrl: see.results && resultsToken ? resultsPublicUrl(see.results, resultsToken) : null,
      lastSent: Object.fromEntries(Object.entries(sent ?? {}).map(([k, v]) => [k, toIso(v)!])),
    }, sentWa)),
  };
}

export interface LockedSession {
  id: number;
  groupId: number;
  date: string;
  state: string;
  groupTeacherId: number;
  teacherId: number | null;
  /** start and end as instants (Cairo time): the check-in's late rule and the kiosk's window */
  startsAt: Date;
  endsAt: Date;
}

/** The session row, locked (first in the lock order); 404 outside the teacher's scope, 409 when cancelled. */
export async function lockSession(tx: TenantConn, sessionId: number, teacherId: number | null): Promise<LockedSession> {
  const s = await one<LockedSession>(tx, sql`
    select s.id, s.group_id as "groupId", s.date, s.state, g.teacher_id as "groupTeacherId", s.teacher_id as "teacherId",
      coalesce(s.starts_at, (s.date + s.start_time) at time zone 'Africa/Cairo') as "startsAt",
      (s.date + s.end_time) at time zone 'Africa/Cairo' as "endsAt"
    from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId} for update of s`);
  if (!s) throw notFound();
  if (teacherId !== null && s.groupTeacherId !== teacherId && s.teacherId !== teacherId) throw notFound();
  if (s.state === 'cancelled') throw sessionCancelled();
  return s;
}

export const memberNotRemovable = () => apiError(409, 'member_not_removable', {
  ar: 'هذا الطالب مشترك في المجموعة، ولا يمكن إزالته من الكشف. سجّله غائبًا.',
  en: 'This student is enrolled in the group and cannot be removed from the sheet; mark them absent instead',
});

/**
 * DELETE /api/sessions/:id/attendance/:studentId — take a GUEST off the sheet (added by mistake): one transaction under
 * the save's locks (session row → the attendance row → the student). A member of the group on the session date (the
 * sheet's member rule) is never removed: 409 member_not_removable (mark them absent). No mark on the session: nothing to
 * do (idempotent). Any charge tied to the mark is released first (paid parts back to credit, charge_id cleared), then
 * the row is deleted and the freed credit applied. Audited (audit_log 'attendance' delete: the row itself is gone).
 * Returns whether a mark was removed.
 */
export async function removeGuestMark(
  tx: TenantConn, sessionId: number, studentId: number, teacherId: number | null, actor: { userId: number | null; ip: string | null },
): Promise<boolean> {
  const s = await lockSession(tx, sessionId, teacherId);
  const member = await one<{ yes: boolean }>(tx, sql`
    select true as yes from enrollments e
    where e.group_id = ${s.groupId} and e.student_id = ${studentId} and e.state = 'active'
      and e.start_date <= ${s.date}::date and (e.end_date is null or e.end_date >= ${s.date}::date)
    limit 1`);
  if (member) throw memberNotRemovable();
  const mark = await one<{ id: number; status: string; note: string | null; checkInAt: Date | string | null; markedBy: number | null }>(tx, sql`
    select id, status, note, check_in_at as "checkInAt", marked_by as "markedBy"
    from attendance where session_id = ${s.id} and student_id = ${studentId} for update`);
  if (!mark) return false;

  await lockStudents(tx, [studentId]);
  const released = await releaseMarkCharges(tx, s.id, studentId);
  await tx.execute(sql`delete from attendance where id = ${mark.id}`);
  if (released.students.length) await applyCredit(tx, released.students);
  await audit(tx, {
    userId: actor.userId, model: 'attendance', recordId: mark.id, action: 'delete', ip: actor.ip,
    changes: {
      sessionId: s.id, studentId, status: mark.status, note: mark.note, checkInAt: toIso(mark.checkInAt), markedBy: mark.markedBy,
      guest: true, chargesCancelled: released.cancelled,
    },
  });
  notifyBadges({ attendance: [s.groupTeacherId, s.teacherId] });
  return true;
}

/** Last mark per student wins (a double tap in the UI must not fail the batch). */
function dedupe(marks: readonly AttendanceMark[]): AttendanceMark[] {
  const m = new Map<number, AttendanceMark>();
  for (const x of marks) m.set(x.studentId, x);
  return [...m.values()];
}

/** A saved row's stored marks (the upsert's and the marks update's RETURNING). */
type StoredMarks = SavedSessionMarks & { status: string };
const MARK_COLUMNS = {
  recitation: { score: 'recitationScore', max: 'recitationMax' },
  homework: { score: 'homeworkScore', max: 'homeworkMax' },
} as const satisfies Record<MarkField, { score: keyof SavedSessionMarks; max: keyof SavedSessionMarks }>;

/** A score with at most 2 decimals (numeric(6,2)). */
const twoDecimals = (v: number): boolean => Math.abs(v * 100 - toHundredths(v)) < 1e-6;

/**
 * Why `value` may not be stored as the row's `field` score (null = it may): the mark is switched off, the row is not
 * present / late, or the value is outside 0..max (max = the row's own maximum when it has a score, else the center
 * default it would copy) or has more than 2 decimals.
 */
export function markRejection(
  field: MarkField, value: number, row: Pick<StoredMarks, 'status' | 'recitationScore' | 'recitationMax' | 'homeworkScore' | 'homeworkMax'>,
  settings: SessionMarksSettings,
): MarkRejectCode | null {
  if (!settings[field].enabled) return 'marks_disabled';
  if (row.status !== 'present' && row.status !== 'late') return 'not_present';
  const max = markMaxFor(field, row, settings);
  if (!Number.isFinite(value) || value < 0 || !twoDecimals(value) || toHundredths(value) > toHundredths(max)) return 'out_of_range';
  return null;
}

/** The maximum a new `field` score gets: the row's own while it has a score (copied when first written), else the default. */
function markMaxFor(field: MarkField, row: Pick<StoredMarks, 'recitationScore' | 'recitationMax' | 'homeworkScore' | 'homeworkMax'>, settings: SessionMarksSettings): number {
  const c = MARK_COLUMNS[field];
  return row[c.score] !== null && row[c.max] !== null ? Number(row[c.max]) : settings[field].max;
}

const toSaved = (r: StoredMarks): SavedSessionMarks => ({
  studentId: r.studentId, recitationScore: r.recitationScore, recitationMax: r.recitationMax, homeworkScore: r.homeworkScore, homeworkMax: r.homeworkMax,
});

/**
 * Session marks of a save (after the upsert, under its locks): each `recitation` / `homework` the batch sent is checked
 * (markRejection; null = clear, always allowed) and the valid ones are applied in ONE statement, each new score with
 * its maximum (the row's own while it has a score, else the center default). Returns the refusals and the rows'
 * stored marks after it.
 */
async function applySessionMarks(
  tx: TenantConn, sessionId: number, marks: readonly AttendanceMark[], saved: readonly StoredMarks[],
): Promise<{ marksRejected: MarkRejected[]; savedMarks: SavedSessionMarks[] }> {
  const stored = new Map(saved.map((r) => [r.studentId, r]));
  const touched = marks.filter((m) => stored.has(m.studentId) && (m.recitation !== undefined || m.homework !== undefined));
  const marksRejected: MarkRejected[] = [];
  if (!touched.length) return { marksRejected, savedMarks: saved.map(toSaved) };

  const settings = sessionMarksSettings(await loadCenter(tx));
  interface Change { set: boolean; score: number | null; max: number | null }
  const changes: { studentId: number; fields: Record<MarkField, Change> }[] = [];
  for (const m of touched) {
    const row = stored.get(m.studentId)!;
    const fields = { recitation: { set: false, score: null, max: null }, homework: { set: false, score: null, max: null } } as Record<MarkField, Change>;
    for (const field of MARK_FIELDS) {
      const value = m[field];
      if (value === undefined) continue;
      if (value === null) {
        fields[field] = { set: true, score: null, max: null };
        continue;
      }
      const code = markRejection(field, value, row, settings);
      if (code) marksRejected.push({ studentId: m.studentId, field, code });
      else fields[field] = { set: true, score: value, max: markMaxFor(field, row, settings) };
    }
    if (fields.recitation.set || fields.homework.set) changes.push({ studentId: m.studentId, fields });
  }
  if (changes.length) {
    const col = (field: MarkField, k: keyof Change) => pgArray(changes.map((c) => c.fields[field][k]));
    const updated = await rows<StoredMarks>(tx, sql`
      update attendance a set
        recitation_score = case when v.r_set then v.r_score else a.recitation_score end,
        recitation_max = case when v.r_set then v.r_max else a.recitation_max end,
        homework_score = case when v.h_set then v.h_score else a.homework_score end,
        homework_max = case when v.h_set then v.h_max else a.homework_max end,
        updated_at = ${markedNow()}
      from unnest(${pgArray(changes.map((c) => c.studentId))}::int[],
                  ${col('recitation', 'set')}::boolean[], ${col('recitation', 'score')}::numeric[], ${col('recitation', 'max')}::numeric[],
                  ${col('homework', 'set')}::boolean[], ${col('homework', 'score')}::numeric[], ${col('homework', 'max')}::numeric[])
        as v(student_id, r_set, r_score, r_max, h_set, h_score, h_max)
      where a.session_id = ${sessionId} and a.student_id = v.student_id
      returning a.student_id as "studentId", a.status, a.recitation_score as "recitationScore", a.recitation_max as "recitationMax",
        a.homework_score as "homeworkScore", a.homework_max as "homeworkMax"`);
    for (const r of updated) stored.set(r.studentId, r);
  }
  return { marksRejected, savedMarks: saved.map((r) => toSaved(stored.get(r.studentId)!)) };
}

/** A row as stored, for the marks a save did not write (KeptMark) and their scores. */
type KeptRow = StoredMarks & { note: string | null; checkInAt: Date | string | null };

/** When a mark was made: now, or when an offline operation (ReqCtx.offline) says it happened, so an online save after it reads as newer. */
function markedNow(): SQL {
  const at = maybeCtx()?.offline?.at;
  return at ? sql`${at.toISOString()}::timestamptz` : sql`now()`;
}

/** The ON CONFLICT action of each write mode (AttendanceWriteMode); `keepNote`: the marks sent no note. */
function onConflict(mode: AttendanceWriteMode, keepNote: boolean): SQL {
  if (mode === 'ifUnmarked') return sql`on conflict (session_id, student_id) do nothing`;
  return sql`
    on conflict (session_id, student_id) do update set
      status = excluded.status,
      note = ${keepNote ? sql`attendance.note` : sql`excluded.note`},
      marked_by = excluded.marked_by,
      updated_at = ${markedNow()},
      check_in_at = case when excluded.status in ('present', 'late') then coalesce(attendance.check_in_at, ${markedNow()}) end,
      enrollment_id = coalesce(attendance.enrollment_id, excluded.enrollment_id),
      -- marks only on a present / late row (attendance_marks_status_chk): another status clears them
      recitation_score = case when excluded.status in ('present', 'late') then attendance.recitation_score end,
      recitation_max = case when excluded.status in ('present', 'late') then attendance.recitation_max end,
      homework_score = case when excluded.status in ('present', 'late') then attendance.homework_score end,
      homework_max = case when excluded.status in ('present', 'late') then attendance.homework_max end
    ${mode === 'checkIn' ? sql`where attendance.status = 'absent'` : sql``}`;
}

/**
 * The one attendance writer (under the session row lock): the marks grouped into statement variants — by write mode
 * (`set` overwrites, `ifUnmarked` leaves a stored mark as it is, `checkIn` upgrades an absent one only) and by note (sent:
 * set it, omitted: keep the stored one) — each an INSERT … SELECT FROM unnest(...) ON CONFLICT. Returns the rows written
 * and the ones a mode kept (as stored). Unknown students are neither.
 */
async function writeMarks(
  tx: TenantConn, s: Pick<LockedSession, 'id' | 'groupId' | 'date'>, marks: readonly AttendanceMark[], userId: number | null,
): Promise<{ saved: StoredMarks[]; kept: KeptRow[] }> {
  const variants = new Map<string, AttendanceMark[]>();
  for (const m of marks) {
    const key = `${m.mode ?? 'set'}|${m.note === undefined ? 'keep' : 'set'}`;
    variants.set(key, [...(variants.get(key) ?? []), m]);
  }
  const saved: StoredMarks[] = [];
  for (const [key, list] of variants) {
    const [mode, note] = key.split('|') as [AttendanceWriteMode, 'keep' | 'set'];
    saved.push(...await rows<StoredMarks>(tx, sql`
      insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, check_in_at, marked_by, note, updated_at)
      select ${s.id}, v.student_id,
        (select e.id from enrollments e where e.group_id = ${s.groupId} and e.student_id = v.student_id
           and e.state in ('active', 'suspended', 'waitlist') order by (e.state = 'active') desc, e.id desc limit 1),
        ${s.groupId}, ${s.date}::date, v.status,
        case when v.status in ('present', 'late') then ${markedNow()} end, ${userId}::int, nullif(v.note, ''), ${markedNow()}
      from unnest(${pgArray(list.map((m) => m.studentId))}::int[], ${pgArray(list.map((m) => m.status))}::text[],
                  ${pgArray(list.map((m) => m.note ?? null))}::text[]) as v(student_id, status, note)
      join students st on st.id = v.student_id
      ${onConflict(mode, note === 'keep')}
      returning student_id as "studentId", status, recitation_score as "recitationScore", recitation_max as "recitationMax",
        homework_score as "homeworkScore", homework_max as "homeworkMax"`));
  }
  const written = new Set(saved.map((r) => r.studentId));
  const keptIds = marks.map((m) => m.studentId).filter((id) => !written.has(id));
  const kept = !keptIds.length ? [] : await rows<KeptRow>(tx, sql`
    select student_id as "studentId", status, note, check_in_at as "checkInAt", recitation_score as "recitationScore",
      recitation_max as "recitationMax", homework_score as "homeworkScore", homework_max as "homeworkMax"
    from attendance where session_id = ${s.id} and student_id = any(${pgArray(keptIds)}::int[])
    order by student_id`);
  return { saved, kept };
}

const toKept = (r: KeptRow): KeptMark => ({ studentId: r.studentId, status: r.status as AttendanceStatus, note: r.note, checkInAt: toIso(r.checkInAt) });

/**
 * PUT /api/sessions/:id/attendance. `guestsConfirmed`: students the user confirmed as guests on the sheet. A NEW
 * non-member without it (or archived / inactive) is not saved and comes back in `rejected` (rejectedGuests); every
 * other mark is saved, or kept by its `mode` (AttendanceWriteMode: `kept`). Guests are never charged.
 * Session marks: a status other than present / late clears the row's scores (same statement as the upsert); then the
 * `recitation` / `homework` sent (omitted = keep, null = clear) are applied by applySessionMarks against the stored row
 * (a kept absent / excused row: not_present) — a refused score comes back in `marksRejected` and never fails the save.
 * `markTaken` (default true: the sheet) marks the session taken (`done`, attendance_taken_at); a check-in never does.
 */
export async function saveAttendance(
  tx: TenantConn, sessionId: number, input: readonly AttendanceMark[], teacherId: number | null, userId: number | null,
  guestsConfirmed: readonly number[] = [], opts: { markTaken?: boolean } = {},
): Promise<SaveAttendanceResponse> {
  const s = await lockSession(tx, sessionId, teacherId);
  return saveLocked(tx, s, input, userId, guestsConfirmed, opts.markTaken ?? true);
}

/** saveAttendance once the session row is locked (the check-in shares it). */
async function saveLocked(
  tx: TenantConn, s: LockedSession, input: readonly AttendanceMark[], userId: number | null, guestsConfirmed: readonly number[],
  markTaken: boolean,
): Promise<SaveAttendanceResponse> {
  const all = dedupe(input);
  if (!all.length) return { saved: 0, charged: 0, rejected: [], marksRejected: [], savedMarks: [], kept: [] };
  const { rejected, newGuests } = await classifyGuests(tx, s, all.map((m) => m.studentId), new Set(guestsConfirmed));
  const refused = new Set(rejected.map((r) => r.studentId));
  const marks = all.filter((m) => !refused.has(m.studentId));
  if (!marks.length) return { saved: 0, charged: 0, rejected, marksRejected: [], savedMarks: [], kept: [] };
  const { saved, kept } = await writeMarks(tx, s, marks, userId);
  const { marksRejected, savedMarks } = await applySessionMarks(tx, s.id, marks, [...saved, ...kept]);

  if (markTaken) await tx.execute(sql`update class_sessions set state = 'done', attendance_taken_at = now() where id = ${s.id}`);
  const charged = await settleSessionCharges(tx, s, saved);
  // a student of another group attended: told now (the absences summary comes once the session is over, digests.ts)
  const attended = new Set(saved.filter((m) => m.status === 'present' || m.status === 'late').map((m) => m.studentId));
  await notify(guestsJoined(s, newGuests.filter((id) => attended.has(id)), userId));
  notifyBadges({ attendance: [s.groupTeacherId, s.teacherId] });
  // Phase 5 seams (whatsapp/contracts.ts; no-ops until M2 registers its automatic sends): the sheet's save, and marks
  if (markTaken) await runWaAutoHook('onAttendanceSaved', tx, { sessionId: s.id, studentIds: saved.map((r) => r.studentId), userId });
  const marked = marksChangedFor(marks, marksRejected, [...saved, ...kept]);
  if (marked.length) await runWaAutoHook('onMarksSaved', tx, { sessionId: s.id, studentIds: marked, userId });
  // Phase 8 (P8-A3): the portal's `attendance.late`, 5 minutes after the mark (a no-op unless the app's push is on)
  if (!maybeCtx()?.offline) await portalPushEvent(tx, { kind: 'attendance.late', studentIds: saved.filter((m) => m.status === 'late').map((m) => m.studentId), params: { sessionId: s.id, groupId: s.groupId, date: s.date }, key: `attendance.late:${s.id}`, dueAt: new Date(Date.now() + LATE_PUSH_DELAY_MS) });
  return { saved: saved.length, charged, rejected, marksRejected, savedMarks, kept: kept.map(toKept) };
}

/** The students whose recitation / homework a save sent and did not refuse (the automatic results' seam). */
function marksChangedFor(marks: readonly AttendanceMark[], refused: readonly MarkRejected[], rows: readonly StoredMarks[]): number[] {
  const stored = new Set(rows.map((r) => r.studentId));
  return [...new Set(marks.filter((m) => stored.has(m.studentId) && MARK_FIELDS.some((f) => m[f] !== undefined
    && !refused.some((r) => r.studentId === m.studentId && r.field === f))).map((m) => m.studentId))];
}

/** The row of one student on a session as the check-in and the marks PATCH answer with it. */
async function storedRow(tx: TenantConn, sessionId: number, studentId: number): Promise<KeptRow | undefined> {
  return one<KeptRow>(tx, sql`
    select student_id as "studentId", status, note, check_in_at as "checkInAt", recitation_score as "recitationScore",
      recitation_max as "recitationMax", homework_score as "homeworkScore", homework_max as "homeworkMax"
    from attendance where session_id = ${sessionId} and student_id = ${studentId}`);
}

const NO_MARKS = (studentId: number): SavedSessionMarks =>
  ({ studentId, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null });

/** present, or late once now is past startsAt + lateAfterMin (the server's clock: the scan rule of the sheet). */
export function checkInStatus(startsAt: Date, lateAfterMin: number, now: Date): 'present' | 'late' {
  return now.getTime() > startsAt.getTime() + lateAfterMin * 60_000 ? 'late' : 'present';
}

/**
 * POST /api/sessions/:id/check-in — one student checked in on a session of TODAY (the reception screen; the kiosk uses
 * it too). Under the save's locks and through the same writer (`checkIn` mode): no mark or `absent` → present / late by
 * the server's clock; present / late / excused are kept (`already`); `switchTo` turns a present mark late or back.
 * Settlement and the guest notification as the sheet; the session is NEVER marked taken (no `done`), and a re-scan
 * charges nothing (nothing is written). 404 outside the teacher scope / unknown student; 409 cancelled, not today, a new
 * guest without `guestConfirmed` (guest_unconfirmed), an archived / inactive new guest.
 */
export async function checkInStudent(
  tx: TenantConn, sessionId: number, req: CheckInRequest, teacherId: number | null, userId: number | null, now: Date = new Date(),
): Promise<CheckInResponse> {
  const s = await lockSession(tx, sessionId, teacherId);
  return checkInLocked(tx, s, req, userId, now);
}

/** checkInStudent once the session row is locked (the kiosk locks its pick first). */
export async function checkInLocked(
  tx: TenantConn, s: LockedSession, req: CheckInRequest, userId: number | null, now: Date,
): Promise<CheckInResponse> {
  if (s.date !== cairoToday(now)) throw tableError(POS_ERRORS, 'session_not_today');
  const st = await one<{ id: number; member: boolean }>(tx, sql`
    select st.id, st.id in (${membersOn(s.groupId, s.date)}) as member
    from students st where st.id = ${req.studentId}`);
  if (!st) throw studentNotFound();
  const before = await one<{ status: AttendanceStatus }>(tx, sql`
    select status from attendance where session_id = ${s.id} and student_id = ${st.id} for update`);
  const previous = before?.status ?? null;

  let mark: AttendanceMark | null = null;
  let result: CheckInResult = 'already';
  if (previous === null || previous === 'absent') {
    const center = await loadCenter(tx);
    mark = { studentId: st.id, status: checkInStatus(new Date(s.startsAt), center.lateAfterMin, now), mode: 'checkIn' };
    result = 'checked_in';
  } else if (req.switchTo && (previous === 'present' || previous === 'late') && previous !== req.switchTo) {
    mark = { studentId: st.id, status: req.switchTo, mode: 'set' };
    result = 'switched';
  }

  let charged = 0;
  if (mark) {
    const r = await saveLocked(tx, s, [mark], userId, req.guestConfirmed ? [st.id] : [], false);
    const refused = r.rejected[0];
    if (refused) {
      if (refused.code === 'guest_unconfirmed') throw tableError(POS_ERRORS, 'guest_unconfirmed');
      throw refused.code === 'student_archived' ? studentArchived() : studentInactive();
    }
    if (r.kept.length) result = 'already';
    charged = r.charged;
  }
  const row = await storedRow(tx, s.id, st.id);
  return {
    result, sessionId: s.id, studentId: st.id, status: (row?.status ?? mark?.status) as AttendanceStatus, previous,
    checkInAt: toIso(row?.checkInAt ?? null), guest: !st.member, charged, marks: row ? toSaved(row) : NO_MARKS(st.id),
  };
}

/**
 * PATCH /api/sessions/:sid/attendance/:stid/marks — one student's «التسميع» / «الواجب» (the reception screen): the
 * session lock, then applySessionMarks on the stored row; the status is never touched. A student without a mark gets
 * `not_present` for each score sent (null clears are no-ops), like an absent / excused one. No settlement (scores never
 * change charges), no `done`.
 */
export async function saveStudentMarks(
  tx: TenantConn, sessionId: number, studentId: number, body: StudentSessionMarksRequest, teacherId: number | null,
): Promise<StudentSessionMarksResponse> {
  const s = await lockSession(tx, sessionId, teacherId);
  const row = await one<StoredMarks>(tx, sql`
    select student_id as "studentId", status, recitation_score as "recitationScore", recitation_max as "recitationMax",
      homework_score as "homeworkScore", homework_max as "homeworkMax"
    from attendance where session_id = ${s.id} and student_id = ${studentId} for update`);
  const mark: AttendanceMark = { studentId, status: 'present', recitation: body.recitation, homework: body.homework };
  if (!row) {
    const exists = await one<{ id: number }>(tx, sql`select id from students where id = ${studentId}`);
    if (!exists) throw studentNotFound();
    const marksRejected = MARK_FIELDS.filter((f) => typeof body[f] === 'number').map((field): MarkRejected => ({ studentId, field, code: 'not_present' }));
    return { marks: NO_MARKS(studentId), marksRejected };
  }
  const { marksRejected, savedMarks } = await applySessionMarks(tx, s.id, [mark], [row]);
  // Phase 5 seam (whatsapp/contracts.ts; a no-op until M2 registers its automatic sends)
  if (marksChangedFor([mark], marksRejected, [row]).length) await runWaAutoHook('onMarksSaved', tx, { sessionId: s.id, studentIds: [studentId], userId: null });
  return { marks: savedMarks[0] ?? toSaved(row), marksRejected };
}
