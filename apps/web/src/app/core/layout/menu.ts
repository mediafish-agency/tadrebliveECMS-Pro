import {
  KIOSK_PERM, POS_PERMS, TID, canGradeQuiz, canManageLearning, canManageLms, canManagePcs, canManageWhatsApp, canReadChat, canReplyChat, canSyncLms, canTeach, hasPerm,
  isPlatformRole, isTeacherLimited, platformPermsFor, userCan, type NavBadgeKey, type PermUser, type PlatformBadges,
} from '@ecms/shared';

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
  /** a link to the desktop app's download page: only while the console switched the links on (visibleMenu `desktopLinks`) */
  desktopLink?: boolean;
  /**
   * count badge (shown while the menu is expanded; a dot on the group in the rail): a center's NAV_BADGES key, or on
   * the platform console a PlatformBadges key (GET API.platform.badges, features/admin/platform-badges.ts)
   */
  badge?: NavBadgeKey | PlatformBadgeKey;
  /**
   * Shown only while this feature of the center is on (visibleMenu's `features`; Phase 5): `chat` = the WhatsApp inbox
   * (AppContext.whatsapp().chat); `learning` (Phase 9) = «التعلّم» is available (AppContext.learning() not null).
   * Hidden when the check is absent.
   */
  feature?: MenuFeature;
}

/** Center features a menu item can depend on (Phase 5, Phase 9). */
export type MenuFeature = 'chat' | 'learning';

/** The platform console's menu counters (new leads, signups awaiting approval, open alerts). */
export type PlatformBadgeKey = keyof PlatformBadges;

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
      // «محادثات واتساب» (Phase 5, W2's inbox): chat:read (never a teacher: navCan), only while the center's inbox is on
      { key: 'chat', label: 'nav.chat', icon: 'message-circle', link: '/chat', perms: ['chat:read'], badge: 'chatUnread', feature: 'chat' },
      // «التعلّم» (Phase 9, W2's screens under /learning): any learning permission (navCan: canTeach / canManageLearning /
      // canGradeQuiz), only while the platform made learning available to the center
      { key: 'learning', label: 'nav.learning', icon: 'book-open-check', link: '/learning', perms: ['learning:teach', 'learning:manage', 'quiz:grade'], feature: 'learning' },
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
      // «طلبات الالتحاق» (Phase 3, W5): the website's inquiries, the engine list of `site-inquiry`; never a teacher's (navCan)
      { key: 'site-inquiry', label: 'nav.inquiries', icon: 'inbox', link: '/m/site-inquiry', perms: read('site-inquiry'), badge: 'inquiriesNew' },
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
      // «الحسابات» (accounting.ts, features/accounting): never a teacher-limited user (navCan)
      { key: 'expense', label: 'nav.expenses', icon: 'receipt', link: '/m/expense', perms: read('expense') },
      { key: 'income', label: 'nav.otherIncome', icon: 'piggy-bank', link: '/m/income', perms: read('income') },
      { key: 'acc-treasuries', label: 'nav.treasuries', icon: 'vault', link: '/accounting/treasuries', perms: ['acc:read', 'cash:transfer'] },
      { key: 'acc-journal', label: 'nav.journal', icon: 'book-open-text', link: '/accounting/journal', perms: ['acc:read'] },
      { key: 'acc-chart', label: 'nav.chartOfAccounts', icon: 'network', link: '/accounting/chart', perms: ['acc:read', 'acc:journal'] },
      { key: 'acc-reports', label: 'nav.financialReports', icon: 'chart-column', link: '/accounting/reports', perms: ['acc:read'] },
      // ACC-2: vendors and their bills, vendor payments, aging, the balance sheet, the period lock, the opening balances
      { key: 'acc-vendors', label: 'nav.vendors', icon: 'truck', link: '/accounting/vendors', perms: ['acc:read', ...read('vendor-bill'), ...read('vendor-payment')] },
      { key: 'vendor-payment', label: 'nav.vendorPayments', icon: 'banknote-arrow-up', link: '/m/vendor-payment', perms: read('vendor-payment') },
      { key: 'acc-aging', label: 'nav.aging', icon: 'hourglass', link: '/accounting/aging', perms: ['acc:read'] },
      { key: 'acc-balance-sheet', label: 'nav.balanceSheet', icon: 'scale', link: '/accounting/balance-sheet', perms: ['acc:read'] },
      { key: 'acc-period-lock', label: 'nav.periodLock', icon: 'lock', link: '/accounting/period-lock', perms: ['acc:close'] },
      { key: 'acc-opening', label: 'nav.openingBalances', icon: 'list-plus', link: '/accounting/opening', perms: ['acc:journal'] },
      { key: 'acc-settings', label: 'nav.accSettings', icon: 'settings-2', link: '/accounting/settings', perms: ['acc:journal'] },
    ],
  },
  {
    // «الكتب والمذكرات» (inventory.ts; features/inventory): never a teacher's (navCan)
    key: 'books', label: 'nav.sections.books', icon: 'book-marked',
    items: [
      { key: 'inv-item', label: 'nav.invItems', icon: 'book-marked', link: '/m/inv-item', perms: read('inv-item') },
      { key: 'inv-receive', label: 'nav.invReceive', icon: 'package-plus', link: '/books/receive', perms: ['stock:manage'] },
      { key: 'inv-counts', label: 'nav.invCounts', icon: 'clipboard-list', link: '/books/counts', perms: ['stock:manage', 'inv-count:read'] },
      { key: 'inv-order', label: 'nav.invOrders', icon: 'shopping-bag', link: '/m/inv-order', perms: read('inv-order') },
      { key: 'inv-move', label: 'nav.invMoves', icon: 'arrow-left-right', link: '/m/inv-move', perms: read('inv-move') },
      { key: 'inv-supplier', label: 'nav.invSuppliers', icon: 'truck', link: '/m/inv-supplier', perms: read('inv-supplier') },
      { key: 'inv-reports', label: 'nav.invReports', icon: 'chart-column', link: '/books/reports', perms: read('inv-item') },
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
      // «الموقع الإلكتروني» (Phase 3, W5): the website builder (features/website); site:* never a teacher's (navCan)
      { key: 'website', label: 'nav.website', icon: 'globe', link: '/settings/website', perms: ['site:edit', 'site:publish'] },
    ],
  },
];

/**
 * The platform console «لوحة تحكم المنصة» under `/admin` (docs/SAAS-DESIGN.md §5.6; W1). Router-level links like every
 * menu: the `/admin` base prefixes them. Visibility follows the staff role's permissions (platform-perms.ts: owner,
 * sales, support, accounting, content) through platformNavCan(). «المحتوى» links to the CMS editor's routes (W2,
 * features/admin/content).
 */
export const PLATFORM_MENU: readonly MenuSection[] = [
  {
    key: 'main', label: null,
    items: [
      { key: 'dashboard', label: 'nav.platformDashboard', icon: 'layout-dashboard', link: '/dashboard', perms: ['dashboard:read'] },
    ],
  },
  {
    key: 'centers', label: 'nav.sections.centers', icon: 'building-2',
    items: [
      { key: 'tenant', label: 'nav.centers', icon: 'building-2', link: '/m/tenant', perms: read('tenant') },
      { key: 'new-center', label: 'nav.newCenter', icon: 'house-plus', link: '/centers/new', perms: ['tenant:provision'], testId: TID.platform.newCenter },
      { key: 'subscriptions', label: 'nav.subscriptions', icon: 'calendar-sync', link: '/subscriptions', perms: read('saas-subscription') },
      { key: 'plans', label: 'nav.plans', icon: 'badge-percent', link: '/plans', perms: read('saas-plan') },
      // Phase 10 «الإضافات» (the storage pack): the engine list; an add-on opens AddonEditPage (features/views.ts)
      { key: 'addons', label: 'nav.addons', icon: 'database', link: '/m/saas-addon', perms: read('saas-addon') },
      // «التعلّم» protected video (Phase 9b C2): the worker's queue and the usage per center (empty until a center is listed for video)
      { key: 'learning-video', label: 'nav.learningVideo', icon: 'clapperboard', link: '/learning/video', perms: read('tenant') },
      { key: 'learning-usage', label: 'nav.learningUsage', icon: 'chart-no-axes-column', link: '/learning/usage', perms: read('tenant') },
    ],
  },
  {
    // «فواتير الاشتراكات» (Phase 2, W4): invoices, orders (cart payments), payments (engine lists), revenue, AR aging, the reconciliation
    key: 'billing', label: 'nav.sections.billing', icon: 'receipt-text', perms: read('saas-invoice'),
    items: [
      { key: 'billing-invoices', label: 'nav.billingInvoices', icon: 'receipt-text', link: '/billing/invoices', perms: read('saas-invoice') },
      // cart payments: the Odoo orders (the route also needs saas-order:read; an order opens at /m/saas-order/:id)
      { key: 'billing-orders', label: 'nav.billingOrders', icon: 'shopping-cart', link: '/billing/orders', perms: read('saas-order') },
      { key: 'billing-payments', label: 'nav.billingPayments', icon: 'banknote', link: '/billing/payments', perms: read('saas-payment') },
      { key: 'billing-revenue', label: 'nav.billingRevenue', icon: 'chart-column', link: '/billing/revenue', perms: read('saas-invoice') },
      { key: 'billing-aging', label: 'nav.billingAging', icon: 'hourglass', link: '/billing/aging', perms: read('saas-invoice') },
      { key: 'billing-reconciliation', label: 'nav.billingReconciliation', icon: 'scale', link: '/billing/reconciliation', perms: read('saas-invoice') },
    ],
  },
  {
    key: 'sales', label: 'nav.sections.sales', icon: 'contact-round',
    items: [
      { key: 'leads', label: 'nav.leads', icon: 'contact-round', link: '/leads', perms: read('lead'), badge: 'leadsNew' },
      { key: 'leads-board', label: 'nav.leadsBoard', icon: 'square-kanban', link: '/leads/board', perms: read('lead') },
      { key: 'signups', label: 'nav.signups', icon: 'user-round-plus', link: '/signups', perms: read('signup'), badge: 'signupsAwaiting' },
    ],
  },
  {
    // the CMS editor (W2): its own routes under /content
    key: 'content', label: 'nav.sections.content', icon: 'newspaper', perms: ['cms:edit', 'cms-post:read', 'media:manage'],
    items: [
      { key: 'content-pages', label: 'nav.contentPages', icon: 'file-text', link: '/content/pages', perms: ['cms:edit'] },
      { key: 'content-blog', label: 'nav.contentBlog', icon: 'newspaper', link: '/content/blog', perms: read('cms-post') },
      { key: 'content-help', label: 'nav.contentHelp', icon: 'life-buoy', link: '/content/help', perms: read('cms-post') },
      { key: 'content-media', label: 'nav.contentMedia', icon: 'images', link: '/content/media', perms: ['media:manage'] },
      { key: 'content-navigation', label: 'nav.contentNavigation', icon: 'panels-top-left', link: '/content/navigation', perms: ['cms:edit'] },
      { key: 'content-signup-texts', label: 'nav.contentSignupTexts', icon: 'text-cursor-input', link: '/content/signup-texts', perms: ['cms:edit'] },
    ],
  },
  {
    key: 'platform', label: 'nav.sections.platform', icon: 'server-cog',
    items: [
      { key: 'platform-settings', label: 'nav.platformSettings', icon: 'settings', link: '/settings', perms: ['settings:platform', 'integrations:test'] },
      // the team page is the owner's (staff:manage); `platform-admin:read`, which every role may hold for the assignee and
      // actor names, does not open it (members' e-mails and last sign-in)
      { key: 'staff', label: 'nav.platformStaff', icon: 'shield-user', link: '/staff', perms: ['staff:manage'] },
      { key: 'audit', label: 'nav.audit', icon: 'scroll-text', link: '/audit', perms: read('platform-audit') },
      { key: 'health', label: 'nav.health', icon: 'activity', link: '/health', perms: ['ops-alert:read', 'tenant:provision'], badge: 'alertsOpen' },
      { key: 'me', label: 'nav.mySettings', icon: 'user-cog', link: '/settings/me' },
      // the console's switch (`desktop_release.downloads`, AppContext.desktopDownloads); the page itself always answers
      { key: 'download', label: 'nav.desktopApp', icon: 'monitor-down', link: '/download', webOnly: true, desktopLink: true },
    ],
  },
];

const allowed = (perms: readonly string[] | undefined, can: (perm: string) => boolean) => !perms?.length || perms.some(can);

/**
 * The models about money (ModelDef.money in the registry: charges, payments, refunds, students' plans): the API answers
 * 403 to a teacher-limited user on all of them, whatever their roles grant. Kept here as names so the eager menu does
 * not pull the registry in (menu.spec checks the list against it).
 */
export const MONEY_MODELS: ReadonlySet<string> = new Set([
  'acc-account', 'acc-entry', 'acc-line', 'cash-session', 'cash-transfer', 'expense', 'income', 'installment', 'inv-order', 'inv-order-line', 'payment',
  'refund', 'student-plan', 'vendor-bill', 'vendor-payment',
]);

/** «الحسابات»'s special permissions (accounting.ts ACC_PERMS): never a teacher-limited user's. */
const ACC_SPECIALS: ReadonlySet<string> = new Set(['acc:read', 'acc:journal', 'acc:close', 'cash:shift', 'cash:transfer', 'expense:approve']);

/**
 * The menu's permission check for a signed-in user: `lms:manage` / `lms:sync` go through canManageLms / canSyncLms,
 * and the money models', the website's (`site:*`, as canEditSite / canPublishSite) and the website inquiries'
 * permissions are never a teacher-limited user's (whatever the roles grant: teachers never see money, and the
 * inquiries' record rule shows them no row), everything else through `userCan`.
 */
export function navCan(user: PermUser | null | undefined): (perm: string) => boolean {
  const teacher = !!user && isTeacherLimited(user);
  return (perm) => {
    if (perm === 'lms:manage') return canManageLms(user);
    if (perm === 'lms:sync') return canSyncLms(user);
    if (perm === 'pc:manage') return canManagePcs(user);
    // WhatsApp Business and the inbox (Phase 5): never a teacher-limited user
    if (perm === 'chat:read') return canReadChat(user);
    if (perm === 'chat:reply') return canReplyChat(user);
    if (perm === 'whatsapp:manage') return canManageWhatsApp(user);
    // «التعلّم» (Phase 9): manage never a teacher-limited user; teach / grade scoped to the teacher's own by the API
    if (perm === 'learning:manage') return canManageLearning(user);
    if (perm === 'learning:teach') return canTeach(user);
    if (perm === 'quiz:grade') return canGradeQuiz(user);
    // site:edit / site:publish = canEditSite / canPublishSite; the inquiries' record rule shows a teacher no row
    if (teacher && (perm.startsWith('site:') || perm.startsWith('site-inquiry:'))) return false;
    if (teacher && MONEY_MODELS.has(perm.split(':')[0]!)) return false;
    // «الحسابات» (accounting.ts canReadAccounts / canUseShift …): never a teacher-limited user
    if (teacher && ACC_SPECIALS.has(perm)) return false;
    // «الكتب والمذكرات» (inventory.ts): never a teacher-limited user (canSellBooks / canManageStock / canSeeInventory)
    if (teacher && (perm.startsWith('inv-') || perm === 'stock:manage' || perm.startsWith('book:'))) return false;
    return userCan(user, perm);
  };
}

/**
 * The menu's permission check on the platform console: the staff role's permissions (platform-perms.ts). The API
 * sends them already mapped (SessionUser.perms = platformPermsFor(role), `*` for the owner); a session that carries
 * only a platform role (no permission list) gets its role's permissions here, so a role never sees more than
 * platformPermsFor() grants it and never less than the API allows.
 */
export function platformNavCan(user: PermUser | null | undefined): (perm: string) => boolean {
  if (!user) return () => false;
  const perms = [...user.perms];
  const rolePerms = perms.length ? [] : user.roles.filter(isPlatformRole).flatMap((r) => platformPermsFor(r));
  return (perm) => userCan(user, perm) || hasPerm(rolePerms, perm);
}

/**
 * Two-level filter: drop sections the user may not see, then items (permissions; browser-only items inside the
 * desktop app; an item of a center feature while that feature is off), then the sections left empty.
 */
export function visibleMenu(
  sections: readonly MenuSection[], can: (perm: string) => boolean, opts: { desktopApp?: boolean; desktopLinks?: boolean; features?: (f: MenuFeature) => boolean } = {},
): MenuSection[] {
  return sections
    .filter((s) => allowed(s.perms, can))
    .map((s) => ({
      ...s,
      items: s.items.filter((i) => allowed(i.perms, can) && !(opts.desktopApp && i.webOnly) && (!i.desktopLink || opts.desktopLinks === true) && (!i.feature || opts.features?.(i.feature) === true)),
    }))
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
