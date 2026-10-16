/**
 * OWNER: W1 (Phase 5). The one-click send's pure rules (WaSendService is the stateful side): what a send button
 * carries, what each refusal of POST API.reminders.send means for the screen (the fallback matrix), the status chip of a
 * sent message and how a status moves (only up the rank), the per-click idempotency key, and the tab's memory of the
 * API sends (ids and statuses only — never a phone or a text).
 */
import {
  WA_SEND_KINDS, WA_STATUS_RANK, reminderKey, waStatusMax,
  type ApiError, type ReminderDeliveryItem, type ReminderKind, type ReminderLastWa, type ReminderRef, type WaMessageStatus, type WaSendKind,
} from '@ecms/shared';

/**
 * What a «إرسال» button sends: a reminders row (reminders.model.ts ReminderItem) or an exam message (exam-wa.ts
 * ExamWaItem) — both carry these fields. `link` is today's wa.me link (null = not sendable: no number / text too long).
 */
export interface WaSendItem {
  key: string;
  kind: ReminderKind;
  studentId: number;
  phone: string | null;
  message: string;
  link: string | null;
  ref: ReminderRef;
}

/** A message sent through the center's number: its reminder_log row, its wa_messages row and where it is now. */
export interface WaDelivery {
  logId: number;
  messageId: number;
  status: WaMessageStatus;
  /** when it was sent from this tab (ISO) */
  at: string;
  /** Meta's error code when failed */
  errorCode: number | null;
}

/**
 * What a refused or failed POST API.reminders.send means here:
 * - `opted_out` (409 wa_opted_out): the number asked to stop messages — a clear message, NO fallback;
 * - `recent` (409 wa_recently_sent): offer «إرسال مرة أخرى» (the same send with `force`);
 * - `link`: today's wa.me + /log for this message — and for the messages to come (`scope`): the whole center
 *   (`all`: the daily cap, paused, no longer available), this kind (`kind`: wa_use_link, the template is no longer
 *   approved) or only this message (`item`: any other error, a network failure included).
 */
export type WaSendFailure =
  | { kind: 'opted_out' }
  | { kind: 'recent'; sentAt: string | null }
  | { kind: 'link'; scope: 'all' | 'kind' | 'item'; code: string | null };

const ALL_LINK_CODES: ReadonlySet<string> = new Set(['wa_daily_cap', 'wa_paused', 'wa_unavailable', 'wa_not_configured']);
const KIND_LINK_CODES: ReadonlySet<string> = new Set(['wa_use_link', 'wa_template_not_approved']);

export function sendFailure(e: unknown): WaSendFailure {
  const body = (e as { error?: Partial<ApiError> | null } | null)?.error ?? null;
  const code = typeof body?.code === 'string' ? body.code : null;
  if (code === 'wa_opted_out') return { kind: 'opted_out' };
  if (code === 'wa_recently_sent') {
    const at = body?.details?.['sentAt'];
    return { kind: 'recent', sentAt: typeof at === 'string' ? at : null };
  }
  if (code && ALL_LINK_CODES.has(code)) return { kind: 'link', scope: 'all', code };
  if (code && KIND_LINK_CODES.has(code)) return { kind: 'link', scope: 'kind', code };
  return { kind: 'link', scope: 'item', code };
}

/**
 * R5: the send's answer never came — offline, a gateway's timeout or error page (no API error body): the server may have
 * queued the message, so this is NOT a refusal. WaSendService asks again with the SAME clientKey (the server answers
 * the first send, `replayed`) instead of opening wa.me on top of it (a second message, from a staff member's phone).
 */
export function sendOutcomeUnknown(e: unknown): boolean {
  const err = e as { status?: unknown; error?: Partial<ApiError> | string | null } | null;
  const body = err?.error;
  const code = body && typeof body === 'object' && typeof body.code === 'string' ? body.code : null;
  if (code) return false;
  const status = typeof err?.status === 'number' ? err.status : 0;
  return status === 0 || status >= 500;
}

/** Every send kind (a center-wide fallback sends them all to wa.me). */
export const ALL_SEND_KINDS: readonly WaSendKind[] = WA_SEND_KINDS;

/* ------------------------------------------------------------------ the status chip */

/** What the chip shows: a message status, or the number's refusal. */
export type WaChipState = WaMessageStatus | 'opted_out';
export type WaChipTone = 'muted' | 'ok' | 'info' | 'bad' | 'warn';

export interface WaChipView {
  state: WaChipState;
  /** `whatsapp.send.status.<state>` */
  labelKey: string;
  icon: string;
  tone: WaChipTone;
  /** «إعادة الإرسال» */
  canResend: boolean;
}

const CHIP: Record<WaChipState, Omit<WaChipView, 'state' | 'labelKey'>> = {
  received: { icon: '@tui.check', tone: 'muted', canResend: false },
  pending: { icon: '@tui.clock', tone: 'muted', canResend: false },
  accepted: { icon: '@tui.clock', tone: 'muted', canResend: false },
  sent: { icon: '@tui.check', tone: 'muted', canResend: false },
  delivered: { icon: '@tui.check-check', tone: 'ok', canResend: false },
  read: { icon: '@tui.check-check', tone: 'info', canResend: false },
  failed: { icon: '@tui.circle-alert', tone: 'bad', canResend: true },
  opted_out: { icon: '@tui.message-circle-off', tone: 'warn', canResend: false },
};

export function chipView(state: WaChipState): WaChipView {
  return { state, labelKey: `whatsapp.send.status.${state}`, ...(CHIP[state] ?? CHIP.sent) };
}

/** A status from the stream or the delivery list: it only moves UP the rank (a late `sent` never undoes `read`). */
export function withStatus(d: WaDelivery, status: WaMessageStatus, errorCode: number | null = d.errorCode): WaDelivery {
  if (!(status in WA_STATUS_RANK)) return d;
  const next = waStatusMax(d.status, status);
  return next === d.status && errorCode === d.errorCode ? d : { ...d, status: next, errorCode: next === 'failed' ? errorCode : d.errorCode };
}

/** The delivery list's answer applied to the tab's sends (by log row). */
export function applyDelivery(map: ReadonlyMap<string, WaDelivery>, items: readonly ReminderDeliveryItem[]): Map<string, WaDelivery> {
  const byLog = new Map(items.map((i) => [i.logId, i]));
  const out = new Map(map);
  for (const [key, d] of map) {
    const i = byLog.get(d.logId);
    if (i && i.messageId === d.messageId) out.set(key, withStatus(d, i.status, i.errorCode));
  }
  return out;
}

/* ------------------------------------------------------------------ sends the lists report (another tab, device, the automatic sends) */

/** A list row's lastWa (the server's latest API send of that message) as a delivery: its status, its log row's time. */
export const lastWaDelivery = (l: ReminderLastWa): WaDelivery => ({ logId: l.logId, messageId: l.messageId, status: l.status, at: l.sentAt, errorCode: null });

/**
 * The lists' answer merged into what the tab knows from them, by the message's key: a newer send replaces the older,
 * the same send's status only moves up (the stream may already be ahead of the list), `null` = none any more (a later
 * wa.me send of it). Returns `map` itself when nothing changed.
 */
export function adoptLastWa(
  map: ReadonlyMap<string, WaDelivery>, entries: Iterable<readonly [string, ReminderLastWa | null | undefined]>,
): ReadonlyMap<string, WaDelivery> {
  let out: Map<string, WaDelivery> | null = null;
  const edit = () => (out ??= new Map(map));
  for (const [key, last] of entries) {
    const cur = (out ?? map).get(key);
    if (!last) {
      if (cur) edit().delete(key);
      continue;
    }
    if (!(last.status in WA_STATUS_RANK)) continue;
    const next = cur && cur.logId === last.logId ? withStatus(cur, last.status) : cur && cur.logId > last.logId ? cur : lastWaDelivery(last);
    if (next !== cur) edit().set(key, next);
  }
  return out ?? map;
}

/** A sheet's rows' lastWa per kind (the attendance sheet: its session; the exam sheet: its exam) as adopt() entries. */
export function sheetLastWa(
  refId: number, rows: readonly { studentId: number; lastWa?: Partial<Record<ReminderKind, ReminderLastWa>> }[],
): [string, ReminderLastWa][] {
  const out: [string, ReminderLastWa][] = [];
  for (const r of rows) {
    for (const [kind, last] of Object.entries(r.lastWa ?? {}) as [ReminderKind, ReminderLastWa | undefined][]) {
      if (last) out.push([reminderKey(kind, r.studentId, refId), last]);
    }
  }
  return out;
}

/** The newer of this tab's own send of a message and the one the lists report: the higher log row; the same row keeps the higher status. */
export function newestDelivery(own: WaDelivery | undefined, seen: WaDelivery | undefined): WaDelivery | null {
  if (!own) return seen ?? null;
  if (!seen || seen.logId < own.logId || own.logId === 0) return own;
  return seen.logId > own.logId ? seen : withStatus(own, seen.status, seen.errorCode);
}

/* ------------------------------------------------------------------ the per-click key */

/** 32 random hex characters (API: clientKeySchema = 16–64 [A-Za-z0-9_-]); a retry of the same click reuses it. */
export function newClientKey(rng: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): string {
  const bytes = rng.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ the tab's memory (sessionStorage) */

/** How many sends a tab remembers (the delivery list takes ≤ 100 log ids a call). */
export const WA_MEMORY_MAX = 200;
export const waMemoryKey = (userId: number): string => `ecms.wa.sends.${userId}`;

/** The newest WA_MEMORY_MAX sends as JSON (ids, statuses and times only). */
export function serializeDeliveries(map: ReadonlyMap<string, WaDelivery>, max = WA_MEMORY_MAX): string {
  const rows = [...map].sort((a, b) => (a[1].at < b[1].at ? 1 : -1)).slice(0, max);
  return JSON.stringify(rows.map(([k, d]) => [k, d.logId, d.messageId, d.status, d.at, d.errorCode]));
}

/** Read back what serializeDeliveries wrote; anything malformed is dropped. */
export function parseDeliveries(text: string | null): Map<string, WaDelivery> {
  const out = new Map<string, WaDelivery>();
  if (!text) return out;
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    return out;
  }
  if (!Array.isArray(rows)) return out;
  for (const r of rows.slice(0, WA_MEMORY_MAX)) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [key, logId, messageId, status, at, errorCode] = r as unknown[];
    if (typeof key !== 'string' || !Number.isInteger(logId) || !Number.isInteger(messageId) || typeof at !== 'string') continue;
    if (typeof status !== 'string' || !(status in WA_STATUS_RANK)) continue;
    out.set(key, { logId: logId as number, messageId: messageId as number, status: status as WaMessageStatus, at, errorCode: Number.isInteger(errorCode) ? (errorCode as number) : null });
  }
  return out;
}

/** The log ids to ask GET API.reminders.delivery about, in calls of at most 100. */
export function deliveryBatches(map: ReadonlyMap<string, WaDelivery>, size = 100): number[][] {
  const ids = [...new Set([...map.values()].filter((d) => d.logId > 0 && WA_STATUS_RANK[d.status] < WA_STATUS_RANK.read).map((d) => d.logId))].sort((a, b) => a - b);
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
