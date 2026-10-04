import { TID } from '@ecms/shared';

/**
 * Desktop app downloads are paused (web-only release): no /download links anywhere while this is false.
 * The /download page and the Caddy /downloads route stay in place; flip to true once installers are published.
 */
export const DESKTOP_DOWNLOADS_ENABLED = false;

/**
 * OWNER: F1. Sidebar navigation. Labels are core i18n keys (`nav.*`); visibility is permission-aware
 * (`perms`: the item shows when the user has ANY of them; no perms = always visible).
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
}

export interface MenuSection {
  key: string;
  /** i18n key of the section title; null = untitled top section */
  label: string | null;
  items: readonly MenuItem[];
}

const read = (model: string) => [`${model}:read`];

export const TENANT_MENU: readonly MenuSection[] = [
  {
    key: 'main', label: null,
    items: [{ key: 'home', label: 'nav.home', icon: 'layout-dashboard', link: '/', exact: true }],
  },
  {
    key: 'students', label: 'nav.sections.students',
    items: [
      { key: 'student', label: 'nav.students', icon: 'graduation-cap', link: '/m/student', perms: read('student') },
      { key: 'enrollment', label: 'nav.enrollments', icon: 'user-check', link: '/m/enrollment', perms: read('enrollment') },
    ],
  },
  {
    key: 'groups', label: 'nav.sections.groups',
    items: [
      { key: 'group', label: 'nav.groups', icon: 'users', link: '/m/group', perms: read('group') },
      { key: 'session', label: 'nav.sessions', icon: 'calendar', link: '/m/session', perms: read('session') },
      { key: 'attendance', label: 'nav.takeAttendance', icon: 'clipboard-check', link: '/attendance', perms: ['attendance:mark'] },
      { key: 'attendance-log', label: 'nav.attendanceLog', icon: 'list-checks', link: '/m/attendance', perms: read('attendance') },
      { key: 'reminders', label: 'nav.reminders', icon: 'message-circle', link: '/reminders', perms: ['reminder:send'] },
    ],
  },
  {
    key: 'finance', label: 'nav.sections.finance',
    items: [
      { key: 'payment', label: 'nav.payments', icon: 'banknote', link: '/m/payment', perms: read('payment') },
      { key: 'installment', label: 'nav.installments', icon: 'receipt-text', link: '/m/installment', perms: read('installment') },
      { key: 'payment-plan', label: 'nav.paymentPlans', icon: 'hand-coins', link: '/m/payment-plan', perms: read('payment-plan') },
    ],
  },
  {
    key: 'master', label: 'nav.sections.master',
    items: [
      { key: 'teacher', label: 'nav.teachers', icon: 'book-user', link: '/m/teacher', perms: read('teacher') },
      { key: 'subject', label: 'nav.subjects', icon: 'book-open', link: '/m/subject', perms: read('subject') },
      { key: 'grade', label: 'nav.grades', icon: 'layers', link: '/m/grade', perms: read('grade') },
      { key: 'room', label: 'nav.rooms', icon: 'door-open', link: '/m/room', perms: read('room') },
    ],
  },
  {
    key: 'admin', label: 'nav.sections.admin',
    items: [
      { key: 'settings', label: 'nav.centerSettings', icon: 'settings', link: '/settings/center', perms: ['settings:center', 'users:manage'] },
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
    key: 'platform', label: 'nav.sections.platform',
    items: [
      { key: 'platform-admin', label: 'nav.platformAdmins', icon: 'shield-user', link: '/m/platform-admin' },
      { key: 'me', label: 'nav.mySettings', icon: 'user-cog', link: '/settings/me' },
      ...(DESKTOP_DOWNLOADS_ENABLED ? [{ key: 'download', label: 'nav.desktopApp', icon: 'monitor-down', link: '/download', webOnly: true }] : []),
    ],
  },
];

/** Drop items the user may not see (and browser-only items inside the desktop app), then empty sections. */
export function visibleMenu(sections: readonly MenuSection[], can: (perm: string) => boolean, opts: { desktopApp?: boolean } = {}): MenuSection[] {
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.perms?.length || i.perms.some(can)) && !(opts.desktopApp && i.webOnly)) }))
    .filter((s) => s.items.length > 0);
}

/** Menu item whose link best matches a URL path (longest prefix), for titles. */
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
