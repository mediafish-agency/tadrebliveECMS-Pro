/**
 * OWNER: C1. The inbox's reads: the conversation list (filters, search, cursor), one conversation, a thread page — and the
 * DTO shapes (@ecms/shared chat.ts). Nothing here writes.
 *
 * LIST — newest activity first (last_message_at desc, id desc; wa_conversations_last_idx), CHAT_LIMITS.pageSize a page;
 * `next` = `<last_message_at in µs since the epoch>_<id>` of the page's last row (opaque to the client; exact to the
 * microsecond, so a page boundary never skips or repeats a row that did not move). Filters: `all` = every OPEN
 * conversation, `unread` = open with unread > 0, `mine` = open and assigned to the caller, `unassigned` = open and
 * assigned to nobody, `closed` = the closed ones. Search (`q`, ≥ CHAT_LIMITS.searchMin): a student's name / code / any of
 * the record's text (students.search_text, every word, Arabic-normalized like the registry's search) → that student's
 * numbers (guardian_phone, phone, whatsapp, portal contacts); the number's digits (≥ 4; a local 01… also as +201…); the
 * contact's WhatsApp profile name (normalized). Any of the three.
 *
 * CONVERSATION — ChatConversationDto: the full E.164 number (staff), the profile name, open / closed, the assignee
 * {id, name} (null when unassigned or the user no longer exists), unread, the times, `windowOpenUntil` (last inbound +
 * WA_LIMITS.windowHours while in the future, by the database clock), the short preview, `optedOut` (wa_optouts) + who
 * asked for it (`optOutSource`: the number's keyword or the staff) and the
 * live matches (chat-match.ts: {studentId, name, code, via, archived} ONLY — never a balance or a note).
 *
 * THREAD — ChatMessagesPage: the newest CHAT_LIMITS.messagesPage messages first (`before` = an id: the older page), each
 * page oldest first. Per message: kind, text (null for a reaction: its emoji is in `reaction`), the template's kind /
 * name, the media object {id, mime, bytes, filename, status} (never its storage key nor Meta's id: the bytes come from
 * GET /api/chat/media/:id), a location, a reaction {emoji, messageId of its target in this thread}, the message it
 * replies to (`replyTo`, Meta's context id resolved within the thread), the status + Meta's error when failed, the
 * source, the student a reminder was about, who sent it.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  CHAT_LIMITS, WA_LIMITS, escapeLike, toLatinDigits, type ChatConversationDto, type ChatConversationPage, type ChatFilter, type ChatMediaDto,
  type ChatMessageDto, type ChatMessagesPage, type WaMessageKind, type WaMessageSource, type WaMessageStatus, type WaTemplateKind,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { one, rows, toIso } from '../../modules/billing/sql.js';
import { searchTokens } from '../../registry/query/search.js';
import { waError } from '../wa-http.js';
import { invalid } from './chat-http.js';
import { matchPhones } from './chat-match.js';

/* ------------------------------------------------------------------ conversations */

export interface ConversationRow {
  id: number;
  phone: string;
  profileName: string | null;
  status: 'open' | 'closed';
  assignedTo: number | null;
  assigneeName: string | null;
  assigneeAvatar: string | null;
  unread: number;
  lastMessageAt: Date;
  lastInboundAt: Date | null;
  lastPreview: string | null;
  optedOut: boolean;
  optOutSource: 'keyword' | 'staff' | null;
  windowUntil: Date | null;
  /** last_message_at in µs since the epoch (the cursor) */
  cur: string;
}

/** The columns of a ConversationRow over `wa_conversations c`. */
const CONVERSATION_COLUMNS = sql`c.id, c.phone_e164 as phone, c.profile_name as "profileName", c.status, c.assigned_to as "assignedTo",
  u.name as "assigneeName", u.avatar_path as "assigneeAvatar", c.unread, c.last_message_at as "lastMessageAt", c.last_inbound_at as "lastInboundAt", c.last_preview as "lastPreview",
  exists (select 1 from wa_optouts o where o.phone_e164 = c.phone_e164) as "optedOut",
  (select o.source from wa_optouts o where o.phone_e164 = c.phone_e164) as "optOutSource",
  case when c.last_inbound_at > now() - make_interval(hours => ${WA_LIMITS.windowHours})
    then c.last_inbound_at + make_interval(hours => ${WA_LIMITS.windowHours}) end as "windowUntil",
  (extract(epoch from c.last_message_at) * 1000000)::bigint::text as cur`;

const CONVERSATION_FROM = sql`wa_conversations c left join users u on u.id = c.assigned_to`;

/** One conversation's row, or undefined. */
export async function conversationRow(conn: TenantConn, id: number): Promise<ConversationRow | undefined> {
  return one<ConversationRow>(conn, sql`select ${CONVERSATION_COLUMNS} from ${CONVERSATION_FROM} where c.id = ${id}`);
}

/** The DTOs of rows, their matches in ONE statement. */
export async function conversationDtos(conn: TenantConn, list: readonly ConversationRow[]): Promise<ChatConversationDto[]> {
  const matches = await matchPhones(conn, list.map((r) => r.phone));
  return list.map((r) => ({
    id: r.id,
    phone: r.phone,
    profileName: r.profileName ?? null,
    status: r.status,
    assignedTo: r.assignedTo !== null && r.assigneeName !== null ? { id: r.assignedTo, name: r.assigneeName, avatar: r.assigneeAvatar ?? null } : null,
    unread: r.unread,
    lastMessageAt: toIso(r.lastMessageAt)!,
    lastInboundAt: toIso(r.lastInboundAt),
    windowOpenUntil: toIso(r.windowUntil),
    lastPreview: r.lastPreview ?? null,
    optedOut: r.optedOut,
    optOutSource: r.optedOut ? (r.optOutSource ?? null) : null,
    matches: matches.get(r.phone) ?? [],
  }));
}

/** GET conversations/:id — 404 chat_not_found. */
export async function getConversation(conn: TenantConn, id: number): Promise<ChatConversationDto> {
  const r = await conversationRow(conn, id);
  if (!r) throw waError('chat_not_found');
  return (await conversationDtos(conn, [r]))[0]!;
}

const CURSOR_RE = /^(\d{1,19})_(\d{1,12})$/;

/** The page cursor of a row. */
export const cursorOf = (r: Pick<ConversationRow, 'cur' | 'id'>): string => `${r.cur}_${r.id}`;

function filterSql(filter: ChatFilter, userId: number): SQL {
  switch (filter) {
    case 'unread':
      return sql`c.status = 'open' and c.unread > 0`;
    case 'mine':
      return sql`c.status = 'open' and c.assigned_to = ${userId}`;
    case 'unassigned':
      return sql`c.status = 'open' and c.assigned_to is null`;
    case 'closed':
      return sql`c.status = 'closed'`;
    default:
      return sql`c.status = 'open'`;
  }
}

/** The search predicate over `c` (see the file comment), or null when the text gives nothing to look for. */
export function searchSql(q: string): SQL | null {
  const parts: SQL[] = [];
  const tokens = searchTokens(q);
  if (tokens.length) {
    const st = sql.join(tokens.map((t) => sql`s.search_text like ${`%${escapeLike(t)}%`}`), sql` and `);
    parts.push(sql`c.phone_e164 in (
      select x.p from students s cross join lateral (values (s.guardian_phone), (s.phone), (s.whatsapp)) x(p) where ${st} and x.p is not null
      union select pc.phone_e164 from portal_contacts pc join students s on s.id = pc.student_id where ${st})`);
    const pn = sql.join(tokens.map((t) => sql`ecms_norm(coalesce(c.profile_name, '')) like '%' || ecms_norm(${escapeLike(t)}) || '%'`), sql` and `);
    parts.push(sql`(${pn})`);
  }
  const latin = toLatinDigits(q).trim();
  const digits = latin.replace(/\D/g, '');
  if (/^[\d\s+()-]+$/.test(latin) && digits.length >= 4) {
    const variants = new Set([digits]);
    if (digits.startsWith('00')) variants.add(digits.slice(2));
    else if (digits.startsWith('0')) variants.add(`20${digits.slice(1)}`);
    for (const v of variants) parts.push(sql`c.phone_e164 like ${`%${escapeLike(v)}%`}`);
  }
  return parts.length ? sql`(${sql.join(parts, sql` or `)})` : null;
}

/** GET conversations (see the file comment). */
export async function listConversations(conn: TenantConn, userId: number, q: { filter: ChatFilter; q?: string | undefined; cursor?: string | undefined }): Promise<ChatConversationPage> {
  const where: SQL[] = [filterSql(q.filter, userId)];
  if (q.q) {
    const s = searchSql(q.q);
    if (!s) return { items: [], next: null };
    where.push(s);
  }
  if (q.cursor) {
    const m = CURSOR_RE.exec(q.cursor);
    if (!m) throw invalid('cursor', 'cursor');
    where.push(sql`(c.last_message_at, c.id) < (timestamptz 'epoch' + ${m[1]}::bigint * interval '1 microsecond', ${Number(m[2])}::int)`);
  }
  const size = CHAT_LIMITS.pageSize;
  const list = await rows<ConversationRow>(conn, sql`select ${CONVERSATION_COLUMNS} from ${CONVERSATION_FROM}
    where ${sql.join(where, sql` and `)} order by c.last_message_at desc, c.id desc limit ${size + 1}`);
  const more = list.length > size;
  const page = more ? list.slice(0, size) : list;
  return { items: await conversationDtos(conn, page), next: more ? cursorOf(page[page.length - 1]!) : null };
}

/* ------------------------------------------------------------------ messages */

interface MessageRow {
  id: number;
  direction: 'in' | 'out';
  kind: WaMessageKind;
  body: string | null;
  templateKind: WaTemplateKind | null;
  templateName: string | null;
  extra: Record<string, unknown> | null;
  status: WaMessageStatus;
  errorCode: number | null;
  errorTitle: string | null;
  source: WaMessageSource;
  studentId: number | null;
  sentBy: number | null;
  sentByName: string | null;
  sentByAvatar: string | null;
  createdAt: Date;
  mediaId: number | null;
  mediaMime: string | null;
  mediaBytes: number | null;
  mediaFilename: string | null;
  mediaStatus: ChatMediaDto['status'] | null;
  replyTo: number | null;
  reactionTarget: number | null;
}

const MESSAGE_COLUMNS = sql`m.id, m.direction, m.kind, m.body, m.template_kind as "templateKind", m.template_name as "templateName", m.extra,
  m.status, m.error_code as "errorCode", m.error_title as "errorTitle", m.source, m.student_id as "studentId", m.sent_by as "sentBy",
  su.name as "sentByName", su.avatar_path as "sentByAvatar", m.created_at as "createdAt",
  md.id as "mediaId", md.mime as "mediaMime", md.bytes as "mediaBytes", md.filename as "mediaFilename", md.status as "mediaStatus",
  (select r.id from wa_messages r where r.wamid = m.context_wamid and r.conversation_id = m.conversation_id) as "replyTo",
  case when m.kind = 'reaction' then (select t.id from wa_messages t where t.wamid = m.extra ->> 'targetWamid' and t.conversation_id = m.conversation_id) end
    as "reactionTarget"`;

const MESSAGE_FROM = sql`wa_messages m left join wa_media md on md.id = m.media_id left join users su on su.id = m.sent_by`;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** One message row → ChatMessageDto. */
export function messageDto(r: MessageRow): ChatMessageDto {
  const extra = r.extra ?? {};
  const lat = num(extra['lat']);
  const lng = num(extra['lng']);
  return {
    id: r.id,
    direction: r.direction,
    kind: r.kind,
    body: r.kind === 'reaction' ? null : r.body ?? null,
    template: r.templateKind && r.templateName ? { kind: r.templateKind, name: r.templateName } : null,
    media: r.mediaId !== null
      ? { id: r.mediaId, mime: r.mediaMime ?? 'application/octet-stream', bytes: r.mediaBytes ?? null, filename: r.mediaFilename ?? null, status: r.mediaStatus ?? 'pending' }
      : null,
    location: r.kind === 'location' && lat !== null && lng !== null ? { lat, lng, name: text(extra['name']), address: text(extra['address']) } : null,
    reaction: r.kind === 'reaction' ? { emoji: typeof extra['emoji'] === 'string' ? extra['emoji'] : '', messageId: r.reactionTarget ?? null } : null,
    replyTo: r.replyTo ?? null,
    status: r.status,
    error: r.status === 'failed' ? { code: r.errorCode ?? 0, title: r.errorTitle ?? '' } : null,
    source: r.source,
    studentId: r.studentId ?? null,
    sentBy: r.sentBy !== null && r.sentByName !== null ? { id: r.sentBy, name: r.sentByName, avatar: r.sentByAvatar ?? null } : null,
    at: toIso(r.createdAt)!,
  };
}

/** One message of a conversation as its DTO, or undefined. */
export async function messageById(conn: TenantConn, conversationId: number, id: number): Promise<ChatMessageDto | undefined> {
  const r = await one<MessageRow>(conn, sql`select ${MESSAGE_COLUMNS} from ${MESSAGE_FROM} where m.id = ${id} and m.conversation_id = ${conversationId}`);
  return r ? messageDto(r) : undefined;
}

/** GET conversations/:id/messages (see the file comment) — 404 chat_not_found. */
export async function listMessages(conn: TenantConn, conversationId: number, before?: number): Promise<ChatMessagesPage> {
  const conversation = await getConversation(conn, conversationId);
  const size = CHAT_LIMITS.messagesPage;
  const list = await rows<MessageRow>(conn, sql`select ${MESSAGE_COLUMNS} from ${MESSAGE_FROM}
    where m.conversation_id = ${conversationId} ${before ? sql`and m.id < ${before}` : sql``}
    order by m.id desc limit ${size + 1}`);
  const more = list.length > size;
  const page = (more ? list.slice(0, size) : list).reverse();
  return { conversation, items: page.map(messageDto), before: more ? page[0]!.id : null };
}
