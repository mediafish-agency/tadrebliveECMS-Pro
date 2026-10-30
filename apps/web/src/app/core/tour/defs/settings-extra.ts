import { APP_WEB_TID, PEOPLE_TID, TID, WA_TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «إعدادات المركز»: users, roles, the LMS, the portal, WhatsApp Business, the mobile app and the reset. Each one
 * extends `settings` (settings.ts: the section list and the save bar come first the first time) and is visible exactly
 * like its tab: SECTIONS in features/settings/center-settings.page.ts and EXTRA_SETTINGS_SECTIONS in
 * features/settings/center/extra-sections.ts (a link to a section the user may not open lands on the first one).
 */

/** «المستخدمون» (users:manage; help 10): «مستخدم جديد», the table (fewer columns on a phone), a row's ⋮ menu. */
export const SETTINGS_USERS_TOUR = defineTour({
  id: 'settings-users',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/users',
  extends: 'settings',
  perms: ['users:manage'],
  help: '/help/admin/users-and-roles',
  ready: PEOPLE_TID.users.table,
  steps: [
    { id: 'add', anchors: [PEOPLE_TID.users.add], placement: 'bottom' },
    // ≥ 600 px: the mobile column and the owner's badge show; below, the name, login and status only (.hide-sm)
    { id: 'table', anchors: [PEOPLE_TID.users.table], phone: 'skip', placement: 'top' },
    { id: 'table-phone', anchors: [PEOPLE_TID.users.table], phone: 'only', placement: 'top' },
    // the first row with a ⋮ (never the owner's or your own): skipped while the owner is the only user
    { id: 'actions', anchors: [PEOPLE_TID.users.rowActions], placement: 'auto' },
  ],
});

/** «الأدوار والصلاحيات» (users:manage; help 10): «دور جديد», the roles, the matrix, «صلاحيات خاصة», the teacher's rule. */
export const SETTINGS_ROLES_TOUR = defineTour({
  id: 'settings-roles',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/roles',
  extends: 'settings',
  perms: ['users:manage'],
  help: '/help/admin/users-and-roles',
  ready: PEOPLE_TID.roles.list,
  steps: [
    { id: 'add', anchors: [PEOPLE_TID.roles.add], placement: 'bottom' },
    { id: 'list', anchors: [PEOPLE_TID.roles.list], placement: 'bottom' },
    // the selected role's matrix (the first role that is not the owner's is selected on load)
    { id: 'matrix', anchors: [PEOPLE_TID.roles.matrix], placement: 'top' },
    { id: 'special', anchors: [PEOPLE_TID.roles.special], placement: 'top' },
    // isTeacherLimited / navCan: a user with the teacher role never sees money, whatever the other roles grant
    centerStep('teacher'),
  ],
});

/**
 * «المنصة التعليمية» (lms:manage = canManageLms through navCan; help 11): the keys, the environment, «اختبار الاتصال»,
 * the LMS site and the first month, «الاشتراك التلقائي في المنصة», and — once a site is saved — «ربط الدورات بالصفوف».
 */
export const SETTINGS_LMS_TOUR = defineTour({
  id: 'settings-lms',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/lms',
  extends: 'settings',
  perms: ['lms:manage'],
  help: '/help/admin/learning-platform',
  ready: TID.lms.settings.keys,
  steps: [
    { id: 'keys', anchors: [TID.lms.settings.keys], placement: 'auto' },
    { id: 'environment', anchors: [TID.lms.settings.environments], placement: 'bottom' },
    { id: 'test', anchors: [TID.lms.settings.test], placement: 'bottom' },
    { id: 'site', anchors: [TID.lms.settings.instance], placement: 'bottom' },
    { id: 'enable', anchors: [TID.lms.settings.enabled], placement: 'top' },
    // only once an LMS site is saved (`settings.instanceId`)
    { id: 'mapping', anchors: [TID.lms.settings.mappingLink], placement: 'top' },
  ],
});

/**
 * «بوابة الطلاب وأولياء الأمور» (canManagePortal: portal:manage, never a teacher-limited user; only while the platform
 * made the portal available — the `portal` feature; help 14): the notice, the switch and link, who signs in, what shows,
 * the code, signing everyone out.
 */
export const SETTINGS_PORTAL_TOUR = defineTour({
  id: 'settings-portal',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/portal',
  extends: 'settings',
  perms: ['portal:manage'],
  features: ['portal'],
  help: '/help/portal/portal',
  ready: TID.portalAdmin.notice,
  steps: [
    { id: 'notice', anchors: [TID.portalAdmin.notice], placement: 'auto' },
    { id: 'enable', anchors: [TID.portalAdmin.part('enable')], placement: 'auto' },
    { id: 'who', anchors: [TID.portalAdmin.part('who')], placement: 'auto' },
    { id: 'show', anchors: [TID.portalAdmin.part('show')], placement: 'auto' },
    { id: 'otp', anchors: [TID.portalAdmin.part('otp')], placement: 'auto' },
    { id: 'devices', anchors: [TID.portalAdmin.part('devices')], placement: 'top' },
  ],
});

/**
 * «واتساب للأعمال» (canManageWhatsApp: whatsapp:manage, never a teacher-limited user; only while the platform made it
 * available — the `whatsapp` feature; help 12): the setup steps, «بيانات الربط», «قوالب الرسائل», the switch,
 * «الإرسال», «محادثات واتساب».
 */
export const SETTINGS_WHATSAPP_BUSINESS_TOUR = defineTour({
  id: 'settings-whatsapp-business',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/whatsapp-business',
  extends: 'settings',
  perms: ['whatsapp:manage'],
  features: ['whatsapp'],
  help: '/help/messages/whatsapp-business',
  ready: WA_TID.part('steps'),
  steps: [
    // «خطوات الربط» while one is left, then only «كيف أربط رقم المركز؟»
    { id: 'steps', anchors: [WA_TID.part('steps')], placement: 'auto' },
    { id: 'creds', anchors: [WA_TID.part('creds')], placement: 'auto' },
    { id: 'templates', anchors: [WA_TID.part('templates')], placement: 'auto' },
    { id: 'enable', anchors: [WA_TID.part('enable')], placement: 'auto' },
    { id: 'options', anchors: [WA_TID.part('options')], placement: 'auto' },
    { id: 'chat', anchors: [WA_TID.part('chat')], placement: 'top' },
  ],
});

/**
 * «تطبيق المحمول» (settings:center; only while the platform made the app available — the `app` feature; help 22): the
 * poster and «طباعة الملصق», pairing a self check-in tablet, the notifications.
 */
export const SETTINGS_APP_TOUR = defineTour({
  id: 'settings-app',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/app',
  extends: 'settings',
  perms: ['settings:center'],
  features: ['app'],
  help: '/help/attendance/kiosk-tablet',
  ready: APP_WEB_TID.centerApp.section,
  steps: [
    { id: 'poster', anchors: [APP_WEB_TID.centerApp.poster], placement: 'auto' },
    { id: 'print', anchors: [APP_WEB_TID.centerApp.print], placement: 'top' },
    { id: 'kiosk', anchors: [APP_WEB_TID.centerApp.kiosk], placement: 'top' },
    { id: 'push', anchors: [APP_WEB_TID.centerApp.push], placement: 'top' },
  ],
});

/** «أجهزة الكمبيوتر» (pc:manage, never a teacher-limited user; D1, desktop.ts): what approval does in this release, the code, the list. */
export const SETTINGS_PCS_TOUR = defineTour({
  id: 'settings-pcs',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/pcs',
  extends: 'settings',
  perms: ['pc:manage'],
  help: '/help/admin/center-settings',
  ready: APP_WEB_TID.centerPcs.section,
  steps: [
    { id: 'notice', anchors: [APP_WEB_TID.centerPcs.notice], placement: 'bottom' },
    { id: 'create', anchors: [APP_WEB_TID.centerPcs.create], placement: 'auto' },
    // the PCs when there are some, else how to get the app
    { id: 'list', anchors: [APP_WEB_TID.centerPcs.row, APP_WEB_TID.centerPcs.empty], placement: 'top' },
  ],
});

/**
 * «إعادة تهيئة البيانات» (the owner only, and only while the platform offers it: GET API.centerReset.info answers
 * `enabled` = the platform setting `centerReset.owner`; CenterResetStore; help 34): what goes, what stays, export first,
 * the button and its three confirmations (reset.dialog.ts).
 */
export const SETTINGS_RESET_TOUR = defineTour({
  id: 'settings-reset',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/reset',
  extends: 'settings',
  ownerOnly: true,
  help: '/help/admin/center-reset',
  ready: TID.centerReset.section,
  steps: [
    { id: 'goes', anchors: [TID.centerReset.goes], placement: 'auto' },
    { id: 'stays', anchors: [TID.centerReset.stays], placement: 'auto' },
    { id: 'export', anchors: [TID.centerReset.export], placement: 'top' },
    { id: 'open', anchors: [TID.centerReset.open], placement: 'top' },
  ],
});

export const SETTINGS_EXTRA_TOURS: readonly TourDef[] = [
  SETTINGS_USERS_TOUR, SETTINGS_ROLES_TOUR, SETTINGS_LMS_TOUR, SETTINGS_PORTAL_TOUR, SETTINGS_WHATSAPP_BUSINESS_TOUR, SETTINGS_APP_TOUR,
  SETTINGS_RESET_TOUR, SETTINGS_PCS_TOUR,
];
