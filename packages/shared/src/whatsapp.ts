/**
 * «واتساب للأعمال» (Phase 5; docs/PHASE5-PLAN.md §A, docs/CONTRACTS.md «Phase 5 — step 0 wa-0»): a center sends from its
 * OWN WhatsApp Business number through Meta's Cloud API. Plain TypeScript (no zod: the validators are
 * whatsapp-schemas.ts), safe for any chunk; the template set is whatsapp-templates.ts, the inbox chat.ts, the processor
 * notice whatsapp-notices.ts.
 *
 * WhatsApp is ACTIVE for a center only when ALL of these hold — otherwise every message goes exactly as before Phase 5
 * (wa.me links, portal codes through the central Odoo number, no inbox, no settings section):
 *   - the platform made it AVAILABLE (platform setting `whatsapp`, whatsappAvailableFor(); default: no center);
 *   - the center OWNER accepted the processor notice (WHATSAPP_PROCESSOR_NOTICE; `wa_settings.notice_version`);
 *   - the connection is ENABLED (`wa_settings.enabled`, which the DB allows only with the notice, a token and a phone)
 *     and NOT PAUSED (`paused_reason` null: Meta refused the token / the account).
 * A kind is sent through the API («إرسال» sends at once, with sent / delivered / read) only while WhatsApp is active
 * and that kind's Arabic template is APPROVED (WaBootFlags.kinds); else it is `link` — today's wa.me flow.
 */
import type { L } from './i18n.js';
import type { ReminderKind, ReminderRef } from './api.js';

/* ------------------------------------------------------------------ limits */

export const WA_LIMITS = {
  /** the conversation window: free-form text only within 24 h of the contact's last inbound message */
  windowHours: 24,
  /** messages a center sends through the API in a Cairo day (wa_settings.daily_cap default; past it → wa.me + one notification) */
  dailyCapDefault: 1000,
  dailyCapMax: 100_000,
  /** at least this long between two API messages to the same (center, phone) pair (Meta's pair rate limit) */
  pairSpacingSec: 6,
  /** a one-click send of the same kind + reference to the same number within this many minutes: 409 wa_recently_sent unless `force` */
  recentlySentMin: 10,
  /** automatic sends: delay after the save / publish (minutes; each re-checked when due) */
  autoDelayMin: { absence: 15, results: 30, exams: 5 },
  /** bounds of the center's own delays (wa_settings.auto_*_delay_min) */
  autoDelayMaxMin: 240,
  /** a queued automatic send of a billing_only / suspended center expires after this */
  autoExpireHours: 24,
  /** the outbox: a claimed row's lease, definite-failure retries (never an OTP), when an in-doubt send becomes failed_unknown */
  outboxLeaseSec: 180,
  outboxMaxAttempts: 3,
  inDoubtResolveMin: 10,
  /** the worker: the sweep interval and the centers served at once */
  sweepSec: 30,
  concurrentCenters: 2,
  /** media: inbound download cap (Meta's own limit for documents is 100 MB; ECMS keeps ≤ 16 MB), outbound upload cap */
  mediaInMaxBytes: 16 * 1024 * 1024,
  mediaOutMaxBytes: 10 * 1024 * 1024,
  /** Meta keeps an inbound media object this long: a failed download is retried until then */
  mediaRetryDays: 30,
  /** a free-form text message / a caption (Meta: 4096 / 1024) */
  textMax: 4096,
  captionMax: 1024,
  /** a template body (Meta's limit) and one parameter value (ECMS's own, after sanitizeParam) */
  templateBodyMax: 1024,
  templateParamMax: 300,
  /** OTP route readiness is cached this long per center (and dropped on any change of its settings / templates) */
  otpReadinessCacheSec: 60,
  /** retention (whatsapp/retention.ts, P): conversations after the last message, terminal outbox rows, webhook events, OTP sends */
  chatRetentionMonths: 12,
  outboxRetentionDays: 30,
  webhookEventRetentionDays: 7,
  otpSendRetentionDays: 7,
  /** webhook events older than this (their own timestamp) are ignored: a replay */
  webhookMaxAgeDays: 7,
  /** the token's hint: its last characters (WaSettingsDto.tokenHint) */
  tokenHintChars: 4,
} as const;

/* ------------------------------------------------------------------ the platform's availability (platform_settings `whatsapp`) */

/**
 * Platform setting `whatsapp` (platform-settings.ts): WhatsApp Business exists for a center only when the platform made
 * it available — every center (`allCenters`) or the listed ones (the pilot: demo first). Default: none. Clearing it
 * sends every center back to wa.me + the central OTP at once (inbound is still stored).
 */
export interface WhatsappPlatformSetting {
  allCenters: boolean;
  tenantIds: number[];
}
export const whatsappAvailableFor = (s: WhatsappPlatformSetting, tenantId: number): boolean => s.allCenters || s.tenantIds.includes(tenantId);

/* ------------------------------------------------------------------ kinds and send modes */

/** What a one-click / automatic send can be: the reminder kinds and the portal login link. */
export type WaSendKind = ReminderKind | 'portal_link';
export const WA_SEND_KINDS = ['absence', 'due', 'result', 'result_student', 'exam', 'exam_student', 'portal_link'] as const satisfies readonly WaSendKind[];
/** Every template of the set: the send kinds, `contact` (starts a chat) and the authentication template `otp`. */
export type WaTemplateKind = WaSendKind | 'contact' | 'otp';
export const WA_TEMPLATE_KINDS = [...WA_SEND_KINDS, 'contact', 'otp'] as const satisfies readonly WaTemplateKind[];

/** `api` = sent by ECMS through Meta (status ticks); `link` = today's wa.me link + POST API.reminders.log. */
export type WaSendMode = 'api' | 'link';

/**
 * BootResponse.whatsapp (center hosts; ABSENT while the platform has not made WhatsApp available to the center — then
 * the staff app shows nothing of it and every kind is `link`). The lead's whatsapp/wa-state.ts computes it per boot.
 */
export interface WaBootFlags {
  /** the platform made it available: the settings section «واتساب للأعمال» and the permissions in the roles editor show */
  available: true;
  /** available + the processor notice accepted + enabled + not paused */
  active: boolean;
  /** enabled but paused by Meta's answer (WaPauseReason): every kind is `link`, the settings show why */
  paused: boolean;
  /** the inbox «المحادثات»: enabled + the notice + `chat_enabled` (it stays open while paused: reading, assigning) */
  chat: boolean;
  /** per kind: `api` only while active and that kind's Arabic template is APPROVED */
  kinds: Record<WaSendKind, WaSendMode>;
}

const ALL_LINK = Object.fromEntries(WA_SEND_KINDS.map((k) => [k, 'link'])) as Record<WaSendKind, WaSendMode>;
/** Every kind `link` (an inactive center). */
export const waAllLink = (): Record<WaSendKind, WaSendMode> => ({ ...ALL_LINK });
/** The send mode of a kind from the boot flags: `link` whenever anything is missing. */
export const waSendMode = (flags: WaBootFlags | null | undefined, kind: WaSendKind): WaSendMode => (flags?.active ? (flags.kinds[kind] ?? 'link') : 'link');

/** Why the connection is paused (`wa_settings.paused_reason`): Graph 401 / OAuth 190 (token), 131031 (account locked). */
export const WA_PAUSE_REASONS = ['token_invalid', 'account_locked'] as const;
export type WaPauseReason = (typeof WA_PAUSE_REASONS)[number];

/* ------------------------------------------------------------------ messages */

/**
 * A message's status (`wa_messages.status` + `status_rank`): it only moves UP the rank (greatest(): a late `sent` never
 * undoes `read`). Outbound: pending (queued, not yet accepted) → accepted (Meta answered a wamid) → sent → delivered →
 * read; failed beats all (Meta answers failed instead of the others). Inbound messages are `received`.
 */
export const WA_MESSAGE_STATUSES = ['received', 'pending', 'accepted', 'sent', 'delivered', 'read', 'failed'] as const;
export type WaMessageStatus = (typeof WA_MESSAGE_STATUSES)[number];
export const WA_STATUS_RANK: Readonly<Record<WaMessageStatus, number>> = {
  received: 0, pending: 10, accepted: 20, sent: 30, delivered: 40, read: 50, failed: 60,
};
/** The higher of two statuses (the webhook's out-of-order rule). */
export const waStatusMax = (a: WaMessageStatus, b: WaMessageStatus): WaMessageStatus => (WA_STATUS_RANK[b] > WA_STATUS_RANK[a] ? b : a);

export type WaDirection = 'in' | 'out';
/** `wa_messages.kind`: what Meta sent / what ECMS sent; anything else inbound is `unsupported` («رسالة من نوع غير مدعوم»). */
export const WA_MESSAGE_KINDS = ['text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'reaction', 'template', 'unsupported'] as const;
export type WaMessageKind = (typeof WA_MESSAGE_KINDS)[number];
/** `wa_messages.source`: who made an outbound message (`inbound` for the contact's own). */
export const WA_MESSAGE_SOURCES = ['inbound', 'chat', 'reminder', 'auto', 'portal_link', 'system'] as const;
export type WaMessageSource = (typeof WA_MESSAGE_SOURCES)[number];

/** `wa_outbox.status`. Terminal: sent, failed, failed_unknown, cancelled, expired (purged after WA_LIMITS.outboxRetentionDays). */
export const WA_OUTBOX_STATUSES = ['queued', 'sending', 'in_doubt', 'sent', 'failed', 'failed_unknown', 'cancelled', 'expired'] as const;
export type WaOutboxStatus = (typeof WA_OUTBOX_STATUSES)[number];

/** `wa_media.status`: an inbound object is fetched from Meta after the webhook (retried within Meta's 30 days). */
export const WA_MEDIA_STATUSES = ['pending', 'stored', 'failed', 'too_large', 'blocked'] as const;
export type WaMediaStatus = (typeof WA_MEDIA_STATUSES)[number];

/* ------------------------------------------------------------------ templates (statuses; the set is whatsapp-templates.ts) */

export const WA_TEMPLATE_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'paused', 'disabled'] as const;
export type WaTemplateStatus = (typeof WA_TEMPLATE_STATUSES)[number];
export const WA_TEMPLATE_CATEGORIES = ['UTILITY', 'AUTHENTICATION', 'MARKETING'] as const;
export type WaTemplateCategory = (typeof WA_TEMPLATE_CATEGORIES)[number];
/** Meta's quality rating of the number (settings, `whatsapp.quality_low`). */
export type WaQuality = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';

/* ------------------------------------------------------------------ settings (whatsapp:manage; W1's section, M1's API) */

/**
 * GET API WA_PATHS.settings (whatsapp:manage) — the center's connection «واتساب للأعمال». The token and the App Secret
 * are WRITE-ONLY: only `hasToken` / `tokenHint` (its last WA_LIMITS.tokenHintChars characters) / `appSecretSet` come back.
 */
export interface WaSettingsDto {
  /** credentials saved (a test passed and they were sealed) */
  configured: boolean;
  enabled: boolean;
  /** enabled + the current notice + not paused (= WaBootFlags.active) */
  active: boolean;
  phoneNumberId: string | null;
  wabaId: string | null;
  appId: string | null;
  hasToken: boolean;
  tokenHint: string | null;
  /** debug_token's expiry (null = never: a System User token) */
  tokenExpiresAt: string | null;
  appSecretSet: boolean;
  /** from the last successful test: the display number, Meta's verified name, quality and messaging tier */
  displayPhone: string | null;
  verifiedName: string | null;
  quality: WaQuality | null;
  tier: string | null;
  /** the Cloud API registration of the number (false → «تسجيل الرقم») */
  registered: boolean | null;
  /** the webhook: the absolute URL (platform host + the center's opaque key), the verify token (manual setup), the handshake */
  webhook: { url: string | null; verifyToken: string | null; verifiedAt: string | null; subscribedAt: string | null; lastEventAt: string | null };
  otpEnabled: boolean;
  autoAbsence: boolean;
  autoAbsenceDelayMin: number;
  autoResults: boolean;
  autoResultsDelayMin: number;
  autoExams: boolean;
  /** automatic sends also go to the students' own numbers (the `_student` kinds) */
  autoToStudents: boolean;
  chatEnabled: boolean;
  readReceipts: boolean;
  dailyCap: number;
  /** API messages sent today (Cairo) — against dailyCap */
  sentToday: number;
  /** the processor notice: the accepted version (null = never), the current WHATSAPP_PROCESSOR_NOTICE version, when and who */
  notice: { version: number | null; current: number; acceptedAt: string | null; acceptedBy: string | null };
  /** the viewer may accept the notice (the center owner) */
  canAcceptNotice: boolean;
  pausedReason: WaPauseReason | null;
  pausedAt: string | null;
  lastTest: { at: string; ok: boolean; code: string } | null;
}

/**
 * PUT API WA_PATHS.settings (whatsapp:manage) — any subset. New credentials (any of phoneNumberId / wabaId / appId /
 * token / appSecret) are TESTED first (the same checks as test) and sealed only when the test passes (422 otherwise,
 * nothing stored); a save with credentials un-pauses. `enabled: true` needs the current notice (409
 * wa_notice_required) and a configured connection (409 wa_not_configured).
 */
export interface WaSettingsWrite {
  phoneNumberId?: string;
  wabaId?: string;
  appId?: string;
  /** the permanent System User token (write-only) */
  token?: string;
  /** the Meta app's App Secret (write-only; sealed on the PLATFORM's wa_routes so webhooks are checked before any center DB) */
  appSecret?: string;
  enabled?: boolean;
  otpEnabled?: boolean;
  autoAbsence?: boolean;
  autoAbsenceDelayMin?: number;
  autoResults?: boolean;
  autoResultsDelayMin?: number;
  autoExams?: boolean;
  autoToStudents?: boolean;
  chatEnabled?: boolean;
  readReceipts?: boolean;
  dailyCap?: number;
}

/** POST API WA_PATHS.test (whatsapp:manage): candidate credentials (omitted = the stored ones). Nothing is sealed. */
export type WaTestRequest = Pick<WaSettingsWrite, 'phoneNumberId' | 'wabaId' | 'appId' | 'token' | 'appSecret'>;

/** The test's checks, in order; the first failing one is `code`. */
export interface WaTestResult {
  ok: boolean;
  /** 'ok' or a WaErrorCode (wa_token_invalid, wa_scopes_missing, wa_app_secret_invalid, wa_phone_not_in_waba, wa_graph_unavailable…) */
  code: string;
  checks: { token: boolean; scopes: boolean; appSecret: boolean; phone: boolean; waba: boolean };
  /** the token's scopes (debug_token) */
  scopes: string[];
  tokenExpiresAt: string | null;
  phone: { displayPhone: string; verifiedName: string | null; quality: WaQuality | null; tier: string | null; registered: boolean } | null;
  /** `wa_token_other_app`: the apps' NAMES (never an id or a token), null when Meta did not say */
  details?: WaTokenOtherAppDetails;
}

/** `wa_token_other_app`: the token's app and the given app, by name (null = not known). */
export interface WaTokenOtherAppDetails {
  tokenApp: string | null;
  app: string | null;
}

/**
 * The text of `wa_token_other_app` with the apps' names when known («… لتطبيق آخر (tadreb.live) وليس لهذا التطبيق
 * (mediafish) …»); without them it is WA_ERRORS' own text.
 */
export function waTokenOtherAppMessage(d: Partial<WaTokenOtherAppDetails> | null | undefined): L {
  const tokenApp = d?.tokenApp?.trim() || null;
  const app = d?.app?.trim() || null;
  const fix = { ar: 'أنشئ رمزًا جديدًا لمستخدم النظام من إعدادات الأعمال، واختر هذا التطبيق نفسه عند إنشائه.', en: 'Generate a new token for the system user in Business settings, and choose this same app when you create it.' };
  return {
    ar: `رمز الوصول صادر لتطبيق آخر${tokenApp ? ` (${tokenApp})` : ''} وليس لهذا التطبيق${app ? ` (${app})` : ''}. ${fix.ar}`,
    en: `The access token was issued for another app${tokenApp ? ` (${tokenApp})` : ''}, not for this app${app ? ` (${app})` : ''}. ${fix.en}`,
  };
}

/** POST API WA_PATHS.register (whatsapp:manage) «تسجيل الرقم»: the two-step PIN, used once and never stored. */
export interface WaRegisterRequest {
  pin: string;
}

/** POST API WA_PATHS.acceptNotice (whatsapp:manage + the center OWNER): accept this version of WHATSAPP_PROCESSOR_NOTICE. */
export interface WaAcceptNoticeRequest {
  version: number;
}

/** POST API WA_PATHS.webhook «ضبط الاستقبال تلقائيًا»: subscribe the app (POST /{app}/subscriptions) and the WABA (POST /{waba}/subscribed_apps). */
/** POST WA_PATHS.webhook: `replace` = take over an app whose webhook goes to another system (after the confirm). */
export interface WaWebhookSetupRequest {
  replace?: boolean;
}

export interface WaWebhookSetupResult {
  ok: boolean;
  /** 'ok' or a WaErrorCode */
  code: string;
  /** `wa_app_webhook_in_use`: the host the app's webhook goes to now (the hostname only: never its path or query) */
  details?: { host: string };
  /** the three below: M1 sends them with every answer of its own; a client also reads a bare {ok, code} */
  url?: string;
  subscribedAt?: string | null;
  /** set once Meta's GET handshake hit the URL with the right verify token («تم التحقق») */
  verifiedAt?: string | null;
}

/** One template of the center (`wa_templates`): what was submitted, Meta's status and its reason. */
export interface WaTemplateDto {
  kind: WaTemplateKind;
  language: 'ar' | 'en';
  name: string;
  setVersion: number;
  category: WaTemplateCategory;
  status: WaTemplateStatus;
  /** Meta's rejection reason (null when none) */
  reason: string | null;
  /** Meta moved the template to another category (MARKETING is flagged in the settings) */
  categoryChangedTo: WaTemplateCategory | null;
  metaId: string | null;
  updatedAt: string;
}

/** GET API WA_PATHS.templates, and the answer of submit / sync (whatsapp:manage). */
export interface WaTemplatesResponse {
  /** the set the code ships (WA_TEMPLATE_SET_VERSION) */
  setVersion: number;
  templates: WaTemplateDto[];
}

/* ------------------------------------------------------------------ one-click send (M2; W1's WaSendService) */

/**
 * POST API.reminders.send (canLogReminder + the teacher scope + the allowed numbers, exactly as API.reminders.log;
 * @AllowReadOnly). The text is NEVER the client's: the vars are computed from the DB (whatsapp/send/reminder-vars.ts) and
 * rendered with the kind's template (window open: the center's own text as free text; closed: the approved template).
 * Refusals: 409 wa_use_link (the kind is `link` now: the web falls back to wa.me + log at once), wa_opted_out,
 * wa_recently_sent (WA_LIMITS.recentlySentMin, unless `force`), 422 wa_no_number. `clientKey` makes a retry idempotent
 * (the same answer, no second message).
 */
export interface ReminderSendRequest {
  kind: ReminderKind;
  studentId: number;
  ref: ReminderRef;
  /** 16–64 characters [A-Za-z0-9_-] chosen by the client per click */
  clientKey: string;
  force?: boolean;
}
export interface ReminderSendResponse {
  /** the reminder_log row (channel `wa_api`) */
  logId: number;
  /** the wa_messages row */
  messageId: number;
  status: WaMessageStatus;
  /** true = the same clientKey was sent before: this is that send */
  replayed: boolean;
}

/** GET API.reminders.delivery?logIds=1,2,3 (≤ 100; the same access as history): the API sends' statuses, by log row. */
export interface ReminderDeliveryItem {
  logId: number;
  messageId: number;
  status: WaMessageStatus;
  /** Meta's error code when failed */
  errorCode: number | null;
  at: string;
}
export interface ReminderDeliveryResponse {
  items: ReminderDeliveryItem[];
}

/** The `wa_status` stream event (notifications.ts NotifStreamPayloads): a sent message's status moved. */
export interface WaStatusEvent {
  messageId: number;
  /** the reminder_log row, when the message is a reminder */
  logId: number | null;
  status: WaMessageStatus;
}

/* ------------------------------------------------------------------ notifications (notifications.ts NOTIF_KINDS whatsapp.*) */

export interface WaNotifParams {
  'whatsapp.paused': { reason: WaPauseReason };
  'whatsapp.template_rejected': { kind: WaTemplateKind; name: string; reason: string | null; category: WaTemplateCategory | null };
  'whatsapp.cap_reached': { cap: number };
  'whatsapp.quality_low': { quality: WaQuality; tier: string | null };
}

/* ------------------------------------------------------------------ errors */

export const WA_ERRORS = {
  /** the platform has not made WhatsApp Business available to this center: every /api/whatsapp/* call */
  wa_unavailable: { status: 404, message: { ar: 'خدمة واتساب للأعمال غير متاحة لهذا المركز.', en: 'WhatsApp Business is not available for this center.' } },
  /** no credentials saved yet (enable, webhook, templates) */
  wa_not_configured: { status: 409, message: { ar: 'لم يتم ربط رقم واتساب للأعمال بعد.', en: 'No WhatsApp Business number is connected yet.' } },
  /** no ECMS_SECRET_KEY on the server: nothing can be sealed */
  wa_server_key_missing: { status: 503, message: { ar: 'تعذّر حفظ بيانات الربط الآن. تواصل مع الدعم الفني.', en: 'Connection details cannot be saved right now. Please contact support.' } },
  /** the test failed (details {code, checks}) — nothing was stored */
  wa_test_failed: { status: 422, message: { ar: 'تعذّر التحقق من بيانات الربط مع Meta. راجع البيانات وحاول مرة أخرى.', en: 'The connection details could not be verified with Meta. Check them and try again.' } },
  wa_token_invalid: { status: 422, message: { ar: 'رمز الوصول غير صالح أو انتهت صلاحيته.', en: 'The access token is not valid or has expired.' } },
  wa_scopes_missing: { status: 422, message: { ar: 'رمز الوصول لا يملك صلاحيات إرسال الرسائل وإدارة الحساب.', en: 'The access token lacks the messaging and management permissions.' } },
  wa_app_secret_invalid: { status: 422, message: { ar: 'المفتاح السري للتطبيق غير صحيح.', en: 'The app secret is not correct.' } },
  /**
   * the App Secret is right, the token valid — but issued for ANOTHER Meta app (details {tokenApp, app}: names only;
   * waTokenOtherAppMessage fills them)
   */
  wa_token_other_app: { status: 422, message: {
    ar: 'رمز الوصول صادر لتطبيق آخر وليس لهذا التطبيق. أنشئ رمزًا جديدًا لمستخدم النظام من إعدادات الأعمال، واختر هذا التطبيق نفسه عند إنشائه.',
    en: 'The access token was issued for another app, not for this app. Generate a new token for the system user in Business settings, and choose this same app when you create it.',
  } },
  wa_phone_not_in_waba: { status: 422, message: { ar: 'معرّف الرقم لا يتبع حساب واتساب للأعمال المحدد.', en: 'This phone number ID does not belong to the given WhatsApp Business account.' } },
  /** the number is not registered on the Cloud API yet: «تسجيل الرقم» */
  wa_phone_unregistered: { status: 409, message: { ar: 'هذا الرقم غير مسجّل على واتساب للأعمال بعد. استخدم «تسجيل الرقم».', en: 'This number is not registered yet. Use “Register the number”.' } },
  wa_register_failed: { status: 422, message: { ar: 'تعذّر تسجيل الرقم. تحقق من رمز PIN وحاول مرة أخرى.', en: 'The number could not be registered. Check the PIN and try again.' } },
  /** phone_number_id is already connected to another active center */
  wa_phone_in_use: { status: 409, message: { ar: 'هذا الرقم مربوط بمركز آخر.', en: 'This number is connected to another center.' } },
  /**
   * «ضبط الاستقبال تلقائيًا» found the app's webhook going to ANOTHER system (an Odoo, another platform): never replaced
   * without `replace: true` after the confirm; details {host} fill `{host}` (the hostname only)
   */
  wa_app_webhook_in_use: { status: 409, message: {
    ar: 'تطبيق Meta هذا يرسل إشعارات واتساب بالفعل إلى عنوان آخر ({host}). استبداله يوقف استقبال ذلك النظام. استخدم تطبيقًا مخصصًا للمركز، أو اضبط العنوان يدويًا إن كنت متأكدًا.',
    en: 'This Meta app already sends its WhatsApp notifications to another address ({host}). Replacing it stops that system from receiving them. Use an app dedicated to the center, or set the address manually if you are sure.',
  } },
  /** the Meta app (app_id) is already another active center's: one app has ONE webhook address, it would take theirs (R5 Q5) */
  wa_app_in_use: { status: 409, message: { ar: 'تطبيق Meta هذا مربوط بمركز آخر. أنشئ تطبيقًا خاصًا بمركزك على Meta واستخدم بياناته.', en: 'This Meta app is connected to another center. Create your center’s own app on Meta and use its details.' } },
  /** Meta did not answer (timeout, 5xx) */
  wa_graph_unavailable: { status: 503, message: { ar: 'تعذّر الاتصال بخوادم Meta الآن. حاول مرة أخرى بعد قليل.', en: 'Meta could not be reached right now. Please try again shortly.' } },
  /** enabling before the current processor notice is accepted */
  wa_notice_required: { status: 409, message: { ar: 'يجب قبول إشعار معالجة البيانات قبل تفعيل واتساب للأعمال.', en: 'Accept the data processing notice before enabling WhatsApp Business.' } },
  /** accepting a notice version that is not the current one; details {current} */
  wa_notice_outdated: { status: 409, message: { ar: 'تم تحديث إشعار معالجة البيانات. اطّلع على النسخة الحالية ثم اقبلها.', en: 'The data processing notice was updated. Read the current version, then accept it.' } },
  /** only the center owner accepts the processor notice */
  wa_owner_only: { status: 403, message: { ar: 'هذا الإجراء متاح لمالك المركز فقط.', en: 'Only the center owner can do this.' } },
  /** the kind is `link` now (not active, paused, template not approved, the daily cap): use wa.me; details {kind} */
  wa_use_link: { status: 409, message: { ar: 'الإرسال المباشر غير متاح لهذه الرسالة الآن، وستُرسل عبر واتساب.', en: 'Direct sending is not available for this message right now; it will open in WhatsApp.' } },
  /** the number asked to stop messages (wa_optouts) */
  wa_opted_out: { status: 409, message: { ar: 'طلب صاحب هذا الرقم إيقاف الرسائل.', en: 'The owner of this number asked to stop messages.' } },
  /** the same message went to the same number minutes ago; details {sentAt} */
  wa_recently_sent: { status: 409, message: { ar: 'تم إرسال هذه الرسالة إلى الرقم نفسه منذ أقل من 10 دقائق.', en: 'This message was sent to the same number less than 10 minutes ago.' } },
  /** no valid mobile number for the message */
  wa_no_number: { status: 422, message: { ar: 'لا يوجد رقم محمول صالح لهذه الرسالة.', en: 'There is no valid mobile number for this message.' } },
  /** Meta refused the token / the account: sending is paused (every kind falls back to wa.me) */
  wa_paused: { status: 409, message: { ar: 'الإرسال عبر واتساب للأعمال متوقف مؤقتًا. راجع إعدادات الربط.', en: 'Sending through WhatsApp Business is paused. Check the connection settings.' } },
  /** free text outside the 24-hour window: a template is needed */
  wa_window_closed: { status: 409, message: { ar: 'انتهت نافذة الرد (24 ساعة). اختر قالبًا معتمدًا لمتابعة المحادثة.', en: 'The 24-hour reply window has closed. Choose an approved template to continue.' } },
  wa_template_not_approved: { status: 409, message: { ar: 'هذا القالب لم يُعتمد من Meta بعد.', en: 'This template has not been approved by Meta yet.' } },
  /** the center's daily_cap of API messages is reached */
  wa_daily_cap: { status: 409, message: { ar: 'تم الوصول إلى الحد اليومي للرسائل المرسلة مباشرة.', en: 'The daily limit of direct messages has been reached.' } },
  wa_media_too_large: { status: 413, message: { ar: 'حجم الملف أكبر من الحد المسموح به.', en: 'The file is larger than allowed.' } },
  wa_media_type: { status: 415, message: { ar: 'نوع الملف غير مدعوم.', en: 'This file type is not supported.' } },
  /** the inbox is off for this center (not available / not enabled / chat_enabled off): every /api/chat/* call */
  chat_disabled: { status: 404, message: { ar: 'المحادثات غير مفعّلة لهذا المركز.', en: 'Conversations are not enabled for this center.' } },
  chat_not_found: { status: 404, message: { ar: 'المحادثة غير موجودة.', en: 'Conversation not found.' } },
  chat_media_not_found: { status: 404, message: { ar: 'الملف غير موجود.', en: 'File not found.' } },
  /** assignment to a user who may not reply (no chat:reply, teacher-limited, inactive) */
  chat_assignee_invalid: { status: 422, message: { ar: 'لا يمكن إسناد المحادثة إلى هذا المستخدم.', en: 'The conversation cannot be assigned to this user.' } },
  /** lifting an opt-out the NUMBER asked for (its «إيقاف» / STOP) without whatsapp:manage (R5 Q4) */
  chat_optout_keyword: { status: 403, message: { ar: 'صاحب الرقم هو من طلب إيقاف الرسائل، ولا يرفع هذا الإيقاف إلا مدير واتساب للأعمال أو مالك المركز.', en: 'The number’s owner asked to stop messages; only a WhatsApp Business manager or the center owner can lift this.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type WaErrorCode = keyof typeof WA_ERRORS;
export const WA_ERROR_CODES = Object.keys(WA_ERRORS) as WaErrorCode[];

/* ------------------------------------------------------------------ paths (lazy screens only: NOT in routes.ts' API) */

/**
 * The settings / templates routes (whatsapp:manage; M1's controllers). Kept out of routes.ts' `API` object, which is in
 * the staff app's initial bundle: only the lazy settings section imports them (the PORTAL_ERASE_PATH precedent).
 */
export const WA_PATHS = {
  /** GET (WaSettingsDto) · PUT WaSettingsWrite (WaSettingsDto) · DELETE (204: disconnect — credentials and the route removed) */
  settings: '/api/whatsapp/settings',
  /** POST WaTestRequest (WaTestResult) */
  test: '/api/whatsapp/settings/test',
  /** POST WaWebhookSetupRequest (WaWebhookSetupResult) «ضبط الاستقبال تلقائيًا» (another system's webhook: refused unless `replace`) */
  webhook: '/api/whatsapp/settings/webhook',
  /** POST (WaSettingsDto): a new hook key and verify token (the old URL stops at once) */
  rotateHook: '/api/whatsapp/settings/rotate-hook',
  /** POST WaRegisterRequest (WaSettingsDto) «تسجيل الرقم» */
  register: '/api/whatsapp/settings/register',
  /** POST WaAcceptNoticeRequest (WaSettingsDto; the center owner) */
  acceptNotice: '/api/whatsapp/settings/accept-notice',
  /** GET (WaTemplatesResponse) */
  templates: '/api/whatsapp/templates',
  /** POST (WaTemplatesResponse) «إرسال القوالب للمراجعة»: submits the missing / rejected templates of the set */
  templatesSubmit: '/api/whatsapp/templates/submit',
  /** POST (WaTemplatesResponse) «تحديث الحالة»: Meta's statuses now */
  templatesSync: '/api/whatsapp/templates/sync',
} as const;

/** The center-settings section of the connection (/settings/center/whatsapp-business; EXTRA_SETTINGS_SECTIONS). */
export const WA_SETTINGS_SECTION = 'whatsapp-business';

/**
 * Meta's webhook for a center: `https://<platform host>/api/public/wa/hook/<key>` — on the PLATFORM host whatever the
 * center's domain (immune to custom domains, slug changes and the center's lock state); `key` = 32 random bytes
 * base64url (wa_routes.hook_key), redacted in the API log, `log_skip` in Caddy.
 */
export const WA_HOOK_PATH_PREFIX = '/api/public/wa/hook/';
export const WA_HOOK_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
export const waHookUrl = (platformOrigin: string, key: string): string => `${platformOrigin.replace(/\/+$/, '')}${WA_HOOK_PATH_PREFIX}${key}`;
/** The `biz_opaque_callback_data` of an outbox send (`o:<wa_outbox.id>`): the status webhook resolves an in-doubt send by it. */
export const waOpaqueRef = (outboxId: number): string => `o:${outboxId}`;

/* ------------------------------------------------------------------ test ids (lazy screens: kept out of testids.ts' TID) */

export const WA_TID = {
  section: 'wa-section', field: (key: string) => `wa-field-${key}`, test: 'wa-test', testResult: 'wa-test-result', save: 'wa-save',
  enable: 'wa-enable', notice: 'wa-notice', acceptNotice: 'wa-accept-notice', webhookAuto: 'wa-webhook-auto', webhookUrl: 'wa-webhook-url',
  verifyToken: 'wa-verify-token', rotateHook: 'wa-rotate-hook', register: 'wa-register', disconnect: 'wa-disconnect', paused: 'wa-paused',
  templates: 'wa-templates', template: (kind: string) => `wa-template-${kind}`, templatesSubmit: 'wa-templates-submit', templatesSync: 'wa-templates-sync',
  toggle: (key: string) => `wa-toggle-${key}`, sentToday: 'wa-sent-today',
  /** the confirmation dialogs' «تأكيد» buttons: «تفعيل» / «إيقاف», «إلغاء الربط», a new receiving link, «إرسال مرة أخرى» */
  confirmEnable: 'wa-confirm-enable', disconnectOk: 'wa-disconnect-ok', rotateOk: 'wa-rotate-ok', webhookReplace: 'wa-webhook-replace', webhookReplaceOk: 'wa-webhook-replace-ok', sendAgain: 'wa-send-again',
  /** the send buttons' status chip (reminders, attendance sheet, exam messages, login link dialog) */
  status: (key: string) => `wa-status-${key}`,
  /** the platform console's availability section (key `whatsapp`) */
  consoleSection: 'wa-console-section', consoleAll: 'wa-console-all', consoleTenants: 'wa-console-tenants', consoleConfirm: 'wa-console-confirm',
} as const;
