import { KIOSK_PERM, POS_PERMS, TID, canManageLms, canSyncLms, isTeacherLimited, userCan, type NavBadgeKey, type PermUser } from '@ecms/shared';

/**
 * Desktop app downloads are paused (web-only release): no /download links anywhere while this is false.
 * The /download page and the Caddy /downloads route stay in place; flip to true once installers are published.
 */
export const DESKTOP_DOWNLOADS_ENABLED = false;

/**
 * OWNER: F1. Sidebar navigation (TuiNavigation aside, `sidebar.ts`). Labels are core i18n keys (`nav.*`); visibility is
 * permission-aware at two levels (`perms` on a section and on an item: shown when the user has ANY of them; no perms =
 * always visible). An untitled section's items sit at the top level; every titled section is an accordion group.
 */
export interface MenuItem {
  /** stable key → data-testid `nav-<key>` */
  key: string;
  label: string;
  icon: string;
  link: string;
  perms?: readonly string[];
  /** exact route match for the active state (home) */
  exact?: boolean;
  /** data-testid override (default `nav-<key>`) */
  testId?: string;
  /** browser only: hidden inside the desktop app (e.g. the «تطبيق الكمبيوتر» download page) */
  webOnly?: boolean;
  /** count badge from NAV_BADGES (shown while the menu is expanded; a dot on the group in the rail) */
  badge?: NavBadgeKey;
}

export interface MenuSection {
  /** stable key → accordion state (UserSettings.nav.open) and data-testid `nav-group-<key>` */
  key: string;
  /** i18n key of the section title; null = untitled section (its items are top-level menu items) */
  label: string | null;
  /** Lucide icon of the accordion group (titled sections) */
  icon?: string;
  /** the whole section needs ANY of these (on top of each item's own perms) */
  perms?: readonly string[];
  items: readonly MenuItem[];
}

const read = (model: string) => [`${model}:read`];

export const TENANT_MENU: readonly MenuSection[] = [
  {
    key: 'main', label: null,
    items: [
      { key: 'home', label: 'nav.home', icon: 'layout-dashboard', link: '/', exact: true },
      { key: 'notifications', label: 'nav.notifications', icon: 'bell', link: '/notifications', badge: 'unread' },
      // «شاشة الاستقبال»: the full-screen reception screen (/pos, outside the shell); any of its tabs' permissions
      { key: 'pos', label: 'nav.pos', icon: 'scan-line', link: '/pos', perms: POS_PERMS },
      // «الحضور الذاتي»: the self check-in screen (/kiosk, outside the shell) — the owner and roles granted kiosk:checkin
      // open it on the door device; a kiosk-only account never sees the menu (kioskLockGuard keeps it on /kiosk)
      { key: 'kiosk', label: 'nav.kiosk', icon: 'scan-face', link: '/kiosk', perms: [KIOSK_PERM] },
    ],
  },
  {
    key: 'students', label: 'nav.sections.students', icon: 'graduation-cap',
    items: [
      { key: 'student', label: 'nav.students', icon: 'graduation-cap', link: '/m/student', perms: read('student') },
      { key: 'enrollment', label: 'nav.enrollments', icon: 'user-check', link: '/m/enrollment', perms: read('enrollment') },
    ],
  },
  {
    key: 'groups', label: 'nav.sections.groups', icon: 'calendar-check',
    items: [
      { key: 'group', label: 'nav.groups', icon: 'users', link: '/m/group', perms: read('group') },
      { key: 'session', label: 'nav.sessions', icon: 'calendar', link: '/m/session', perms: read('session') },
      { key: 'attendance', label: 'nav.takeAttendance', icon: 'clipboard-check', link: '/attendance', perms: ['attendance:mark'], badge: 'attendancePending' },
      { key: 'attendance-log', label: 'nav.attendanceLog', icon: 'list-checks', link: '/m/attendance', perms: read('attendance') },
      { key: 'exam', label: 'nav.exams', icon: 'file-pen-line', link: '/m/exam', perms: read('exam') },
      { key: 'reminders', label: 'nav.reminders', icon: 'message-circle', link: '/reminders', perms: ['reminder:send'] },
    ],
  },
  {
    key: 'finance', label: 'nav.sections.finance', icon: 'wallet',
    items: [
      { key: 'payment', label: 'nav.payments', icon: 'banknote', link: '/m/payment', perms: read('payment') },
      { key: 'installment', label: 'nav.installments', icon: 'receipt-text', link: '/m/installment', perms: read('installment'), badge: 'overdueStudents' },
      { key: 'refund', label: 'nav.refunds', icon: 'banknote-arrow-down', link: '/m/refund', perms: read('refund') },
      { key: 'payment-plan', label: 'nav.paymentPlans', icon: 'hand-coins', link: '/m/payment-plan', perms: read('payment-plan') },
    ],
  },
  {
    key: 'master', label: 'nav.sections.master', icon: 'database',
    items: [
      { key: 'teacher', label: 'nav.teachers', icon: 'book-user', link: '/m/teacher', perms: read('teacher') },
      { key: 'subject', label: 'nav.subjects', icon: 'book-open', link: '/m/subject', perms: read('subject') },
      { key: 'grade', label: 'nav.grades', icon: 'layers', link: '/m/grade', perms: read('grade') },
      { key: 'room', label: 'nav.rooms', icon: 'door-open', link: '/m/room', perms: read('room') },
    ],
  },
  {
    // LMS integration (docs/LMS.md); lms:* is never granted to a teacher-limited user (navCan)
    key: 'lms', label: 'nav.sections.lms', icon: 'monitor-play',
    items: [
      { key: 'lms-subscriptions', label: 'nav.lmsSubscriptions', icon: 'monitor-check', link: '/lms/subscriptions', perms: ['lms:sync'] },
      { key: 'lms-courses', label: 'nav.lmsCourses', icon: 'link-2', link: '/lms/courses', perms: ['lms:manage'] },
      { key: 'lms-settings', label: 'nav.lmsSettings', icon: 'settings-2', link: '/settings/center/lms', perms: ['lms:manage'] },
    ],
  },
  {
    key: 'admin', label: 'nav.sections.admin', icon: 'shield-check',
    items: [
      { key: 'settings', label: 'nav.centerSettings', icon: 'settings', link: '/settings/center', perms: ['settings:center', 'users:manage'] },
      { key: 'announcements', label: 'nav.announcements', icon: 'megaphone', link: '/settings/center/announcements', perms: ['announcement:send'] },
    ],
  },
];

export const PLATFORM_MENU: readonly MenuSection[] = [
  {
    key: 'centers', label: null,
    items: [
      { key: 'tenant', label: 'nav.centers', icon: 'building-2', link: '/m/tenant' },
      { key: 'new-center', label: 'nav.newCenter', icon: 'house-plus', link: '/centers/new', testId: TID.platform.newCenter },
    ],
  },
  {
    key: 'platform', label: 'nav.sections.platform', icon: 'server-cog',
    items: [
      { key: 'platform-admin', label: 'nav.platformAdmins', icon: 'shield-user', link: '/m/platform-admin' },
      { key: 'me', label: 'nav.mySettings', icon: 'user-cog', link: '/settings/me' },
      ...(DESKTOP_DOWNLOADS_ENABLED ? [{ key: 'download', label: 'nav.desktopApp', icon: 'monitor-down', link: '/download', webOnly: true }] : []),
    ],
  },
];

const allowed = (perms: readonly string[] | undefined, can: (perm: string) => boolean) => !perms?.length || perms.some(can);

/**
 * The models about money (ModelDef.money in the registry: charges, payments, refunds, students' plans): the API answers
 * 403 to a teacher-limited user on all of them, whatever their roles grant. Kept here as names so the eager menu does
 * not pull the registry in (menu.spec checks the list against it).
 */
export const MONEY_MODELS: ReadonlySet<string> = new Set(['installment', 'payment', 'refund', 'student-plan']);

/**
 * The menu's permission check for a signed-in user: `lms:manage` / `lms:sync` go through canManageLms / canSyncLms and
 * the money models' permissions are never a teacher-limited user's (whatever the roles grant: teachers never see money),
 * everything else through `userCan`.
 */
export function navCan(user: PermUser | null | undefined): (perm: string) => boolean {
  const teacher = !!user && isTeacherLimited(user);
  return (perm) => {
    if (perm === 'lms:manage') return canManageLms(user);
    if (perm === 'lms:sync') return canSyncLms(user);
    if (teacher && MONEY_MODELS.has(perm.split(':')[0]!)) return false;
    return userCan(user, perm);
  };
}

/**
 * Two-level filter: drop sections the user may not see, then items (permissions; browser-only items inside the
 * desktop app), then the sections left empty.
 */
export function visibleMenu(sections: readonly MenuSection[], can: (perm: string) => boolean, opts: { desktopApp?: boolean } = {}): MenuSection[] {
  return sections
    .filter((s) => allowed(s.perms, can))
    .map((s) => ({ ...s, items: s.items.filter((i) => allowed(i.perms, can) && !(opts.desktopApp && i.webOnly)) }))
    .filter((s) => s.items.length > 0);
}

/** The path part of an in-app URL ('/m/student?q=…#x' → '/m/student'). */
export function urlPath(url: string): string {
  return url.split(/[?#]/)[0] || '/';
}

/** Menu item whose link best matches a URL path (longest prefix), for titles and the active menu row. */
export function matchMenuItem(sections: readonly MenuSection[], path: string): MenuItem | null {
  let best: MenuItem | null = null;
  for (const s of sections) {
    for (const i of s.items) {
      const hit = i.exact || i.link === '/' ? path === i.link : path === i.link || path.startsWith(i.link + '/');
      if (hit && (!best || i.link.length > best.link.length)) best = i;
    }
  }
  return best;
}

/** Key of the accordion group (titled section) holding the page of `url`; null for top-level items and other pages. */
export function groupForUrl(sections: readonly MenuSection[], url: string): string | null {
  const item = matchMenuItem(sections, urlPath(url));
  if (!item) return null;
  const section = sections.find((s) => s.items.includes(item));
  return section?.label ? section.key : null;
}
