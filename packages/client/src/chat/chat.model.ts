/**
 * OWNER: W2 (Phase 5). «محادثات واتساب» — the inbox's pure rules (no Angular, no DOM): who may do what, which
 * conversations a filter shows and in what order, how a thread page merges into what is shown (a status only moves up),
 * the thread's view items (day separators, runs, reactions attached to their message), a message's status tick, the
 * 24-hour reply window, the composer's limits, the attachment rules, the student numbers «محادثة جديدة» offers, and the
 * client keys of sends. Unit-tested in chat.model.spec.ts; the store and the components only call these.
 */
import {
  CHAT_LIMITS, WA_LIMITS, cairoToday, canManageWhatsApp, canReadChat, canReplyChat, normalizeEgMobile, waStatusMax,
  type ChatConversationDto, type ChatFilter, type ChatMatch, type ChatMessageDto, type ChatTemplateOption, type PermUser, type WaMessageKind,
  type WaMessageStatus, type WaTemplateKind,
} from '@ecms/shared';

/* ------------------------------------------------------------------ access */

export interface ChatAbilities {
  /** the inbox (chat:read; never a teacher-limited user) */
  read: boolean;
  /** answering, starting, assigning, closing, opting out, marking read (chat:reply) */
  reply: boolean;
  /** «حذف المحادثة» (whatsapp:manage) */
  manage: boolean;
}

export function chatAbilities(u: PermUser | null | undefined): ChatAbilities {
  const read = canReadChat(u);
  return { read, reply: read && canReplyChat(u), manage: read && canManageWhatsApp(u) };
}

/* ------------------------------------------------------------------ the list */

/** Does a conversation belong to a filter (the API's rules: every filter but `closed` shows OPEN conversations)? */
export function matchesFilter(c: ChatConversationDto, filter: ChatFilter, meId: number | null): boolean {
  switch (filter) {
    case 'unread':
      return c.status === 'open' && c.unread > 0;
    case 'mine':
      return c.status === 'open' && meId !== null && c.assignedTo?.id === meId;
    case 'unassigned':
      return c.status === 'open' && !c.assignedTo;
    case 'closed':
      return c.status === 'closed';
    default:
      return c.status === 'open';
  }
}

/** Newest activity first (the API's order: last_message_at desc, id desc). */
export function byActivity(a: ChatConversationDto, b: ChatConversationDto): number {
  const d = Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt);
  return d !== 0 ? d : b.id - a.id;
}

/** Append a next page (a row already shown keeps its place; nothing twice). */
export function appendPage(list: readonly ChatConversationDto[], page: readonly ChatConversationDto[]): ChatConversationDto[] {
  const seen = new Set(list.map((c) => c.id));
  return [...list, ...page.filter((c) => !seen.has(c.id))];
}

export interface UpsertRules {
  filter: ChatFilter;
  meId: number | null;
  /** a search is shown: only rows already in it change (a new one may not match the search) */
  searching: boolean;
  /** the open conversation never leaves the list under the reader's eyes (until the next load) */
  keepId: number | null;
}

/**
 * A conversation that changed (the stream's delta, an action's answer): replaced in place and re-sorted when it still
 * belongs to the filter, inserted when new and no search is shown, dropped when it no longer belongs (unless open).
 */
export function upsertConversation(list: readonly ChatConversationDto[], c: ChatConversationDto, r: UpsertRules): ChatConversationDto[] {
  const had = list.some((x) => x.id === c.id);
  const belongs = matchesFilter(c, r.filter, r.meId) || c.id === r.keepId;
  if (!belongs) return had ? list.filter((x) => x.id !== c.id) : [...list];
  if (!had && r.searching) return [...list];
  return [...list.filter((x) => x.id !== c.id), c].sort(byActivity);
}

export const removeConversation = (list: readonly ChatConversationDto[], id: number): ChatConversationDto[] => list.filter((c) => c.id !== id);

/** The search text the API gets: trimmed, and only from CHAT_LIMITS.searchMin characters (shorter = no search). */
export function searchParam(q: string): string | null {
  const t = q.trim().replace(/\s+/g, ' ').slice(0, 80);
  return t.length >= CHAT_LIMITS.searchMin ? t : null;
}

/**
 * A row's preview: the API's text, or its token for media without a caption (`[image]`, `[document]`, `[audio]`,
 * `[video]`, `[sticker]`, `[location]`, `[unsupported]`) → the kind's label.
 */
export function previewOf(p: string | null | undefined): { kind: WaMessageKind } | { text: string } | null {
  const t = p?.trim();
  if (!t) return null;
  const m = /^\[([a-z]+)\]$/.exec(t);
  if (m && (PREVIEW_KINDS as readonly string[]).includes(m[1]!)) return { kind: m[1] as WaMessageKind };
  return { text: t };
}
const PREVIEW_KINDS = ['image', 'document', 'audio', 'video', 'sticker', 'location', 'unsupported', 'reaction', 'template'] as const;

/** The contact's own name (WhatsApp's profile name), or null: the row then shows the number. */
export const contactName = (c: Pick<ChatConversationDto, 'profileName'>): string | null => c.profileName?.trim() || null;

const ARABIC = /[؀-ۿ]/;

/**
 * Avatar initials: one letter for an Arabic name (two joined Arabic letters read as a word), two for a Latin one; null
 * when there is no name (the avatar shows an icon).
 */
export function initials(name: string | null | undefined): string | null {
  const words = (name ?? '').trim().split(/\s+/).filter((w) => /[\p{L}]/u.test(w));
  if (!words.length) return null;
  const first = [...words[0]!].find((ch) => /\p{L}/u.test(ch))!;
  if (ARABIC.test(first) || words.length === 1) return first.toLocaleUpperCase();
  const second = [...words[1]!].find((ch) => /\p{L}/u.test(ch)) ?? '';
  return (first + second).toLocaleUpperCase();
}

/** The avatar's name: the profile name, else the first matched student's. */
export const avatarName = (c: Pick<ChatConversationDto, 'profileName' | 'matches'>): string | null => contactName(c) ?? c.matches[0]?.name ?? null;

/* ------------------------------------------------------------------ the reply window */

export interface ReplyWindow {
  open: boolean;
  until: Date | null;
}

/** «نافذة الرد»: free text (and media) only until last inbound + 24 h; the clock may close it while the thread is shown. */
export function replyWindow(c: Pick<ChatConversationDto, 'windowOpenUntil'> | null | undefined, now: number): ReplyWindow {
  const t = c?.windowOpenUntil ? Date.parse(c.windowOpenUntil) : NaN;
  return Number.isFinite(t) && t > now ? { open: true, until: new Date(t) } : { open: false, until: null };
}

/* ------------------------------------------------------------------ the thread */

/** Merge a page into the thread: by id, oldest first; a status only moves up (a late page never undoes «تمت القراءة»). */
export function mergeMessages(shown: readonly ChatMessageDto[], page: readonly ChatMessageDto[]): ChatMessageDto[] {
  const byId = new Map<number, ChatMessageDto>(shown.map((m) => [m.id, m]));
  for (const m of page) {
    const old = byId.get(m.id);
    if (!old) byId.set(m.id, m);
    else {
      const status = waStatusMax(old.status, m.status);
      byId.set(m.id, { ...m, status, error: status === 'failed' ? (m.error ?? old.error) : m.error });
    }
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** The `wa_status` stream event applied to one message (never down the rank). */
export function applyStatus(list: readonly ChatMessageDto[], messageId: number, status: WaMessageStatus): ChatMessageDto[] | null {
  const i = list.findIndex((m) => m.id === messageId);
  if (i < 0) return null;
  const cur = list[i]!;
  const next = waStatusMax(cur.status, status);
  if (next === cur.status) return null;
  const out = [...list];
  out[i] = { ...cur, status: next };
  return out;
}

/** A message the API skipped on purpose (M2: an automatic send no longer due: failed + `skipped:<reason>`). */
export const isSkipped = (m: Pick<ChatMessageDto, 'status' | 'error'>): boolean => m.status === 'failed' && !!m.error?.title?.startsWith('skipped:');

/** The tick of an outbound message: «قيد الإرسال» ✓ «تم الإرسال» ✓✓ «تم التسليم» ✓✓ (blue) «تمت القراءة», failed, skipped. */
export type ChatTick = 'clock' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';

export function tickOf(m: Pick<ChatMessageDto, 'direction' | 'status' | 'error'>): ChatTick | null {
  if (m.direction === 'in') return null;
  switch (m.status) {
    case 'sent':
      return 'sent';
    case 'delivered':
      return 'delivered';
    case 'read':
      return 'read';
    case 'failed':
      return isSkipped(m) ? 'skipped' : 'failed';
    default:
      return 'clock';
  }
}

export const TICK_ICON: Record<ChatTick, string> = {
  clock: 'clock-3', sent: 'check', delivered: 'check-check', read: 'check-check', failed: 'circle-alert', skipped: 'circle-slash',
};

/**
 * «إعادة الإرسال» on a failed message: only the inbox's own sends (a reminder or an automatic message is sent again
 * from its page), text while the window is open, the `contact` template about its student; never a skipped one.
 */
export function canResend(m: ChatMessageDto, windowOpen: boolean): boolean {
  if (m.direction !== 'out' || m.status !== 'failed' || isSkipped(m) || m.source !== 'chat') return false;
  if (m.kind === 'text') return windowOpen && !!m.body?.trim();
  if (m.kind === 'template') return m.template?.kind === 'contact' && m.studentId !== null;
  return false;
}

/** The latest reaction of each side on each message ('' = taken back). */
export interface ReactionChip {
  emoji: string;
  direction: 'in' | 'out';
}

export type ThreadItem =
  | { type: 'day'; key: string; day: string }
  | { type: 'msg'; key: string; m: ChatMessageDto; first: boolean; reactions: ReactionChip[] }
  /** a reaction whose message is not in this thread (Meta sent no context we know) */
  | { type: 'reaction'; key: string; m: ChatMessageDto };

/** Two messages of one side within this many minutes form a run (one tail, tighter spacing). */
const RUN_GAP_MS = 5 * 60_000;

/**
 * The view items of a thread (oldest first): a day separator before each Cairo day, the messages (reactions are not
 * bubbles: each side's latest one is shown on its message; one whose message is unknown is a small line), and whether a
 * message starts a run.
 */
export function threadItems(messages: readonly ChatMessageDto[]): ThreadItem[] {
  const shown = new Set(messages.filter((m) => m.kind !== 'reaction').map((m) => m.id));
  const reactions = new Map<number, Map<'in' | 'out', string>>();
  const orphans: ChatMessageDto[] = [];
  for (const m of messages) {
    if (m.kind !== 'reaction' || !m.reaction) continue;
    const target = m.reaction.messageId;
    if (target === null) {
      if (m.reaction.emoji) orphans.push(m);
      continue;
    }
    // a reaction to a message of an older page waits for that page
    if (!shown.has(target)) continue;
    const per = reactions.get(target) ?? new Map<'in' | 'out', string>();
    per.set(m.direction, m.reaction.emoji);
    reactions.set(target, per);
  }
  const orphanIds = new Set(orphans.map((m) => m.id));
  const out: ThreadItem[] = [];
  let day = '';
  let prev: ChatMessageDto | null = null;
  for (const m of messages) {
    if (m.kind === 'reaction' && !orphanIds.has(m.id)) continue;
    const d = cairoToday(new Date(m.at));
    if (d !== day) {
      out.push({ type: 'day', key: `d${d}`, day: d });
      day = d;
      prev = null;
    }
    if (m.kind === 'reaction') {
      out.push({ type: 'reaction', key: `r${m.id}`, m });
      prev = null;
      continue;
    }
    const first = !prev || prev.direction !== m.direction || Date.parse(m.at) - Date.parse(prev.at) > RUN_GAP_MS;
    const per = reactions.get(m.id);
    const chips: ReactionChip[] = per ? [...per.entries()].filter(([, e]) => !!e).map(([direction, emoji]) => ({ emoji, direction })) : [];
    out.push({ type: 'msg', key: `m${m.id}`, m, first, reactions: chips });
    prev = m;
  }
  return out;
}

/** The kind's label key for a message without text (a reply quote, the composer's reply bar, the aria-live line). */
export const KIND_LABEL: Record<WaMessageKind, string> = {
  text: 'text', image: 'image', document: 'document', audio: 'audio', video: 'video', sticker: 'sticker', location: 'location',
  reaction: 'reaction', template: 'template', unsupported: 'unsupported',
};

/** A short text of a message (≤ 90 characters) or null when only its kind can say what it is. */
export function snippet(m: Pick<ChatMessageDto, 'body' | 'media' | 'location'>): string | null {
  const text = m.body?.replace(/\s+/g, ' ').trim() || m.media?.filename?.trim() || m.location?.name?.trim() || null;
  if (!text) return null;
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

/** Day key (YYYY-MM-DD, Cairo) → «اليوم» / «أمس» / the date. */
export function dayKind(day: string, now: Date): 'today' | 'yesterday' | 'date' {
  const today = cairoToday(now);
  if (day === today) return 'today';
  const y = new Date(now.getTime() - 24 * 3600_000);
  return day === cairoToday(y) ? 'yesterday' : 'date';
}

/** A list row's time: today the time, yesterday «أمس», this week the weekday, else the date. */
export function listTimeKind(iso: string, now: Date): 'time' | 'yesterday' | 'weekday' | 'date' {
  const d = cairoToday(new Date(iso));
  const k = dayKind(d, now);
  if (k === 'today') return 'time';
  if (k === 'yesterday') return 'yesterday';
  const days = (Date.parse(`${cairoToday(now)}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000;
  return days > 0 && days < 7 ? 'weekday' : 'date';
}

/** A Google Maps link of a shared location (opened outside the app). */
export const mapLink = (loc: { lat: number; lng: number }): string => `https://www.google.com/maps?q=${loc.lat.toFixed(6)},${loc.lng.toFixed(6)}`;

/* ------------------------------------------------------------------ the composer */

/** What the composer would send now: nothing, or text over the limit (a caption when a file is attached). */
export type ComposeProblem = 'empty' | 'too_long';

export function composeLimit(withFile: boolean): number {
  return withFile ? WA_LIMITS.captionMax : WA_LIMITS.textMax;
}

export function composeProblem(text: string, file: boolean): ComposeProblem | null {
  const t = text.trim();
  if (!t && !file) return 'empty';
  return t.length > composeLimit(file) ? 'too_long' : null;
}

/** Enter sends, Shift+Enter (or an IME composition) makes a new line. */
export const sendsOnEnter = (e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean =>
  e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.altKey;

/** A key chosen per send (16–64 of [A-Za-z0-9_-]): a retry of the same send never sends twice. */
export function newClientKey(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  return `w2${[...random(24)].map((b) => abc[b & 63]).join('')}`;
}

/* ------------------------------------------------------------------ attachments (≤ WA_LIMITS.mediaOutMaxBytes, sniffed again by the API) */

export type AttachKind = 'image' | 'video' | 'audio' | 'document';

/** The extensions the API's sniffer takes for an outbound file (M1's allow-list; WebP images are re-encoded here first). */
const EXT_KIND: Record<string, AttachKind> = {
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image',
  mp4: 'video', '3gp': 'video',
  ogg: 'audio', opus: 'audio', mp3: 'audio', m4a: 'audio', aac: 'audio', amr: 'audio',
  pdf: 'document', doc: 'document', docx: 'document', xls: 'document', xlsx: 'document', ppt: 'document', pptx: 'document', txt: 'document',
};

/** The file input's `accept`. */
export const ATTACH_ACCEPT = Object.keys(EXT_KIND).map((e) => `.${e}`).join(',');

/** The images the browser decodes and compresses before the upload. */
export const COMPRESSIBLE = ['image/jpeg', 'image/png', 'image/webp'] as const;

export function attachKind(f: { name: string; type: string }): AttachKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toLowerCase();
  if (ext && EXT_KIND[ext]) return EXT_KIND[ext]!;
  if ((COMPRESSIBLE as readonly string[]).includes(f.type)) return 'image';
  if (f.type === 'application/pdf') return 'document';
  return null;
}

/** An image file larger than this is not even decoded (a phone photo is far below it). */
export const IMAGE_INPUT_MAX_BYTES = 30 * 1024 * 1024;

export type AttachProblem = 'type' | 'too_large';

/** Before any work: the type, and the size (an image may be larger: it is compressed first, then checked again). */
export function attachProblem(f: { name: string; type: string; size: number }): AttachProblem | null {
  const kind = attachKind(f);
  if (!kind) return 'type';
  const max = kind === 'image' ? IMAGE_INPUT_MAX_BYTES : WA_LIMITS.mediaOutMaxBytes;
  return f.size > max ? 'too_large' : null;
}

/** Does the composer keep a caption for this file (Meta takes none on audio)? */
export const takesCaption = (kind: AttachKind | null): boolean => kind !== 'audio';

/* ------------------------------------------------------------------ templates (the window is closed) */

/** A template body with its {{named}} parameters filled for the preview (the server fills the real ones). */
export function fillTemplate(body: string, params: Record<string, string | null | undefined>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => params[k]?.trim() || '…');
}

/** The templates the picker offers (the API's list; `otp` never). */
export const pickable = (list: readonly ChatTemplateOption[] | null): ChatTemplateOption[] => (list ?? []).filter((t) => t.kind !== 'otp');

/** The students a template may be about: the conversation's matches (the active ones first). */
export const templateStudents = (matches: readonly ChatMatch[]): ChatMatch[] => [...matches].sort((a, b) => Number(a.archived) - Number(b.archived));

export const TEMPLATE_KIND_KEYS: readonly WaTemplateKind[] = ['absence', 'due', 'result', 'result_student', 'exam', 'exam_student', 'portal_link', 'contact', 'otp'];

/* ------------------------------------------------------------------ «محادثة جديدة» */

export interface StudentNumber {
  /** E.164 */
  phone: string;
  via: 'guardian' | 'student' | 'whatsapp';
}

/** A student's mobiles the start may use (guardian first: the number reminders use), each once; landlines never. */
export function studentNumbers(s: { guardianPhone?: unknown; phone?: unknown; whatsapp?: unknown }): StudentNumber[] {
  const out: StudentNumber[] = [];
  const add = (raw: unknown, via: StudentNumber['via']) => {
    const p = normalizeEgMobile(raw);
    if (p && !out.some((n) => n.phone === p)) out.push({ phone: p, via });
  };
  add(s.guardianPhone, 'guardian');
  add(s.phone, 'student');
  add(s.whatsapp, 'whatsapp');
  return out;
}

/* ------------------------------------------------------------------ numbers and sizes */

/** «1.2 ميجابايت» / «350 كيلوبايت»: the parts the i18n text needs (null bytes → null). */
export function fileSize(bytes: number | null | undefined): { n: number; unit: 'kb' | 'mb' } | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024 * 1024) return { n: Math.max(1, Math.round(bytes / 1024)), unit: 'kb' };
  return { n: Math.round((bytes / (1024 * 1024)) * 10) / 10, unit: 'mb' };
}

/** The 10 MB of WA_LIMITS.mediaOutMaxBytes in the error text. */
export const MAX_UPLOAD_MB = Math.round(WA_LIMITS.mediaOutMaxBytes / (1024 * 1024));

/* ------------------------------------------------------------------ what a screen shows (the components' decisions) */

/** The parts of a bubble, by message kind (ChatBubble renders exactly these). */
export interface BubbleParts {
  /** the media renderer's kind, or null */
  media: 'image' | 'sticker' | 'audio' | 'video' | 'document' | null;
  /** a media message whose object is missing (no media row) */
  mediaMissing: boolean;
  location: boolean;
  unsupported: boolean;
  /** the template's kind tag («قالب: …») */
  templateTag: WaTemplateKind | null;
  /** the text / caption / rendered template */
  text: string | null;
  /** an outbound message no staff member sent: its source label */
  source: 'reminder' | 'auto' | 'portal_link' | 'system' | null;
  tick: ChatTick | null;
}

const MEDIA_KINDS = ['image', 'sticker', 'audio', 'video', 'document'] as const;

export function bubbleParts(m: ChatMessageDto): BubbleParts {
  const media = (MEDIA_KINDS as readonly string[]).includes(m.kind) ? (m.kind as BubbleParts['media']) : null;
  const src = m.direction === 'out' && !m.sentBy && (m.source === 'reminder' || m.source === 'auto' || m.source === 'portal_link' || m.source === 'system') ? m.source : null;
  return {
    media,
    mediaMissing: media !== null && !m.media,
    location: m.kind === 'location' && !!m.location,
    unsupported: m.kind === 'unsupported',
    templateTag: m.template?.kind ?? null,
    text: m.kind === 'unsupported' || m.kind === 'reaction' ? null : m.body?.trim() ? m.body : null,
    source: src,
    tick: tickOf(m),
  };
}

/**
 * The composer: none for a reader (chat:read without chat:reply: «يمكنك قراءة هذه المحادثة فقط»), the template picker
 * once the window is closed (none for an opted-out number), the field while it is open; nothing goes while paused.
 */
export interface ComposerMode {
  mode: 'readonly' | 'closed' | 'open';
  /** «اختيار قالب» may be used */
  templates: boolean;
  /** text / files may be sent now */
  send: boolean;
  paused: boolean;
}

export function composerMode(can: ChatAbilities, windowOpen: boolean, optedOut: boolean, paused: boolean): ComposerMode {
  if (!can.reply) return { mode: 'readonly', templates: false, send: false, paused };
  if (!windowOpen) return { mode: 'closed', templates: !optedOut && !paused, send: false, paused };
  return { mode: 'open', templates: false, send: !paused, paused };
}

/** The details panel's actions for this user and conversation. */
export type ChatAction = 'assign' | 'close' | 'reopen' | 'optOut' | 'optIn' | 'delete';

export function contextActions(can: ChatAbilities, c: Pick<ChatConversationDto, 'status' | 'optedOut'> & Partial<Pick<ChatConversationDto, 'optOutSource'>>): ChatAction[] {
  const out: ChatAction[] = [];
  if (can.reply) {
    out.push('assign', c.status === 'closed' ? 'reopen' : 'close');
    // the number's own «إيقاف» / STOP is lifted by whatsapp:manage only (R5 Q4; the API answers 403 chat_optout_keyword)
    if (!c.optedOut) out.push('optOut');
    else if (c.optOutSource !== 'keyword' || can.manage) out.push('optIn');
  }
  if (can.manage) out.push('delete');
  return out;
}
