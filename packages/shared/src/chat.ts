/**
 * «المحادثات» — the center's WhatsApp inbox (Phase 5; docs/PHASE5-PLAN.md §B, docs/CONTRACTS.md «Phase 5 — step 0
 * wa-0»). Plain TypeScript, safe for any chunk (the validators are whatsapp-schemas.ts).
 *
 * One conversation per contact phone (`wa_conversations.phone_e164` UNIQUE), and EVERY message with that number lives in
 * it: one-click reminders, automatic sends, login links, replies and inbound — a guardian's answer to an absence alert
 * has its context. Inbound reopens the conversation and adds to `unread`. Access: `chat:read` (the inbox) and
 * `chat:reply` (answering, starting, assigning, closing, opting out) for the owner, admin and secretary; never a
 * teacher-limited user (canReadChat / canReplyChat). The inbox exists only while WaBootFlags.chat (else every
 * /api/chat/* answers 404 chat_disabled). Conversations are deleted 12 months after their last message.
 */
import type { UserRef } from './people.js';
import type { WaMessageKind, WaMessageSource, WaMessageStatus, WaTemplateKind } from './whatsapp.js';

export const CHAT_LIMITS = {
  /** conversations per page (newest activity first) and messages per page (older ones by `before`) */
  pageSize: 30,
  messagesPage: 50,
  /** a search needs at least this many characters (a student's name, phone digits or the WhatsApp profile name) */
  searchMin: 2,
  /** students shown per conversation (matching: guardian phone ∪ phone ∪ whatsapp ∪ portal contacts) */
  matchesMax: 5,
} as const;

/** «الكل / غير المقروءة / المسندة إليّ / غير المسندة / المغلقة» */
export const CHAT_FILTERS = ['all', 'unread', 'mine', 'unassigned', 'closed'] as const;
export type ChatFilter = (typeof CHAT_FILTERS)[number];
export type ChatStatus = 'open' | 'closed';

/** A student this number belongs to (matching is live: the record's numbers now). Never more than these fields. */
export interface ChatMatch {
  studentId: number;
  name: string;
  code: string;
  /** which of the student's numbers it is: guardian_phone, phone, whatsapp, or a portal contact «رقم محمول إضافي» */
  via: 'guardian' | 'student' | 'whatsapp' | 'contact';
  /** an archived (or inactive) student: shown, marked */
  archived: boolean;
}


/** One conversation in the list (and the head of the thread). Staff see the full number. */
export interface ChatConversationDto {
  id: number;
  /** E.164 */
  phone: string;
  /** WhatsApp's profile name of the contact, as Meta last sent it */
  profileName: string | null;
  status: ChatStatus;
  /** the staff user it is assigned to, with their photo (people.ts UserRef) */
  assignedTo: UserRef | null;
  /** inbound messages not read by staff yet (POST read clears it) */
  unread: number;
  lastMessageAt: string;
  lastInboundAt: string | null;
  /** last_inbound_at + 24 h while in the future: free text is allowed until then («نافذة الرد مفتوحة حتى …») */
  windowOpenUntil: string | null;
  /** a short text of the last message (never a media URL) */
  lastPreview: string | null;
  /** the number asked to stop messages (wa_optouts): reminders and automatic sends skip it */
  optedOut: boolean;
  /**
   * who stopped them: `keyword` = the number itself («إيقاف» / STOP: only whatsapp:manage — the owner included — lifts
   * it), `staff` = «إيقاف الرسائل لهذا الرقم» (chat:reply lifts it); null while not opted out (R5 Q4)
   */
  optOutSource: 'keyword' | 'staff' | null;
  matches: ChatMatch[];
}

/** GET CHAT_PATHS.conversations?filter=&q=&cursor= (chat:read). `next` = the cursor of the next page (null = no more). */
export interface ChatConversationPage {
  items: ChatConversationDto[];
  next: string | null;
}

/** A media object of a message: fetched as a blob from CHAT_PATHS.mediaFile(id) (never a URL with a token). */
export interface ChatMediaDto {
  id: number;
  mime: string;
  bytes: number | null;
  filename: string | null;
  /** pending = not downloaded from Meta yet; failed / too_large / blocked = never viewable */
  status: 'pending' | 'stored' | 'failed' | 'too_large' | 'blocked';
}

/**
 * The types the inbox stores (the API's sniffed allow-list, whatsapp/core/wa-media.ts sniffMedia) → their extension.
 * Anything else is `bin`.
 */
export const CHAT_MEDIA_EXT: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'text/plain': 'txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'audio/ogg': 'ogg', 'audio/amr': 'amr', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/mp4': 'm4a',
  'video/mp4': 'mp4', 'video/3gpp': '3gp',
};

/**
 * The name an inbox file is saved / sent under — the API's Content-Disposition, the document name Meta gets, AND the
 * SPA's «تنزيل» (R5: the sender chooses the name Meta reports; `invoice.bat` holding a PDF must save as `invoice.pdf`):
 * the last path segment, no control / quote / reserved / bidi character, ≤ 120 characters, ending with the extension of
 * the SNIFFED type (`mime`); `media-<id>.<ext>` when nothing is left.
 */
export function chatSafeFilename(raw: string | null | undefined, id: number, mime: string): string {
  const ext = CHAT_MEDIA_EXT[mime] ?? 'bin';
  let base = String(raw ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  base = base.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f"';<>:*?|\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\.+/, '').replace(/\.[A-Za-z0-9]{1,8}$/, '').trim();
  base = base.slice(0, 120 - ext.length - 1).trim();
  return `${base || `media-${id}`}.${ext}`;
}

/** One message of a thread. */
export interface ChatMessageDto {
  id: number;
  direction: 'in' | 'out';
  kind: WaMessageKind;
  /** the text (text / caption / a rendered template); null for media without a caption, stickers, reactions */
  body: string | null;
  /** an outbound template: its kind and name */
  template: { kind: WaTemplateKind; name: string } | null;
  media: ChatMediaDto | null;
  location: { lat: number; lng: number; name: string | null; address: string | null } | null;
  /** a reaction: its emoji ('' = removed) and the message it reacts to */
  reaction: { emoji: string; messageId: number | null } | null;
  /** the message this one replies to (Meta's context.id), when it is in the thread */
  replyTo: number | null;
  status: WaMessageStatus;
  /** Meta's error when failed */
  error: { code: number; title: string } | null;
  source: WaMessageSource;
  /** the student a reminder / automatic send was about */
  studentId: number | null;
  /** the staff user who sent it, with their photo */
  sentBy: UserRef | null;
  at: string;
}

/** GET CHAT_PATHS.messages(id)?before=<messageId> (chat:read): oldest first; `before` = the cursor of the older page. */
export interface ChatMessagesPage {
  conversation: ChatConversationDto;
  items: ChatMessageDto[];
  before: number | null;
}

/** POST CHAT_PATHS.messages(id) (chat:reply): free text inside the window (409 wa_window_closed outside it), or an approved template. */
export interface ChatSendRequest {
  text?: string;
  /** a template instead (the window is closed): the kind; its parameters are filled by the server (the center, the student) */
  template?: WaTemplateKind;
  /** the student the template is about (matches of this conversation only) */
  studentId?: number;
  replyTo?: number;
  /** 16–64 characters chosen per click: a retry never sends twice */
  clientKey: string;
}

/**
 * POST CHAT_PATHS.start (chat:reply): a conversation about a student, opened by the `contact` template (or the existing
 * one, with the template sent in it). The number must be one of the student's own (guardian_phone, phone, whatsapp, a
 * portal contact) — never an arbitrary number; omitted = the number reminders use (the guardian's, else the student's).
 */
export interface ChatStartRequest {
  studentId: number;
  /** any Egyptian mobile format (→ E.164); 422 wa_no_number when it is not one of the student's */
  phone?: string;
  clientKey: string;
}

/** PATCH CHAT_PATHS.conversation(id) (chat:reply): any subset. */
export interface ChatPatchRequest {
  /** a chat:reply holder (422 chat_assignee_invalid otherwise); null = unassign */
  assignTo?: number | null;
  status?: ChatStatus;
  /** «إيقاف الرسائل لهذا الرقم» (true) / allow again (false) */
  optedOut?: boolean;
}

/** GET CHAT_PATHS.templates (chat:read): the approved templates the composer may use when the window is closed. */
export interface ChatTemplateOption {
  kind: WaTemplateKind;
  name: string;
  /** the Arabic body with its {{named}} parameters (a preview; the server fills them) */
  body: string;
}

/** The `chat` stream event (notifications.ts): conversation `c` changed (`k`); the client fetches the delta. */
export type ChatEventKind = 'message' | 'status' | 'read' | 'assign' | 'state' | 'deleted';
export interface ChatStreamEvent {
  c: number;
  k: ChatEventKind;
}

/**
 * The inbox routes (C1's controllers; lazy screens only — NOT in routes.ts' API object, which is in the staff app's
 * initial bundle). Reads: chat:read. Writes: chat:reply and @AllowReadOnly (a read_only center keeps talking to its
 * guardians), except DELETE (whatsapp:manage, audited with a masked phone).
 */
export const CHAT_PATHS = {
  /** GET ?filter=&q=&cursor= (ChatConversationPage) */
  conversations: '/api/chat/conversations',
  /** GET (ChatConversationDto) · PATCH ChatPatchRequest (ChatConversationDto) · DELETE (204; whatsapp:manage) «حذف المحادثة» */
  conversation: (id: number) => `/api/chat/conversations/${id}`,
  /** GET ?before= (ChatMessagesPage) · POST ChatSendRequest (ChatMessageDto) */
  messages: (id: number) => `/api/chat/conversations/${id}/messages`,
  /** POST multipart `file` (+ `caption`, `clientKey`) (ChatMessageDto): ≤ WA_LIMITS.mediaOutMaxBytes, sniffed */
  upload: (id: number) => `/api/chat/conversations/${id}/media`,
  /** POST (ChatConversationDto): unread = 0, and Meta's read receipt when the center turned them on */
  read: (id: number) => `/api/chat/conversations/${id}/read`,
  /** POST ChatStartRequest (ChatConversationDto) */
  start: '/api/chat/start',
  /** GET (ChatTemplateOption[]) */
  templates: '/api/chat/templates',
  /** GET (UserRef[]; chat:reply): the active owner + chat:read∧chat:reply holders, never teacher-limited */
  assignees: '/api/chat/assignees',
  /** GET: the bytes (nosniff + sandbox; documents as attachments) — fetched as a blob by the SPA */
  mediaFile: (mediaId: number) => `/api/chat/media/${mediaId}`,
} as const;

/** The SPA's inbox pages (W2): the list, and on a phone the thread on its own page. */
export const CHAT_ROUTE = '/chat';

/* ------------------------------------------------------------------ test ids (lazy screens: kept out of testids.ts' TID) */

export const CHAT_TID = {
  page: 'chat-page', list: 'chat-list', filter: (f: string) => `chat-filter-${f}`, search: 'chat-search', item: (id: number) => `chat-item-${id}`,
  thread: 'chat-thread', message: (id: number) => `chat-msg-${id}`, composer: 'chat-composer', send: 'chat-send', attach: 'chat-attach',
  window: 'chat-window', templatePicker: 'chat-template-picker', template: (kind: string) => `chat-template-${kind}`, assign: 'chat-assign',
  close: 'chat-close', reopen: 'chat-reopen', optOut: 'chat-opt-out', delete: 'chat-delete', match: (studentId: number) => `chat-match-${studentId}`,
  start: 'chat-start', startPhone: 'chat-start-phone', back: 'chat-back',
  /** the student page's «محادثة واتساب» (→ /chat?student=<id>) */
  fromStudent: 'chat-from-student',
  /** the filter chips' row; the list's empty state (no conversation, no match); «اختر محادثة» beside the list (a wide screen) */
  filters: 'chat-filters', empty: 'chat-empty', pick: 'chat-pick',
} as const;
