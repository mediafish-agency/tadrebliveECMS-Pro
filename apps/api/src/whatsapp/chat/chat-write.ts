/**
 * OWNER: C1. The inbox's writes. Every send goes through M1's outbox (waOutbox.queueMessage: the conversation, the
 * pending wa_messages row and the wa_outbox row in ONE transaction, idempotent by `chat:<clientKey>`; the worker sends
 * it after the commit), source `chat`, sent_by = the staff user. A clientKey already used answers the FIRST call's
 * message (a retry never sends twice); used in another conversation (or by another kind of send) → 422.
 *
 *   send     free text (≤ WA_LIMITS.textMax) only while the 24-hour window is open (409 wa_window_closed); else a template
 *            the inbox may use (chat-templates.ts: `contact`, about one of the conversation's matched students; 409
 *            wa_template_not_approved; 409 wa_opted_out — free text still answers an opted-out number, it wrote to us);
 *            `replyTo` = a message of this thread Meta knows (its wamid) → Meta's `context`. The STORED text (the thread,
 *            the preview; a caption too) masks any portal login token (maskPortalLoginToken: `#t=…`); Meta gets it as typed.
 *   upload   a file (≤ WA_LIMITS.mediaOutMaxBytes, 413 wa_media_too_large) inside the window: sniffed and stored
 *            privately, uploaded to Meta (M1's uploadWaMedia: 415 wa_media_type), then queued as an image / audio /
 *            video / document message (the caption on all but audio; a document keeps its sanitized name).
 *   start    the `contact` template to one of the student's OWN numbers (guardian_phone, phone, whatsapp, a portal
 *            contact; omitted = the guardian's, else the student's: 422 wa_no_number), its conversation (re)opened.
 *   every send: 409 wa_paused while Meta refuses the connection, 409 wa_daily_cap once the center's cap is spent
 *            (waReady), never for an opted-out template.
 *   patch    assign (a chat:reply holder: an active user, the owner or holding chat:read + chat:reply, never a
 *            teacher-limited one — else 422 chat_assignee_invalid) / unassign, close / reopen, opt-out on / off
 *            (wa_optouts, source `staff`; audited with the number masked). Lifting an opt-out the NUMBER asked for (its
 *            keyword, source `keyword`) takes whatsapp:manage (the owner included) — 403 chat_optout_keyword otherwise;
 *            a staff-set one any chat:reply holder (R5 Q4).
 *   read     unread = 0; when it was > 0 and the center turned read receipts on, Meta's read receipt of the last inbound
 *            message (best effort: never fails the call).
 *   remove   «حذف المحادثة» (whatsapp:manage): the private storage objects FIRST, each proven gone (head) — else 503
 *            media_storage_unavailable and NOTHING deleted (Q5-R3) —, then the rows (messages, media, outbox: the
 *            cascade; the `wa_api` reminders keep their message's status in reminder_log.wa_status, Q5-R4) — an object
 *            stored meanwhile is removed right after —, audited with the number masked and the counts. The opt-out of
 *            the number stays (it is about the number, not the thread).
 * After each commit: the `chat {c, k}` stream event (chat-live.ts) and, when unread / open changed, the badge hint.
 */
import type { HttpException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import {
  ChatUploadFieldsSchema, WA_LIMITS, maskPortalLoginToken, maskPortalPhone, type ChatConversationDto, type ChatEventKind, type ChatMessageDto,
  type ChatPatchRequest, type ChatSendRequest, type ChatStartRequest, type UserRef, type WaMessageKind,
} from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { privateMedia } from '../../core/storage/object-store.js';
import { runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../../modules/billing/ledger.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { keepWaStatusSql } from '../../modules/reminders/reminders.service.js';
import { TEACHER_LIMITED_SQL, expandPerms } from '../../modules/notifications/audience.js';
import { sendWaReadReceipt, uploadWaMedia, waOutbox, waReady, type WaGraphMessage, type WaQueueMessageInput } from '../core/index.js';
import { waError } from '../wa-http.js';
import { loadWaSettings } from '../wa-state.js';
import { invalid } from './chat-http.js';
import { chatBadgeChanged, emitChat } from './chat-live.js';
import { matchPhones, studentNumbers } from './chat-match.js';
import { safeFilename } from './chat-media.js';
import { conversationRow, getConversation, messageById, type ConversationRow } from './chat-read.js';
import { approvedTemplateName, contactTemplate, isChatTemplateKind } from './chat-templates.js';

export interface ChatActor {
  userId: number;
  ip: string | null;
  /** whatsapp:manage (the owner included): may lift an opt-out the number asked for itself (R5 Q4) */
  manage?: boolean;
}

type Tenant = TenantRecord;

const idemKey = (clientKey: string): string => `chat:${clientKey}`;

/** The conversation's row, or 404 chat_not_found. */
async function mustConversation(conn: TenantConn, id: number): Promise<ConversationRow> {
  const r = await conversationRow(conn, id);
  if (!r) throw waError('chat_not_found');
  return r;
}

/** A message already sent with this clientKey (the replay), or undefined. */
async function priorSend(conn: TenantConn, clientKey: string): Promise<{ id: number; conversationId: number; source: string } | undefined> {
  return one(conn, sql`select id, conversation_id as "conversationId", source from wa_messages where client_key = ${clientKey}`);
}

/** The replay of a clientKey in THIS conversation, or 422 when it was used elsewhere; undefined when it is new. */
async function replay(conn: TenantConn, conversationId: number, clientKey: string): Promise<ChatMessageDto | undefined> {
  const p = await priorSend(conn, clientKey);
  if (!p) return undefined;
  if (p.conversationId !== conversationId || p.source !== 'chat') throw invalid('clientKey', 'client_key_reused');
  return (await messageById(conn, conversationId, p.id))!;
}

/** May the center send now? 409 wa_paused / wa_not_configured / wa_daily_cap. */
async function assertCanSend(conn: TenantConn, tenant: Tenant): Promise<void> {
  const r = await waReady(conn, tenant);
  if (r.paused) throw waError('wa_paused');
  if (!r.active) throw waError('wa_not_configured');
  if (r.capLeft <= 0) throw waError('wa_daily_cap', { cap: r.dailyCap });
}

/** Queue one chat send and emit after the commit; resolves the new message's DTO. */
async function queue(conn: TenantConn, tenant: Tenant, i: Omit<WaQueueMessageInput, 'purpose' | 'idemKey' | 'interactive'> & { clientKey: string }, reopen = false): Promise<{ conversationId: number; messageId: number; created: boolean }> {
  const r = await runInTx(async (tx) => {
    const q = await waOutbox.queueMessage(tx, { ...i, purpose: 'chat', idemKey: idemKey(i.clientKey), interactive: true }, tenant);
    if (reopen) await tx.execute(sql`update wa_conversations set status = 'open' where id = ${q.conversationId} and status <> 'open'`);
    return q;
  });
  emitChat(tenant.id, r.conversationId, 'message');
  return { conversationId: r.conversationId, messageId: r.messageId, created: r.created };
}

/** The message a reply quotes: one of this thread's that Meta knows (422 otherwise). */
async function replyContext(conn: TenantConn, conversationId: number, replyTo: number | undefined): Promise<string | null> {
  if (!replyTo) return null;
  const r = await one<{ wamid: string | null }>(conn, sql`select wamid from wa_messages where id = ${replyTo} and conversation_id = ${conversationId}`);
  if (!r?.wamid) throw invalid('replyTo', 'reply_not_found');
  return r.wamid;
}

/* ------------------------------------------------------------------ send */

/** POST conversations/:id/messages (see the file comment). */
export async function sendMessage(conn: TenantConn, tenant: Tenant, actor: ChatActor, id: number, body: ChatSendRequest): Promise<ChatMessageDto> {
  const conv = await mustConversation(conn, id);
  const again = await replay(conn, id, body.clientKey);
  if (again) return again;
  await assertCanSend(conn, tenant);
  const context = await replyContext(conn, id, body.replyTo);
  const ctx = context ? { context: { message_id: context } } : {};
  if (body.text !== undefined) {
    if (!conv.windowUntil) throw waError('wa_window_closed');
    const payload: WaGraphMessage = { type: 'text', text: { body: body.text, preview_url: false }, ...ctx };
    const q = await queue(conn, tenant, {
      // stored (the thread, the preview) with any portal login token masked; Meta gets the text as typed
      phoneE164: conv.phone, kind: 'text', body: maskPortalLoginToken(body.text), payload, contextWamid: context, clientKey: body.clientKey, sentBy: actor.userId,
    });
    return (await messageById(conn, q.conversationId, q.messageId))!;
  }
  const kind = body.template!;
  if (!isChatTemplateKind(kind)) throw invalid('template', 'template_not_for_chat');
  if (conv.optedOut) throw waError('wa_opted_out');
  const name = await approvedTemplateName(conn, kind);
  if (!name) throw waError('wa_template_not_approved', { kind });
  const matches = (await matchPhones(conn, [conv.phone])).get(conv.phone) ?? [];
  const student = body.studentId !== undefined ? matches.find((m) => m.studentId === body.studentId) : matches.length === 1 ? matches[0] : undefined;
  if (!student) throw invalid('studentId', body.studentId !== undefined ? 'student_not_matched' : 'student_required');
  const t = await contactTemplate(conn, name, student.name);
  const q = await queue(conn, tenant, {
    phoneE164: conv.phone, kind: 'template', body: t.body, templateKind: t.kind, templateName: t.name, templateLanguage: 'ar',
    payload: { ...t.payload, ...ctx }, contextWamid: context, clientKey: body.clientKey, sentBy: actor.userId, studentId: student.studentId,
  });
  return (await messageById(conn, q.conversationId, q.messageId))!;
}

/* ------------------------------------------------------------------ upload */

/** Meta's message type of a stored (sniffed) type. */
export function mediaKindOf(mime: string): Extract<WaMessageKind, 'image' | 'audio' | 'video' | 'document'> {
  if (mime === 'image/jpeg' || mime === 'image/png') return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  return 'document';
}

export interface UploadedFile {
  buffer: Buffer;
  size: number;
  originalname?: string | undefined;
  mimetype?: string | undefined;
}

/**
 * The uploads of one (center, clientKey) in this process, one at a time (a double tap, a retry sent while the first is
 * still uploading): the second waits, then finds the first's message (the replay) — ONE stored copy, ONE Meta upload
 * (Q5-S6). The API is one process (deploy/systemd/ecms-api.service); across processes R5's discard below still leaves no
 * stored copy without its row (at worst an unused upload at Meta, which Meta expires).
 */
const uploadLocks = new Map<string, Promise<void>>();
async function oneUploadAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = uploadLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const chain = prev.then(() => mine);
  uploadLocks.set(key, chain);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (uploadLocks.get(key) === chain) uploadLocks.delete(key);
  }
}

/** POST conversations/:id/media (see the file comment). */
export async function sendMedia(conn: TenantConn, tenant: Tenant, actor: ChatActor, id: number, file: UploadedFile | undefined, rawFields: unknown): Promise<ChatMessageDto> {
  const f = ChatUploadFieldsSchema.safeParse(rawFields ?? {});
  if (!f.success) {
    const i = f.error.issues[0];
    throw invalid(i?.path.join('.') || 'fields', i?.message ?? 'invalid');
  }
  const conv = await mustConversation(conn, id);
  return oneUploadAtATime(`${tenant.id}:${f.data.clientKey}`, () => uploadOne(conn, tenant, actor, id, conv, file, f.data));
}

async function uploadOne(
  conn: TenantConn, tenant: Tenant, actor: ChatActor, id: number, conv: ConversationRow, file: UploadedFile | undefined,
  fields: { clientKey: string; caption?: string | undefined },
): Promise<ChatMessageDto> {
  const again = await replay(conn, id, fields.clientKey);
  if (again) return again;
  if (!file?.buffer) throw invalid('file', 'required');
  if (file.size > WA_LIMITS.mediaOutMaxBytes || file.buffer.length > WA_LIMITS.mediaOutMaxBytes) throw waError('wa_media_too_large', { max: WA_LIMITS.mediaOutMaxBytes });
  await assertCanSend(conn, tenant);
  if (!conv.windowUntil) throw waError('wa_window_closed');
  const filename = file.originalname ? file.originalname.slice(0, 200) : null;
  const up = await uploadWaMedia(conn, tenant, { conversationId: id, bytes: file.buffer, filename, declaredMime: file.mimetype ?? null });
  const kind = mediaKindOf(up.mime);
  const caption = kind === 'audio' ? null : fields.caption || null;
  const part: Record<string, unknown> = { id: up.metaMediaId };
  if (caption) part['caption'] = caption;
  if (kind === 'document') part['filename'] = safeFilename(filename, up.mediaId, up.mime);
  /** nothing queued with this upload: its stored copy and row go again (the object first) */
  const discard = async () => {
    await privateMedia().delete([up.storageKey]);
    await conn.execute(sql`delete from wa_media w where w.id = ${up.mediaId} and not exists (select 1 from wa_messages m where m.media_id = w.id)`).catch(() => undefined);
  };
  let q: Awaited<ReturnType<typeof queue>>;
  try {
    q = await queue(conn, tenant, {
      phoneE164: conv.phone, kind, body: caption && maskPortalLoginToken(caption), payload: { type: kind, [kind]: part }, mediaId: up.mediaId,
      clientKey: fields.clientKey, sentBy: actor.userId,
    });
  } catch (e) {
    await discard();
    throw e;
  }
  // the same clientKey won by a concurrent request (a double tap, a retry): ITS message is the answer, this copy is
  // nobody's (R5: no stored file is ever left without the row that would delete it)
  if (!q.created) await discard();
  return (await messageById(conn, q.conversationId, q.messageId))!;
}

/* ------------------------------------------------------------------ start */

/** POST start (see the file comment). */
export async function startConversation(conn: TenantConn, tenant: Tenant, actor: ChatActor, body: ChatStartRequest): Promise<ChatConversationDto> {
  const prior = await priorSend(conn, body.clientKey);
  if (prior) {
    if (prior.source !== 'chat') throw invalid('clientKey', 'client_key_reused');
    return getConversation(conn, prior.conversationId);
  }
  const student = await studentNumbers(conn, body.studentId);
  if (!student) throw invalid('studentId', 'not_found');
  const phone = body.phone ?? student.numbers[0]?.phone;
  if (!phone || !student.numbers.some((n) => n.phone === phone)) throw waError('wa_no_number');
  await assertCanSend(conn, tenant);
  if (await one(conn, sql`select 1 from wa_optouts where phone_e164 = ${phone}`)) throw waError('wa_opted_out');
  const name = await approvedTemplateName(conn, 'contact');
  if (!name) throw waError('wa_template_not_approved', { kind: 'contact' });
  const t = await contactTemplate(conn, name, student.name);
  const q = await queue(conn, tenant, {
    phoneE164: phone, kind: 'template', body: t.body, templateKind: t.kind, templateName: t.name, templateLanguage: 'ar', payload: t.payload,
    clientKey: body.clientKey, sentBy: actor.userId, studentId: student.id,
  }, true);
  return getConversation(conn, q.conversationId);
}

/* ------------------------------------------------------------------ patch / read / remove */

/** Who a conversation may be assigned to (users `u`): an active user, never a teacher-limited one, the owner or a chat:read + chat:reply holder. */
function assigneeRule(): SQL {
  const has = (p: string) => sql`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
    where ur.user_id = u.id and r.permissions && ${pgArray(expandPerms([p]))}::text[])`;
  return sql`u.active and not ${TEACHER_LIMITED_SQL} and (u.is_owner or (${has('chat:read')} and ${has('chat:reply')}))`;
}

/** Is this user someone a conversation may be assigned to (see the file comment)? */
export async function isChatAssignee(conn: TenantConn, userId: number): Promise<boolean> {
  return !!(await one(conn, sql`select u.id from users u where u.id = ${userId} and ${assigneeRule()}`));
}

/** GET assignees: everyone isChatAssignee accepts, by name (the «إسناد إلى» picker; a center has a handful of staff). */
export function listChatAssignees(conn: TenantConn): Promise<UserRef[]> {
  return rows<UserRef>(conn, sql`select u.id, u.name, u.avatar_path as avatar from users u where ${assigneeRule()} order by u.name, u.id limit 500`);
}

/** PATCH conversations/:id (see the file comment). */
export async function patchConversation(conn: TenantConn, tenant: Tenant, actor: ChatActor, id: number, body: ChatPatchRequest): Promise<ChatConversationDto> {
  const changed = new Set<ChatEventKind>();
  let badge = false;
  await runInTx(async (tx) => {
    const cur = await one<{ phone: string; status: 'open' | 'closed'; assignedTo: number | null; unread: number }>(tx, sql`
      select phone_e164 as phone, status, assigned_to as "assignedTo", unread from wa_conversations where id = ${id} for update`);
    if (!cur) throw waError('chat_not_found');
    if (body.assignTo !== undefined && body.assignTo !== cur.assignedTo) {
      if (body.assignTo !== null && !(await isChatAssignee(tx, body.assignTo))) throw waError('chat_assignee_invalid');
      await tx.execute(sql`update wa_conversations set assigned_to = ${body.assignTo} where id = ${id}`);
      changed.add('assign');
    }
    if (body.status && body.status !== cur.status) {
      await tx.execute(sql`update wa_conversations set status = ${body.status} where id = ${id}`);
      changed.add('state');
      badge = cur.unread > 0;
    }
    if (body.optedOut !== undefined) {
      const masked = maskPortalPhone(cur.phone);
      if (!body.optedOut && actor.manage !== true) {
        // the number's own «إيقاف» / STOP: only whatsapp:manage lifts it; a staff-set one any chat:reply holder (R5 Q4)
        const o = await one<{ source: string }>(tx, sql`select source from wa_optouts where phone_e164 = ${cur.phone} for update`);
        if (o?.source === 'keyword') throw waError('chat_optout_keyword');
      }
      const r = body.optedOut
        ? await tx.execute(sql`insert into wa_optouts (phone_e164, source, opted_out_by) values (${cur.phone}, 'staff', ${actor.userId}) on conflict (phone_e164) do nothing`)
        : await tx.execute(sql`delete from wa_optouts where phone_e164 = ${cur.phone}`);
      if ((r.rowCount ?? 0) > 0) {
        await audit(tx, {
          userId: actor.userId, model: 'wa-optout', recordId: id, action: body.optedOut ? 'create' : 'delete',
          changes: { phone: body.optedOut ? [null, masked] : [masked, null] }, ip: actor.ip,
        });
        changed.add('state');
      }
    }
  });
  for (const k of changed) emitChat(tenant.id, id, k);
  if (badge) chatBadgeChanged();
  return getConversation(conn, id);
}

/** POST conversations/:id/read (see the file comment). */
export async function markRead(conn: TenantConn, tenant: Tenant, id: number): Promise<ChatConversationDto> {
  const r = await runInTx((tx) => one<{ prev: number }>(tx, sql`
    with old as (select id, unread from wa_conversations where id = ${id} for update)
    update wa_conversations c set unread = 0 from old where c.id = old.id returning old.unread as prev`));
  if (!r) throw waError('chat_not_found');
  if (r.prev > 0) {
    emitChat(tenant.id, id, 'read');
    chatBadgeChanged();
    const settings = await loadWaSettings(conn).catch(() => null);
    if (settings?.readReceipts) {
      const last = await one<{ wamid: string }>(conn, sql`select wamid from wa_messages
        where conversation_id = ${id} and direction = 'in' and wamid is not null and kind <> 'reaction' order by id desc limit 1`);
      if (last) await sendWaReadReceipt(conn, tenant, last.wamid).catch(() => false);
    }
  }
  return getConversation(conn, id);
}

/**
 * 503 media_storage_unavailable for «حذف المحادثة» when the private store did not remove every file (a permission error,
 * a bucket refusing the deletes): nothing of the conversation is deleted — its rows still name every file (Q5-R3).
 */
const filesNotRemoved = (): HttpException => apiError(503, 'media_storage_unavailable', {
  ar: 'تعذّر حذف ملفات المحادثة الآن، فلم تُحذف المحادثة. حاول مرة أخرى بعد قليل.',
  en: 'The conversation’s files could not be removed right now, so the conversation was not deleted. Please try again shortly.',
});

/** Is each key's object gone from the store (head says so)? A store that does not answer has not proven it. */
async function allGone(keys: readonly string[]): Promise<boolean> {
  const store = privateMedia();
  for (let i = 0; i < keys.length; i += 8) {
    const heads = await Promise.all(keys.slice(i, i + 8).map((k) => store.head(k).then((h) => h === null, () => false)));
    if (heads.includes(false)) return false;
  }
  return true;
}

/** DELETE conversations/:id (see the file comment). */
export async function removeConversation(conn: TenantConn, tenant: Tenant, actor: ChatActor, id: number): Promise<void> {
  const conv = await mustConversation(conn, id);
  const before = await rows<{ key: string }>(conn, sql`select storage_key as key from wa_media where conversation_id = ${id} and storage_key is not null`);
  const keys = before.map((r) => r.key);
  // the files first, each proven gone (head) before any row goes: else 503 and everything kept (retention's rule)
  if (keys.length) {
    await privateMedia().delete(keys).catch(() => undefined);
    if (!(await allGone(keys))) throw filesNotRemoved();
  }
  const done = await runInTx(async (tx) => {
    // a reminder sent through the API keeps its message's status (a refused send stays «not sent»: Q5-R4)
    await tx.execute(keepWaStatusSql(sql`array[${id}]::int[]`));
    const media = await rows<{ key: string | null }>(tx, sql`delete from wa_media where conversation_id = ${id} returning storage_key as key`);
    const messages = await one<{ n: number }>(tx, sql`with d as (delete from wa_messages where conversation_id = ${id} returning 1) select count(*)::int as n from d`);
    const gone = await tx.execute(sql`delete from wa_conversations where id = ${id}`);
    if (!gone.rowCount) throw waError('chat_not_found');
    await audit(tx, {
      userId: actor.userId, model: 'wa-conversation', recordId: id, action: 'delete',
      changes: { phone: [maskPortalPhone(conv.phone), null], messages: [messages?.n ?? 0, null], media: [media.length, null] }, ip: actor.ip,
    });
    return media.map((m) => m.key).filter((k): k is string => !!k);
  });
  const late = done.filter((k) => !before.some((b) => b.key === k));
  if (late.length) await privateMedia().delete(late);
  emitChat(tenant.id, id, 'deleted');
  if (conv.unread > 0 && conv.status === 'open') chatBadgeChanged();
}
