/** data-testid values shared by the Angular app and Playwright e2e tests. */
export const TID = {
  login: { form: 'login-form', login: 'login-input', password: 'password-input', submit: 'login-submit', error: 'login-error' },
  shell: {
    sidebar: 'shell-sidebar', langToggle: 'lang-toggle', userMenu: 'user-menu', logout: 'logout', nav: (key: string) => `nav-${key}`,
    /** an accordion section of the side menu (its toggle button), by MenuSection key */
    navGroup: (key: string) => `nav-group-${key}`,
    /** the footer's Collapse / Expand item (desktop) and the Favorites group toggle */
    navCollapse: 'nav-collapse', navFavorites: 'nav-favorites',
    /** a favorite (pin) in the Favorites group, by position */
    navPin: (i: number) => `nav-pin-${i}`,
    /** a menu item's count badge, by MenuItem key */
    navBadge: (key: string) => `nav-badge-${key}`,
  },
  /** in-app notifications: the topbar bell + panel, the /notifications page, «إعداداتي» prefs, the announcements composer */
  notif: {
    bell: 'notif-bell', bellBadge: 'notif-bell-badge', panel: 'notif-panel',
    /** one notification row (panel and page), by NotificationItem.id */
    item: (id: number) => `notif-item-${id}`,
    markAllRead: 'notif-mark-all-read', viewAll: 'notif-view-all', page: 'notif-page', filterUnread: 'notif-filter-unread',
    /** a category chip on the page, by NotifCategory */
    category: (c: string) => `notif-category-${c}`,
    /** the mute switch of a MutableCategory, and the desktop-popups switch («إعداداتي» → «الإشعارات») */
    prefsMute: (c: string) => `notif-mute-${c}`, prefsDesktop: 'notif-desktop',
    announceTitle: 'announce-title', announceBody: 'announce-body', announceAudience: 'announce-audience', announceSend: 'announce-send',
  },
  /** the pin-to-Favorites toggle (page headers, list titles) */
  pin: { toggle: 'pin-toggle' },
  cp: {
    search: 'cp-search', suggestion: (i: number) => `cp-suggestion-${i}`, facet: (i: number) => `cp-facet-${i}`, facetRemove: (i: number) => `cp-facet-remove-${i}`,
    toggle: 'cp-toggle', filter: (key: string) => `cp-filter-${key}`, groupBy: (field: string) => `cp-groupby-${field}`,
    saveFavorite: 'cp-save-favorite', favoriteName: 'cp-favorite-name', favoriteSubmit: 'cp-favorite-submit', favorite: (name: string) => `cp-favorite-${name}`,
    pager: 'cp-pager', next: 'cp-next', prev: 'cp-prev', new: 'cp-new', actions: 'cp-actions', import: 'cp-import', export: 'cp-export',
  },
  list: { table: 'list-table', row: (i: number) => `list-row-${i}`, group: (i: number) => `list-group-${i}`, selectAll: 'list-select-all', bulk: 'list-bulk', empty: 'list-empty', total: 'list-total' },
  form: { root: 'form-root', field: (name: string) => `field-${name}`, save: 'form-save', discard: 'form-discard', delete: 'form-delete', tab: (key: string) => `form-tab-${key}` },
  m2o: { option: (i: number) => `m2o-option-${i}` },
  schedule: { add: 'schedule-add', day: (i: number) => `schedule-day-${i}`, start: (i: number) => `schedule-start-${i}`, end: (i: number) => `schedule-end-${i}`, remove: (i: number) => `schedule-remove-${i}` },
  import: {
    file: 'import-file', upload: 'import-upload', mappingRow: (i: number) => `import-map-${i}`, mappingSelect: (i: number) => `import-map-select-${i}`,
    validate: 'import-validate', validCount: 'import-valid-count', invalidCount: 'import-invalid-count', commit: 'import-commit', done: 'import-done',
    saveTemplate: 'import-save-template', templateName: 'import-template-name', createdCount: 'import-created-count',
  },
  export: { dialog: 'export-dialog', submit: 'export-submit' },
  group: { enroll: 'group-enroll', enrollSubmit: 'group-enroll-submit', generateSessions: 'group-generate-sessions' },
  attendance: { card: (i: number) => `att-card-${i}`, allPresent: 'att-all-present', restAbsent: 'att-rest-absent', row: (studentId: number) => `att-row-${studentId}`, mark: (studentId: number, status: string) => `att-${studentId}-${status}`, saved: 'att-saved', scan: 'att-scan', whatsapp: (studentId: number) => `att-wa-${studentId}`, whatsappBlocked: (studentId: number) => `att-blocked-wa-${studentId}`,
    /** the add-a-student-from-another-group button (toolbar) */
    addGuest: 'att-add-guest',
    /** the student picker inside the guest dialog (native input) */
    guestPicker: 'att-guest-picker',
    guestDialog: 'att-guest-dialog', guestConfirm: 'att-guest-confirm', guestCancel: 'att-guest-cancel',
    /** one warning of the guest dialog, by GuestWarningCode */
    guestWarning: (code: string) => `att-guest-warning-${code}`,
    /** the guest tag of a row (a guest added on this sheet also gets the warning icon, TID guestWarnings) */
    guestTag: (studentId: number) => `att-guest-tag-${studentId}`,
    /** the sheet header's lesson number «رقم الحصة», title «عنوان الدرس», save button and suggestion chip */
    lessonNo: 'att-lesson-no', lessonTopic: 'att-lesson-topic', lessonSave: 'att-lesson-save', lessonSuggest: 'att-lesson-suggest',
    /** the guest dialog's line on what the visit means for the student's own group (data-kind = GuestLessonInfo kind) */
    guestLesson: 'att-guest-lesson',
    /** the «حضر في مجموعة أخرى» chip of a covered row */
    covered: (studentId: number) => `att-covered-${studentId}`,
    /** a header counter: present / late / excused / absent / covered / unmarked */
    count: (key: string) => `att-count-${key}`,
    /** the remove-from-the-sheet button on a guest row */
    guestRemove: (studentId: number) => `att-guest-remove-${studentId}`,
    /** the focusable warning icon (tooltip) on the guest tag of a guest added on this sheet */
    guestWarnings: (studentId: number) => `att-guest-warnings-${studentId}`,
    /** the notice listing other groups' sessions running at the same time */
    parallelNotice: 'att-parallel-notice',
    /** a row whose mark the server did not save (SaveAttendanceResponse.rejected), and its record-as-a-guest fix */
    rejected: (studentId: number) => `att-rejected-${studentId}`,
    rejectedFix: (studentId: number) => `att-fix-guest-${studentId}`,
  },
  payment: { collect: 'pay-collect', amount: 'pay-amount', method: 'pay-method', submit: 'pay-submit', receipt: 'pay-receipt', receiptNo: 'receipt-no' },
  platform: { newCenter: 'platform-new-center', slug: 'tenant-slug', nameAr: 'tenant-name-ar', ownerName: 'tenant-owner-name', ownerPhone: 'tenant-owner-phone', create: 'tenant-create', status: 'tenant-status', password: 'tenant-password', open: 'tenant-open' },
  settings: { save: 'settings-save', lang: 'settings-lang' },
  dashboard: { kpi: (key: string) => `kpi-${key}` },
  /** `key` = reminderKey(kind, studentId, sessionId) */
  reminders: {
    tab: (kind: string) => `rem-tab-${kind}`, row: (key: string) => `rem-row-${key}`, send: (key: string) => `rem-send-${key}`,
    sent: (key: string) => `rem-sent-${key}`, select: (key: string) => `rem-select-${key}`,
    /** the send-next link (disabled button when nothing is left) */
    queue: 'rem-queue',
    /** continue: the selection is done, walk the other unsent rows */
    queueContinue: 'rem-queue-continue',
    unsentOnly: 'rem-unsent-only', scope: (scope: string) => `rem-scope-${scope}`,
  },
} as const;
