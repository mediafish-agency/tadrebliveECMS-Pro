/** data-testid values shared by the Angular app and Playwright e2e tests. */
export const TID = {
  login: {
    form: 'login-form', login: 'login-input', password: 'password-input', submit: 'login-submit', error: 'login-error',
    /** Phase 2 (A4): the two-step code step of a platform sign-in */
    totp: 'login-totp', totpSubmit: 'login-totp-submit',
    /** «نسيت كلمة المرور؟» under the form (a center host): the link to /forgot-password */
    forgot: 'login-forgot',
  },
  /** «نسيت كلمة المرور؟» of a center owner (/forgot-password; owner-reset.ts) */
  forgot: {
    page: 'forgot-page',
    /** step 1: the mobile number and «إرسال الرمز» */
    requestForm: 'forgot-request-form', mobile: 'forgot-mobile', send: 'forgot-send',
    /** step 2: the generic «إذا كان هذا الرقم لمالك هذا المركز…» line, the six code boxes, the new password twice */
    sent: 'forgot-sent', confirmForm: 'forgot-confirm-form', code: 'forgot-code', password: 'forgot-password', password2: 'forgot-password2',
    confirm: 'forgot-confirm', resend: 'forgot-resend', changeNumber: 'forgot-change-number',
    /** the error line of either step; the success line on the login page after a reset */
    error: 'forgot-error', done: 'login-reset-done', back: 'forgot-back',
  },
  /** «إعادة تهيئة بيانات المركز» of a center owner (the settings section, its dialog, /reset-progress; center-wipe.ts) */
  centerReset: {
    section: 'center-reset-section', open: 'center-reset-open', dialog: 'center-reset-dialog', count: (key: string) => `center-reset-count-${key}`,
    /** step 1: the two required checkboxes; step 2: the typed slug; step 3: the code */
    ackExport: 'center-reset-ack-export', ackFinal: 'center-reset-ack-final', next: 'center-reset-next', slug: 'center-reset-slug',
    sendCode: 'center-reset-send-code', code: 'center-reset-code', resend: 'center-reset-resend', confirm: 'center-reset-confirm',
    error: 'center-reset-error', progress: 'center-reset-progress', done: 'login-center-reset-done',
    /** the section's «ما يُحذف نهائيًا» and «ما يبقى» lists and its export notice (the guided tour's anchors) */
    goes: 'center-reset-goes', stays: 'center-reset-stays', export: 'center-reset-export',
  },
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
    /** the page's category chips («المالية»، «الحضور»…) */
    categories: 'notif-categories',
    /** a category chip on the page, by NotifCategory */
    category: (c: string) => `notif-category-${c}`,
    /** the mute switch of a MutableCategory, and the desktop-popups switch («إعداداتي» → «الإشعارات») */
    prefsMute: (c: string) => `notif-mute-${c}`, prefsDesktop: 'notif-desktop',
    announceTitle: 'announce-title', announceBody: 'announce-body', announceAudience: 'announce-audience', announceSend: 'announce-send',
    /** the announcements section's «الإعلانات السابقة» list */
    announceHistory: 'announce-history',
  },
  /** the pin-to-Favorites toggle (page headers, list titles) */
  pin: { toggle: 'pin-toggle' },
  cp: {
    search: 'cp-search', suggestion: (i: number) => `cp-suggestion-${i}`, facet: (i: number) => `cp-facet-${i}`, facetRemove: (i: number) => `cp-facet-remove-${i}`,
    toggle: 'cp-toggle', filter: (key: string) => `cp-filter-${key}`, groupBy: (field: string) => `cp-groupby-${field}`,
    saveFavorite: 'cp-save-favorite', favoriteName: 'cp-favorite-name', favoriteSubmit: 'cp-favorite-submit', favorite: (name: string) => `cp-favorite-${name}`,
    pager: 'cp-pager', next: 'cp-next', prev: 'cp-prev', new: 'cp-new', actions: 'cp-actions', import: 'cp-import', export: 'cp-export',
    /** the list's title row and the «الأعمدة» chooser */
    title: 'cp-title', columns: 'cp-columns',
  },
  list: {
    table: 'list-table', row: (i: number) => `list-row-${i}`, group: (i: number) => `list-group-${i}`, selectAll: 'list-select-all', bulk: 'list-bulk', empty: 'list-empty', total: 'list-total',
    /** the phone's record cards (instead of the table) and the bulk bar's «تعديل جماعي» */
    cards: 'list-cards', massEdit: 'list-mass-edit',
  },
  form: {
    root: 'form-root', field: (name: string) => `field-${name}`, save: 'form-save', discard: 'form-discard', delete: 'form-delete', tab: (key: string) => `form-tab-${key}`,
    /** the breadcrumbs (back to the list), the record pager, the ⋮ actions (archive / delete), the status bar, the fields */
    crumbs: 'form-crumbs', pager: 'form-pager', more: 'form-more', status: 'form-status', body: 'form-body',
  },
  /** the student page (engine form of `student`): its header, the dues stat, the tab row */
  student: { header: 'student-header', due: 'student-header-due', tabs: 'student-tabs' },
  m2o: { option: (i: number) => `m2o-option-${i}` },
  schedule: { add: 'schedule-add', day: (i: number) => `schedule-day-${i}`, start: (i: number) => `schedule-start-${i}`, end: (i: number) => `schedule-end-${i}`, remove: (i: number) => `schedule-remove-${i}` },
  import: {
    /** the hidden <input type=file> and its drop zone (shared/ui/file-drop.ts: `<testId>-zone`) */
    file: 'import-file', fileZone: 'import-file-zone', upload: 'import-upload', mappingRow: (i: number) => `import-map-${i}`, mappingSelect: (i: number) => `import-map-select-${i}`,
    validate: 'import-validate', validCount: 'import-valid-count', invalidCount: 'import-invalid-count', commit: 'import-commit', done: 'import-done',
    saveTemplate: 'import-save-template', templateName: 'import-template-name', createdCount: 'import-created-count',
    /** the wizard's step row, the file drop zone (its frame; `file` is the input inside it) and «تنزيل نموذج إكسل» */
    stepper: 'import-stepper', drop: 'import-drop', downloadTemplate: 'import-download-template',
  },
  export: { dialog: 'export-dialog', submit: 'export-submit' },
  group: {
    enroll: 'group-enroll', enrollSubmit: 'group-enroll-submit', generateSessions: 'group-generate-sessions',
    /** the group page's header (its schedule editor is TID.form.field('schedule')) */
    header: 'group-header',
  },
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
    /** a row's score box, by MarkField ('recitation' | 'homework') */
    score: (studentId: number, field: string) => `att-score-${field}-${studentId}`,
    /** a score the server did not save (SaveAttendanceResponse.marksRejected), by MarkField */
    scoreRejected: (studentId: number, field: string) => `att-score-rejected-${field}-${studentId}`,
    /** a present row's WhatsApp marks links: to the guardian (kind 'result') and to the student ('result_student') */
    resultGuardian: (studentId: number) => `att-result-guardian-${studentId}`,
    resultStudent: (studentId: number) => `att-result-student-${studentId}`,
    /** the sent mark next to a WhatsApp link, by reminderKey */
    sent: (key: string) => `att-sent-${key}`,
    /** the sheet's WhatsApp queue bar and its send-next link («إرسال للتالي»); never `att-wa-…` (that prefix is the absence link's) */
    waQueue: 'att-msg-queue', waQueueNext: 'att-msg-queue-next',
    /** the day view: its day navigation, and the day's sessions (the cards, or the «لا توجد حصص في هذا اليوم» panel) */
    dayNav: 'att-day-nav', daySessions: 'att-day-sessions',
    /** the sheet: the student rows, the first row's «تسميع» / «واجب» boxes (marks on), the save bar at the bottom */
    rows: 'att-rows', scores: 'att-scores', savebar: 'att-savebar',
  },
  /** «الدرجات»: settings section, the student tab, the public results page */
  marks: {
    /** center settings → «الدرجات» */
    settings: {
      section: 'marks-settings', recitationEnabled: 'marks-recitation-enabled', homeworkEnabled: 'marks-homework-enabled',
      recitationMax: 'marks-recitation-max', homeworkMax: 'marks-homework-max', ratings: 'marks-ratings',
      /** one mark's block (its switch and «الدرجة العظمى»), by key: 'recitation' | 'homework' */
      kind: (key: string) => `marks-kind-${key}`,
    },
    /** the student page's «الدرجات» tab */
    student: {
      tab: 'marks-student-tab',
      /** a subject card, by position */
      subject: (i: number) => `marks-subject-${i}`,
      /** the results link panel: the link text, «نسخ», «فتح», «إنشاء رابط جديد» and its confirm */
      link: 'marks-link', copy: 'marks-link-copy', open: 'marks-link-open', regenerate: 'marks-link-regenerate',
      exams: 'marks-student-exams',
    },
    /** the public page /s/:token */
    results: {
      page: 'results-page', notFound: 'results-not-found', student: 'results-student', period: 'results-period',
      /** a subject card, by position */
      subject: (i: number) => `results-subject-${i}`,
      /** an average of a card: 'recitation' | 'homework' | 'exams' | 'attendance' */
      average: (i: number, kind: string) => `results-avg-${kind}-${i}`,
      /** a session row of card i, by position */
      session: (i: number, j: number) => `results-session-${i}-${j}`,
      /** an exam row of card i, by position */
      exam: (i: number, j: number) => `results-exam-${i}-${j}`,
      lang: 'results-lang',
    },
  },
  /** «الاختبارات»: the group page tab, the create dialog, the exam sheet */
  exam: {
    /** the group page's «الاختبارات» tab content (embedded list) and its create button */
    groupTab: 'exam-group-tab', create: 'exam-create',
    /** `/m/exam/new` («+ جديد» on the exams list): the group picker and «متابعة» (opens the create dialog) */
    newGroup: 'exam-new-group', newNext: 'exam-new-next',
    dialog: 'exam-dialog', title: 'exam-title', date: 'exam-date', max: 'exam-max', notes: 'exam-notes',
    /** «إنشاء في جميع مجموعاتك للمادة نفسها والصف نفسه» and one group's tick box */
    allGroups: 'exam-all-groups', group: (groupId: number) => `exam-group-${groupId}`,
    submit: 'exam-submit',
    /** the exam sheet (FORM_OVERRIDES.exam) */
    sheet: 'exam-sheet', row: (studentId: number) => `exam-row-${studentId}`,
    score: (studentId: number) => `exam-score-${studentId}`, absent: (studentId: number) => `exam-absent-${studentId}`,
    note: (studentId: number) => `exam-note-${studentId}`, rejected: (studentId: number) => `exam-rejected-${studentId}`,
    saved: 'exam-saved',
    /** «نشر النتائج» / «إلغاء النشر» and the published badge */
    publish: 'exam-publish', unpublish: 'exam-unpublish', published: 'exam-published',
    /** another copy of the series, by exam id */
    sibling: (examId: number) => `exam-sibling-${examId}`,
    /** a scored row's WhatsApp links: guardian ('exam') and student ('exam_student') */
    waGuardian: (studentId: number) => `exam-wa-${studentId}`, waStudent: (studentId: number) => `exam-wa-student-${studentId}`,
    waQueue: 'exam-wa-queue', waQueueNext: 'exam-wa-queue-next',
    /**
     * the exam page's header (group, subject, teacher, date, maximum), its published state, the «تعديل بيانات الاختبار»
     * section; the sheet's counters, its list of students and its autosave bar
     */
    header: 'exam-header', state: 'exam-state', details: 'exam-details', summary: 'exam-summary', rows: 'exam-rows', saveBar: 'exam-save-bar',
  },
  payment: {
    collect: 'pay-collect', amount: 'pay-amount', method: 'pay-method', submit: 'pay-submit', receipt: 'pay-receipt', receiptNo: 'receipt-no',
    /** the printed receipt (staff /print/receipt/:id and public /r/:token): the document, its title, the center logo, the QR image */
    receiptDoc: 'receipt-doc', receiptTitle: 'receipt-title', receiptLogo: 'receipt-logo', receiptQr: 'receipt-qr',
    /** the «ملغى» stamp of a voided payment; the public page's not-found state; its print button */
    receiptVoid: 'receipt-void', receiptNotFound: 'receipt-not-found', receiptPrint: 'receipt-print',
  },
  /** refunds («استرداد»): the student account button and table, the dialog, the void dialog, the voucher */
  refund: {
    /** «استرداد» on the student account tab */
    open: 'refund-open',
    dialog: 'refund-dialog',
    /** a candidate charge's tick box (by installment id) */
    charge: (installmentId: number) => `refund-charge-${installmentId}`,
    /** «سحب الطالب من جميع المجموعات» */
    deactivate: 'refund-deactivate',
    amount: 'refund-amount', deduction: 'refund-deduction', reason: 'refund-reason', reference: 'refund-reference',
    /** the refundable maximum («الحد الأقصى للاسترداد») and what stays as credit («يبقى رصيدًا للطالب») */
    max: 'refund-max', kept: 'refund-kept',
    submit: 'refund-submit',
    /** success screen: the RF number and «طباعة إيصال الاسترداد» */
    refundNo: 'refund-no', print: 'refund-print', done: 'refund-done',
    /** a row of «عمليات الاسترداد» and its «إلغاء الاسترداد» button (by refund id) */
    row: (refundId: number) => `refund-row-${refundId}`,
    void: (refundId: number) => `refund-void-${refundId}`,
    voidReason: 'refund-void-reason', voidSubmit: 'refund-void-submit',
    /** the printed voucher, its title, its RF number, and the void banner */
    voucherDoc: 'refund-voucher', voucherTitle: 'refund-voucher-title', voucherNo: 'refund-voucher-no', voucherVoid: 'refund-voucher-void',
    /** a ticked monthly charge: «الشهر المسترد لا يُحسب مرة أخرى…» (use «تعديل الخطة» to change a price) */
    monthlyWarning: 'refund-monthly-warning',
  },
  /** «تعيين خطة» (assign-plan.dialog.ts): the general-plan warning and the «the current month keeps its price» hint */
  assignPlan: {
    dialog: 'assign-plan-dialog', enrollment: 'assign-plan-enrollment', generalWarning: 'assign-plan-general-warning',
    keepsMonth: 'assign-plan-keeps-month',
  },
  /** «تعديل الخطة» (edit-plan.dialog.ts): the plan card's button (by student plan id), the dialog, its preview and confirm */
  planEdit: {
    open: (studentPlanId: number) => `plan-edit-open-${studentPlanId}`,
    dialog: 'plan-edit-dialog', amount: 'plan-edit-amount', discountValue: 'plan-edit-discount-value', preview: 'plan-edit-preview',
    /** the preview table and a re-priced month's row (by installment id); the «nothing changes this month» state */
    table: 'plan-edit-table', row: (installmentId: number) => `plan-edit-row-${installmentId}`, empty: 'plan-edit-empty',
    credit: 'plan-edit-credit', lms: 'plan-edit-lms', confirm: 'plan-edit-confirm',
  },
  /** the reception screen «شاشة الاستقبال» (/pos) */
  pos: {
    page: 'pos-page',
    /** the scan bar: the text box, «بحث» and «بحث بالاسم» (RecordPicker), «مسح» (clear the card) */
    scan: 'pos-scan', scanSubmit: 'pos-scan-submit', nameSearch: 'pos-name-search', clear: 'pos-clear',
    /** «مسح بالكاميرا»: the camera button at the start of the scan box (only where the browser has a camera API) */
    camera: 'pos-camera',
    /**
     * The camera scanner (shared/camera-scan, a full-screen dialog): the dialog, its video, «إلغاء», «تبديل الكاميرا», the
     * torch, the error panel and «إعادة المحاولة»
     */
    cameraScan: {
      dialog: 'camera-scan', video: 'camera-scan-video', cancel: 'camera-scan-cancel', switch: 'camera-scan-switch', torch: 'camera-scan-torch',
      error: 'camera-scan-error', retry: 'camera-scan-retry',
    },
    /** the lookup's candidates list and one candidate (by student id) */
    candidates: 'pos-candidates', candidate: (studentId: number) => `pos-candidate-${studentId}`,
    /** the student card: name, code, the status / archived badge, dues («المستحق») and credit («الرصيد») */
    card: 'pos-card', cardName: 'pos-card-name', cardCode: 'pos-card-code', cardStatus: 'pos-card-status',
    due: 'pos-due', credit: 'pos-credit',
    /** a tab: 'collect' | 'attendance' | 'marks' | 'exams' */
    tab: (key: string) => `pos-tab-${key}`,
    /** «تحصيل»: the whole area (amount to «تحصيل وطباعة»), the amount, the keypad, a quick-amount chip (by position), a method button (by value), the reference */
    collectArea: 'pos-collect-area', amount: 'pos-amount', keypad: 'pos-keypad', quick: (i: number) => `pos-quick-${i}`, method: (method: string) => `pos-method-${method}`,
    reference: 'pos-reference',
    /** «تحصيل وطباعة» (the red button), the result line (receipt number) and «إعادة طباعة الإيصال» */
    collect: 'pos-collect', collected: 'pos-collected', reprint: 'pos-reprint',
    /** «الحضور»: a session tile, its check-in button, the stored status, the present / late switch */
    session: (sessionId: number) => `pos-session-${sessionId}`,
    checkIn: (sessionId: number) => `pos-checkin-${sessionId}`,
    status: (sessionId: number) => `pos-status-${sessionId}`,
    switchLate: (sessionId: number) => `pos-switch-${sessionId}`,
    /** «التسميع والواجب»: a score box (by session and MarkField) and its save */
    score: (sessionId: number, field: string) => `pos-score-${field}-${sessionId}`,
    scoreSave: (sessionId: number) => `pos-score-save-${sessionId}`,
    scoreRejected: (sessionId: number, field: string) => `pos-score-rejected-${field}-${sessionId}`,
    /** «الاختبارات»: an exam row, its score box, «غائب» and save */
    exam: (examId: number) => `pos-exam-${examId}`, examScore: (examId: number) => `pos-exam-score-${examId}`,
    examAbsent: (examId: number) => `pos-exam-absent-${examId}`, examSave: (examId: number) => `pos-exam-save-${examId}`,
    /** the header: operator, clock, «ملخص اليوم», terminal settings, fullscreen, «الرجوع إلى النظام», sign out */
    operator: 'pos-operator', clock: 'pos-clock', summary: 'pos-summary', settings: 'pos-settings', fullscreen: 'pos-fullscreen',
    back: 'pos-back', logout: 'pos-logout',
    /** «ملخص اليوم»: the dialog, its date, the net total, one method row, one line (by kind and id), «طباعة» */
    summaryDialog: 'pos-summary-dialog', summaryDate: 'pos-summary-date', summaryNet: 'pos-summary-net',
    summaryMethod: (method: string) => `pos-summary-method-${method}`,
    summaryLine: (kind: string, id: number) => `pos-summary-line-${kind}-${id}`,
    summaryPrint: 'pos-summary-print',
    /** the print-only slot (receipt or closing slip rendered in the page, never in a dialog) */
    printSlot: 'pos-print-slot',
    /** the terminal settings dialog: paper, beep, auto-print, auto-clear, idle, scan gap, save */
    terminal: {
      dialog: 'pos-terminal', paper: 'pos-terminal-paper', beep: 'pos-terminal-beep', autoPrint: 'pos-terminal-auto-print', autoFullscreen: 'pos-terminal-auto-fullscreen',
      autoClear: 'pos-terminal-auto-clear', idle: 'pos-terminal-idle', scanGap: 'pos-terminal-scan-gap', save: 'pos-terminal-save',
    },
    /** the inline message of the last action (success / warning / error) */
    message: 'pos-message',
    /**
     * «الكتب» (inventory.ts): the panel; a free-copy chip, a student's item, a ready order's «تسليم» (by id); the basket
     * line, its quantity box, remove; the total, a method, «تسليم وطباعة» / «تحصيل وطباعة» and the result; the catalog
     * search; «بيع سريع» (header), its dialog and the buyer's name / phone; the scan-without-card prompt and its offer.
     */
    books: {
      panel: 'pos-books', free: (itemId: number) => `pos-books-free-${itemId}`, item: (itemId: number) => `pos-books-item-${itemId}`,
      deliver: (orderId: number) => `pos-books-deliver-${orderId}`,
      line: (itemId: number, free: boolean) => `pos-books-line-${free ? 'free' : 'paid'}-${itemId}`,
      qty: (itemId: number) => `pos-books-qty-${itemId}`, remove: (itemId: number, free: boolean) => `pos-books-remove-${free ? 'free' : 'paid'}-${itemId}`,
      total: 'pos-books-total', method: (method: string) => `pos-books-method-${method}`, checkout: 'pos-books-checkout', done: 'pos-books-done',
      reprint: 'pos-books-reprint', search: 'pos-books-search', searchResult: (itemId: number) => `pos-books-result-${itemId}`,
      quickSale: 'pos-quick-sale', quickDialog: 'pos-quick-dialog', walkInName: 'pos-walk-in-name', walkInPhone: 'pos-walk-in-phone',
      needCard: 'pos-books-need-card', offerQuick: 'pos-books-offer-quick',
      /** the lists of the panel (free copies, the student's items, the pre-orders, the search results), the basket, the reference, «إغلاق» of «بيع سريع» */
      freeList: 'pos-books-free-list', items: 'pos-books-items', orders: 'pos-books-orders', results: 'pos-books-results', basket: 'pos-books-basket',
      reference: 'pos-books-reference', quickClose: 'pos-quick-close', clear: 'pos-books-clear',
      /** «مسح بالكاميرا» beside the catalog search (a camera read goes where a scanner's would) */
      camera: 'pos-books-camera',
    },
    /**
     * «وردية الصندوق» (accounting.ts): the header chip (data-shift = none | open | closed), the require-shift banner and its
     * button; «فتح وردية» (a drawer by account id, the float, confirm); «إغلاق الوردية» (a cash row by ShiftCash key, the
     * expected / pending / target figures, counted, the live variance, the reason, the handover, confirm); the shift
     * report in «ملخص اليوم» (a line by kind and id, print).
     */
    shift: {
      chip: 'pos-shift', banner: 'pos-shift-required', bannerOpen: 'pos-shift-required-open',
      openDialog: 'pos-shift-open-dialog', drawer: (accountId: number) => `pos-shift-drawer-${accountId}`, float: 'pos-shift-float',
      openConfirm: 'pos-shift-open-confirm',
      closeDialog: 'pos-shift-close-dialog', cashRow: (key: string) => `pos-shift-cash-${key}`, expected: 'pos-shift-expected',
      pending: 'pos-shift-pending', target: 'pos-shift-target', counted: 'pos-shift-counted', variance: 'pos-shift-variance',
      reason: 'pos-shift-reason', handover: 'pos-shift-handover', closeConfirm: 'pos-shift-close-confirm',
      report: 'pos-shift-report', reportLine: (kind: string, id: number) => `pos-shift-line-${kind}-${id}`, reportPrint: 'pos-shift-report-print',
      /** accounting has not started (the go-live step): no chip, no panel, this notice */
      notLive: 'pos-acc-not-live',
      /** «فتح وردية»: the expected float, the gap (زيادة / عجز) and its reason */
      floatExpected: 'pos-shift-float-expected', floatGap: 'pos-shift-float-gap', floatReason: 'pos-shift-float-reason',
    },
    /**
     * «إيرادات ومصروفات أخرى»: the header button, the dialog, an action tab ('income' | 'expense' | 'in' | 'out'), the
     * category list and one category (by account id), amount, payer / payee, note, the photo input and its removal, the other side of a cash in / out ('main' |
     * 'owner'), the approval notice, «تسجيل», the result (its number and state), «طباعة الإذن», «عملية أخرى».
     */
    cash: {
      button: 'pos-cash', dialog: 'pos-cash-dialog', action: (kind: string) => `pos-cash-action-${kind}`, category: 'pos-cash-category',
      categoryOption: (accountId: number) => `pos-cash-category-${accountId}`,
      amount: 'pos-cash-amount', party: 'pos-cash-party', note: 'pos-cash-note', photo: 'pos-cash-photo', photoRemove: 'pos-cash-photo-remove',
      side: (side: string) => `pos-cash-side-${side}`, approval: 'pos-cash-approval', submit: 'pos-cash-submit', result: 'pos-cash-result',
      state: 'pos-cash-state', print: 'pos-cash-print', another: 'pos-cash-another',
    },
  },
  /** the self check-in device «جهاز الحضور الذاتي» (/kiosk) */
  kiosk: {
    page: 'kiosk-page', logo: 'kiosk-logo', prompt: 'kiosk-prompt',
    /** the result panel (data-kind = 'ok' | 'already' | a KioskReason | 'error'), the greeting, the session line */
    result: 'kiosk-result', greeting: 'kiosk-greeting', session: 'kiosk-session', reason: 'kiosk-reason',
    /** the network error notice */
    offline: 'kiosk-offline',
    /** the hidden scan input (keeps focus), the exit confirmation and its confirm button */
    input: 'kiosk-input', exitDialog: 'kiosk-exit', exitConfirm: 'kiosk-exit-confirm',
  },
  /** student cards «بطاقة الطالب» (/print/cards and the buttons that open it) */
  cards: {
    page: 'cards-page',
    /** «طباعة بطاقة الطالب» (student header) and «طباعة بطاقات الطلاب» (group header) */
    printStudent: 'cards-print-student', printGroup: 'cards-print-group',
    /** a layout choice: 'a4' (10 per sheet, crop marks) | 'cr80' (one card per page) */
    layout: (layout: string) => `cards-layout-${layout}`,
    /** one card, its QR image and its barcode image (by student id) */
    card: (studentId: number) => `student-card-${studentId}`,
    qr: (studentId: number) => `student-card-qr-${studentId}`,
    barcode: (studentId: number) => `student-card-barcode-${studentId}`,
    print: 'cards-print', empty: 'cards-empty',
    /** the layout choice (both buttons), the printing hints under the toolbar, every card's frame (repeated: the first visible one) */
    layouts: 'cards-layouts', hints: 'cards-hints', one: 'cards-one',
  },
  platform: { newCenter: 'platform-new-center', slug: 'tenant-slug', nameAr: 'tenant-name-ar', ownerName: 'tenant-owner-name', ownerPhone: 'tenant-owner-phone', create: 'tenant-create', status: 'tenant-status', password: 'tenant-password', open: 'tenant-open' },
  settings: {
    save: 'settings-save', lang: 'settings-lang',
    /** identity section: the logo file input (hidden <input type=file>), its drop zone, its preview and «إزالة الشعار» */
    logoFile: 'logo-file', logoDrop: 'logo-file-zone', logoPreview: 'logo-preview', logoRemove: 'logo-remove',
    /** academic section: «الحضور الذاتي: قبل بدء الحصة بـ (دقيقة)» (CenterSettings.selfCheckinBeforeMin) */
    selfCheckinBefore: 'settings-self-checkin-before',
    /**
     * the center-settings page (/settings/center/:section): the section list (vertical tabs; a row of chips below 960 px),
     * one section's tab (by its key), and a field's wrapper in a section (label, box and hint; by the form control's name)
     */
    tabs: 'settings-tabs', tab: (key: string) => `settings-tab-${key}`, field: (key: string) => `settings-field-${key}`,
    /** identity section: «معاينة» (the center's name as it shows at the top of every page) */
    identityPreview: 'settings-identity-preview',
    /**
     * «رسائل واتساب» section, by ReminderKind: one message's block, its field chips, its text box (the same pattern as
     * WA_TID.template on «واتساب للأعمال», another route), «معاينة ببيانات تجريبية» and «استعادة النص الأصلي»
     */
    waKind: (kind: string) => `wa-kind-${kind}`, waChips: (kind: string) => `wa-chips-${kind}`, waText: (kind: string) => `wa-template-${kind}`,
    waPreview: (kind: string) => `wa-preview-${kind}`, waReset: (kind: string) => `wa-reset-${kind}`,
    /** domain section: «رابط المركز» (the center's own link on the platform) */
    primaryDomain: 'center-primary-domain',
  },
  /** a center's domains (core/ui/domain-list: the domain section and the console): the list, «إضافة نطاق» and «إضافة» */
  domains: { list: 'domain-list', input: 'domain-input', add: 'domain-add' },
  /** the home page: a KPI tile; the greeting, the KPI row, the shortcuts, «حصص اليوم», the overdue students, the chart */
  dashboard: {
    kpi: (key: string) => `kpi-${key}`,
    hello: 'dash-hello', kpis: 'dash-kpis', quick: 'dash-quick', sessions: 'dash-sessions', overdue: 'dash-overdue', chart: 'dash-chart',
    /** the shortcuts «طالب جديد» and «استيراد طلاب» (TID.payment.collect is «تحصيل») */
    newStudent: 'dash-new-student', importStudents: 'dash-import-students', attendance: 'dash-attendance',
  },
  /**
   * The home page's «ابدأ مركزك خطوة بخطوة» card (onboarding.ts): the card, a step's link (by OnboardingStepKey), «أرني كيف»
   * of a step (its task tour), «إخفاء القائمة», the notice naming the next step once one is ticked.
   */
  onboarding: {
    card: 'onboarding-card', step: (key: string) => `onboarding-step-${key}`, dismiss: 'onboarding-dismiss',
    showMe: (key: string) => `onboarding-show-me-${key}`, nextNotice: 'onboarding-next-notice',
  },
  /**
   * «الجولة الإرشادية» (tours.ts; packages/client/src/tour): the «؟» button and its menu (staff top bar, the POS header,
   * the portal), the tour card, the invitation of older accounts and the «استكمال الجولة» chip of a paused task tour.
   */
  tour: {
    /** «؟» (top bar), its menu and the menu's entries */
    help: 'tour-help', menu: 'tour-menu', page: 'tour-page', welcome: 'tour-welcome', setup: 'tour-setup', guide: 'tour-guide',
    auto: 'tour-auto',
    /** the POS header's own «؟» */
    posHelp: 'pos-tour-help',
    /** the card: the dialog, its title, text and «الخطوة 2 من 6», the buttons, «اقرأ الدليل الكامل», «عدم إظهار الجولات تلقائيًا» */
    card: 'tour-card', title: 'tour-title', text: 'tour-text', progress: 'tour-progress',
    next: 'tour-next', prev: 'tour-prev', finish: 'tour-finish', skip: 'tour-skip', close: 'tour-close', readGuide: 'tour-read-guide',
    never: 'tour-never',
    /** the ring around the target, and the dim layer */
    ring: 'tour-ring', dim: 'tour-dim',
    /** «استكمال الجولة» (a paused task tour) and its close */
    resume: 'tour-resume', resumeClose: 'tour-resume-close',
    /** the one-time invitation «جديد: الجولة الإرشادية» and its answers */
    invite: 'tour-invite', inviteStart: 'tour-invite-start', inviteLater: 'tour-invite-later',
  },
  /**
   * LMS integration (features/lms, settings section «المنصة التعليمية», student tab «المنصة»). `month` is a
   * periodMonth ('YYYY-MM-01'; only 'YYYY-MM' is used), `status` an LmsSyncStatus.
   */
  lms: {
    /** center settings → «المنصة التعليمية» */
    settings: {
      section: 'lms-settings', publicKey: 'lms-public-key', secret: 'lms-secret',
      /** «تغيير المفتاح السري» (shown instead of the secret field when one is saved) */
      changeSecret: 'lms-change-secret',
      /** a segment of the environment control, by LmsEnvironment */
      environment: (env: string) => `lms-env-${env}`,
      test: 'lms-test', testResult: 'lms-test-result', instance: 'lms-instance', enabled: 'lms-enabled', syncFrom: 'lms-sync-from',
      save: 'lms-save', pausedNotice: 'lms-paused-notice', serverKeyNotice: 'lms-server-key-notice',
      /** the confirm dialog before switching to production: its confirm button */
      confirmProduction: 'lms-confirm-production', mappingLink: 'lms-mapping-link',
      /** the «مفاتيح الربط» block and the environment control («التجريبية» / «الفعلية») as a whole */
      keys: 'lms-keys', environments: 'lms-environments',
    },
    /** «ربط الدورات بالصفوف» (/lms/courses) */
    mapping: {
      page: 'lms-mapping-page', grid: 'lms-mapping-grid', refreshCatalog: 'lms-catalog-refresh',
      /** a cell (course chip): grade-wide, or a subject override row's cell */
      cell: (gradeId: number, month: string, subjectId?: number | null) => `lms-cell-${gradeId}-${month.slice(0, 7)}${subjectId ? `-s${subjectId}` : ''}`,
      /** the waiting-count badge of a cell */
      waiting: (gradeId: number, month: string, subjectId?: number | null) => `lms-waiting-${gradeId}-${month.slice(0, 7)}${subjectId ? `-s${subjectId}` : ''}`,
      /** «تخصيص حسب المادة»: expand a grade row into its subject rows */
      expand: (gradeId: number) => `lms-grade-expand-${gradeId}`,
      month: (month: string) => `lms-month-${month.slice(0, 7)}`,
      /**
       * the hint and the legend above the grid; «إعدادات المنصة» in the header; the «تخصيص حسب المادة» label inside every
       * grade's expand button (repeated: the first visible one is the tour's target)
       */
      intro: 'lms-mapping-intro', settingsLink: 'lms-mapping-settings', bySubject: 'lms-mapping-by-subject',
    },
    /** the course picker dialog */
    picker: {
      dialog: 'lms-picker', search: 'lms-picker-search', course: (courseId: number) => `lms-picker-course-${courseId}`,
      group: (groupId: number) => `lms-picker-group-${groupId}`, noCourse: 'lms-picker-no-course',
      /** where to apply: 'month' (this cell) | 'rest' (this and the remaining months) | 'grades' (every grade, this month) */
      scope: (scope: string) => `lms-picker-scope-${scope}`,
      activeWarning: 'lms-picker-active-warning', clear: 'lms-picker-clear', confirm: 'lms-picker-confirm', cancel: 'lms-picker-cancel',
    },
    /** student tab «المنصة» */
    student: {
      tab: 'lms-student-tab', account: 'lms-account', accountSave: 'lms-account-save', accountClear: 'lms-account-clear',
      autoMatch: 'lms-auto-match', lookup: 'lms-lookup',
      /** a subscription row of the tab, and its retry button, by row id */
      row: (id: number) => `lms-row-${id}`, retry: (id: number) => `lms-row-retry-${id}`,
      /** «إيقاف مؤقت» / «استئناف» of a row, its «موقوف مؤقتًا» chip, the reason field of the hold dialog */
      hold: (id: number) => `lms-row-hold-${id}`, release: (id: number) => `lms-row-release-${id}`, held: (id: number) => `lms-row-held-${id}`,
      holdReason: 'lms-hold-reason',
    },
    /** «بحث في المنصة» → candidates dialog */
    resolve: {
      dialog: 'lms-resolve', identifier: 'lms-resolve-identifier', search: 'lms-resolve-search',
      candidate: (accountNumber: string) => `lms-candidate-${accountNumber}`, use: (accountNumber: string) => `lms-candidate-use-${accountNumber}`,
    },
    /** «اشتراكات المنصة» (/lms/subscriptions) and the row form */
    subscriptions: {
      page: 'lms-subscriptions-page',
      /** a summary chip: an LmsSyncStatus or 'attention' («تحتاج متابعة») */
      summary: (key: string) => `lms-summary-${key}`,
      retryFailed: 'lms-retry-failed', retry: 'lms-sub-retry', skip: 'lms-sub-skip', resolveAccount: 'lms-sub-resolve', openStudent: 'lms-sub-open-student',
      /** the confirm-in-doubt dialog's confirm button */
      confirmInDoubt: 'lms-confirm-in-doubt',
      /** the row of status chips («تصفية حسب الحالة») and «ربط الدورات» in the header */
      chips: 'lms-subscriptions-chips', mappingLink: 'lms-subscriptions-mapping',
    },
    /** a status chip (anywhere), by LmsSyncStatus */
    status: (status: string) => `lms-status-${status}`,
  },
  /** `key` = reminderKey(kind, studentId, sessionId) */
  reminders: {
    tab: (kind: string) => `rem-tab-${kind}`, row: (key: string) => `rem-row-${key}`, send: (key: string) => `rem-send-${key}`,
    sent: (key: string) => `rem-sent-${key}`, select: (key: string) => `rem-select-${key}`,
    /** the send-next link (disabled button when nothing is left) */
    queue: 'rem-queue',
    /** continue: the selection is done, walk the other unsent rows */
    queueContinue: 'rem-queue-continue',
    unsentOnly: 'rem-unsent-only', scope: (scope: string) => `rem-scope-${scope}`,
    /** the tab row («الغياب» / «المستحقات»), the absences tab's day navigation, the message list, «تعديل نصوص الرسائل» */
    tabs: 'rem-tabs', dayNav: 'rem-day-nav', list: 'rem-list', editTemplates: 'rem-edit-templates',
  },
  /* ---------------------------------------------------------------- sales & marketing (docs/SAAS-DESIGN.md, Phase 1) */
  /** the /signup wizard (W3): «بياناتك» → «تأكيد الرقم» → «بيانات مركزك» → «تجهيز مركزك» */
  signup: {
    step: (i: number) => `signup-step-${i}`,
    ownerName: 'signup-owner-name', phone: 'signup-phone', terms: 'signup-terms', privacy: 'signup-privacy', marketing: 'signup-marketing',
    start: 'signup-start',
    /** the six code boxes (one input with autocomplete="one-time-code") and the resend countdown */
    otp: 'signup-otp', resend: 'signup-resend', verify: 'signup-verify', channel: 'signup-channel',
    centerNameAr: 'signup-center-name-ar', centerNameEn: 'signup-center-name-en', slug: 'signup-slug', slugStatus: 'signup-slug-status',
    governorate: 'signup-governorate', studentsRange: 'signup-students-range', password: 'signup-password', complete: 'signup-complete',
    progress: 'signup-progress', enter: 'signup-enter', assistedDone: 'signup-assisted-done',
    /** «لديك مركز مسجّل بالفعل»: a center the verified phone already owns, by position */
    existingCenter: (i: number) => `signup-existing-${i}`,
  },
  /** «اشتراك المركز» on a center host: the page (owner only) and the shell banner slot (W3) */
  subscription: {
    page: 'subscription-page', state: 'subscription-state', plan: 'subscription-plan', daysLeft: 'subscription-days-left',
    /** the summary card: the plan, the state badge, the days left and the dates */
    summary: 'subscription-summary',
    subscribe: 'subscription-subscribe', contact: 'subscription-contact',
    /** center settings → «اشتراك المركز» (the owner's section) and its «عرض اشتراك المركز» */
    settingsSection: 'settings-subscription', settingsLink: 'subscription-page-link',
    banner: 'subscription-banner', bannerAction: 'subscription-banner-action', bannerDismiss: 'subscription-banner-dismiss',
    /* Phase 2 (W4): checkout, billing details, the open invoice, the Pay-at-Fawry card, invoices, cancellation, the paywall */
    period: (p: string) => `subscription-period-${p}`, checkout: 'subscription-checkout', testEnvironment: 'subscription-test-environment',
    details: 'subscription-billing-details', detailsField: (key: string) => `subscription-details-${key}`, detailsSave: 'subscription-details-save',
    openInvoice: 'subscription-open-invoice', pay: 'subscription-pay', refresh: 'subscription-refresh', confirming: 'subscription-confirming',
    reference: 'subscription-reference', referenceCancel: 'subscription-reference-cancel',
    invoices: 'subscription-invoices', invoiceRow: (ref: string) => `subscription-invoice-${ref}`, invoicePdf: (ref: string) => `subscription-invoice-pdf-${ref}`,
    cancel: 'subscription-cancel', cancelConfirm: 'subscription-cancel-confirm', keep: 'subscription-keep',
    paywall: 'subscription-paywall', paywallLogout: 'subscription-paywall-logout',
    /* W4's own (moved here at integration) */
    paid: 'subscription-paid', notice: 'subscription-notice', checkoutCard: 'subscription-checkout-card', changePeriod: 'subscription-change-period',
    referenceNumber: 'subscription-reference-number', cancelReason: 'subscription-cancel-reason', blocked: 'subscription-blocked',
    cancelCard: 'subscription-cancel-card',
    /* cart payments (C0; W1's pages features/subscription/cart/*) */
    cart: {
      continue: 'cart-continue', openOrder: 'cart-open-order', openOrderResume: 'cart-open-order-resume', openOrderChange: 'cart-open-order-change',
      checkout: 'cart-checkout', amount: 'cart-amount', method: (code: string) => `cart-method-${code}`, methodNext: 'cart-method-next',
      cardPage: 'cart-card-page', savedCard: (tokenId: number | string) => `cart-saved-card-${tokenId}`, removeCard: (tokenId: number | string) => `cart-remove-card-${tokenId}`,
      noSavedCards: 'cart-no-saved-cards', addCard: 'cart-add-card', cardReturn: (kind: string) => `cart-card-return-${kind}`, removeCardConfirm: 'cart-remove-card-confirm',
      saveNotice: 'cart-save-notice', pay: 'cart-pay', inProgress: 'cart-in-progress', refreshStatus: 'cart-refresh-status',
      startOver: 'cart-start-over', startOverConfirm: 'cart-start-over-confirm',
      referencePage: 'cart-reference-page', issueReference: 'cart-issue-reference', referenceNumber: 'cart-reference-number', referenceCopy: 'cart-reference-copy',
      referenceExpiry: 'cart-reference-expiry', walletPage: 'cart-wallet-page', walletMode: (m: string) => `cart-wallet-mode-${m}`, walletPhone: 'cart-wallet-phone',
      walletSend: 'cart-wallet-send', walletQr: 'cart-wallet-qr', myfawryPage: 'cart-myfawry-page', myfawryStart: 'cart-myfawry-start', myfawryOpen: 'cart-myfawry-open', myfawryQr: 'cart-myfawry-qr',
      resultPage: 'cart-result-page', resultState: (s: string) => `cart-result-${s}`, retry: 'cart-retry', otherMethod: 'cart-other-method', invoicePdf: 'cart-invoice-pdf',
    },
    /*
     * Phase 10 (W1's screens; T1's cross-cutting e2e drives them): «باقتك», the checkout's plans and packs, «ترقية إلى باقة
     * التعلّم» / «زيادة المساحة» (the prorated quote), «تغيير الباقة عند التجديد», the lines of an order / invoice
     */
    plans: {
      option: (code: string) => `subscription-plan-option-${code}`, addonQty: (code: string) => `subscription-addon-qty-${code}`,
      change: 'subscription-plan-change', addStorage: 'subscription-plan-add-storage', renewal: 'subscription-plan-renewal',
      changeLine: (n: number) => `subscription-change-line-${n}`, changeTotal: 'subscription-change-total', changeConfirm: 'subscription-change-confirm',
      changeBlocked: 'subscription-change-blocked', learningGrace: 'subscription-learning-grace',
      card: 'subscription-plan-card', include: (key: string) => `subscription-plan-include-${key}`, storage: 'subscription-plan-storage',
      storageText: 'subscription-plan-storage-text', packsInForce: 'subscription-plan-packs-in-force', note: (key: string) => `subscription-plan-note-${key}`,
      packs: 'subscription-plan-packs', summary: 'subscription-plan-summary', summaryLine: (kind: string) => `subscription-plan-summary-${kind}`,
      total: 'subscription-plan-total', starts: 'subscription-plan-starts', basicWarning: 'subscription-plan-basic-warning',
      changeDialog: 'subscription-change-dialog', quote: 'subscription-change-quote', quoteRange: 'subscription-change-range', quoteAfter: 'subscription-change-after',
      quoteBlocked: 'subscription-change-quote-blocked', quoteChanged: 'subscription-change-quote-changed', reoffered: 'subscription-change-reoffered',
      renewalKept: 'subscription-change-renewal-kept',
      changeToRenewal: 'subscription-change-to-renewal',
      renewalDialog: 'subscription-renewal-dialog', renewalPeriod: (p: string) => `subscription-renewal-period-${p}`, renewalPrice: 'subscription-renewal-price',
      renewalSave: 'subscription-renewal-save', warnStops: 'subscription-renewal-warn-stops', warnOver: 'subscription-renewal-warn-over',
      lines: 'subscription-lines', line: (n: number) => `subscription-line-${n}`,
    },
  },
  /** the /admin console (W1) */
  admin: {
    /** a page still waiting for its work package */
    placeholder: 'admin-placeholder',
    dashboard: 'admin-dashboard', kpi: (key: string) => `admin-kpi-${key}`, alerts: 'admin-alerts', alertAck: (id: number) => `admin-alert-ack-${id}`,
    subscriptionPanel: 'admin-subscription-panel', override: (action: string) => `admin-override-${action}`, overrideReason: 'admin-override-reason',
    founding: 'admin-founding', trial: 'admin-trial',
    signupApprove: 'admin-signup-approve', signupReject: 'admin-signup-reject',
    leadsBoard: 'admin-leads-board', leadCard: (id: number) => `admin-lead-${id}`, leadColumn: (status: string) => `admin-lead-column-${status}`,
    settingsSave: 'admin-settings-save', settingsField: (key: string) => `admin-setting-${key}`,
    odooPing: 'admin-odoo-ping', odooTestOtp: 'admin-odoo-test-otp',
    staffCreate: 'admin-staff-create', staffRole: 'admin-staff-role',
    /* W1's pages (integration): dashboard */
    funnel: 'admin-funnel', leadsByStatus: 'admin-leads-by-status', webVitals: 'admin-web-vitals', series: 'admin-series',
    /* Phase 7 (P7-B): «حسب المصدر — آخر 30 يومًا» */
    sources: 'admin-sources',
    /* centers: the subscription panel */
    subscriptionState: 'admin-subscription-state', subscriptionMissing: 'subscription-missing', timeline: 'admin-subscription-timeline',
    overrideSubmit: 'admin-override-submit', overrideRefused: 'admin-override-refused',
    /* plans & prices */
    planRow: (id: number) => `admin-plan-${id}`, planPreview: 'admin-plan-preview', previewPeriod: (p: string) => `admin-preview-${p}`,
    priceAdd: 'admin-price-add', pricePeriod: 'admin-price-period', priceAmount: 'admin-price-amount', priceSubmit: 'admin-price-submit',
    priceHistory: 'admin-price-history',
    /* leads */
    leadsExport: 'admin-leads-export', leadConvert: 'admin-lead-convert', leadActivityBody: 'admin-lead-activity-body',
    leadActivityKind: 'admin-lead-activity-kind', leadActivityAdd: 'admin-lead-activity-add', leadTimeline: 'admin-lead-timeline',
    leadStatus: 'admin-lead-status',
    /* signups */
    signupReason: 'admin-signup-reason', signupConfirm: 'admin-signup-confirm', signupApproved: 'admin-signup-approved',
    signupProvisionFailed: 'admin-signup-provision-failed', signupWhatsApp: 'admin-signup-whatsapp',
    /* settings */
    settingsTab: (key: string) => `admin-settings-tab-${key}`, odooPingResult: 'admin-odoo-ping-result', odooTestPhone: 'admin-odoo-test-phone',
    odooTestResult: 'admin-odoo-test-result',
    /* staff */
    staffName: 'admin-staff-name', staffEmail: 'admin-staff-email', staffPhone: 'admin-staff-phone', staffSubmit: 'admin-staff-submit',
    staffPassword: 'admin-staff-password', staffRow: (id: number) => `admin-staff-${id}`, staffMenu: (id: number) => `admin-staff-menu-${id}`,
    staffReset: (id: number) => `admin-staff-reset-${id}`, staffRoleChange: (id: number) => `admin-staff-role-${id}`,
    staffArchive: (id: number) => `admin-staff-archive-${id}`, staffTotpReset: (id: number) => `admin-staff-totp-reset-${id}`,
    /* audit and health */
    auditDetails: 'admin-audit-details', health: (part: string) => `admin-health-${part}`,
    /* Phase 2 (W4): «فواتير الاشتراكات», reports, the readiness checklist, the center panel's invoices */
    billingNav: (key: string) => `admin-billing-nav-${key}`, invoiceAction: (action: string) => `admin-invoice-${action}`,
    invoiceReason: 'admin-invoice-reason', invoiceAmount: 'admin-invoice-amount', invoiceSubmit: 'admin-invoice-submit', invoiceOdoo: 'admin-invoice-odoo',
    invoiceCloseNote: 'admin-invoice-close-note', invoiceRefusal: 'admin-invoice-refusal',
    issueInvoice: 'admin-issue-invoice', centerInvoices: 'admin-center-invoices', invoiceDetail: 'admin-invoice-detail',
    /* cart payments (C0; W2): an order's detail and its actions */
    orderDetail: 'admin-order-detail', orderAction: (action: string) => `admin-order-${action}`, centerOrders: 'admin-center-orders',
    revenue: 'admin-billing-revenue', aging: 'admin-billing-aging', reconciliation: 'admin-billing-reconciliation',
    readiness: 'admin-billing-readiness', readinessItem: (key: string) => `admin-readiness-${key}`,
    /* Phase 2 (A4): two-step verification of the signed-in staff member */
    totpSetup: 'admin-totp-setup', totpCode: 'admin-totp-code', totpConfirm: 'admin-totp-confirm', totpRecovery: 'admin-totp-recovery',
    totpDisable: 'admin-totp-disable',
    /* sales (sales.ts): «تنبيه المبيعات» in «التسجيل الذاتي», a center's «النشاط» card, the dashboard's activation */
    salesAlert: 'admin-sales-alert', salesAlertSave: 'admin-sales-alert-save', salesAlertEnabled: 'admin-sales-alert-enabled',
    salesAlertPhone: 'admin-sales-alert-phone', salesAlertNudges: 'admin-sales-alert-nudges', activityPanel: 'admin-activity-panel', activityRow: (key: string) => `admin-activity-${key}`,
    activation: 'admin-activation',
    /* «منطقة الخطر» of a center (center-wipe.ts): the card, its actions, the dialog, the job panel, the archived banner */
    dangerZone: 'admin-danger-zone', wipeAction: (kind: string) => `admin-wipe-${kind}`, wipeReason: 'admin-wipe-reason',
    wipeSlug: 'admin-wipe-slug', wipeConfirm: 'admin-wipe-confirm', wipeJob: 'admin-wipe-job', wipeStep: (step: string) => `admin-wipe-step-${step}`,
    wipeResume: 'admin-wipe-resume', wipeDump: 'admin-wipe-dump', archivedBanner: 'admin-archived-banner',
    /* «إعادة تهيئة بيانات المركز» in the platform settings (`centerReset.owner`) */
    centerResetSetting: 'admin-center-reset-setting', centerResetOwner: 'admin-center-reset-owner', centerResetSave: 'admin-center-reset-save',
  },
  /** the CMS editor (W2): outline, preview, inspector, top bar, media library */
  cms: {
    pageRow: (id: number) => `cms-page-${id}`, newPage: 'cms-new-page',
    outline: 'cms-outline', section: (id: string) => `cms-section-${id}`, addSection: 'cms-add-section', blockOption: (type: string) => `cms-block-${type}`,
    sectionHide: (id: string) => `cms-section-hide-${id}`, sectionDuplicate: (id: string) => `cms-section-duplicate-${id}`, sectionDelete: (id: string) => `cms-section-delete-${id}`,
    preview: 'cms-preview', device: (w: number) => `cms-device-${w}`, previewLang: (lang: string) => `cms-preview-${lang}`,
    inspector: 'cms-inspector', field: (path: string) => `cms-field-${path}`, copyArabic: (path: string) => `cms-copy-ar-${path}`,
    status: 'cms-status', saved: 'cms-saved', publish: 'cms-publish', publishNow: 'cms-publish-now', schedule: 'cms-schedule',
    history: 'cms-history', restore: (versionNo: number) => `cms-restore-${versionNo}`, shareLink: 'cms-share-link', stale: 'cms-stale',
    mediaUpload: 'cms-media-upload', mediaItem: (id: number) => `cms-media-${id}`, mediaAlt: 'cms-media-alt',
    /* W2's content screens (integration): the content menu, posts, redirects, globals, consent & analytics, system pages */
    nav: (key: string) => `cms-nav-${key}`, newPost: 'cms-new-post', postRow: (id: number) => `cms-post-${id}`, newRedirect: 'cms-new-redirect',
    globalSave: 'cms-global-save', globalPublish: 'cms-global-publish', secret: (key: string) => `cms-secret-${key}`,
    analyticsSave: 'cms-analytics-save', createSystemPage: (kind: string) => `cms-create-${kind}`,
    /** the editor's panes switch below 1100 px («الأقسام» / «المعاينة» / «الخصائص»; «الجولة الإرشادية») */
    panes: 'cms-panes',
  },
  /**
   * «الموقع الإلكتروني» — a center's website builder (Phase 3, W5; the page editor itself reuses TID.cms.* through
   * shared/site-editor). Q3's suites and W5's e2e use these.
   */
  website: {
    nav: (key: string) => `website-nav-${key}`, status: 'website-status', enable: 'website-enable', publishSite: 'website-publish-site',
    viewSite: 'website-view-site', starter: 'website-starter', starterConfirm: 'website-starter-confirm', starterOverwrite: 'website-starter-overwrite',
    theme: (key: string) => `website-theme-${key}`, themeApply: 'website-theme-apply', color: (token: string) => `website-color-${token}`,
    radius: (r: string) => `website-radius-${r}`, fontPair: (f: string) => `website-font-${f}`, contrastIssue: (pair: string) => `website-contrast-${pair}`,
    pageRow: (id: number) => `website-page-${id}`, newPage: 'website-new-page', settingsField: (key: string) => `website-settings-${key}`,
    settingsSave: 'website-settings-save', showFees: 'website-show-fees', showSeats: 'website-show-seats', autoPublish: 'website-auto-publish',
    english: 'website-english', notFoundText: 'website-404-text', unavailableText: 'website-503-text',
    teacherRow: (id: number) => `website-teacher-${id}`, teacherVisible: (id: number) => `website-teacher-visible-${id}`,
    groupRow: (id: number) => `website-group-${id}`, groupVisible: (id: number) => `website-group-visible-${id}`,
    consent: (path: string) => `website-consent-${path}`, canonical: (domainId: number) => `website-canonical-${domainId}`,
    inquiryRow: (id: number) => `website-inquiry-${id}`, inquiryRegister: 'website-inquiry-register', mediaQuota: 'website-media-quota',
    /** an inquiry's page: the actions above it (call, WhatsApp, «تسجيل طالب جديد بهذه البيانات» / «فتح الطالب») */
    inquiryActions: 'website-inquiry-actions',
    /**
     * «الجولة الإرشادية»: the builder's tab strip; a screen's card or list by key (`website-area-<key>`: status, enable,
     * gallery, pages, add-pages, teachers, groups, groups-rules, settings-show, settings-contact, settings-domain); a row's
     * visibility switch and «تعديل» (the same id on every row: the first one is the tour's target); the contrast check
     */
    tabs: 'website-tabs', area: (key: string) => `website-area-${key}`, rowShow: 'website-row-show', rowEdit: 'website-row-edit',
    contrast: 'website-contrast',
  },
  /**
   * «بوابة الطلاب وأولياء الأمور» — the portal's own pages (Phase 4, W6: /portal/**) — Q4's suites and W6's e2e use these.
   * `disabled` = the neutral «البوابة غير مفعّلة لهذا المركز» page (p4-0's placeholder shell already renders it).
   */
  portal: {
    shell: 'portal-shell', disabled: 'portal-disabled', loading: 'portal-loading', lang: 'portal-lang', logout: 'portal-logout',
    phone: 'portal-phone', requestCode: 'portal-request-code', code: 'portal-code', verify: 'portal-verify', resend: 'portal-resend',
    linkLogin: 'portal-link-login', loginError: 'portal-login-error', noOtp: 'portal-no-otp',
    notice: 'portal-notice', noticeAccept: 'portal-notice-accept',
    child: (id: number) => `portal-child-${id}`, tab: (key: string) => `portal-tab-${key}`, section: (key: string) => `portal-section-${key}`,
    nextSession: 'portal-next-session', attendanceRate: 'portal-attendance-rate',
    devices: 'portal-devices', device: (id: number) => `portal-device-${id}`, deviceEnd: (id: number) => `portal-device-end-${id}`,
    endOthers: 'portal-end-others', installHint: 'portal-install-hint', devicesLink: 'portal-devices-link',
    /**
     * «الجولة الإرشادية»: the home's student cards; a student's switcher, head and tab strip; inside a tab (one tab shows at
     * a time, so each id is shared by the tabs): its heading row, its list, a row's status chip, a row's score, «عرض
     * المزيد», a subject card (النتائج), a group card (المواعيد); «الأجهزة»'s list and «تسجيل الخروج من هذا الجهاز»
     */
    children: 'portal-children', switcher: 'portal-switcher', head: 'portal-student-head', tabs: 'portal-tabs',
    panelHead: 'portal-panel-head', rows: 'portal-rows', chip: 'portal-chip', score: 'portal-score', more: 'portal-more',
    subject: 'portal-subject', group: 'portal-group', deviceList: 'portal-devices-list', logoutHere: 'portal-logout-here',
    /** «كتبي» (inventory.ts): one order (by its number) and one free copy (by position) */
    bookOrder: (orderNo: string) => `portal-book-order-${orderNo}`, bookGiven: (i: number) => `portal-book-given-${i}`,
    /** «الجولة الإرشادية»: «كتبي»'s list of orders */
    bookOrders: 'portal-book-orders',
  },
  /** «الكتب والمذكرات» (inventory.ts; features/inventory) */
  inv: {
    /** the printed hand-over slip / walk-in sale (BookSlipDocument) and the print page's «طباعة» */
    slip: 'inv-slip', slipPrint: 'inv-slip-print',
    /** the item form's «المخزون» panel: on hand / available, «طباعة الملصقات», «تسوية» and its dialog */
    stockPanel: 'inv-stock-panel', onHand: 'inv-on-hand', available: 'inv-available', printLabels: 'inv-print-labels',
    adjust: 'inv-adjust', adjustQty: 'inv-adjust-qty', adjustKind: 'inv-adjust-kind', adjustReason: 'inv-adjust-reason', adjustSave: 'inv-adjust-save',
    move: (id: number) => `inv-move-${id}`,
    /** the stock card's figures beside on hand / available, the low-stock flag, the ledger warning, the adjust dialog */
    reserved: 'inv-reserved', reorderLevel: 'inv-reorder-level', stockLow: 'inv-stock-low', stockUnbalanced: 'inv-stock-unbalanced',
    adjustDialog: 'inv-adjust-dialog', adjustKindOption: (kind: string) => `inv-adjust-kind-${kind}`,
    /** /print/labels: the layout, copies, «طباعة», one label (by position) */
    labelsPage: 'inv-labels', labelsLayout: 'inv-labels-layout', labelsCopies: 'inv-labels-copies', labelsPrint: 'inv-labels-print',
    label: (i: number) => `inv-label-${i}`, labelsLayoutOption: (layout: string) => `inv-labels-layout-${layout}`,
    /** «استلام بضاعة»: the scan / search box, a line's quantity and cost (by item), the supplier, the reference, save */
    receive: 'inv-receive', receiveScan: 'inv-receive-scan', receiveQty: (itemId: number) => `inv-receive-qty-${itemId}`,
    receiveCost: (itemId: number) => `inv-receive-cost-${itemId}`, receiveSupplier: 'inv-receive-supplier', receiveReference: 'inv-receive-reference',
    receiveSave: 'inv-receive-save', receiveDone: 'inv-receive-done',
    /** «الجولة الإرشادية»: the «الأصناف المستلمة» card */
    receiveLines: 'inv-receive-lines',
    /** «استلام بضاعة»: a search result (by item), a line (by item) and its remove, the date, the note, «استلام جديد» */
    receiveResult: (itemId: number) => `inv-receive-result-${itemId}`, receiveLine: (itemId: number) => `inv-receive-line-${itemId}`,
    receiveRemove: (itemId: number) => `inv-receive-remove-${itemId}`, receiveDate: 'inv-receive-date', receiveNote: 'inv-receive-note',
    receiveReset: 'inv-receive-reset',
    /** «الجرد»: «جرد جديد», a count, a line's counted box (by line id), save, «ترحيل» */
    counts: 'inv-counts', countNew: 'inv-count-new', count: (id: number) => `inv-count-${id}`, countQty: (lineId: number) => `inv-count-qty-${lineId}`,
    countSave: 'inv-count-save', countPost: 'inv-count-post', countCancel: 'inv-count-cancel',
    /** «جرد جديد»'s dialog: its note and «فتح الجرد»; a count's state; a line (by line id) */
    countNewDialog: 'inv-count-new-dialog', countNewNote: 'inv-count-new-note', countNewSave: 'inv-count-new-save',
    countState: 'inv-count-state', countRequeued: 'inv-count-requeued', countLine: (lineId: number) => `inv-count-line-${lineId}`,
    /** the order page: status, «تسليم», «إلغاء الطلب», «إرجاع», reprint, «إبلاغ بجاهزية الطلب» (wa.me), the return dialog */
    order: 'inv-order', orderStatus: 'inv-order-status', orderDeliver: 'inv-order-deliver', orderCancel: 'inv-order-cancel',
    orderReturn: 'inv-order-return', orderReprint: 'inv-order-reprint', orderNotify: 'inv-order-notify', orderLine: (lineId: number) => `inv-order-line-${lineId}`,
    returnDialog: 'inv-return-dialog', returnQty: (lineId: number) => `inv-return-qty-${lineId}`, returnRestock: 'inv-return-restock',
    returnReason: 'inv-return-reason', returnSave: 'inv-return-save', returnRefund: 'inv-return-refund',
    /** the order page: the student link, the receipt link, «تسليم»'s dialog (method by value, the reference, confirm),
     * «إلغاء الطلب»'s dialog (reason, confirm), the walk-in return's slip */
    orderStudent: 'inv-order-student', orderReceipt: 'inv-order-receipt', deliverDialog: 'inv-deliver-dialog',
    deliverMethod: (method: string) => `inv-deliver-method-${method}`, deliverReference: 'inv-deliver-reference', deliverSave: 'inv-deliver-save',
    cancelDialog: 'inv-cancel-dialog', cancelReason: 'inv-cancel-reason', cancelSave: 'inv-cancel-save', returnSlip: 'inv-return-slip',
    /** «التقارير»: a report tab, the period, a row (by position) */
    reports: 'inv-reports', reportTab: (kind: string) => `inv-report-tab-${kind}`, reportRow: (i: number) => `inv-report-row-${i}`,
    reportFrom: 'inv-report-from', reportTo: 'inv-report-to', reportApply: 'inv-report-apply', reportTruncated: 'inv-report-truncated',
    /** the student page's «الكتب» panel: an order, a free copy to hand over, «طلب جديد» */
    studentPanel: 'inv-student-panel', studentOrder: (id: number) => `inv-student-order-${id}`, studentFree: (itemId: number) => `inv-student-free-${itemId}`,
    preorderNew: 'inv-preorder-new', preorderDialog: 'inv-preorder-dialog', preorderSave: 'inv-preorder-save',
    /** the pre-order dialog: the search, a result / line / quantity / free box (by item), the note */
    preorderSearch: 'inv-preorder-search', preorderResult: (itemId: number) => `inv-preorder-result-${itemId}`,
    preorderLine: (itemId: number) => `inv-preorder-line-${itemId}`, preorderQty: (itemId: number) => `inv-preorder-qty-${itemId}`,
    preorderFree: (itemId: number) => `inv-preorder-free-${itemId}`, preorderNote: 'inv-preorder-note',
  },
  /**
   * «الحسابات» back office (accounting.ts, features/accounting): reports, the chart, treasuries and shifts, the journal,
   * the cash documents' forms / record panel / vouchers, the settings; the goods receipt's «تم الدفع من».
   */
  acc: {
    notAllowed: 'acc-not-allowed', notLive: 'acc-not-live',
    reports: 'acc-reports', reportTab: (kind: string) => `acc-report-tab-${kind}`, reportFrom: 'acc-report-from', reportTo: 'acc-report-to',
    reportDate: 'acc-report-date', reportAccount: 'acc-report-account', reportBy: 'acc-report-by', reportApply: 'acc-report-apply',
    reportExport: 'acc-report-export', reportPrint: 'acc-report-print', reportRow: (i: number) => `acc-report-row-${i}`, reportTotal: 'acc-report-total',
    reportBalanced: 'acc-report-balanced', reportNet: 'acc-report-net', reconcileCheck: (key: string) => `acc-reconcile-${key}`,
    chart: 'acc-chart', chartRow: (id: number) => `acc-chart-row-${id}`, chartAdd: (id: number) => `acc-chart-add-${id}`,
    chartEdit: (id: number) => `acc-chart-edit-${id}`, chartArchive: (id: number) => `acc-chart-archive-${id}`, chartDelete: (id: number) => `acc-chart-delete-${id}`,
    chartInactive: 'acc-chart-inactive', accountDialog: 'acc-account-dialog', accountCode: 'acc-account-code', accountNameAr: 'acc-account-name-ar',
    accountNameEn: 'acc-account-name-en', accountGroup: 'acc-account-group', accountTreasury: 'acc-account-treasury', accountCategory: 'acc-account-category',
    accountPos: 'acc-account-pos', accountSave: 'acc-account-save',
    treasuries: 'acc-treasuries', treasury: (id: number) => `acc-treasury-${id}`, cashTotal: 'acc-cash-total', openShift: (id: number) => `acc-open-shift-${id}`,
    newTransfer: 'acc-new-transfer', allShifts: 'acc-all-shifts',
    transfer: 'acc-transfer', transferFrom: 'acc-transfer-from', transferTo: 'acc-transfer-to', transferAmount: 'acc-transfer-amount',
    transferDate: 'acc-transfer-date', transferNote: 'acc-transfer-note', transferSave: 'acc-transfer-save',
    shift: 'acc-shift', shiftState: 'acc-shift-state', shiftExpected: 'acc-shift-expected', shiftLine: (i: number) => `acc-shift-line-${i}`,
    shiftPrint: 'acc-shift-print', shiftClose: 'acc-shift-close', shiftCounted: 'acc-shift-counted', shiftReason: 'acc-shift-reason',
    shiftHandover: 'acc-shift-handover', shiftCloseSave: 'acc-shift-close-save', shiftVariance: 'acc-shift-variance',
    journal: 'acc-journal', journalNew: 'acc-journal-new', journalList: 'acc-journal-list', journalEntry: (id: number) => `acc-journal-entry-${id}`,
    entry: 'acc-entry', entryLine: (i: number) => `acc-entry-line-${i}`, entrySource: 'acc-entry-source', entryReverse: 'acc-entry-reverse',
    entryReversal: 'acc-entry-reversal', reverseReason: 'acc-reverse-reason', reverseSave: 'acc-reverse-save',
    manual: 'acc-manual', manualDate: 'acc-manual-date', manualMemo: 'acc-manual-memo', manualLine: (i: number) => `acc-manual-line-${i}`,
    manualAccount: (i: number) => `acc-manual-account-${i}`, manualDebit: (i: number) => `acc-manual-debit-${i}`, manualCredit: (i: number) => `acc-manual-credit-${i}`,
    manualAddLine: 'acc-manual-add-line', manualRemove: (i: number) => `acc-manual-remove-${i}`, manualTotals: 'acc-manual-totals', manualSave: 'acc-manual-save',
    docNew: (kind: string) => `acc-new-${kind}`, docCategory: 'acc-doc-category', docAmount: 'acc-doc-amount', docDate: 'acc-doc-date',
    docTreasury: 'acc-doc-treasury', docParty: 'acc-doc-party', docNote: 'acc-doc-note', docAttach: 'acc-doc-attach', docSave: 'acc-doc-save',
    docDone: 'acc-doc-done', docPending: 'acc-doc-pending',
    docPanel: 'acc-doc-panel', docState: 'acc-doc-state', docApprove: 'acc-doc-approve', docVoid: 'acc-doc-void', docVoidReason: 'acc-doc-void-reason',
    docVoidCashReturned: 'acc-doc-void-cash-returned', docVoidSave: 'acc-doc-void-save', docPrint: 'acc-doc-print', docAttachment: 'acc-doc-attachment',
    docEntry: 'acc-doc-entry', shiftPanel: 'acc-shift-panel',
    voucher: 'acc-voucher', voucherTitle: 'acc-voucher-title', voucherNo: 'acc-voucher-no', voucherPrint: 'acc-voucher-print',
    settings: 'acc-settings', settingsMethod: (method: string) => `acc-settings-method-${method}`, settingsRequireShift: 'acc-settings-require-shift',
    settingsLimit: 'acc-settings-limit', settingsSave: 'acc-settings-save', settingsBackfill: 'acc-settings-backfill',
    receivePaidFrom: 'acc-receive-paid-from',
    /**
     * the go-live step «بدء الحسابات» (/accounting/settings): a treasury's real balance, its difference, the total, the note,
     * confirm; the last reconciliation and its checks, «أوقفت التحصيل النقدي أثناء العد», «أبدأ رغم الفروق»
     */
    goLive: 'acc-go-live', goLiveStage: 'acc-go-live-stage', goLiveBalance: (accountId: number) => `acc-go-live-balance-${accountId}`,
    goLiveDiff: (accountId: number) => `acc-go-live-diff-${accountId}`, goLiveTotal: 'acc-go-live-total', goLiveNote: 'acc-go-live-note',
    goLiveSubmit: 'acc-go-live-submit', goLiveConfirm: 'acc-go-live-confirm', goLiveRecon: 'acc-go-live-recon',
    goLiveCheck: (key: string) => `acc-go-live-check-${key}`, goLiveCashStopped: 'acc-go-live-cash-stopped', goLiveAcknowledge: 'acc-go-live-acknowledge',
    /** a cashier's form: the drawer of their open shift, today (no pickers), or the hint without a shift */
    docOwnShift: 'acc-doc-own-shift', docNoShift: 'acc-doc-no-shift',
    /** the reconciliation tab: when it last ran, «تشغيل المطابقة الآن» */
    reconcileAt: 'acc-reconcile-at', reconcileRun: 'acc-reconcile-run',
    /** an approver's own pending expense: no «اعتماد» (no self-approval) */
    docSelfApproval: 'acc-doc-self-approval',
    /** the trial balance: the last reconciliation failed (a link to «مطابقة الحسابات») */
    reconcileAlert: 'acc-reconcile-alert',
    /* ACC-2 */
    /** «الموردون وفواتيرهم» (/accounting/vendors) */
    vendors: 'acc-vendors', vendorRow: (id: number) => `acc-vendor-row-${id}`, vendorsTotal: 'acc-vendors-total', vendorsBills: 'acc-vendors-bills',
    vendorsNewBill: 'acc-vendors-new-bill', vendorsPay: 'acc-vendors-pay', vendorsAdd: 'acc-vendors-add', vendorsSearch: 'acc-vendors-search',
    /** a vendor's page (/accounting/vendors/:id): balance, open bills, advances, the statement */
    vendor: 'acc-vendor', vendorBalance: 'acc-vendor-balance', vendorOpenBills: 'acc-vendor-open-bills', vendorAdvance: 'acc-vendor-advance',
    vendorApplyAdvance: 'acc-vendor-apply-advance', vendorStatement: 'acc-vendor-statement', vendorNewBill: 'acc-vendor-new-bill', vendorPay: 'acc-vendor-pay',
    /** «فاتورة مورد جديدة» (/accounting/vendor-bills/new) */
    billNew: 'acc-bill-new', billVendor: 'acc-bill-vendor', billKind: (kind: string) => `acc-bill-kind-${kind}`, billReceipt: (id: number) => `acc-bill-receipt-${id}`,
    billGrni: 'acc-bill-grni', billAmount: 'acc-bill-amount', billVariance: 'acc-bill-variance', billLine: (i: number) => `acc-bill-line-${i}`,
    billLineAccount: (i: number) => `acc-bill-line-account-${i}`, billLineAmount: (i: number) => `acc-bill-line-amount-${i}`, billAddLine: 'acc-bill-add-line',
    billRemoveLine: (i: number) => `acc-bill-remove-line-${i}`, billDate: 'acc-bill-date', billDue: 'acc-bill-due', billReference: 'acc-bill-reference',
    billNote: 'acc-bill-note', billAttach: 'acc-bill-attach', billSave: 'acc-bill-save', billNoReceipts: 'acc-bill-no-receipts',
    /** «سداد مورد» (/accounting/vendor-payments/new) */
    payNew: 'acc-pay-new', payVendor: 'acc-pay-vendor', payAmount: 'acc-pay-amount', payTreasury: 'acc-pay-treasury', payDate: 'acc-pay-date',
    payReference: 'acc-pay-reference', payNote: 'acc-pay-note', payBill: (id: number) => `acc-pay-bill-${id}`, payAuto: 'acc-pay-auto',
    payUnallocated: 'acc-pay-unallocated', paySave: 'acc-pay-save', payNoBills: 'acc-pay-no-bills',
    /** a vendor bill's / payment's record page panel */
    vendorDocPanel: 'acc-vendor-doc-panel', vendorDocState: 'acc-vendor-doc-state', vendorDocVoid: 'acc-vendor-doc-void',
    vendorDocAllocations: 'acc-vendor-doc-allocations', vendorDocLines: 'acc-vendor-doc-lines', vendorDocVendor: 'acc-vendor-doc-vendor',
    vendorDocEntry: 'acc-vendor-doc-entry', vendorDocAttachment: 'acc-vendor-doc-attachment', vendorDocPrint: 'acc-vendor-doc-print',
    /** «أعمار الديون» (/accounting/aging) */
    aging: 'acc-aging', agingTab: (kind: string) => `acc-aging-tab-${kind}`, agingGroup: 'acc-aging-group', agingTeacher: 'acc-aging-teacher',
    agingGrade: 'acc-aging-grade', agingRow: (i: number) => `acc-aging-row-${i}`, agingTotal: 'acc-aging-total', agingExport: 'acc-aging-export',
    agingPrint: 'acc-aging-print', agingLedger: 'acc-aging-ledger',
    /** «الميزانية» (/accounting/balance-sheet) */
    balanceSheet: 'acc-balance-sheet', bsDate: 'acc-bs-date', bsCompare: 'acc-bs-compare', bsApply: 'acc-bs-apply', bsRow: (key: string) => `acc-bs-row-${key}`,
    bsTotal: (section: string) => `acc-bs-total-${section}`, bsBalanced: 'acc-bs-balanced', bsResult: 'acc-bs-result', bsExport: 'acc-bs-export', bsPrint: 'acc-bs-print',
    /** «إقفال الفترة» (/accounting/period-lock) */
    periodLock: 'acc-period-lock', lockCurrent: 'acc-lock-current', lockDate: 'acc-lock-date', lockChecks: 'acc-lock-checks', lockSave: 'acc-lock-save',
    lockConfirm: 'acc-lock-confirm', lockUnlock: 'acc-lock-unlock', lockReason: 'acc-lock-reason', lockHistory: 'acc-lock-history',
    /** «الأرصدة الافتتاحية» (/accounting/opening) */
    opening: 'acc-opening', openingDate: 'acc-opening-date', openingVendor: (i: number) => `acc-opening-vendor-${i}`,
    openingVendorAmount: (i: number) => `acc-opening-vendor-amount-${i}`, openingAddVendor: 'acc-opening-add-vendor', openingLine: (i: number) => `acc-opening-line-${i}`,
    openingLineAccount: (i: number) => `acc-opening-line-account-${i}`, openingLineDebit: (i: number) => `acc-opening-line-debit-${i}`,
    openingLineCredit: (i: number) => `acc-opening-line-credit-${i}`, openingAddLine: 'acc-opening-add-line', openingBalance: 'acc-opening-balance',
    openingSave: 'acc-opening-save', openingRuns: 'acc-opening-runs', openingMemo: 'acc-opening-memo',
    openingUnbilled: (i: number) => `acc-opening-unbilled-${i}`,
  },
  /**
   * Staff side of the portal (Phase 4, W7): the center-settings section «بوابة الطلاب وأولياء الأمور», the student page's
   * «البوابة» tab (the engine form extension `portal`), the console's availability section.
   */
  portalAdmin: {
    section: 'portal-admin-section', enable: 'portal-admin-enable', acceptNotice: 'portal-admin-accept-notice', notice: 'portal-admin-notice',
    field: (key: string) => `portal-admin-field-${key}`, sectionToggle: (key: string) => `portal-admin-section-${key}`, save: 'portal-admin-save',
    endAll: 'portal-admin-end-all', portalUrl: 'portal-admin-url',
    panel: 'portal-panel', phoneRow: (i: number) => `portal-phone-${i}`, addContact: 'portal-add-contact', contactPhone: 'portal-contact-phone',
    contactRelation: 'portal-contact-relation', contactSave: 'portal-contact-save', removeContact: (id: number) => `portal-remove-contact-${id}`,
    block: (i: number) => `portal-block-${i}`, unblock: (id: number) => `portal-unblock-${id}`, blockReason: 'portal-block-reason',
    link: (i: number) => `portal-link-${i}`, linkUrl: 'portal-link-url', linkQr: 'portal-link-qr', linkWhatsapp: 'portal-link-whatsapp', linkCopy: 'portal-link-copy',
    endSessions: (identityId: number) => `portal-end-sessions-${identityId}`,
    consoleSection: 'portal-console-section', consoleAll: 'portal-console-all', consoleTenants: 'portal-console-tenants',
    endStudentSessions: 'portal-end-student-sessions', phoneActions: (i: number) => `portal-phone-actions-${i}`, blockConfirm: 'portal-block-confirm',
    agree: 'portal-admin-agree', state: 'portal-admin-state', moneyWarning: 'portal-admin-money-warning',
    erase: (i: number) => `portal-erase-${i}`, eraseReason: 'portal-erase-reason', eraseBlock: 'portal-erase-block',
    eraseContacts: 'portal-erase-contacts', eraseConfirm: 'portal-erase-confirm', eraseResult: 'portal-erase-result', eraseDone: 'portal-erase-done',
    /** a block of the settings section: 'enable' (the switch and the link), 'who', 'show', 'otp', 'devices' */
    part: (key: string) => `portal-admin-part-${key}`,
  },
} as const;
