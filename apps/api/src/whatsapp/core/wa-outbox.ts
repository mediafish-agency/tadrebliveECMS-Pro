/**
 * OWNER: M1. The send queue `wa_outbox` (docs/PHASE5-PLAN.md §A «Outbox»; the lms-worker pattern) — the enqueue API of
 * the other work packages and the per-row send of the worker.
 *
 * ENQUEUE (M2's reminders / automatic sends / login links, C1's chat replies), inside the caller's transaction:
 *   waOutbox.queueMessage(tx, …)  the conversation of the number (created or touched), the wa_messages row (pending) and
 *                                 the outbox row, idempotent by `idemKey` (the same key = the first call's rows);
 *   waOutbox.enqueue(tx, …)       the outbox row for an existing wa_messages row (its conversation gives the number).
 * Both `ON CONFLICT (idem_key) DO NOTHING`; the center's worker is woken after the commit (250 ms for interactive
 * sends, 2 s otherwise). `payload` is the body of POST /{phone}/messages WITHOUT messaging_product / to /
 * biz_opaque_callback_data (the worker adds them: `o:<outboxId>` resolves an in-doubt send); `altPayload` is the
 * template variant sent once instead when Meta answers 131047 (the 24-hour window closed).
 *
 * SEND (one claimed row; the worker is serial per center):
 *   1. the pair spacing (≥ WA_LIMITS.pairSpacingSec since the last attempt to the same number: the row waits) and the
 *      daily cap (Cairo day; past it the row fails `wa_daily_cap` and ONE notification is sent that day);
 *   2. the INTENT before the call: status `sending`, attempts + 1, in_doubt_at = now (a crash mid-call leaves it in doubt);
 *   3. the call, then the outcome:
 *      accepted (a wamid)      → `sent`; the message `accepted` + its wamid; `wa_status` to the senders;
 *      definite refusal        → a pause code pauses the center (the row waits, the attempt is given back); 131047 with
 *                                an altPayload → the template variant once; a temporary code → retried with backoff
 *                                (≤ WA_LIMITS.outboxMaxAttempts tries, never for `otp`); anything else → `failed`;
 *      ambiguous (lost answer) → `in_doubt`: NO blind retry — the status webhook carrying `o:<id>` resolves it, else
 *                                `failed_unknown` after WA_LIMITS.inDoubtResolveMin (a manual «إعادة الإرسال» is a new send).
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import {
  WA_LIMITS, WA_STATUS_RANK, cairoToday, waOpaqueRef, type WaMessageKind, type WaMessageSource, type WaMessageStatus, type WaOutboxStatus,
  type WaTemplateKind,
} from '@ecms/shared';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { notificationHub } from '../../modules/notifications/hub.js';
import type { WaCredentials } from '../contracts.js';
import { waGraph, type WaGraphError } from './graph.js';
import { emitWaCoreEvents } from './wa-listeners.js';
import { waNotify } from './wa-notify.js';
import { pauseWa } from './wa-pause.js';
import { first } from './wa-sql.js';
import { waWake } from './wa-wake.js';

/** Who queued a send (wa_outbox.source / wa_messages.source; never `inbound`). */
export type WaOutboxPurpose = Exclude<WaMessageSource, 'inbound'>;

/** The body of POST /{phone}/messages without messaging_product / to / biz_opaque_callback_data. */
export interface WaGraphMessage {
  type: 'text' | 'template' | 'image' | 'document' | 'audio' | 'video' | 'sticker' | 'location' | 'reaction' | 'interactive';
  [key: string]: unknown;
}

/** How the message row reads once the template variant (altPayload) was sent instead. */
export interface WaAltMessage {
  body?: string | null;
  templateKind?: WaTemplateKind | null;
  templateName?: string | null;
  templateLanguage?: string | null;
}

export interface WaEnqueueInput {
  purpose: WaOutboxPurpose;
  /** unique per intended message (e.g. `rem:<logId>`, `chat:<clientKey>`, `auto:absence:<sessionId>:<studentId>:<phone>`) */
  idemKey: string;
  /** the wa_messages row this send fills (direction out, status pending) */
  messageId: number;
  payload: WaGraphMessage;
  altPayload?: WaGraphMessage | null;
  alt?: WaAltMessage | null;
  /** not before (automatic sends: the delay); default now */
  dueAt?: Date | null;
  studentId?: number | null;
  /** wake the worker within 250 ms (default: everything but `auto`) */
  interactive?: boolean;
}

export interface WaEnqueueResult {
  outboxId: number;
  /** false: the idemKey existed (this is the first call's row) */
  created: boolean;
  status: WaOutboxStatus;
  messageId: number | null;
}

export interface WaQueueMessageInput extends Omit<WaEnqueueInput, 'messageId'> {
  /** the recipient, E.164 */
  phoneE164: string;
  kind: WaMessageKind;
  /** the text as the recipient reads it (text, caption, the rendered template) */
  body: string | null;
  templateKind?: WaTemplateKind | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  /** a wa_media row (outbound media) */
  mediaId?: number | null;
  contextWamid?: string | null;
  ref?: Record<string, unknown>;
  clientKey?: string | null;
  sentBy?: number | null;
}

export interface WaQueueMessageResult extends WaEnqueueResult {
  conversationId: number;
  messageId: number;
}

const E164 = /^\+[1-9]\d{6,14}$/;
const IDEM = /^[A-Za-z0-9_:.+-]{1,200}$/;
const OUTBOX_KINDS = new Set(['text', 'template', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'reaction', 'interactive']);

function check(i: Pick<WaEnqueueInput, 'idemKey' | 'payload' | 'altPayload'>): void {
  if (!IDEM.test(i.idemKey)) throw new Error('wa outbox: bad idemKey');
  if (!OUTBOX_KINDS.has(String(i.payload?.type))) throw new Error('wa outbox: bad payload type');
  if (i.altPayload && i.altPayload.type !== 'template') throw new Error('wa outbox: altPayload must be a template');
}

const stored = (p: WaGraphMessage | null | undefined, alt?: WaAltMessage | null): string | null =>
  p ? JSON.stringify(alt ? { ...p, _ecms: alt } : p) : null;

const wakeAfter = (tenant: TenantRecord | null | undefined, interactive: boolean): void => {
  if (tenant) afterCommit(() => waWake(tenant, { interactive }));
};

async function insertOutbox(tx: TenantConn, i: Omit<WaEnqueueInput, 'messageId'> & { phoneE164: string; conversationId: number | null; messageId: number | null }): Promise<WaEnqueueResult> {
  const row = await first<{ id: number; status: WaOutboxStatus; message_id: number | null; created: boolean }>(tx, sql`
    with ins as (
      insert into wa_outbox (idem_key, kind, source, phone_e164, conversation_id, message_id, student_id, payload, alt_payload, due_at)
      values (${i.idemKey}, ${i.payload.type}, ${i.purpose}, ${i.phoneE164}, ${i.conversationId}, ${i.messageId}, ${i.studentId ?? null},
        ${stored(i.payload)}::jsonb, ${stored(i.altPayload, i.alt)}::jsonb, coalesce(${i.dueAt ?? null}::timestamptz, now()))
      on conflict (idem_key) do nothing
      returning id, status, message_id, true as created)
    select * from ins union all
    select id, status, message_id, false from wa_outbox where idem_key = ${i.idemKey} and not exists (select 1 from ins)`);
  // a concurrent insert of the same key committed after this statement's snapshot: read it now
  const got = row ?? await first<{ id: number; status: WaOutboxStatus; message_id: number | null; created: boolean }>(tx, sql`
    select id, status, message_id, false as created from wa_outbox where idem_key = ${i.idemKey}`);
  if (!got) throw new Error('wa outbox: the row vanished');
  return { outboxId: got.id, created: got.created, status: got.status, messageId: got.message_id };
}

/** The tenant of the current request, if any (the wake-up after the commit). */
const currentTenant = (): TenantRecord | null => maybeCtx()?.tenant ?? null;

export const waOutbox = {
  /** Queue the send of an existing wa_messages row (see the file comment). */
  async enqueue(tx: TenantConn, i: WaEnqueueInput, tenant?: TenantRecord): Promise<WaEnqueueResult> {
    check(i);
    const m = await first<{ conversation_id: number; phone_e164: string }>(tx, sql`select m.conversation_id, c.phone_e164 from wa_messages m
      join wa_conversations c on c.id = m.conversation_id where m.id = ${i.messageId} and m.direction = 'out'`);
    if (!m) throw new Error('wa outbox: no such outbound message');
    const r = await insertOutbox(tx, { ...i, phoneE164: m.phone_e164, conversationId: m.conversation_id, messageId: i.messageId });
    if (r.created) {
      await tx.execute(sql`update wa_messages set outbox_id = ${r.outboxId} where id = ${i.messageId} and outbox_id is null`);
      wakeAfter(tenant ?? currentTenant(), i.interactive ?? i.purpose !== 'auto');
    }
    return r;
  },

  /** The conversation + the message + the outbox row in one go (see the file comment). */
  async queueMessage(tx: TenantConn, i: WaQueueMessageInput, tenant?: TenantRecord): Promise<WaQueueMessageResult> {
    check(i);
    if (!E164.test(i.phoneE164)) throw new Error('wa outbox: phone must be E.164');
    // the same key again: the first call's rows, nothing touched
    const prior = await first<{ id: number; status: WaOutboxStatus; message_id: number | null; conversation_id: number | null }>(tx, sql`
      select id, status, message_id, conversation_id from wa_outbox where idem_key = ${i.idemKey}`);
    if (prior) return { outboxId: prior.id, created: false, status: prior.status, messageId: prior.message_id ?? 0, conversationId: prior.conversation_id ?? 0 };
    const conv = await first<{ id: number }>(tx, sql`insert into wa_conversations (phone_e164, last_message_at, last_preview)
      values (${i.phoneE164}, now(), ${(i.body ?? `[${i.kind}]`).replace(/\s+/g, ' ').slice(0, 120)})
      on conflict (phone_e164) do update set last_message_at = now(), last_preview = excluded.last_preview returning id`);
    const conversationId = conv!.id;
    const r = await insertOutbox(tx, { ...i, phoneE164: i.phoneE164, conversationId, messageId: null });
    if (!r.created) {
      return { ...r, conversationId, messageId: r.messageId ?? 0 };
    }
    const msg = await first<{ id: number }>(tx, sql`insert into wa_messages (conversation_id, direction, kind, body, template_kind, template_name,
        template_language, media_id, context_wamid, status, status_rank, source, student_id, ref, outbox_id, client_key, sent_by)
      values (${conversationId}, 'out', ${i.kind}, ${i.body}, ${i.templateKind ?? null}, ${i.templateName ?? null}, ${i.templateLanguage ?? null},
        ${i.mediaId ?? null}, ${i.contextWamid ?? null}, 'pending', ${WA_STATUS_RANK.pending}, ${i.purpose}, ${i.studentId ?? null},
        ${JSON.stringify(i.ref ?? {})}::jsonb, ${r.outboxId}, ${i.clientKey ?? null}, ${i.sentBy ?? null}) returning id`);
    await tx.execute(sql`update wa_outbox set message_id = ${msg!.id} where id = ${r.outboxId}`);
    wakeAfter(tenant ?? currentTenant(), i.interactive ?? i.purpose !== 'auto');
    return { ...r, conversationId, messageId: msg!.id };
  },

  /** Cancel a queued send (not one already sent / in flight); its message fails with `reason` (default `cancelled`). */
  async cancel(tx: TenantConn, outboxId: number, reason = 'cancelled'): Promise<boolean> {
    const why = reason.slice(0, 120);
    const r = await tx.execute(sql`with c as (update wa_outbox set status = 'cancelled', last_error = ${why === 'cancelled' ? null : why}, lease_until = null,
        lock_token = null, updated_at = now()
        where id = ${outboxId} and status = 'queued' and lock_token is null returning message_id)
      update wa_messages m set status = 'failed', status_rank = ${WA_STATUS_RANK.failed}, status_at = now(), error_title = ${why}
      from c where m.id = c.message_id returning m.id`);
    return (r.rowCount ?? 0) > 0;
  },

  /**
   * Re-render / re-time a QUEUED row nobody holds (M2's automatic sends: a marks edit, the re-check before the send): its
   * payload, altPayload (+ how the message reads once it is sent), the message's text, and `dueAt` when given. Resolves
   * false when the row is no longer queued (claimed, cancelled, sent).
   */
  async refresh(tx: TenantConn, outboxId: number, i: Pick<WaQueueMessageInput, 'payload' | 'altPayload' | 'alt' | 'dueAt' | 'kind' | 'body' | 'templateKind' | 'templateName' | 'templateLanguage'>): Promise<boolean> {
    check({ idemKey: 'refresh', payload: i.payload, altPayload: i.altPayload });
    const r = await first<{ message_id: number | null }>(tx, sql`update wa_outbox set payload = ${stored(i.payload)}::jsonb, alt_payload = ${stored(i.altPayload, i.alt)}::jsonb,
        kind = ${i.payload.type}, due_at = coalesce(${i.dueAt ?? null}::timestamptz, due_at), updated_at = now()
      where id = ${outboxId} and status = 'queued' and lock_token is null returning message_id`);
    if (!r) return false;
    if (r.message_id) {
      await tx.execute(sql`update wa_messages set kind = ${i.kind}, body = ${i.body}, template_kind = ${i.templateKind ?? null}, template_name = ${i.templateName ?? null},
          template_language = ${i.templateLanguage ?? null}
        where id = ${r.message_id} and status = 'pending'`);
    }
    return true;
  },
};

/* ------------------------------------------------------------------ the worker's side */

export interface OutboxRow {
  id: number;
  idem_key: string;
  kind: string;
  source: WaOutboxPurpose;
  phone_e164: string;
  conversation_id: number | null;
  message_id: number | null;
  payload: Record<string, unknown>;
  alt_payload: Record<string, unknown> | null;
  status: WaOutboxStatus;
  attempts: number;
}

export interface SendContext {
  db: TenantConn;
  tenant: TenantRecord;
  creds: WaCredentials;
  token: string;
  /** API messages accepted today (Cairo) before this row */
  sentToday: number;
  dailyCap: number;
  paused: boolean;
  capNotified: boolean;
}

export type SendOutcome = 'sent' | 'retry' | 'failed' | 'in_doubt' | 'deferred' | 'paused' | 'capped' | 'switched' | 'skipped' | 'opted_out';

/** Backoff of a definite, temporary failure (seconds), by the attempt that failed. */
export const outboxBackoffSec = (attempt: number): number => [30, 120, 600][attempt - 1] ?? 600;

/** An authentication (code) template: never retried (a late code is worse than none). */
const isOtp = (row: Pick<OutboxRow, 'payload'>): boolean => String((row.payload['template'] as { name?: unknown } | undefined)?.name ?? '').startsWith('ecms_otp_');

/** Meta codes that no retry can fix (a wrong template, parameters, a number not on WhatsApp…). */
const PERMANENT: ReadonlySet<number> = new Set([100, 131008, 131009, 131021, 131026, 131051, 131052, 131053, 132000, 132001, 132005, 132007, 132012, 132015, 132016, 133010, 135000]);

/**
 * The status Meta's answer gives the message, the logId of its reminder, the `wa_status` event — to the inbox's readers
 * (StreamSee.chat: the thread's ticks; never a teacher-limited user) and to the user who SENT it (their chip), nobody
 * else: another sender's or an automatic send's status is not a teacher's business (Q5-I1 / R5 Q6).
 */
export async function publishStatus(db: TenantConn, tenantId: number, messageId: number, conversationId: number | null, status: WaMessageStatus): Promise<void> {
  const r = await first<{ logId: number | null; sentBy: number | null }>(db, sql`select
      (select id from reminder_log where wa_message_id = ${messageId} limit 1) as "logId",
      (select sent_by from wa_messages where id = ${messageId}) as "sentBy"`).catch(() => undefined);
  const sentBy = r?.sentBy ?? null;
  notificationHub().broadcast(tenantId, 'wa_status', { messageId, logId: r?.logId ?? null, status },
    (see, userId) => (see.chat === true && see.teacherId === null) || (sentBy !== null && userId === sentBy && see.waStatus === true));
  if (conversationId) emitWaCoreEvents([{ type: 'status', tenantId, conversationId, messageId, status }]);
}

const strip = (p: Record<string, unknown>): Record<string, unknown> => {
  const { _ecms: _drop, ...rest } = p;
  void _drop;
  return rest;
};

/** Release a held row with `set` (only while we hold it). */
async function write(db: TenantConn, id: number, token: string, set: SQL): Promise<boolean> {
  const r = await db.execute(sql`update wa_outbox set ${set}, lease_until = null, lock_token = null, updated_at = now() where id = ${id} and lock_token = ${token}`);
  return (r.rowCount ?? 0) > 0;
}

async function failMessage(db: TenantConn, tenantId: number, row: OutboxRow, code: number | null, title: string): Promise<void> {
  if (!row.message_id) return;
  const r = await first<{ conversation_id: number }>(db, sql`update wa_messages set status = 'failed', status_rank = ${WA_STATUS_RANK.failed}, status_at = now(),
      error_code = ${code}, error_title = ${title.slice(0, 200)}
    where id = ${row.message_id} and status not in ('delivered', 'read', 'failed') returning conversation_id`);
  if (r) await publishStatus(db, tenantId, row.message_id, r.conversation_id, 'failed');
}

/**
 * The last call to each (center, number) pair in this process: the sends of a center are serial in one process
 * (wa-wake.ts), so this is exact; after a restart the first send of a pair simply does not wait (Meta's own 131056 is a
 * temporary, retried failure).
 */
const lastPairCall = new Map<string, number>();
const pairKey = (tenantId: number, phone: string): string => `${tenantId}|${phone}`;

/** Seconds until the pair spacing allows a call to this number (0 = now). */
export function pairWaitSec(tenantId: number, phone: string, now = Date.now()): number {
  const last = lastPairCall.get(pairKey(tenantId, phone));
  return last === undefined ? 0 : Math.max(0, Math.ceil((last + WA_LIMITS.pairSpacingSec * 1000 - now) / 1000));
}

/** Note a call to a pair; returns the undo (a definite refusal: Meta sent nothing, the pair's clock is not moved). */
export function notePairCall(tenantId: number, phone: string): () => void {
  const now = Date.now();
  if (lastPairCall.size > 5000) for (const [k, t] of lastPairCall) if (now - t > WA_LIMITS.pairSpacingSec * 1000) lastPairCall.delete(k);
  const key = pairKey(tenantId, phone);
  const prev = lastPairCall.get(key);
  lastPairCall.set(key, now);
  return () => {
    if (lastPairCall.get(key) !== now) return;
    if (prev === undefined) lastPairCall.delete(key);
    else lastPairCall.set(key, prev);
  };
}

/** Tests: forget the pair calls. */
export function resetPairSpacingForTests(): void {
  lastPairCall.clear();
}

/**
 * Does an opt-out (wa_optouts) stop this row? Every send ECMS starts (a reminder, an automatic send, a portal link, any
 * template) — only a free-form chat reply (text / media inside the window) still answers a number that wrote to us
 * (docs/WHATSAPP.md §5). Checked at SEND time too: a guardian's «إيقاف» while a send waits in the queue (a pause, a
 * retry's backoff, the pair spacing, an automatic send's delay) stops it.
 */
export const optOutStops = (row: Pick<OutboxRow, 'source' | 'kind'>): boolean => !(row.source === 'chat' && row.kind !== 'template');

/** One claimed row (see the file comment). `lockToken` is the drain's claim token. */
export async function sendOutboxRow(c: SendContext, row: OutboxRow, lockToken: string): Promise<SendOutcome> {
  const { db, tenant } = c;
  if (optOutStops(row) && (await first(db, sql`select 1 from wa_optouts where phone_e164 = ${row.phone_e164}`))) {
    if (await write(db, row.id, lockToken, sql`status = 'cancelled', in_doubt_at = null, last_error = 'wa_opted_out'`)) {
      await failMessage(db, tenant.id, row, null, 'wa_opted_out');
    }
    return 'opted_out';
  }
  const wait = pairWaitSec(tenant.id, row.phone_e164);
  if (wait > 0) {
    await write(db, row.id, lockToken, sql`due_at = now() + make_interval(secs => ${wait})`);
    return 'deferred';
  }
  if (c.sentToday >= c.dailyCap) {
    if (await write(db, row.id, lockToken, sql`status = 'failed', last_error = 'wa_daily_cap'`)) await failMessage(db, tenant.id, row, null, 'wa_daily_cap');
    if (!c.capNotified) {
      c.capNotified = true;
      await waNotify(db, tenant.id, 'whatsapp.cap_reached', { cap: c.dailyCap }, `wa-cap:${cairoToday()}`);
    }
    return 'capped';
  }
  // the intent, before the call
  const held = await first<{ attempts: number }>(db, sql`update wa_outbox set status = 'sending', attempts = attempts + 1, in_doubt_at = now(),
      lease_until = now() + make_interval(secs => ${WA_LIMITS.outboxLeaseSec}), updated_at = now()
    where id = ${row.id} and lock_token = ${lockToken} and status = 'queued' returning attempts`);
  if (!held) return 'skipped';
  const body = {
    ...strip(row.payload), messaging_product: 'whatsapp', recipient_type: 'individual', to: row.phone_e164.replace(/^\+/, ''),
    biz_opaque_callback_data: waOpaqueRef(row.id),
  };
  const undoPair = notePairCall(tenant.id, row.phone_e164);
  const r = await waGraph().call<{ messages?: { id?: string; message_status?: string }[] }>('POST', `${c.creds.phoneNumberId}/messages`, {
    auth: { token: c.token }, json: body, write: true,
  });
  if (r.ok) {
    const wamid = r.data.messages?.[0]?.id;
    if (typeof wamid !== 'string' || !wamid) {
      // a 200 without a message id: Meta may have taken it — in doubt, never resent blindly
      await write(db, row.id, lockToken, sql`status = 'in_doubt', last_error = 'no_message_id'`);
      return 'in_doubt';
    }
    await write(db, row.id, lockToken, sql`status = 'sent', sent_at = now(), in_doubt_at = null, last_error = null`);
    c.sentToday++;
    if (row.message_id) {
      const m = await first<{ conversation_id: number; status: WaMessageStatus }>(db, sql`update wa_messages set wamid = coalesce(wamid, ${wamid}),
          status = case when status_rank < ${WA_STATUS_RANK.accepted} then 'accepted' else status end,
          status_rank = greatest(status_rank, ${WA_STATUS_RANK.accepted}), status_at = case when status_rank < ${WA_STATUS_RANK.accepted} then now() else status_at end
        where id = ${row.message_id} and (wamid is null or wamid = ${wamid}) returning conversation_id, status`).catch(() => undefined);
      if (m) await publishStatus(db, tenant.id, row.message_id, m.conversation_id, m.status);
    }
    return 'sent';
  }
  if (r.error.definite) undoPair();
  return onFailure(c, row, lockToken, r.error, held.attempts);
}

async function onFailure(c: SendContext, row: OutboxRow, lockToken: string, e: WaGraphError, attempts: number): Promise<SendOutcome> {
  const { db, tenant } = c;
  const code = e.code;
  const label = e.kind === 'graph' ? `graph_${code ?? e.httpStatus}` : `transport_${e.transport}`;
  if (!e.definite) {
    await write(db, row.id, lockToken, sql`status = 'in_doubt', last_error = ${label}`);
    return 'in_doubt';
  }
  if (e.pause) {
    // Meta refused the token / the account: the row waits for the un-pause (this try is given back)
    await write(db, row.id, lockToken, sql`status = 'queued', attempts = greatest(attempts - 1, 0), in_doubt_at = null, last_error = ${label}`);
    await pauseWa(db, tenant.id, e.pause);
    c.paused = true;
    return 'paused';
  }
  if (code === 131047 && row.alt_payload) {
    await switchToAlt(db, tenant.id, row, lockToken);
    return 'switched';
  }
  const retry = e.retryable && !PERMANENT.has(code ?? -1) && attempts < WA_LIMITS.outboxMaxAttempts && !isOtp(row);
  if (retry) {
    await write(db, row.id, lockToken, sql`status = 'queued', in_doubt_at = null, last_error = ${label},
      due_at = now() + make_interval(secs => ${outboxBackoffSec(attempts)})`);
    return 'retry';
  }
  if (await write(db, row.id, lockToken, sql`status = 'failed', in_doubt_at = null, last_error = ${label}`)) {
    await failMessage(db, tenant.id, row, code, e.kind === 'graph' ? e.message || label : label);
  }
  return 'failed';
}

/**
 * The window closed (131047): send the template variant once instead — the row is queued again with altPayload as its
 * payload (no alt left: never a second switch) and the message reads as the template. `lockToken` null: the row is not
 * held (the failed status webhook of an accepted send).
 */
export async function switchToAlt(db: TenantConn, tenantId: number, row: Pick<OutboxRow, 'id' | 'message_id' | 'alt_payload'>, lockToken: string | null): Promise<boolean> {
  if (!row.alt_payload) return false;
  const alt = (row.alt_payload['_ecms'] ?? {}) as WaAltMessage;
  const payload = strip(row.alt_payload);
  const r = await db.execute(sql`update wa_outbox set payload = ${JSON.stringify(payload)}::jsonb, alt_payload = null, kind = 'template', status = 'queued',
      attempts = 0, due_at = now(), in_doubt_at = null, sent_at = null, last_error = 'graph_131047', lease_until = null, lock_token = null, updated_at = now()
    where id = ${row.id} and alt_payload is not null ${lockToken ? sql`and lock_token = ${lockToken}` : sql`and lock_token is null`}`);
  if (!r.rowCount) return false;
  if (row.message_id) {
    await db.execute(sql`update wa_messages set wamid = null, kind = 'template', status = 'pending', status_rank = ${WA_STATUS_RANK.pending}, status_at = now(),
        error_code = null, error_title = null
        ${alt.body !== undefined ? sql`, body = ${alt.body}` : sql``}
        ${alt.templateKind !== undefined ? sql`, template_kind = ${alt.templateKind}` : sql``}
        ${alt.templateName !== undefined ? sql`, template_name = ${alt.templateName}` : sql``}
        ${alt.templateLanguage !== undefined ? sql`, template_language = ${alt.templateLanguage}` : sql``}
      where id = ${row.message_id}`);
  }
  void tenantId;
  return true;
}

/** A fresh claim token for a drain. */
export const newLockToken = (): string => randomUUID();
