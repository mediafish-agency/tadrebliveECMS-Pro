/**
 * OWNER: M2 (sending). The one-click send «إرسال» through the center's own WhatsApp Business number
 * (POST API.reminders.send; docs/PHASE5-PLAN.md §A «One-click send») and the statuses of the sends
 * (GET API.reminders.delivery).
 *
 * send, in this order (the controller asserted canLogReminder(kind) first):
 *   1. the same `clientKey` of the same user again → the first send's answer (`replayed: true`), never a second message
 *      (wa_outbox.idem_key `ui:<userId>:<clientKey>`, checked again under the lock);
 *   2. what /log checks: the student (404), the reference against the data and the teacher scope (reminders.service.ts
 *      reminderRef: 404 outside the scope, 422 cancelled / not absent / no marks / not published / nothing due);
 *   3. 409 wa_use_link {kind}: the kind is not `api` now (WhatsApp not active, paused, the center locked, the kind's
 *      Arabic template of the current set not approved) — the web falls back to wa.me + /log at once;
 *   4. the message from the DB (reminder-vars.ts — the client's text never goes out): 422 wa_no_number without a mobile
 *      for the kind's recipient; 409 wa_opted_out when the number stopped messages (wa_optouts);
 *   5. under a per-message advisory lock: 409 wa_recently_sent {sentAt} when the same kind + student + reference went
 *      to the same number in the last WA_LIMITS.recentlySentMin minutes (wa.me or API, failed API sends ignored) unless
 *      `force`; 409 wa_daily_cap {cap} when today's accepted + still queued API messages reach wa_settings.daily_cap;
 *   6. the body (wa-body.ts: window open → the center's own text + the template as altPayload; closed → the template)
 *      and, in ONE transaction, waOutbox.queueMessage (source `reminder`, the conversation + the pending message + the
 *      outbox row; M1's worker sends it after the commit) + the reminder_log row (channel `wa_api`, the text as read,
 *      wa_message_id). Answer: {logId, messageId, status: 'pending', replayed: false}; the ticks follow as `wa_status`.
 *
 * delivery: the statuses of the caller's VISIBLE `wa_api` log rows only (the history's rule, reminderLogScope: a
 * teacher-limited user their own sessions' / exams' rows, money reminders only with the dues rule); unknown or invisible
 * ids are simply absent.
 */
import { sql } from 'drizzle-orm';
import {
  REMINDER_MESSAGE_MAX, WA_LIMITS, reminderTemplate, renderTemplate, type ReminderDeliveryResponse, type ReminderKind, type ReminderRef,
  type ReminderSendResponse, type WaMessageStatus,
} from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { one, pgArray, rows, toIso } from '../../modules/billing/sql.js';
import { reminderLogScope, reminderRef, sentOk } from '../../modules/reminders/reminders.service.js';
import { waOutbox, waReady, type WaReadiness } from '../core/index.js';
import { waError } from '../wa-http.js';
import { approvedKinds, chooseBody, optedOut, windowOpen, type WaBody } from './wa-body.js';
import { reminderMessage, type ReminderMessage } from './reminder-vars.js';

export interface SendReminderInput {
  kind: ReminderKind;
  studentId: number;
  ref: ReminderRef;
  clientKey: string;
  force?: boolean | undefined;
}

export interface SendActor {
  tenant: TenantRecord;
  userId: number | null;
  /** teacherScope(): the teacher id of a teacher-limited user, else null */
  teacherId: number | null;
}

/** The outbox key of a one-click send: the user's own click key (another user's identical key is another send). */
export const uiIdemKey = (userId: number | null, clientKey: string): string => `ui:${userId ?? 0}:${clientKey}`;

/** What identifies "the same message" for wa_recently_sent / an automatic send's manual check (alias `r`). */
export function sameMessage(kind: ReminderKind, studentId: number, ref: ReminderRef): ReturnType<typeof sql> {
  const about = ref.sessionId !== undefined && (kind === 'absence' || kind === 'result' || kind === 'result_student')
    ? sql`and r.ref->>'sessionId' = ${String(ref.sessionId)}`
    : ref.examId !== undefined && (kind === 'exam' || kind === 'exam_student') ? sql`and r.ref->>'examId' = ${String(ref.examId)}` : sql``;
  return sql`r.kind = ${kind} and r.student_id = ${studentId} ${about}`;
}

/** Is the kind sendable through the API now (step 3)? */
export function apiReady(state: WaReadiness, approved: ReadonlySet<string>, kind: ReminderKind | 'portal_link'): boolean {
  return state.active && !state.locked && state.kinds[kind] === 'api' && approved.has(kind);
}

/** Today's API messages, sent or still on their way (the daily cap's count at queue time). */
export async function capUsed(conn: TenantConn, state: Pick<WaReadiness, 'sentToday'>): Promise<number> {
  const r = await one<{ n: number }>(conn, sql`select count(*)::int as n from wa_outbox where status in ('queued', 'sending', 'in_doubt') and kind <> 'read'`);
  return state.sentToday + Number(r?.n ?? 0);
}

/** The first send of a click key, as the response (null: none). */
async function replay(conn: TenantConn, idemKey: string): Promise<ReminderSendResponse | null> {
  const r = await one<{ messageId: number | null; status: WaMessageStatus | null; logId: number | null }>(conn, sql`
    select o.message_id as "messageId", m.status, (select l.id from reminder_log l where l.wa_message_id = o.message_id order by l.id limit 1) as "logId"
    from wa_outbox o left join wa_messages m on m.id = o.message_id where o.idem_key = ${idemKey}`);
  if (!r) return null;
  return { logId: r.logId ?? 0, messageId: r.messageId ?? 0, status: r.status ?? 'failed', replayed: true };
}

/** The free text of a reminder: the center's own template of the kind (the wa.me text). */
export const reminderFreeText = (m: Pick<ReminderMessage, 'kind' | 'centerTemplate' | 'vars'>): string =>
  renderTemplate(reminderTemplate(m.kind, m.centerTemplate), m.vars);

/** The body of a reminder to `phone` (wa-body.ts chooseBody with the number's window). */
export async function reminderBody(conn: TenantConn, m: ReminderMessage, phone: string): Promise<WaBody> {
  return chooseBody({ templateKind: m.kind, vars: m.vars, freeText: reminderFreeText(m), windowOpen: await windowOpen(conn, phone), maxText: REMINDER_MESSAGE_MAX });
}

/** POST API.reminders.send (see the file comment). */
export async function sendReminder(input: SendReminderInput, a: SendActor): Promise<ReminderSendResponse> {
  const conn = tdb();
  const idemKey = uiIdemKey(a.userId, input.clientKey);
  const first = await replay(conn, idemKey);
  if (first) return first;

  const student = await one<{ id: number }>(conn, sql`select id from students where id = ${input.studentId}`);
  if (!student) throw apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });
  const ref = await reminderRef(conn, input, a.teacherId);

  const [state, approved] = await Promise.all([waReady(conn, a.tenant), approvedKinds(conn)]);
  if (!apiReady(state, approved, input.kind)) throw waError('wa_use_link', { kind: input.kind });

  const msg = await reminderMessage(conn, a.tenant, input.kind, input.studentId, ref);
  if (!msg) throw apiError(404, 'not_found', { ar: 'لم يعد هذا السجل موجودًا', en: 'This record no longer exists' });
  const phone = msg.phone;
  if (!phone || !msg.numbers.includes(phone)) throw waError('wa_no_number', { kind: input.kind });
  if (await optedOut(conn, phone)) throw waError('wa_opted_out');
  const body = await reminderBody(conn, msg, phone);

  return runInTx(async (tx) => {
    // one message at a time per (kind, student, reference): two quick clicks never both pass the «recently sent» check
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wa-send:${input.kind}:${input.studentId}:${ref.sessionId ?? ref.examId ?? 0}`}))`);
    const again = await replay(tx, idemKey);
    if (again) return again;
    if (!input.force) {
      const recent = await one<{ at: Date | string | null }>(tx, sql`
        select max(r.sent_at) as at from reminder_log r
        where ${sameMessage(input.kind, input.studentId, ref)} and r.phone = ${phone} and ${sentOk('r')}
          and r.sent_at > now() - make_interval(mins => ${WA_LIMITS.recentlySentMin})`);
      if (recent?.at) throw waError('wa_recently_sent', { sentAt: toIso(recent.at) });
    }
    if ((await capUsed(tx, state)) >= state.dailyCap) throw waError('wa_daily_cap', { cap: state.dailyCap });
    const q = await waOutbox.queueMessage(tx, {
      purpose: 'reminder', idemKey, phoneE164: phone, kind: body.kind, body: body.body, templateKind: body.templateKind, templateName: body.templateName,
      templateLanguage: body.templateLanguage, payload: body.payload, altPayload: body.altPayload, alt: body.alt, studentId: input.studentId,
      ref: { kind: input.kind, ...ref }, sentBy: a.userId, interactive: true,
    }, a.tenant);
    if (!q.created) return (await replay(tx, idemKey))!;
    const log = await one<{ id: number }>(tx, sql`
      insert into reminder_log (kind, student_id, phone, message, ref, channel, sent_by, wa_message_id)
      values (${input.kind}, ${input.studentId}, ${phone}, ${body.body}, ${JSON.stringify(ref)}::jsonb, 'wa_api', ${a.userId}::int, ${q.messageId})
      returning id`);
    return { logId: log!.id, messageId: q.messageId, status: 'pending', replayed: false };
  });
}

/** GET API.reminders.delivery (see the file comment). */
export async function deliveryOf(
  conn: TenantConn, logIds: readonly number[], opts: { teacherId: number | null; dues: boolean },
): Promise<ReminderDeliveryResponse> {
  if (!logIds.length) return { items: [] };
  const list = await rows<{ logId: number; messageId: number; status: WaMessageStatus; errorCode: number | null; at: Date | string }>(conn, sql`
    select r.id as "logId", m.id as "messageId", m.status, m.error_code as "errorCode", coalesce(m.status_at, m.created_at) as at
    from reminder_log r join wa_messages m on m.id = r.wa_message_id
    where r.id = any(${pgArray(logIds)}::int[]) and r.channel = 'wa_api' and ${reminderLogScope(opts)}
    order by r.id`);
  return { items: list.map((r) => ({ ...r, at: toIso(r.at)! })) };
}
