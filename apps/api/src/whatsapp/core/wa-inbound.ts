/**
 * OWNER: M1. Inbound messages → the inbox's rows. The event processor (wa-processor.ts) hands every inbound message of a
 * stored webhook to the registered WaInboundSink inside its transaction; the DEFAULT sink (storeInboundMessage) writes
 * the rows the inbox reads (C1's contract: «M1's processor creates inbound rows»):
 *   - the conversation of the contact's number (one per phone_e164; created open, else reopened), its wa_id / profile
 *     name, last_message_at / last_inbound_at (the 24-hour window) / last_preview, unread + 1 (not for a reaction);
 *   - the message (`wamid` UNIQUE: a redelivery is a no-op), its kind, text / caption, context (a reply), `extra`
 *     (location, reaction target + emoji, a button's payload, an unsupported type's name);
 *   - a PENDING wa_media row for an image / document / audio / voice / video / sticker (the worker downloads it into
 *     private storage: wa-media.ts);
 *   - the exact keywords «إيقاف» / STOP (alone) record an opt-out (wa_optouts, source keyword).
 * C1 may register its own sink (registerWaInboundSink), typically wrapping this one, and listens to the after-commit
 * events (wa-listeners.ts onWaCoreEvent) for its `chat` stream emits.
 */
import { sql } from 'drizzle-orm';
import { maskPortalLoginToken, type WaMessageKind } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { first } from './wa-sql.js';

type Json = Record<string, unknown>;

/** One inbound message as Meta sent it (`value.messages[i]`), with its contact. */
export interface WaInboundMessage {
  wamid: string;
  /** E.164 of the sender (`+` + Meta's `from`) */
  fromE164: string;
  waId: string;
  profileName: string | null;
  /** Meta's timestamp */
  at: Date;
  /** Meta's type (text, image, document, audio, video, sticker, location, reaction, button, interactive, unsupported…) */
  type: string;
  /** the raw message object */
  raw: Json;
  /** the center's phone it was sent to */
  phoneNumberId: string;
}

export interface WaInboundStored {
  conversationId: number;
  /** null: a duplicate (already stored) */
  messageId: number | null;
  mediaId: number | null;
  kind: WaMessageKind;
  optedOut: boolean;
}

/** What the processor calls for each inbound message (inside its transaction; never a network call). */
export interface WaInboundSink {
  store(tx: TenantConn, m: WaInboundMessage): Promise<WaInboundStored | null>;
}

const MEDIA_TYPES = new Set(['image', 'document', 'audio', 'video', 'sticker']);
/**
 * Arabic as any keyboard types it (R5 Q3): compatibility forms folded (NFKC: presentation forms, full-width letters), no
 * invisible marks (bidi controls, zero-width characters), no tashkeel or tatweel, every alef form (أ إ آ ٱ) → ا, ى / ی → ي.
 */
export const normalizeOptOutText = (s: string): string => s.normalize('NFKC')
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, '')
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
  .replace(/[\u0649\u06CC]/g, '\u064A')
  .trim();
/**
 * The opt-out keywords: the WHOLE message, trimmed, is «إيقاف» in any of its spellings («ايقاف», «أيقاف», with
 * tashkeel…: normalizeOptOutText) or STOP in any case («stop», « Stop »). Anything longer («إيقاف الرسائل») is a message.
 */
export const isOptOutKeyword = (text: string | null | undefined): boolean => {
  const t = normalizeOptOutText(text ?? '');
  return t === 'ايقاف' || t.toUpperCase() === 'STOP';
};

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length ? v.slice(0, max) : null);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** How a Meta message maps onto wa_messages (kind, body, extra, media). Pure. */
export function inboundShape(m: Pick<WaInboundMessage, 'type' | 'raw'>): {
  kind: WaMessageKind; body: string | null; extra: Json | null; media: { id: string; mime: string | null; filename: string | null; voice: boolean } | null;
} {
  const t = m.type;
  const part = obj(m.raw[t]);
  if (t === 'text') return { kind: 'text', body: str(part['body'], 4096), extra: null, media: null };
  if (MEDIA_TYPES.has(t)) {
    const id = str(part['id'], 64);
    return {
      kind: t as WaMessageKind, body: str(part['caption'], 1024), extra: part['voice'] === true ? { voice: true } : null,
      media: id ? { id, mime: str(part['mime_type'], 100), filename: str(part['filename'], 200), voice: part['voice'] === true } : null,
    };
  }
  if (t === 'location') {
    const lat = Number(part['latitude']);
    const lng = Number(part['longitude']);
    return {
      kind: 'location', body: str(part['name'], 200) ?? str(part['address'], 300), media: null,
      extra: { lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, name: str(part['name'], 200), address: str(part['address'], 300) },
    };
  }
  if (t === 'reaction') return { kind: 'reaction', body: str(part['emoji'], 16), extra: { emoji: str(part['emoji'], 16), targetWamid: str(part['message_id'], 200) }, media: null };
  if (t === 'button') return { kind: 'text', body: str(part['text'], 1024), extra: { button: str(part['payload'], 256) }, media: null };
  if (t === 'interactive') {
    const reply = obj(part['button_reply'] ?? part['list_reply']);
    return { kind: 'text', body: str(reply['title'], 1024), extra: { interactive: str(part['type'], 40), replyId: str(reply['id'], 256) }, media: null };
  }
  return { kind: 'unsupported', body: null, extra: { type: str(t, 40) ?? 'unknown' }, media: null };
}

/** `extra` with every text value's login token masked (maskPortalLoginToken). */
const maskExtra = (e: Json): Json => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, typeof v === 'string' ? maskPortalLoginToken(v) : v]));

const previewOf = (kind: WaMessageKind, body: string | null): string => (body ? body.replace(/\s+/g, ' ').trim().slice(0, 120) : `[${kind}]`);

/** The default sink (see the file comment). */
export async function storeInboundMessage(tx: TenantConn, m: WaInboundMessage): Promise<WaInboundStored | null> {
  if (!/^\+[1-9]\d{6,14}$/.test(m.fromE164)) return null;
  const shape = inboundShape(m);
  // a portal login link written back to the center (a guardian forwarding theirs) is never kept usable in the inbox —
  // neither in the text nor in `extra` (a location's name / address: Q5-R5)
  const body = shape.body && maskPortalLoginToken(shape.body);
  const extra = shape.extra && maskExtra(shape.extra);
  const conv = await first<{ id: number }>(tx, sql`
    insert into wa_conversations (phone_e164, wa_id, profile_name, status, last_message_at, last_inbound_at)
    values (${m.fromE164}, ${m.waId}, ${m.profileName}, 'open', ${m.at}, ${m.at})
    on conflict (phone_e164) do update set wa_id = excluded.wa_id, profile_name = coalesce(excluded.profile_name, wa_conversations.profile_name)
    returning id`);
  const conversationId = conv!.id;
  const context = str(obj(m.raw['context'])['id'], 200);
  let mediaId: number | null = null;
  if (shape.media) {
    // only once per wamid: a redelivered message never adds a second media row
    const dup = await first<{ id: number }>(tx, sql`select id from wa_messages where wamid = ${m.wamid}`);
    if (dup) return { conversationId, messageId: null, mediaId: null, kind: shape.kind, optedOut: false };
    const media = await first<{ id: number }>(tx, sql`
      insert into wa_media (conversation_id, direction, meta_media_id, mime, filename, status, next_attempt_at)
      values (${conversationId}, 'in', ${shape.media.id}, ${shape.media.mime}, ${shape.media.filename}, 'pending', now()) returning id`);
    mediaId = media!.id;
  }
  const msg = await first<{ id: number }>(tx, sql`
    insert into wa_messages (conversation_id, wamid, direction, kind, body, media_id, context_wamid, extra, status, status_rank, status_at, source, created_at)
    values (${conversationId}, ${m.wamid}, 'in', ${shape.kind}, ${body}, ${mediaId}, ${context}, ${extra ? JSON.stringify(extra) : null}::jsonb,
      'received', 0, ${m.at}, 'inbound', ${m.at})
    on conflict (wamid) do nothing returning id`);
  if (!msg) {
    if (mediaId) await tx.execute(sql`delete from wa_media where id = ${mediaId}`);
    return { conversationId, messageId: null, mediaId: null, kind: shape.kind, optedOut: false };
  }
  const counts = shape.kind !== 'reaction';
  await tx.execute(sql`update wa_conversations set status = 'open',
      last_message_at = greatest(last_message_at, ${m.at}), last_inbound_at = greatest(coalesce(last_inbound_at, ${m.at}), ${m.at})
      ${counts ? sql`, unread = unread + 1, last_preview = ${previewOf(shape.kind, body)}` : sql``}
    where id = ${conversationId}`);
  let optedOut = false;
  if (shape.kind === 'text' && isOptOutKeyword(shape.body)) {
    const r = await tx.execute(sql`insert into wa_optouts (phone_e164, source) values (${m.fromE164}, 'keyword') on conflict (phone_e164) do nothing`);
    optedOut = (r.rowCount ?? 0) > 0;
  }
  return { conversationId, messageId: msg.id, mediaId, kind: shape.kind, optedOut };
}

export const defaultInboundSink: WaInboundSink = { store: storeInboundMessage };
let sink: WaInboundSink = defaultInboundSink;

/** C1's registration (null = back to the default sink). */
export function registerWaInboundSink(s: WaInboundSink | null): void {
  sink = s ?? defaultInboundSink;
}
/** The sink in use. */
export const waInboundSink = (): WaInboundSink => sink;
