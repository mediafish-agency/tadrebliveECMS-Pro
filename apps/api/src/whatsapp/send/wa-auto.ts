/**
 * OWNER: M2 (sending). The automatic sends (docs/PHASE5-PLAN.md §A «Automatic sends»; the center's toggles in
 * wa_settings: auto_absence + delay, auto_results + delay, auto_exams, auto_to_students).
 *
 * QUEUEING — the step-0 seams (whatsapp/contracts.ts runWaAutoHook, inside the save's transaction, in a savepoint):
 *   onAttendanceSaved  the SHEET save → each written ABSENT mark (not covered by another group's session of the lesson)
 *                      of a session dated today or yesterday (Cairo; back-filling an old sheet alerts nobody) →
 *                      `auto:absence:<session>:<student>`, due after auto_absence_delay_min;
 *   onMarksSaved       session marks written → each present / late student with a mark → `auto:result:<session>:<student>`
 *                      (+ `auto:result_student:…` with auto_to_students), due after auto_results_delay_min; a later edit
 *                      while the row is still queued pushes its due time and re-renders it (one message, the last marks);
 *   onExamPublished    publishing → each scored student → `auto:exam:<exam>:<student>` (+ `auto:exam_student:…`), due
 *                      after WA_LIMITS.autoDelayMin.exams.
 *   Cheap when off: ONE read of wa_settings (enabled + the notice + not paused + the toggle); then only while WhatsApp is
 *   active, the center not locked (billing_only), the daily cap not reached and the kind's template approved. Guardians
 *   by default (an absence goes to the student's own number only with auto_to_students); never an opted-out number;
 *   never a message already sent by hand. Rows are waOutbox.queueMessage (source `auto`, `ON CONFLICT (idem_key) DO
 *   NOTHING`): the message shows in the number's conversation as pending.
 *
 * RE-CHECK before the send — waAutoPreSend(db, tenant), run by the center's drain BEFORE M1's worker claims rows
 * (wa-send.module.ts wraps the registered drainer: M1 has no pre-send hook yet — the contract request in the M2 report).
 * Every queued `auto` row due within AUTO_CHECK_HORIZON_SEC is checked again against the data NOW: the toggle still on,
 * the template still approved, reminders.service.ts reminderRef (still absent and not covered / the session not
 * cancelled / the marks still there / the exam still published with a score), no send of that message logged since
 * (wa.me or API, failed ones ignored), the same number, not opted out. Valid → re-rendered from the current data (the
 * window decides text or template again) and its reminder_log row (channel `wa_api`, sent_by null) written; invalid →
 * cancelled with `skipped:<reason>` (wa_outbox.last_error, wa_messages.error_title). A row the pass could not check (a
 * database error, the time budget) is pushed AUTO_CHECK_POSTPONE_SEC later: never sent unchecked. While the center is
 * locked or WhatsApp inactive nothing is checked: M1's worker sends nothing then and expires them after 24 hours.
 */
import { HttpException, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { REMINDER_KINDS, WA_LIMITS, cairoToday, type ReminderKind, type ReminderRef } from '@ecms/shared';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { loadCenter, one, pgArray, rows, type CenterRow } from '../../modules/billing/sql.js';
import { reminderRef, sentOk } from '../../modules/reminders/reminders.service.js';
import type { WaAttendanceSavedEvent, WaAutoHooks, WaExamPublishedEvent, WaMarksSavedEvent } from '../contracts.js';
import { waOutbox, waReady, type WaReadiness } from '../core/index.js';
import { approvedKinds, optedOut, type WaBody } from './wa-body.js';
import { reminderMessage, type ReminderMessage } from './reminder-vars.js';
import { apiReady, reminderBody, sameMessage } from './wa-send.service.js';

const log = new Logger('WaAuto');

/** A queued automatic send due within this many seconds is re-checked by the drain about to send it. */
export const AUTO_CHECK_HORIZON_SEC = 90;
/** A row that could not be checked this pass waits this long (never sent unchecked). */
export const AUTO_CHECK_POSTPONE_SEC = 60;
const AUTO_CHECK_BATCH = 500;
const AUTO_CHECK_BUDGET_MS = 20_000;

/** The automatic toggles (wa_settings). */
export interface AutoSettings {
  autoAbsence: boolean;
  autoAbsenceDelayMin: number;
  autoResults: boolean;
  autoResultsDelayMin: number;
  autoExams: boolean;
  autoToStudents: boolean;
}

/** The toggles, or null while the connection is not on (enabled + the notice + not paused): the hooks' ONE read. */
async function autoSettings(conn: TenantConn): Promise<AutoSettings | null> {
  const r = await one<AutoSettings>(conn, sql`
    select auto_absence as "autoAbsence", auto_absence_delay_min as "autoAbsenceDelayMin", auto_results as "autoResults",
      auto_results_delay_min as "autoResultsDelayMin", auto_exams as "autoExams", auto_to_students as "autoToStudents"
    from wa_settings where id = 1 and enabled and notice_version is not null and paused_reason is null`);
  return r ?? null;
}

/** Is the automatic send of a kind switched on? (`due` never is: money reminders are always a person's decision) */
export function autoKindOn(s: AutoSettings, kind: ReminderKind): boolean {
  switch (kind) {
    case 'absence': return s.autoAbsence;
    case 'result': return s.autoResults;
    case 'result_student': return s.autoResults && s.autoToStudents;
    case 'exam': return s.autoExams;
    case 'exam_student': return s.autoExams && s.autoToStudents;
    case 'due': return false;
  }
}

/** The outbox key of an automatic send: one per (kind, session / exam, student). */
export const autoIdemKey = (kind: ReminderKind, refId: number, studentId: number): string => `auto:${kind}:${refId}:${studentId}`;

/** The number an automatic send goes to: the kind's recipient; an absence to the student's own number only with auto_to_students. */
function autoPhone(m: ReminderMessage, s: AutoSettings): string | null {
  if (!m.phone) return null;
  if (m.kind === 'absence' && m.phoneSource !== 'guardian' && !s.autoToStudents) return null;
  return m.phone;
}

/** Was this message sent since (any channel; failed API sends ignored; `own` = the automatic send's own message)? */
async function alreadySent(conn: TenantConn, kind: ReminderKind, studentId: number, ref: ReminderRef, own: number | null): Promise<boolean> {
  const r = await one<{ yes: boolean }>(conn, sql`select exists (
    select 1 from reminder_log r where ${sameMessage(kind, studentId, ref)} and ${sentOk('r')} and coalesce(r.wa_message_id, 0) <> ${own ?? -1}::int
  ) as yes`);
  return r?.yes === true;
}

/** M1's stored form of an altPayload (wa-outbox.ts `stored`): the Graph body + how the message reads once it is sent. */
const storedAlt = (b: WaBody): string | null => (b.altPayload ? JSON.stringify({ ...b.altPayload, _ecms: b.alt }) : null);

/**
 * Re-render a QUEUED row (not claimed): its payload / altPayload / message text, and `dueAt` when given. Resolves false
 * when the row is no longer queued (claimed, cancelled, sent).
 */
async function refreshQueued(tx: TenantConn, outboxId: number, messageId: number | null, b: WaBody, dueAt: Date | null): Promise<boolean> {
  const r = await tx.execute(sql`update wa_outbox set payload = ${JSON.stringify(b.payload)}::jsonb, alt_payload = ${storedAlt(b)}::jsonb, kind = ${b.payload.type},
      due_at = coalesce(${dueAt}::timestamptz, due_at), updated_at = now()
    where id = ${outboxId} and status = 'queued' and lock_token is null`);
  if (!r.rowCount) return false;
  if (messageId) {
    await tx.execute(sql`update wa_messages set kind = ${b.kind}, body = ${b.body}, template_kind = ${b.templateKind}, template_name = ${b.templateName},
        template_language = ${b.templateLanguage}
      where id = ${messageId} and status = 'pending'`);
  }
  return true;
}

/* ------------------------------------------------------------------ queueing (the seams) */

interface QueueCtx {
  s: AutoSettings;
  tenant: TenantRecord;
  state: WaReadiness;
  approved: Set<string>;
  /** center_settings, read once per save */
  center: CenterRow;
}

/** The hooks' context, or null (off: nothing to do). The tenant is the request's (the saves run in one). */
async function queueCtx(tx: TenantConn): Promise<QueueCtx | null> {
  const s = await autoSettings(tx);
  if (!s || !(s.autoAbsence || s.autoResults || s.autoExams)) return null;
  const tenant = maybeCtx()?.tenant;
  if (!tenant) return null;
  const state = await waReady(tx, tenant);
  if (!state.active || state.locked || state.capLeft <= 0) return null;
  return { s, tenant, state, approved: await approvedKinds(tx), center: await loadCenter(tx) };
}

const kindReady = (q: QueueCtx, kind: ReminderKind): boolean => autoKindOn(q.s, kind) && apiReady(q.state, q.approved, kind);

type QueueOutcome = 'queued' | 'pushed' | 'exists' | 'no_number' | 'opted_out' | 'already_sent' | 'gone';

/** Queue (or, `push`, re-time a still queued) automatic send of one student. */
async function queueOne(
  tx: TenantConn, q: QueueCtx, kind: ReminderKind, studentId: number, ref: ReminderRef, refId: number, delayMin: number, push: boolean,
): Promise<QueueOutcome> {
  const msg = await reminderMessage(tx, q.tenant, kind, studentId, ref, q.center);
  if (!msg) return 'gone';
  const phone = autoPhone(msg, q.s);
  if (!phone) return 'no_number';
  if (await optedOut(tx, phone)) return 'opted_out';
  if (await alreadySent(tx, kind, studentId, ref, null)) return 'already_sent';
  const body = await reminderBody(tx, msg, phone);
  const dueAt = new Date(Date.now() + delayMin * 60_000);
  const r = await waOutbox.queueMessage(tx, {
    purpose: 'auto', idemKey: autoIdemKey(kind, refId, studentId), phoneE164: phone, kind: body.kind, body: body.body,
    templateKind: body.templateKind, templateName: body.templateName, templateLanguage: body.templateLanguage, payload: body.payload,
    altPayload: body.altPayload, alt: body.alt, dueAt, studentId, ref: { kind, ...ref, auto: true }, interactive: false,
  }, q.tenant);
  if (r.created) return 'queued';
  if (push && (await refreshQueued(tx, r.outboxId, r.messageId || null, body, dueAt))) return 'pushed';
  return 'exists';
}

const delay = (min: number): number => Math.max(0, Math.min(WA_LIMITS.autoDelayMaxMin, Math.floor(min)));

async function onAttendanceSaved(tx: TenantConn, e: WaAttendanceSavedEvent): Promise<void> {
  if (!e.studentIds.length) return;
  const q = await queueCtx(tx);
  if (!q || !kindReady(q, 'absence')) return;
  const s = await one<{ id: number; date: string; open: boolean }>(tx, sql`
    select id, to_char(date, 'YYYY-MM-DD') as date, state <> 'cancelled' and date >= ${cairoToday()}::date - 1 as open
    from class_sessions where id = ${e.sessionId}`);
  if (!s?.open) return;
  const absent = await rows<{ studentId: number }>(tx, sql`
    select a.student_id as "studentId" from attendance a
    where a.session_id = ${s.id} and a.student_id = any(${pgArray([...e.studentIds])}::int[]) and a.status = 'absent'
      and ecms_covered_by(a.student_id, a.session_id) is null
    order by a.student_id`);
  for (const { studentId } of absent) {
    await queueOne(tx, q, 'absence', studentId, { sessionId: s.id, date: s.date }, s.id, delay(q.s.autoAbsenceDelayMin), false);
  }
}

async function onMarksSaved(tx: TenantConn, e: WaMarksSavedEvent): Promise<void> {
  if (!e.studentIds.length) return;
  const q = await queueCtx(tx);
  if (!q) return;
  const kinds = (['result', 'result_student'] as const).filter((k) => kindReady(q, k));
  if (!kinds.length) return;
  const marked = await rows<{ studentId: number; date: string }>(tx, sql`
    select a.student_id as "studentId", to_char(s.date, 'YYYY-MM-DD') as date from attendance a join class_sessions s on s.id = a.session_id
    where a.session_id = ${e.sessionId} and a.student_id = any(${pgArray([...e.studentIds])}::int[]) and s.state <> 'cancelled'
      and a.status in ('present', 'late') and (a.recitation_score is not null or a.homework_score is not null)
    order by a.student_id`);
  for (const { studentId, date } of marked) {
    for (const kind of kinds) {
      await queueOne(tx, q, kind, studentId, { sessionId: e.sessionId, date }, e.sessionId, delay(q.s.autoResultsDelayMin), true);
    }
  }
}

async function onExamPublished(tx: TenantConn, e: WaExamPublishedEvent): Promise<void> {
  const q = await queueCtx(tx);
  if (!q) return;
  const kinds = (['exam', 'exam_student'] as const).filter((k) => kindReady(q, k));
  if (!kinds.length) return;
  const scored = await rows<{ studentId: number; date: string }>(tx, sql`
    select r.student_id as "studentId", to_char(x.exam_date, 'YYYY-MM-DD') as date from exam_results r join exams x on x.id = r.exam_id
    where r.exam_id = ${e.examId} and r.score is not null and x.published_at is not null
    order by r.student_id`);
  for (const { studentId, date } of scored) {
    for (const kind of kinds) {
      await queueOne(tx, q, kind, studentId, { examId: e.examId, date }, e.examId, WA_LIMITS.autoDelayMin.exams, false);
    }
  }
}

/** The implementation registered with registerWaAutoHooks() (wa-send.module.ts). */
export const waAutoHookImpl: WaAutoHooks = { onAttendanceSaved, onMarksSaved, onExamPublished };

/* ------------------------------------------------------------------ the re-check before the send */

interface AutoRow {
  id: number;
  phone: string;
  messageId: number | null;
  studentId: number | null;
  ref: { kind?: string; sessionId?: number; examId?: number };
}

export interface AutoCheckResult {
  checked: number;
  released: number;
  /** by reason */
  skipped: Record<string, number>;
  postponed: number;
}

const SESSION_KINDS: readonly ReminderKind[] = ['absence', 'result', 'result_student'];
const isReminderKind = (k: unknown): k is ReminderKind => typeof k === 'string' && (REMINDER_KINDS as readonly string[]).includes(k);

/** Why a queued automatic send must not go now, or null (valid: re-rendered and logged). */
async function recheck(db: TenantConn, tenant: TenantRecord, s: AutoSettings | null, state: WaReadiness, approved: Set<string>, row: AutoRow): Promise<string | null> {
  const kind = row.ref.kind;
  // no message row any more (or not an automatic reminder): never sent unchecked
  if (!row.messageId || !row.studentId || !isReminderKind(kind) || kind === 'due') return 'invalid';
  if (!s || !autoKindOn(s, kind)) return 'auto_off';
  if (!apiReady(state, approved, kind)) return 'template_not_approved';
  const refId = Number(SESSION_KINDS.includes(kind) ? row.ref.sessionId : row.ref.examId);
  if (!Number.isSafeInteger(refId) || refId <= 0) return 'invalid';
  const about: ReminderRef = SESSION_KINDS.includes(kind) ? { sessionId: refId } : { examId: refId };
  // reminderRef: still absent and not covered / the session not cancelled / the marks / the exam published with a score
  const ref = await reminderRef(db, { kind, studentId: row.studentId, ref: about }, null);
  if (await alreadySent(db, kind, row.studentId, ref, row.messageId)) return 'already_sent';
  const msg = await reminderMessage(db, tenant, kind, row.studentId, ref);
  if (!msg) return 'gone';
  const phone = autoPhone(msg, s);
  if (!phone) return 'no_number';
  if (phone !== row.phone) return 'number_changed';
  if (await optedOut(db, phone)) return 'opted_out';
  const body = await reminderBody(db, msg, phone);
  await db.transaction(async (tx) => {
    if (!(await refreshQueued(tx as unknown as TenantConn, row.id, row.messageId, body, null))) return;
    await tx.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel, sent_by, wa_message_id)
      select ${kind}, ${row.studentId}, ${phone}, ${body.body}, ${JSON.stringify(ref)}::jsonb, 'wa_api', null, ${row.messageId}
      where not exists (select 1 from reminder_log where wa_message_id = ${row.messageId})`);
  });
  return null;
}

/** Cancel an automatic send that must not go (M1's cancel: the message fails), with its reason. */
async function skip(db: TenantConn, row: AutoRow, reason: string): Promise<void> {
  const why = `skipped:${reason}`.slice(0, 120);
  await db.transaction(async (t) => {
    const tx = t as unknown as TenantConn;
    if (!(await waOutbox.cancel(tx, row.id))) return;
    await tx.execute(sql`update wa_outbox set last_error = ${why} where id = ${row.id}`);
    await tx.execute(sql`update wa_messages set error_title = ${why} where id = ${row.messageId}`);
  });
}

const errorCode = (e: HttpException): string => {
  const r = e.getResponse();
  return (typeof r === 'object' && r && typeof (r as { code?: unknown }).code === 'string' ? (r as { code: string }).code : `http_${e.getStatus()}`).slice(0, 60);
};

/** The re-check of the center's automatic sends about to fall due (see the file comment). Never throws for one row. */
export async function waAutoPreSend(db: TenantConn, tenant: TenantRecord): Promise<AutoCheckResult> {
  const out: AutoCheckResult = { checked: 0, released: 0, skipped: {}, postponed: 0 };
  const horizon = sql`now() + make_interval(secs => ${AUTO_CHECK_HORIZON_SEC})`;
  const due = await rows<AutoRow>(db, sql`
    select o.id, o.phone_e164 as phone, o.message_id as "messageId", o.student_id as "studentId", coalesce(m.ref, '{}'::jsonb) as ref
    from wa_outbox o left join wa_messages m on m.id = o.message_id
    where o.status = 'queued' and o.source = 'auto' and o.lock_token is null and o.due_at <= ${horizon}
    order by o.due_at, o.id limit ${AUTO_CHECK_BATCH}`);
  if (!due.length) return out;
  const state = await waReady(db, tenant);
  // nothing goes out now (M1's worker holds the rows and expires them after WA_LIMITS.autoExpireHours)
  if (!state.active || state.locked) return out;
  const [s, approved] = [await autoSettings(db), await approvedKinds(db)];
  const started = Date.now();
  const checked: number[] = [];
  for (const row of due) {
    if (Date.now() - started > AUTO_CHECK_BUDGET_MS) break;
    checked.push(row.id);
    out.checked++;
    let reason: string | null;
    try {
      reason = await recheck(db, tenant, s, state, approved, row);
    } catch (e) {
      if (!(e instanceof HttpException)) {
        log.warn({ msg: 'automatic send not checked', tenant: tenant.slug, row: row.id, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
        checked.pop();
        out.checked--;
        continue;
      }
      reason = errorCode(e);
    }
    if (reason) {
      await skip(db, row, reason);
      out.skipped[reason] = (out.skipped[reason] ?? 0) + 1;
    } else out.released++;
  }
  // everything due soon that this pass did not check waits for the next pass: never sent unchecked
  const rest = await db.execute(sql`update wa_outbox set due_at = now() + make_interval(secs => ${AUTO_CHECK_POSTPONE_SEC}), updated_at = now()
    where status = 'queued' and source = 'auto' and lock_token is null and due_at <= ${horizon}
      and not (id = any(${pgArray(checked)}::int[]))`);
  out.postponed = rest.rowCount ?? 0;
  return out;
}
