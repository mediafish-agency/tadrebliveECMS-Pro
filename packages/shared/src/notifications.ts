/**
 * In-app notifications (bell, panel, /notifications page, live stream, desktop popups) and the side menu's saved state
 * (accordion groups, favorites). Shared contracts only: the API writes `notifications` + per-user
 * `notification_receipts` rows and streams them; the web renders them with one renderer (bell, page, toast, popup).
 *
 * A notification stores a `kind` and `params`, never rendered text (except announcements: `title` / `body`), so the
 * web shows it in the viewer's language; an L param ({ar, en}) is picked by language, numbers go through ltrNumber.
 */
import type { L } from './i18n.js';
import type { ChatStreamEvent } from './chat.js';
import type { WaStatusEvent } from './whatsapp.js';

/* ------------------------------------------------------------------ categories & kinds */

export const NOTIF_CATEGORIES = ['money', 'attendance', 'groups', 'system', 'account', 'announcement'] as const;
export type NotifCategory = (typeof NOTIF_CATEGORIES)[number];

/** Categories a user may mute («إعداداتي» → «الإشعارات»). Account (security) and announcements always arrive. */
export const MUTABLE_CATEGORIES = ['money', 'attendance', 'groups', 'system'] as const satisfies readonly NotifCategory[];
export type MutableCategory = (typeof MUTABLE_CATEGORIES)[number];

export const isMutableCategory = (c: string): c is MutableCategory => (MUTABLE_CATEGORIES as readonly string[]).includes(c);

export type NotifSeverity = 'info' | 'success' | 'warning' | 'danger';

export interface NotifKindDef {
  category: NotifCategory;
  severity: NotifSeverity;
  /** Lucide icon name without the `@tui.` prefix (the web adds it), e.g. 'banknote' */
  icon: string;
}

/**
 * Every notification kind. `params` per kind are the producer's (API) and the renderer's (web) contract; ids in
 * params let the renderer build links, names are stored as they were when the event happened.
 */
export const NOTIF_KINDS = {
  /* money: never delivered to teacher-limited users */
  'payment.collected': { category: 'money', severity: 'success', icon: 'banknote' },
  'payment.voided': { category: 'money', severity: 'warning', icon: 'ban' },
  /** money paid back to a student («استرداد»), possibly withdrawing them from all groups */
  'payment.refunded': { category: 'money', severity: 'warning', icon: 'banknote-arrow-down' },
  /** a refund was cancelled («إلغاء الاسترداد»): the money is the student's credit again */
  'payment.refund_voided': { category: 'money', severity: 'info', icon: 'undo-2' },
  /** daily digest of students with overdue installments */
  'dues.overdue_digest': { category: 'money', severity: 'warning', icon: 'clock-alert' },
  /** the monthly billing run created this month's installments */
  'billing.monthly_ran': { category: 'money', severity: 'info', icon: 'receipt-text' },
  /* attendance: teachers get them only for their own groups / sessions */
  /** a session ended and no attendance was taken */
  'attendance.not_taken': { category: 'attendance', severity: 'warning', icon: 'clipboard-x' },
  /** absences summary of a saved sheet (rows covered by another group's session are not absences) */
  'attendance.absences': { category: 'attendance', severity: 'info', icon: 'user-x' },
  /** a student of another group attended my session */
  'attendance.guest_joined': { category: 'attendance', severity: 'info', icon: 'user-round-plus' },
  /* groups & sessions */
  'session.cancelled': { category: 'groups', severity: 'warning', icon: 'calendar-x' },
  'session.moved': { category: 'groups', severity: 'info', icon: 'calendar-clock' },
  'session.substitute': { category: 'groups', severity: 'info', icon: 'arrow-right-left' },
  'group.full': { category: 'groups', severity: 'warning', icon: 'users' },
  'group.low_seats': { category: 'groups', severity: 'info', icon: 'armchair' },
  'group.waitlist': { category: 'groups', severity: 'info', icon: 'list-ordered' },
  /* system */
  'import.done': { category: 'system', severity: 'success', icon: 'file-check' },
  'import.failed': { category: 'system', severity: 'danger', icon: 'file-x' },
  'user.created': { category: 'system', severity: 'info', icon: 'user-plus' },
  /**
   * «الصورة الشخصية» (people.ts): a staff user's photo became visible in the student / guardian portal — the consent given
   * (by the user, or an admin «بموافقة المدرس»), or a new photo of a user who consented — to the `users:manage` holders
   * (never the actor). Params: userId, userName. Link: /settings/center/users (the users list: «الملف الشخصي» removes it).
   */
  'user.portal_photo': { category: 'system', severity: 'info', icon: 'circle-user-round' },
  /**
   * «طلبات الالتحاق» (center websites, Phase 3; A5): a new inquiry / registration request from the public site, to
   * users with site-inquiry:read. Params: inquiryId, name (the student's name as sent), kind ('inquiry' | 'registration').
   * Link: /m/site-inquiry/<inquiryId>.
   */
  'inquiry.new': { category: 'system', severity: 'info', icon: 'inbox' },
  /**
   * «الكتب والمذكرات» (inventory.ts StockLowParams): an item's available stock fell to its reorder level — once, until a
   * receipt or a count lifts it above again; to stock:manage holders (never a teacher-limited user). Params: itemId,
   * itemName, available, reorderLevel. Link: /m/inv-item/<itemId>.
   */
  'stock.low': { category: 'system', severity: 'warning', icon: 'package-minus' },
  /* «التعلّم» protected video (Phase 9b, V1). Params: mediaId + title (video_*), count (security_digest), pct (bandwidth).
     Links: /learning/media, /learning/security, /learning. Audiences built by V1: video_* → the uploader + learning:manage;
     the digest and bandwidth → learning:manage (never teacher-limited users). */
  'learning.video_ready': { category: 'system', severity: 'success', icon: 'circle-play' },
  'learning.video_failed': { category: 'system', severity: 'danger', icon: 'video-off' },
  'learning.security_digest': { category: 'system', severity: 'warning', icon: 'shield-alert' },
  'learning.bandwidth': { category: 'system', severity: 'warning', icon: 'gauge' },
  /* LMS integration (lms.ts LmsNotifParams has the params; audience perms ['lms:sync'], never teacher-limited users) */
  /** a subscription row ended `failed`, or the center's LMS calls are paused (401 / 403) */
  'lms.sync_failed': { category: 'system', severity: 'danger', icon: 'cloud-off' },
  /** daily: grades with active monthly plans and no course mapped for the month (current; next from the 20th) */
  'lms.mapping_missing': { category: 'system', severity: 'warning', icon: 'link-2-off' },
  /** no LMS account found for a student whose month is paid */
  'lms.no_account': { category: 'system', severity: 'warning', icon: 'user-x' },
  /** after a void: the LMS subscription was removed (not billed) or suspended (billed) */
  'lms.access_revoked': { category: 'system', severity: 'info', icon: 'shield-off' },
  /*
   * «واتساب للأعمال» (Phase 5, M1 sends them; whatsapp.ts WaNotifParams has the params): to the center owner and the
   * `whatsapp:manage` holders (never a teacher-limited user), ONE per event (not per message). Link: /settings/center/whatsapp-business.
   *   paused             reason (WaPauseReason)                      — every kind falls back to wa.me / the central OTP
   *   template_rejected  kind, name, reason | null, category | null  — rejected, or reclassified (category = the new one)
   *   cap_reached        cap                                          — the day's daily_cap: the rest of the day uses wa.me
   *   quality_low        quality ('YELLOW' | 'RED'), tier | null     — Meta's quality rating of the number dropped
   */
  'whatsapp.paused': { category: 'system', severity: 'danger', icon: 'message-circle-off' },
  'whatsapp.template_rejected': { category: 'system', severity: 'warning', icon: 'file-x' },
  'whatsapp.cap_reached': { category: 'system', severity: 'warning', icon: 'gauge' },
  'whatsapp.quality_low': { category: 'system', severity: 'warning', icon: 'signal-low' },
  /* account: about the recipient's own account, cannot be muted */
  'account.roles_changed': { category: 'account', severity: 'info', icon: 'shield-check' },
  'account.password_reset': { category: 'account', severity: 'warning', icon: 'key-round' },
  /*
   * «اشتراك المركز» (commerce.ts, docs/SAAS-DESIGN.md §4.5): to the center owner (users.is_owner) only; category account
   * (cannot be muted). Dates are 'YYYY-MM-DD' (Cairo), amounts EGP numbers. Params:
   *   trial_ending      days, endsAt                       trial_ended / past_due   graceEndsAt
   *   read_only         endsAt                              locked                   —
   *   reactivated       periodEnd                           paid                     invoiceNo, amount, periodEnd
   *   invoice_issued / payment_due   invoiceNo, amount, dueDate    reference_issued  reference, amount, expiresAt
   *   cancelled         endsAt (read-only for the export until then; Phase 2)
   *   renewal_due       orderNo, amount, dueDate (cart payments: replaces invoice_issued in cart mode — no invoice
   *                     exists before payment; its link is the open order's checkout)
   * Link: /subscription (the top-level route; /admin/subscription under the /admin base).
   * Phase 2 (B3 sends them, docs/SAAS-DESIGN.md §4.5): trial 7 / 3 / 1 days before the end → trial_ending, at the end →
   * trial_ended; a renewal issued → invoice_issued, 3 days before due and on the due date → payment_due, 3 days into
   * the grace → past_due; read_only / locked / reactivated / cancelled on those moves; a Pay-at-Fawry reference →
   * reference_issued; a payment applied → paid. The first DELIVERED reminder sets `offered_at` / `pay_offered_at`.
   */
  'subscription.trial_ending': { category: 'account', severity: 'warning', icon: 'hourglass' },
  'subscription.trial_ended': { category: 'account', severity: 'warning', icon: 'calendar-x-2' },
  'subscription.past_due': { category: 'account', severity: 'warning', icon: 'clock-alert' },
  'subscription.read_only': { category: 'account', severity: 'danger', icon: 'eye' },
  'subscription.locked': { category: 'account', severity: 'danger', icon: 'lock' },
  'subscription.reactivated': { category: 'account', severity: 'success', icon: 'circle-check' },
  'subscription.invoice_issued': { category: 'account', severity: 'info', icon: 'receipt-text' },
  'subscription.payment_due': { category: 'account', severity: 'warning', icon: 'calendar-clock' },
  'subscription.reference_issued': { category: 'account', severity: 'info', icon: 'ticket' },
  'subscription.paid': { category: 'account', severity: 'success', icon: 'badge-check' },
  /** the owner's cancellation took effect at the period end: read-only for the export, then ended */
  'subscription.cancelled': { category: 'account', severity: 'warning', icon: 'calendar-x' },
  /** cart payments (C0): a renewal order is open to pay (cart mode's invoice_issued) */
  'subscription.renewal_due': { category: 'account', severity: 'info', icon: 'shopping-cart' },
  /*
   * Phase 10 «باقتان ومساحة إضافية» (B1 sends them; C1's texts; mediafish templates `subscription_<kind>`). Params:
   *   plan_upgraded          plan (the plan's name, bilingual)            — a paid mid-period change moved the plan
   *   addons_added           quantity (the packs in force after)          — a paid change / period added packs
   *   learning_grace_ending  date (the grace's last day), when («عند التجديد» / «عند الاشتراك», bilingual) — 14 and 3 days
   *                          before it, the renewal plan without «التعلّم»
   *   downgrade_scheduled    date (the first day without «التعلّم»)       — the renewal plan has no «التعلّم» while the plan in force has
   */
  'subscription.plan_upgraded': { category: 'account', severity: 'success', icon: 'sparkles' },
  'subscription.addons_added': { category: 'account', severity: 'success', icon: 'hard-drive' },
  'subscription.learning_grace_ending': { category: 'account', severity: 'warning', icon: 'graduation-cap' },
  'subscription.downgrade_scheduled': { category: 'account', severity: 'info', icon: 'calendar-arrow-down' },
  /* owner / admin announcement: `title` + `body` are the text, cannot be muted */
  announcement: { category: 'announcement', severity: 'info', icon: 'megaphone' },
} as const satisfies Record<string, NotifKindDef>;

export type NotifKind = keyof typeof NOTIF_KINDS;

export const isNotifKind = (k: string): k is NotifKind => Object.prototype.hasOwnProperty.call(NOTIF_KINDS, k);

/** The kind's definition; an unknown kind (an older web build, a newer API) renders as a plain system notice. */
export function notifKindDef(kind: string): NotifKindDef {
  return isNotifKind(kind) ? NOTIF_KINDS[kind] : { category: 'system', severity: 'info', icon: 'bell' };
}

/* ------------------------------------------------------------------ items & pages (REST) */

/** A param value: plain text, a number (formatted by the renderer) or a bilingual label. */
export type NotifParam = string | number | L | null;
export type NotifParams = Record<string, NotifParam>;

/** One notification as the current user sees it (the notification joined to the user's receipt). */
export interface NotificationItem {
  /** notifications.id (bigint, fits a JS number); also the SSE event id and the paging cursor */
  id: number;
  /** may be a kind this build does not know: render it through notifKindDef() */
  kind: NotifKind;
  category: NotifCategory;
  severity: NotifSeverity;
  params: NotifParams;
  /** announcements only (other kinds render from kind + params) */
  title?: string | null;
  body?: string | null;
  /** in-app route opened on click (e.g. '/m/payment/12'), or null */
  link: string | null;
  /** ISO timestamp */
  createdAt: string;
  /** ISO timestamp; null = unread */
  readAt: string | null;
}

/**
 * GET API.notifications.list `?before=<id>&limit=<1..pageSizeMax, default pageSize>&unread=1&category=<NotifCategory>`.
 * Newest first; `nextBefore` = pass as `before` for the next page (null = no more). `unread` = the user's unread
 * total (all categories, whatever the filter).
 */
export interface NotificationPage {
  items: NotificationItem[];
  nextBefore: number | null;
  unread: number;
}

/**
 * GET API.notifications.poll `?after=<id>`: the fallback while the stream is down (every 60 s). Items newer than
 * `after`, oldest first (at most pageSizeMax; `lastId` = the newest id the user has, use it as the next `after`).
 */
export interface NotificationPoll {
  items: NotificationItem[];
  unread: number;
  lastId: number;
}

/** POST API.notifications.read(id) / readAll (body `{ category? }`) answer with the new unread total. */
export interface NotificationReadResponse {
  unread: number;
}

/* ------------------------------------------------------------------ live stream (SSE) */

/**
 * GET API.notifications.stream (fetch + `Authorization: Bearer`, not EventSource). Server-sent events:
 * `event: <name>` + `data: <JSON payload>`; `notification` events also carry `id: <item.id>`, so a reconnect sends
 * `Last-Event-ID` and the server replays what was missed (`replay: true`). A `: ping` comment every heartbeatMs.
 */
export interface NotifStreamPayloads {
  /** first event of every connection: the unread total and the newest notification id the user has (0 = none) */
  hello: { unread: number; lastId: number };
  /** a new notification (`replay` = sent again after a reconnect, no toast / popup for it) */
  notification: { item: NotificationItem; replay?: boolean };
  /** marked read in another tab / device: these ids, everything (`all`), or everything of a `category` */
  read: { ids?: number[]; all?: boolean; category?: NotifCategory };
  /** a hint: menu badge counts may have changed, refetch API.notifications.badges */
  badges: Record<string, never>;
  /** the access token used by this stream expires soon: refresh it and reconnect */
  reauth: Record<string, never>;
  /** the server closes the stream; reconnect after `retryMs` (not at all for signed_out / suspended) */
  bye: { reason: NotifByeReason; retryMs: number };
  /**
   * «المحادثات» (Phase 5, C1 emits it; chat.ts): something changed in conversation `c` (kind `k`) — a thin hint, the
   * client fetches the delta. Only to streams whose user may read the inbox (StreamSee.chat = canReadChat); never stored
   * as a notification (no row per message).
   */
  chat: ChatStreamEvent;
  /** «واتساب للأعمال» (Phase 5, M1 / M2 emit it; whatsapp.ts): a sent message's status moved (the send buttons' chips) */
  wa_status: WaStatusEvent;
}

/**
 * Why the server closed a stream: `shutdown` (deploy / restart), `limit` (too many streams for the user, the center
 * or the process; past the per-user cap the user's oldest stream is closed), `slow` (the client fell behind, its
 * buffer passed 64 KB), `signed_out` (sessions revoked / user deactivated), `suspended` (the center was suspended).
 */
export type NotifByeReason = 'shutdown' | 'limit' | 'slow' | 'signed_out' | 'suspended';

export type NotifStreamEventName = keyof NotifStreamPayloads;
export const NOTIF_STREAM_EVENTS = ['hello', 'notification', 'read', 'badges', 'reauth', 'bye', 'chat', 'wa_status'] as const satisfies readonly NotifStreamEventName[];

/** A parsed stream event (the web's SSE parser output). */
export type NotifStreamEvent = { [K in NotifStreamEventName]: { event: K; data: NotifStreamPayloads[K]; id?: string } }[NotifStreamEventName];

/* ------------------------------------------------------------------ menu badges */

/**
 * GET API.notifications.badges: counts shown on side-menu items, permission-scoped (a key is absent when the user may
 * not see it). `unread` = notifications, `overdueStudents` = «المستحقات», `attendancePending` = «تسجيل الحضور»,
 * `inquiriesNew` = «طلبات الالتحاق», `chatUnread` = «المحادثات».
 */
export interface NavBadges {
  unread?: number;
  overdueStudents?: number;
  attendancePending?: number;
  /** «طلبات الالتحاق» with status `new` (site-inquiry:read; Phase 3, A5) */
  inquiriesNew?: number;
  /**
   * «المحادثات» (Phase 5, C1's count through whatsapp/contracts.ts `chatUnreadBadge`): conversations with unread inbound
   * messages that are OPEN (closing one takes it off the count; an inbound message reopens it), for canReadChat users
   * while the center's chat is on; absent otherwise.
   */
  chatUnread?: number;
}
export type NavBadgeKey = keyof NavBadges;

/* ------------------------------------------------------------------ per-user preferences (UserSettings) */

/** UserSettings.notificationPrefs: muted categories get no receipts at all; `desktop` = browser popups when hidden. */
export interface NotificationPrefs {
  muted: MutableCategory[];
  desktop: boolean;
}
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { muted: [], desktop: false };

/** A side-menu favorite: an in-app page, or a list with its filters kept in the URL (`?q=`). */
export interface NavPin {
  /** stable id chosen by the web (e.g. the normalized url) */
  id: string;
  /** in-app path, e.g. '/m/student?q=…' */
  url: string;
  label: string;
  /** Lucide icon name without `@tui.` */
  icon: string;
  kind: 'page' | 'filter';
}

/** UserSettings.nav: accordion groups the user opened / closed (by menu section key) and the favorites, in order. */
export interface NavPrefs {
  open: Record<string, boolean>;
  pins: NavPin[];
}
export const DEFAULT_NAV_PREFS: NavPrefs = { open: {}, pins: [] };

/**
 * PATCH API.settings.me `{ nav }`: `open` merges key by key (null forgets a key), `pins` replaces the whole list when
 * sent. `{ notificationPrefs }` merges field by field.
 */
export interface NavPrefsPatch {
  open?: Record<string, boolean | null>;
  pins?: NavPin[];
}

/* ------------------------------------------------------------------ announcements */

export type AnnouncementAudience = { all: true } | { roles: string[] };

/** POST API.announcements.create (permission `announcement:send`). */
export interface AnnouncementRequest {
  title: string;
  body: string;
  audience: AnnouncementAudience;
}

/** GET API.announcements.list: the center's announcements, newest first. */
export interface AnnouncementRow {
  id: number;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  /** ISO timestamp */
  createdAt: string;
  actorName: string | null;
  /** the sender's photo (people.ts avatarSrc), null = initials */
  actorAvatar: string | null;
  /** users who received it */
  recipients: number;
  /** of those, how many have read it */
  read: number;
}

/* ------------------------------------------------------------------ limits */

export const NOTIF_LIMITS = {
  /** open streams per user (the oldest is closed with `bye limit`), per center, per API process */
  streamsPerUser: 4,
  streamsPerTenant: 200,
  streamsPerProcess: 1000,
  /** `: ping` comment interval on an idle stream */
  heartbeatMs: 25_000,
  /** notifications older than this are deleted by the daily pass */
  retentionDays: 90,
  /** list / poll page size: default and the most a client may ask for */
  pageSize: 20,
  pageSizeMax: 50,
  announcementTitleMax: 120,
  announcementBodyMax: 1000,
  /** side menu (UserSettings.nav) */
  pinsMax: 12,
  pinLabelMax: 60,
  pinUrlMax: 500,
  navOpenKeysMax: 16,
} as const;
