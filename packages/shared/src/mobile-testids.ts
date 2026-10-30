/**
 * data-testid values of Phase 8 (step 0). Like WA_TID (Phase 5) and LRN_TID (Phase 9) they are lazy constants, NOT in
 * testids.ts `TID` (one object in the staff app's initial bundle):
 *   MOBILE_TID  the app (`apps/mobile`; ids start with `m-`) — M1 owns `picker`, `login`, `shell`, `update`, `offline`,
 *               `lock`, `problem`; M2 `staff`; M3 `portal`; M4 `kiosk`. The `learn` tab's own screens (Phase 9) use
 *               LEARN_TID (learning/testids.ts); only its tab id is here.
 *   APP_WEB_TID the web's Phase 8 pieces (W): «أجهزتي», the user form's devices panel and kiosk pairing dialog, the
 *               console's «التطبيقات», `/app` and `/app/pair`, the center settings' «تطبيق المحمول» section.
 * A WP ADDS keys under its own branch only (a key another WP needs is added by its owner).
 */
export const MOBILE_TID = {
  /** M1: «إضافة مركز» */
  picker: {
    page: 'm-picker', address: 'm-picker-address', add: 'm-picker-add', scan: 'm-picker-scan', find: 'm-picker-find', error: 'm-picker-error',
    /** the confirmation card (the center's name and logo from boot) */
    center: 'm-picker-center', roleStaff: 'm-picker-role-staff', rolePortal: 'm-picker-role-portal', confirm: 'm-picker-confirm',
    /** «نسيت عنوان المركز؟» */
    findPhone: 'm-find-phone', findSend: 'm-find-send', findCode: 'm-find-code', findVerify: 'm-find-verify', findResult: 'm-find-result',
  },
  /** M1: the two sign-ins */
  login: {
    staffForm: 'm-login-staff', login: 'm-login-login', password: 'm-login-password', submit: 'm-login-submit', error: 'm-login-error',
    portalForm: 'm-login-portal', phone: 'm-login-phone', send: 'm-login-send', code: 'm-login-code', verify: 'm-login-verify',
    /** a link's confirmation «تسجيل الدخول إلى بوابة …؟» and the masked phone after it */
    linkConfirm: 'm-login-link-confirm', signedInAs: 'm-login-signed-in-as',
  },
  /** M1: tabs, the slot switcher, «المزيد» */
  shell: {
    tabs: 'm-tabs', tab: (key: string) => `m-tab-${key}`, switcher: 'm-switcher', slot: (key: string) => `m-slot-${key}`, addCenter: 'm-switcher-add',
    removeCenter: 'm-switcher-remove', more: 'm-more', signOut: 'm-sign-out', lang: 'm-lang', theme: 'm-theme', appLock: 'm-app-lock', about: 'm-about',
  },
  /** M1: the update gate */
  update: { soft: 'm-update-soft', force: 'm-update-force', open: 'm-update-open', later: 'm-update-later' },
  offline: 'm-offline',
  /** M1: the biometric lock */
  lock: { screen: 'm-lock', unlock: 'm-lock-unlock', signOut: 'm-lock-sign-out' },
  /** ui/problem (an error state with its action) */
  problem: { box: 'm-problem', action: 'm-problem-action' },
  /** M2: staff screens (keys added by M2) */
  staff: {
    dashboard: 'm-staff-dashboard', attendanceDay: 'm-attendance-day', sheet: 'm-attendance-sheet', scan: 'm-scan', scanResult: 'm-scan-result',
    pos: 'm-pos', collect: 'm-collect', receipt: 'm-receipt', students: 'm-students', reminders: 'm-reminders', chat: 'm-chat',
    notifications: 'm-notifications', devices: 'm-devices', readOnly: 'm-read-only', billingOnly: 'm-billing-only',
  },
  /** M3: portal screens (keys added by M3) */
  portal: {
    children: 'm-portal-children', student: 'm-portal-student', notifications: 'm-portal-notifications', devices: 'm-portal-devices',
    pushPrefs: 'm-portal-push-prefs', notice: 'm-portal-notice', erase: 'm-portal-erase', eraseConfirm: 'm-portal-erase-confirm',
  },
  /** M4: the kiosk */
  kiosk: { shell: 'm-kiosk', result: 'm-kiosk-result', offline: 'm-kiosk-offline', exit: 'm-kiosk-exit', pin: 'm-kiosk-pin', pinSave: 'm-kiosk-pin-save' },
  /** the Phase 9 learn tab (hidden unless boot.learning.app; its screens use LEARN_TID) */
  learnTab: 'm-tab-learn',
} as const;

export const APP_WEB_TID = {
  /** «أجهزتي» (my settings) and the user form's «الأجهزة» panel */
  devices: {
    panel: 'devices-panel', row: 'devices-row', revoke: 'devices-revoke', revokeOthers: 'devices-revoke-others', revokeAll: 'devices-revoke-all',
    current: 'devices-current', empty: 'devices-empty',
    /** the users section's row action «الأجهزة»; the confirmation's button (sign out of others / all / a tablet) */
    userOpen: (userId: number) => `user-devices-${userId}`, confirm: 'devices-confirm',
  },
  /** «ربط جهاز حضور ذاتي» on a kiosk-only user's form */
  kioskPairing: {
    open: 'kiosk-pairing-open', dialog: 'kiosk-pairing-dialog', qr: 'kiosk-pairing-qr', code: 'kiosk-pairing-code', expires: 'kiosk-pairing-expires',
    done: 'kiosk-pairing-done', cancel: 'kiosk-pairing-cancel',
  },
  /** the console's «التطبيقات» (platform settings `apps` and `app_release`) */
  consoleApps: {
    desktopSave: 'console-apps-desktop-save', desktopMin: 'console-apps-desktop-min', desktopLinks: 'console-apps-desktop-links',
    section: 'console-apps', mobileAll: 'console-apps-all', mobileCenters: 'console-apps-centers', push: 'console-apps-push',
    directory: 'console-apps-directory', release: (platform: string) => `console-apps-release-${platform}`, save: 'console-apps-save',
    /** the centers' picker, the versions card's save, the confirmation's button */
    add: 'console-apps-add', releaseSave: 'console-apps-release-save', confirm: 'console-apps-confirm',
  },
  /** `/app` and `/app/pair` on center hosts */
  appLanding: { page: 'app-landing', badges: 'app-landing-badges', soon: 'app-landing-soon', staff: 'app-landing-staff', portal: 'app-landing-portal', pair: 'app-pair' },
  /** the center settings' «تطبيق المحمول» section (the printable poster QR) */
  /** the center settings' «أجهزة الكمبيوتر» (desktop.ts) */
  centerPcs: {
    section: 'center-pcs', notice: 'center-pcs-notice', name: 'center-pcs-name', profile: 'center-pcs-profile', create: 'center-pcs-create',
    code: 'center-pcs-code', row: 'center-pcs-row', revoke: 'center-pcs-revoke', approval: 'center-pcs-approval', cancel: 'center-pcs-cancel', empty: 'center-pcs-empty',
  },
  centerApp: {
    section: 'center-app', poster: 'center-app-poster', print: 'center-app-print',
    /** the rows «جهاز الحضور الذاتي» and «الإشعارات» */
    kiosk: 'center-app-kiosk', push: 'center-app-push',
  },
} as const;
