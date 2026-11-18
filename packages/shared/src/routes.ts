/** API route constants (all under /api; `/internal/*` is never proxied by Caddy). */
export const API = {
  boot: '/api/boot',
  /** the boot of a `/portal/**` page: + BootResponse.portalConfig while the portal is open (Phase 4) */
  bootPortal: '/api/boot?portal=1',
  health: '/api/public/health',
  auth: {
    login: '/api/auth/login',
    refresh: '/api/auth/refresh',
    logout: '/api/auth/logout',
    me: '/api/auth/me',
    changePassword: '/api/auth/change-password',
    /**
     * «نسيت كلمة المرور؟» of a center OWNER (owner-reset.ts): public, center hosts only, `X-ECMS: 1` + a same-host
     * Origin. request: OwnerResetRequest → OwnerResetRequestResponse (the same answer for every number); confirm:
     * OwnerResetConfirmRequest → OwnerResetConfirmResponse.
     */
    passwordReset: {
      request: '/api/auth/password-reset/request',
      confirm: '/api/auth/password-reset/confirm',
    },
    /**
     * Two-step verification «التحقق بخطوتين» of the platform staff (A4, Phase 2; DTOs PlatformTotp* in platform-console.ts).
     * Any host, signed in; the handlers answer 403 totp_platform_only on a center host. Mandatory for the roles of
     * TOTP_REQUIRED_ROLES (owner, accounting) before billing goes live (readiness item `totp_enrolled`).
     */
    totp: {
      /** GET (PlatformTotpStatus) */
      status: '/api/auth/totp',
      /** POST (PlatformTotpSetupResponse): a new pending secret (sealed), shown once as text and an otpauth:// URI */
      setup: '/api/auth/totp/setup',
      /** POST PlatformTotpConfirmRequest (PlatformTotpRecoveryCodes): the first code turns it on; the recovery codes are shown once */
      confirm: '/api/auth/totp/confirm',
      /** POST PlatformTotpDisableRequest (204): the password and a current code */
      disable: '/api/auth/totp/disable',
      /** POST PlatformTotpConfirmRequest (PlatformTotpRecoveryCodes): new recovery codes (the old ones stop working) */
      recoveryCodes: '/api/auth/totp/recovery-codes',
    },
  },
  /**
   * «إعادة تهيئة بيانات المركز» of the center's OWNER (center-wipe.ts): center hosts, signed in, the owner only, behind the
   * platform setting `centerReset.owner`. info: GET CenterResetInfo; code: POST CenterResetCodeRequest →
   * CenterResetCodeResponse (a one-time code to the owner's own mobile); confirm: POST CenterResetConfirmRequest → 202
   * CenterResetConfirmResponse (the reset starts; every session ends).
   */
  centerReset: {
    info: '/api/center-reset',
    code: '/api/center-reset/code',
    confirm: '/api/center-reset/confirm',
  },
  m: (model: string) => `/api/m/${model}`,
  search: (model: string) => `/api/m/${model}/search`,
  readGroup: (model: string) => `/api/m/${model}/read_group`,
  nameSearch: (model: string) => `/api/m/${model}/name_search`,
  record: (model: string, id: number | string) => `/api/m/${model}/${id}`,
  bulk: (model: string) => `/api/m/${model}/bulk`,
  export: (model: string) => `/api/m/${model}/export`,
  importUpload: (model: string) => `/api/m/${model}/import`,
  importTemplate: (model: string) => `/api/m/${model}/import/template`,
  importSheet: (jobId: string) => `/api/import/${jobId}/sheet`,
  importValidate: (jobId: string) => `/api/import/${jobId}/validate`,
  importCommit: (jobId: string) => `/api/import/${jobId}/commit`,
  importErrors: (jobId: string) => `/api/import/${jobId}/errors.xlsx`,
  settings: {
    me: '/api/settings/me', center: '/api/settings/center', domains: '/api/settings/domains', verifyDomain: (id: number) => `/api/settings/domains/${id}/verify`,
    /** PUT multipart `file` (CenterSettings), DELETE (CenterSettings); settings:center. Limits: LOGO_LIMITS */
    centerLogo: '/api/settings/center/logo',
  },
  /** GET the center's logo bytes (no sign-in, center host); `?v=<etag>` = cached for a year. 404 when there is none */
  publicLogo: '/api/public/center-logo',
  /** GET PublicReceiptData (no sign-in, center host, throttled); the QR on a receipt opens `/r/<token>` in the web app */
  publicReceipt: (token: string) => `/api/public/receipts/${token}`,
  /** GET PublicResultsData (no sign-in, center host, throttled): the student's results page `/s/<token>` (marks.ts) */
  publicResults: (token: string) => `/api/public/results/${token}`,
  users: {
    password: (id: number) => `/api/users/${id}/password`, roles: (id: number) => `/api/users/${id}/roles`,
    /**
     * «الملف الشخصي» of another user (user:update; people.ts): GET (MyProfile); PUT multipart `v256` + `v64` (MyProfile;
     * AVATAR_LIMITS); DELETE (MyProfile). An owner's photo: owners only (403 owner_only)
     */
    avatar: (id: number) => `/api/users/${id}/avatar`,
    /** PUT UserAvatarConsentRequest (MyProfile): «بموافقة المدرس» — 409 avatar_consent_no_teacher / _no_photo */
    avatarConsent: (id: number) => `/api/users/${id}/avatar/consent`,
  },
  /**
   * The signed-in center user's own name and photo («إعداداتي»; people.ts; center hosts, never a kiosk account):
   * profile: GET (MyProfile), PATCH MyProfilePatch (MyProfile; open in read_only); avatar: PUT multipart `v256` + `v64`
   * (MyProfile; 402 in read_only), DELETE (MyProfile; open in read_only).
   */
  me: { profile: '/api/me/profile', avatar: '/api/me/avatar' },
  groups: { enroll: (id: number) => `/api/groups/${id}/enroll`, generateSessions: (id: number) => `/api/groups/${id}/sessions/generate` },
  attendance: {
    day: '/api/attendance/day',
    sheet: (sessionId: number) => `/api/sessions/${sessionId}/sheet`,
    save: (sessionId: number) => `/api/sessions/${sessionId}/attendance`,
    /** GET ?studentId=… or ?code=… (GuestCheckResponse) */
    guestCheck: (sessionId: number) => `/api/sessions/${sessionId}/guest-check`,
    /** PATCH { lessonNo, topic } (SessionLessonResponse) */
    lesson: (sessionId: number) => `/api/sessions/${sessionId}/lesson`,
    /** DELETE: take a guest's mark off the sheet (204; 409 member_not_removable for a member) */
    removeGuest: (sessionId: number, studentId: number) => `/api/sessions/${sessionId}/attendance/${studentId}`,
    /** POST CheckInRequest (CheckInResponse): one student's check-in on a session of today; attendance:mark (pos.ts) */
    checkIn: (sessionId: number) => `/api/sessions/${sessionId}/check-in`,
    /** PATCH StudentSessionMarksRequest (StudentSessionMarksResponse): one student's session marks; attendance:mark */
    studentMarks: (sessionId: number, studentId: number) => `/api/sessions/${sessionId}/attendance/${studentId}/marks`,
  },
  /** the reception screen «شاشة الاستقبال» (types in pos.ts); any of POS_PERMS unless said otherwise */
  pos: {
    /** GET ?q= (PosLookupResponse): code, national ID, phone, name; the card inline when exactly one student matches */
    lookup: '/api/pos/lookup',
    /** GET (PosStudentCard) */
    student: (studentId: number) => `/api/pos/students/${studentId}`,
    /** GET ?date=YYYY-MM-DD (CashierSummary, default today): «ملخص اليوم»; payment:collect or payment:refund, never teacher-limited */
    summary: '/api/pos/summary',
  },
  /**
   * «الكتب والمذكرات» (inventory.ts; never a teacher-limited user). The lists and the item / supplier forms are the
   * generic engine (`/api/m/inv-*`); these move stock and money.
   */
  inventory: {
    /** GET ?q=&barcode= (PosBookItem[]): the POS catalog search / a scanned barcode; book:sell */
    posCatalog: '/api/inventory/pos/catalog',
    /** GET (PosBooksCard): the student's free copies, items and orders on the «الكتب» tab; book:sell */
    posStudent: (studentId: number) => `/api/inventory/pos/students/${studentId}`,
    /** POST CheckoutRequest + Idempotency-Key (CheckoutResponse); book:sell (+ payment:collect when paid / walk-in) */
    checkout: '/api/inventory/checkout',
    /** POST PreOrderRequest (InvOrderDto): a pre-order; book:sell */
    orders: '/api/inventory/orders',
    /** GET (InvOrderDto); inv-order:read or book:sell */
    order: (id: number) => `/api/inventory/orders/${id}`,
    /** POST DeliverRequest + Idempotency-Key (CheckoutResponse): «تسليم» a ready order */
    deliver: (id: number) => `/api/inventory/orders/${id}/deliver`,
    /** POST CancelOrderRequest (InvOrderDto) */
    cancel: (id: number) => `/api/inventory/orders/${id}/cancel`,
    /** POST ReturnRequest + Idempotency-Key (ReturnResponse); book:return */
    returnOrder: (id: number) => `/api/inventory/orders/${id}/return`,
    /** GET (BookSlipData): the hand-over slip or the walk-in sale («إيصال بيع») of an order; ?cashSaleId= a walk-in return */
    slip: (id: number) => `/api/inventory/orders/${id}/slip`,
    /** GET (StudentBooks): the student page's «الكتب»; student:read + book:sell | inv-order:read */
    studentBooks: (studentId: number) => `/api/inventory/students/${studentId}/books`,
    /** POST GoodsReceiptRequest (GoodsReceiptResponse): «استلام بضاعة»; stock:manage */
    receipts: '/api/inventory/receipts',
    /** POST StockAdjustRequest (ItemStockCard): «تسوية» / «إعدام تالف»; stock:manage */
    adjust: '/api/inventory/adjustments',
    /** POST CountCreateRequest (InvCountDto); stock:manage */
    counts: '/api/inventory/counts',
    /** GET (InvCountDto) · PUT CountLinesRequest (InvCountDto); stock:manage */
    count: (id: number) => `/api/inventory/counts/${id}`,
    /** POST (InvCountDto): post the counted lines as `count` moves; stock:manage */
    postCount: (id: number) => `/api/inventory/counts/${id}/post`,
    /** POST (InvCountDto): cancel an open count; stock:manage */
    cancelCount: (id: number) => `/api/inventory/counts/${id}/cancel`,
    /** GET (ItemStockCard): the item form's «المخزون» panel; inv-item:read */
    itemCard: (itemId: number) => `/api/inventory/items/${itemId}/card`,
    /** GET ?ids=1,2&copies=n (LabelItem[]): /print/labels; inv-item:read */
    labels: '/api/inventory/labels',
    /** GET ?from=&to= (InvReport): stock | sales | free | low | moves; inv-item:read (cost columns with report:finance) */
    report: (kind: string) => `/api/inventory/reports/${kind}`,
  },
  /**
   * «الحسابات» (accounting.ts, docs/ACCOUNTING.md; never a teacher-limited user). The lists of the documents, shifts
   * and journal are the generic engine (`/api/m/expense`, `income`, `cash-transfer`, `cash-session`, `acc-entry`,
   * `acc-line`, `acc-account`); these post.
   */
  acc: {
    /** GET (AccSettings): acc:read | acc:journal | settings:center · PUT AccSettingsUpdate: acc:journal | settings:center */
    settings: '/api/acc/settings',
    /** GET (AccOptions): the cash forms' treasuries and categories; any cash permission */
    options: '/api/acc/options',
    /** GET (AccAccountDto[], the whole chart; balances with acc:read) · POST AccAccountInput (acc:journal) */
    accounts: '/api/acc/accounts',
    /** PATCH Partial<AccAccountInput> · DELETE (acc:journal; system accounts and used ones refuse) */
    account: (id: number) => `/api/acc/accounts/${id}`,
    /** POST {active} (acc:journal): archive / restore */
    archiveAccount: (id: number) => `/api/acc/accounts/${id}/archive`,
    /** GET (CurrentShift): the user's open shift (or today's last) and the drawers; cash:shift */
    currentShift: '/api/acc/shifts/current',
    /** POST ShiftOpenRequest (ShiftDto); cash:shift */
    openShift: '/api/acc/shifts',
    /** POST ShiftCloseRequest (ShiftReport); its cashier (cash:shift) or acc:journal */
    closeShift: (id: number) => `/api/acc/shifts/${id}/close`,
    /** GET (ShiftReport); its cashier or acc:read */
    shiftReport: (id: number) => `/api/acc/shifts/${id}/report`,
    /** POST ExpenseRequest + Idempotency-Key (CashDocResponse); expense:create */
    expenses: '/api/acc/expenses',
    /** POST (CashDocResponse); expense:approve */
    approveExpense: (id: number) => `/api/acc/expense/${id}/approve`,
    /** POST IncomeRequest + Idempotency-Key (CashDocResponse); income:create */
    income: '/api/acc/income',
    /** POST TransferRequest + Idempotency-Key (CashDocResponse); in / out at the POS: cash:shift; transfer: cash:transfer */
    transfers: '/api/acc/transfers',
    /** POST VoidDocRequest (CashDocResponse): void an expense (expense:approve), income (acc:journal) or transfer (cash:transfer) */
    voidDoc: (kind: 'expense' | 'income' | 'transfer', id: number) => `/api/acc/${kind}/${id}/void`,
    /** GET (CashVoucherData): the printable voucher; its recorder or acc:read */
    voucher: (kind: 'expense' | 'income' | 'transfer', id: number) => `/api/acc/${kind}/${id}/voucher`,
    /** POST multipart `file` (image / PDF) → {id}: an expense's photo or receipt; expense:create */
    attachments: '/api/acc/attachments',
    /** GET the attachment's bytes; expense:read | acc:read */
    attachment: (id: number) => `/api/acc/attachments/${id}`,
    /** GET (AccEntryDto); acc:read */
    entry: (id: number) => `/api/acc/entries/${id}`,
    /** POST ManualJournalRequest + Idempotency-Key (AccEntryDto); acc:journal */
    journals: '/api/acc/journals',
    /** POST {reason} (AccEntryDto: the reversal); acc:journal — manual journals only */
    reverseJournal: (id: number) => `/api/acc/journals/${id}/reverse`,
    /** GET ?from&to&accountId&by&date[&format=xlsx] (the report's DTO, or an Excel file); acc:read */
    report: (kind: string) => `/api/acc/reports/${kind}`,
    /** GET (AccDashboard); acc:read */
    dashboard: '/api/acc/dashboard',
    /** GET (AccGoLiveState): acc:read | acc:journal · POST AccGoLiveRequest (AccSettings): acc:journal — the go-live step */
    goLive: '/api/acc/go-live',
    /** POST (AccReconciliation): run the reconciliation now and store it; acc:journal (GET report('reconciliation') reads the stored one) */
    reconcile: '/api/acc/reconcile',
    /* ACC-2 (docs/ACCOUNTING.md §16–§20) */
    /** GET (VendorSummary[]): every vendor with its balance; acc:read | vendor-bill:read | vendor-payment:read */
    vendors: '/api/acc/vendors',
    /** GET (VendorOpenItems): open bills, advances, unbilled receipts; vendor-bill:create | vendor-payment:create | acc:read */
    vendorOpen: (id: number) => `/api/acc/vendors/${id}/open`,
    /** POST (VendorOpenItems): apply the vendor's unallocated payments to its open bills, oldest first; vendor-payment:create */
    vendorAllocate: (id: number) => `/api/acc/vendors/${id}/allocate`,
    /** POST VendorBillRequest + Idempotency-Key (VendorDocResponse); vendor-bill:create */
    vendorBills: '/api/acc/vendor-bills',
    /** GET (VendorBillDto); vendor-bill:read | acc:read */
    vendorBill: (id: number) => `/api/acc/vendor-bills/${id}`,
    /** POST {reason} (VendorDocResponse): the reversal; its payments' allocations become the vendor's advance; vendor-bill:delete */
    voidVendorBill: (id: number) => `/api/acc/vendor-bills/${id}/void`,
    /** POST VendorPaymentRequest + Idempotency-Key (VendorDocResponse); vendor-payment:create */
    vendorPayments: '/api/acc/vendor-payments',
    /** GET (VendorPaymentDto); vendor-payment:read | acc:read */
    vendorPayment: (id: number) => `/api/acc/vendor-payments/${id}`,
    /** POST {reason} (VendorDocResponse): the reversal (cash side as a cash document's void); vendor-payment:delete */
    voidVendorPayment: (id: number) => `/api/acc/vendor-payments/${id}/void`,
    /** GET ?date (PeriodLockState): acc:read | acc:close · POST PeriodLockRequest (PeriodLockState): acc:close; back / clear: the owner */
    periodLock: '/api/acc/period-lock',
    /** GET (OpeningState) · POST OpeningRequest + Idempotency-Key (OpeningResponse): acc:journal */
    opening: '/api/acc/opening',
  },
  /** the self check-in device «جهاز الحضور الذاتي» (pos.ts) */
  kiosk: {
    /** POST KioskCheckInRequest (KioskCheckInResult, always 200); kiosk:checkin, POS_LIMITS.kioskPerMinute */
    checkIn: '/api/kiosk/check-in',
  },
  /** GET ?ids=1,2,3 | ?groupId= (StudentCardsResponse): «طباعة بطاقة الطالب» / «طباعة بطاقات الطلاب»; student:read */
  cards: '/api/students/cards',
  /** «ابدأ مركزك خطوة بخطوة» (onboarding.ts; center host) */
  onboarding: {
    /** GET (OnboardingState): the owner only (403 owner_only) */
    state: '/api/onboarding',
    /** POST (OnboardingState): «إخفاء القائمة», for good; the owner only */
    dismiss: '/api/onboarding/dismiss',
    /** POST (204): the cards page's «طباعة» was pressed (the `cards` step); student:read */
    cardsPrinted: '/api/onboarding/cards-printed',
  },
  /**
   * «الموقع الإلكتروني» — a center's own website (Phase 3, site/center-dto.ts; A5's endpoints, W5's builder). Center
   * hosts only. `site:edit` unless noted; publish needs `site:publish`; the teacher / group public tabs also need
   * teacher:update / group:update. Drafts use `If-Match: "<draftRev>"` (409 cms_stale_draft) like the CMS. The
   * inquiries «طلبات الالتحاق» are the engine model `site-inquiry` (API.m('site-inquiry')…).
   */
  website: {
    /** GET (CenterSiteStatus): enabled / published / versions / the media quota */
    status: '/api/website/status',
    /** GET (CenterSiteSettingsDto) · PUT CenterSiteSettingsWrite + If-Match (CenterSiteSettingsDto) */
    settings: '/api/website/settings',
    /** GET (CenterSitePageListItem[]) · POST CenterCreatePageRequest (CenterSitePageDto): a custom page (≤ 20) */
    pages: '/api/website/pages',
    /** DELETE (204): archive a custom page (fixed pages cannot be deleted) */
    page: (id: number) => `/api/website/pages/${id}`,
    /** GET (CenterSitePageDto) · PUT CenterSavePageDraftRequest + If-Match (CmsSaveDraftResponse & {draft?}) */
    pageDraft: (id: number) => `/api/website/pages/${id}/draft`,
    /** POST CenterPublishRequest (CenterPublishResponse): site:publish; 422 site_publish_invalid with CenterPublishIssue[] */
    pagePublish: (id: number) => `/api/website/pages/${id}/publish`,
    /** GET (CmsVersionDto[]) */
    pageVersions: (id: number) => `/api/website/pages/${id}/versions`,
    /** POST: copy a version into the draft (not published until «نشر») */
    pageRestore: (id: number, versionNo: number) => `/api/website/pages/${id}/versions/${versionNo}/restore`,
    /** POST (CmsPreviewTokenResponse): the editor's 5-minute iframe token — `/__preview/<token>` on THIS center's host */
    pagePreviewToken: (id: number) => `/api/website/pages/${id}/preview-token`,
    /** POST (CmsPreviewTokenResponse): the 24-hour «معاينة على الهاتف» link */
    pageShareLink: (id: number) => `/api/website/pages/${id}/share-link`,
    /** POST CenterSitePublishRequest (CenterPublishResponse): site:publish — republish the settings / theme and rebuild the snapshot (also turns the site off when `enabled` is false); `{rollback: true}` = the previous snapshot as a new version */
    publish: '/api/website/publish',
    /** GET (CenterMediaDto[]; `?before=&q=`) · POST multipart CMS_MEDIA_UPLOAD_FIELDS (CenterMediaDto); 409 site_media_quota */
    media: '/api/website/media',
    /** PATCH CmsMediaUploadMeta (CenterMediaDto) · DELETE (409 cms_media_in_use) */
    mediaItem: (id: number) => `/api/website/media/${id}`,
    /** POST CmsYoutubePosterRequest (CenterMediaDto) */
    youtubePoster: '/api/website/media/youtube-poster',
    /**
     * SEO-B: GET the bytes of an item's narrowest stored variant at least CENTER_THUMB_WIDTH wide (site:edit; same-origin
     * for the builder's canvas) · POST multipart `w320` (CenterMediaDto): the 320 px WebP of an item uploaded before it existed
     */
    mediaThumb: (id: number) => `/api/website/media/${id}/thumb`,
    /** SEO-B: PUT multipart `i128` / `i180` / `i256` + field `logoSha` (204): the logo's PNG icons; 409 site_logo_changed */
    logoIcons: '/api/website/logo-icons',
    /** SEO-B: GET (CenterSeoReadiness): the builder's «جاهزية محركات البحث» card (site:read) */
    seo: '/api/website/seo',
    /** GET: every teacher with its public profile state (TeacherProfileDto[]) */
    teachers: '/api/website/teachers',
    /** GET|PUT TeacherProfileWrite (TeacherProfileDto): teacher:update + site:edit */
    teacher: (teacherId: number) => `/api/website/teachers/${teacherId}`,
    /** GET: every group with its public state (GroupPublicDto[]) */
    groups: '/api/website/groups',
    /** GET|PUT GroupPublicWrite (GroupPublicDto): group:update + site:edit */
    group: (groupId: number) => `/api/website/groups/${groupId}`,
    /** POST CenterStarterRequest (CenterStarterResponse): the starter site as drafts */
    starter: '/api/website/starter',
    /** GET (SiteInquiryStudentPrefill): «تسجيل طالب جديد بهذه البيانات» — the student form's values; site-inquiry:read */
    inquiryPrefill: (id: number) => `/api/website/inquiries/${id}/prefill`,
  },
  billing: {
    previewPlan: '/api/plans/preview',
    assignPlan: (studentId: number) => `/api/students/${studentId}/plans`,
    /** POST PlanEditRequest (PlanEditResult): «تعديل الخطة», an active monthly plan's price / discount from the current month */
    editPlan: (studentPlanId: number) => `/api/student-plans/${studentPlanId}/edit`,
    /** POST PlanEditRequest (PlanEditResult): the same as a dry run, nothing is kept */
    editPlanPreview: (studentPlanId: number) => `/api/student-plans/${studentPlanId}/edit/preview`,
    account: (studentId: number) => `/api/students/${studentId}/account`,
    collect: '/api/payments',
    void: (paymentId: number) => `/api/payments/${paymentId}/void`,
    receipt: (paymentId: number) => `/api/payments/${paymentId}/receipt`,
  },
  /** refunds («استرداد», types in api.ts / receipt.ts); the list is the generic engine: API.search('refund') (refund:read) */
  refunds: {
    /** POST RefundPreviewRequest (RefundPreview): a dry run, nothing is kept; payment:refund */
    preview: '/api/refunds/preview',
    /** POST RefundRequest with an Idempotency-Key header (RefundResponse); payment:refund */
    create: '/api/refunds',
    /** POST RefundVoidRequest (RefundVoidResponse); payment:refund */
    void: (refundId: number) => `/api/refunds/${refundId}/void`,
    /** GET (RefundVoucherData); payment:refund or refund:read */
    voucher: (refundId: number) => `/api/refunds/${refundId}/voucher`,
  },
  /** «الدرجات» of a student (types in marks.ts) */
  marks: {
    /** GET (StudentResultsData): the student page's «الدرجات» tab; student:read (a teacher-limited user: their groups only) */
    student: (studentId: number) => `/api/students/${studentId}/results`,
    /** POST, no body (ResultsLinkResponse): a new results link, the old one stops working; student:update, never teacher-limited */
    regenerateLink: (studentId: number) => `/api/students/${studentId}/results-link`,
  },
  /**
   * Exams «الاختبارات» (types in marks.ts). Lists, the record form, edits and deletes are the generic engine:
   * API.search('exam') / API.record('exam', id) (exam:read / exam:update / exam:delete), API.search('exam-result').
   */
  exams: {
    /** GET ?groupId= (ExamGroupOption[]): the group and its equivalent groups in scope; exam:create */
    groups: '/api/exams/groups',
    /** POST CreateExamsRequest → 201 CreateExamsResponse; exam:create */
    create: '/api/exams',
    /** GET (ExamSheet); exam:read */
    sheet: (examId: number) => `/api/exams/${examId}/sheet`,
    /** PUT SaveExamResultsRequest (SaveExamResultsResponse); exam:mark */
    results: (examId: number) => `/api/exams/${examId}/results`,
    /** POST publish / DELETE unpublish (ExamPublishResponse); exam:update */
    publish: (examId: number) => `/api/exams/${examId}/publish`,
  },
  dashboard: '/api/dashboard',
  /** the current user's notifications (types in notifications.ts) */
  notifications: {
    /** GET ?before=&limit=&unread=1&category= (NotificationPage) */
    list: '/api/notifications',
    /** GET ?after=<id> (NotificationPoll): the fallback while the stream is down */
    poll: '/api/notifications/poll',
    /** POST: mark one read (NotificationReadResponse) */
    read: (id: number) => `/api/notifications/${id}/read`,
    /** POST { category? }: mark all (or one category) read (NotificationReadResponse) */
    readAll: '/api/notifications/read-all',
    /** DELETE: remove it from my list (204) */
    remove: (id: number) => `/api/notifications/${id}`,
    /** GET text/event-stream with `Authorization: Bearer` (NotifStreamEvent); honours Last-Event-ID */
    stream: '/api/notifications/stream',
    /** GET (NavBadges): side-menu counts, permission-scoped */
    badges: '/api/notifications/badges',
  },
  /**
   * LMS integration (types in lms.ts, docs/LMS.md). The subscriptions list itself is the generic engine:
   * API.search('lms-subscription') etc. (permission lms-subscription:read). Teacher-limited users always get 403.
   */
  lms: {
    /** GET (LmsStatus); lms:manage or lms:sync */
    status: '/api/lms/status',
    /** GET (LmsSettingsDto), PUT LmsSettingsUpdate (LmsSettingsDto); lms:manage */
    settings: '/api/lms/settings',
    /** POST LmsTestRequest (LmsTestResult); lms:manage, throttled */
    settingsTest: '/api/lms/settings/test',
    /** GET ?refresh=1 (LmsCatalogResponse); lms:manage */
    catalog: '/api/lms/catalog',
    /** GET (LmsMappingsResponse; lms:manage or lms:sync), PUT LmsMappingsUpdate (LmsMappingsUpdateResult; lms:manage) */
    mappings: '/api/lms/mappings',
    /** POST LmsRetryRequest (LmsSubscriptionRow); lms:sync */
    subscriptionRetry: (id: number) => `/api/lms/subscriptions/${id}/retry`,
    /** POST LmsBulkRetryRequest (LmsBulkRetryResult); lms:sync */
    subscriptionsRetry: '/api/lms/subscriptions/retry',
    /** POST, no body (LmsSubscriptionRow); lms:sync */
    subscriptionSkip: (id: number) => `/api/lms/subscriptions/${id}/skip`,
    /** POST LmsHoldRequest (LmsSubscriptionRow): «إيقاف مؤقت» of the row's course; lms:sync, audited */
    subscriptionHold: (id: number) => `/api/lms/subscriptions/${id}/hold`,
    /** POST, no body (LmsSubscriptionRow): «استئناف»; lms:sync, audited */
    subscriptionRelease: (id: number) => `/api/lms/subscriptions/${id}/release`,
    /** GET (LmsStudentLms); lms:sync */
    student: (studentId: number) => `/api/lms/students/${studentId}`,
    /** PUT LmsAccountUpdate (LmsStudentLms); lms:sync */
    studentAccount: (studentId: number) => `/api/lms/students/${studentId}/account`,
    /** POST LmsLookupRequest (LmsLookupResult); lms:sync, throttled */
    studentLookup: (studentId: number) => `/api/lms/students/${studentId}/lookup`,
  },
  /** GET (AnnouncementRow[]), POST AnnouncementRequest (AnnouncementRow); permission announcement:send */
  announcements: { list: '/api/announcements', create: '/api/announcements' },
  reminders: {
    absences: '/api/reminders/absences',
    dues: '/api/reminders/dues',
    log: '/api/reminders/log',
    history: '/api/reminders/history',
    /** Phase 5 (M2): POST ReminderSendRequest (ReminderSendResponse) — one-click send through the center's WhatsApp Business */
    send: '/api/reminders/send',
    /** Phase 5 (M2): GET ?logIds=1,2,3 (ReminderDeliveryResponse) — the API sends' statuses */
    delivery: '/api/reminders/delivery',
    // the WhatsApp Business settings / templates (WA_PATHS in whatsapp.ts) and the inbox (CHAT_PATHS in chat.ts) are NOT
    // here: this object is in the staff app's initial bundle, those routes are used by lazy screens only
    // (likewise «التعلّم», Phase 9: LEARNING_PATHS / LEARN_PATHS / LEARN_SIGN_IN_PATHS / WORKER_PATHS /
    // LEARNING_PLATFORM_PATHS in learning/routes.ts; and the «ECMS Pro» app, Phase 8: MOBILE_PATHS / DEVICE_PATHS /
    // PORTAL_APP_PATHS in mobile-routes.ts — the app's sign-ins, devices, kiosk pairing, push, the portal's
    // notifications and self-erase, find-center and the app version)
  },
  platform: {
    tenants: '/api/platform/tenants',
    tenantStatus: (id: number) => `/api/platform/tenants/${id}/status`,
    tenantAction: (id: number, action: 'suspend' | 'activate' | 'retry' | 'migrate') => `/api/platform/tenants/${id}/${action}`,
    tenantDomains: (id: number) => `/api/platform/tenants/${id}/domains`,
    /** GET TenantActivityDto (sales.ts; `tenant:read`): the center's «النشاط» card */
    tenantActivity: (id: number) => `/api/platform/tenants/${id}/activity`,
    /**
     * «منطقة الخطر» of a center (center-wipe.ts): GET TenantWipePreview (`tenant:read`); POST TenantWipeRequest → 202
     * TenantWipeDto (`tenant:wipe`: «إعادة تهيئة» / «حذف المركز»); GET TenantWipeDto[] (`tenant:read`, newest first); POST
     * resume → TenantWipeDto (`tenant:wipe`: «استكمال» of a job that failed after the drop)
     */
    tenantWipePreview: (id: number) => `/api/platform/tenants/${id}/wipe-preview`,
    tenantWipe: (id: number, kind: 'reset' | 'delete') => `/api/platform/tenants/${id}/${kind}`,
    tenantWipes: (id: number) => `/api/platform/tenants/${id}/wipes`,
    tenantWipeResume: (id: number, wipeId: number) => `/api/platform/tenants/${id}/wipes/${wipeId}/resume`,
    verifyDomain: (domainId: number) => `/api/platform/domains/${domainId}/verify`,
    domain: (domainId: number) => `/api/platform/domains/${domainId}`,
    /*
     * Sales & marketing (docs/SAAS-DESIGN.md §5.6, §9 Phase 1 endpoints): every route is @PlatformApi() + @Can(...)
     * (platform-perms.ts). Engine models (saas-plan, lead, signup, cms-post, ops-alert…) use API.m / API.search.
     */
    /** GET (PlatformDashboardDto): the /admin dashboard KPIs, funnel, charts and open alerts (A3) */
    dashboard: '/api/platform/dashboard',
    /** GET (PlatformBadges): the /admin menu counters (new leads, signups awaiting approval, open alerts) */
    badges: '/api/platform/badges',
    /** POST (PlatformAlertAckResponse): close an open ops alert «تحتاج متابعة» (ops-alert:ack; the engine model is read-only) */
    opsAlertAck: (id: number) => `/api/platform/ops-alerts/${id}/ack`,
    /**
     * GET (PlatformHealthDto): /admin/health «الحالة» — the provisioning queue, today's OTP sends against their budgets,
     * the renderer's cache and purges, the platform DB connections, the API's jobs (ops-alert:read; no personal data)
     */
    health: '/api/platform/health',
    /** platform staff (staff:manage): the engine model `platform-admin` lists / edits them but never creates them */
    staff: {
      /** POST PlatformStaffCreateRequest (PlatformStaffCreateResponse: the one-time password, shown once) */
      create: '/api/platform/staff',
      /** POST (PlatformStaffResetPasswordResponse) */
      resetPassword: (id: number) => `/api/platform/staff/${id}/reset-password`,
      /**
       * POST (204; the owner, staff:manage — A4): «إعادة ضبط التحقق بخطوتين». Another member: no body; the owner's own
       * account: PlatformTotpDisableRequest (the password and a code)
       */
      resetTotp: (id: number) => `/api/platform/staff/${id}/reset-totp`,
    },
    /** GET (SaasSubscriptionDetail) of one center; POST overrides (SubscriptionOverrideRequest) */
    subscriptions: {
      get: (tenantId: number) => `/api/platform/subscriptions/${tenantId}`,
      /** Phase 10 adds `learning-grace` (saas-plans.ts SAAS_SUBSCRIPTION_OVERRIDES_P10; B1 serves it) */
      action: (tenantId: number, action: 'extend-trial' | 'exempt' | 'set-founding' | 'set-plan' | 'force-state' | 'note' | 'learning-grace') =>
        `/api/platform/subscriptions/${tenantId}/${action}`,
    },
    /** POST SignupDecisionRequest: assisted-mode signups «اعتماد» / «رفض»; `id` = the engine id (signups.id), not public_id */
    signups: { action: (id: number, action: 'approve' | 'reject') => `/api/platform/signups/${id}/${action}` },
    /** the CMS (cms.ts); drafts are saved with If-Match */
    cms: {
      /** GET (CmsPageListItem[]) / POST CmsCreatePageRequest (CmsPageDto) */
      pages: '/api/platform/cms/pages',
      /** GET (CmsPageDto) / PUT CmsSavePageDraftRequest (CmsSaveDraftResponse) */
      pageDraft: (id: number) => `/api/platform/cms/pages/${id}/draft`,
      /** POST CmsPublishRequest (CmsPublishResponse; 422 with CmsPublishIssue[] in details) */
      pagePublish: (id: number) => `/api/platform/cms/pages/${id}/publish`,
      /** GET (CmsVersionDto[]) */
      pageVersions: (id: number) => `/api/platform/cms/pages/${id}/versions`,
      /** POST: copy a version into the draft */
      restoreVersion: (id: number, versionNo: number) => `/api/platform/cms/pages/${id}/versions/${versionNo}/restore`,
      /** POST (CmsPreviewTokenResponse): 5-minute editor token */
      previewToken: (id: number) => `/api/platform/cms/pages/${id}/preview-token`,
      /** POST (CmsPreviewTokenResponse): 24-hour link «معاينة على الهاتف» */
      shareLink: (id: number) => `/api/platform/cms/pages/${id}/share-link`,
      /** GET / PUT (If-Match) a global's draft (CmsGlobalDto) */
      global: (key: string) => `/api/platform/cms/globals/${key}`,
      globalPublish: (key: string) => `/api/platform/cms/globals/${key}/publish`,
      /** GET (CmsPostDto) / PUT CmsSavePostDraftRequest (If-Match; CmsSaveDraftResponse) */
      postDraft: (id: number) => `/api/platform/cms/posts/${id}/draft`,
      /** POST CmsPublishRequest (CmsPublishResponse) */
      postPublish: (id: number) => `/api/platform/cms/posts/${id}/publish`,
      /** POST (CmsPreviewTokenResponse): 5-minute editor token of a blog / help post (its Markdown draft; cms:edit) */
      postPreviewToken: (id: number) => `/api/platform/cms/posts/${id}/preview-token`,
      /** POST (CmsPreviewTokenResponse): 24-hour link «معاينة على الهاتف» of a post (cms:edit) */
      postShareLink: (id: number) => `/api/platform/cms/posts/${id}/share-link`,
      /** POST multipart CMS_MEDIA_UPLOAD_FIELDS (CmsMediaDto), GET ?q=&before=&kind=image|video (CmsMediaDto[]) */
      media: '/api/platform/cms/media',
      /** DELETE (204; 409 cms_media_in_use) / PATCH CmsMediaUploadMeta */
      mediaItem: (id: number) => `/api/platform/cms/media/${id}`,
      /**
       * POST CmsYoutubePosterRequest (CmsMediaDto): the video's YouTube thumbnail captured as a media item (cms:edit;
       * 502 cms_poster_unavailable when YouTube has no JPEG for it — upload a poster instead)
       */
      youtubePoster: '/api/platform/cms/media/youtube-poster',
      /**
       * POST multipart CMS_MEDIA_VIDEO_FIELDS (media:manage): an MP4 + CmsMediaVideoUploadMeta → CmsMediaDto (kind
       * video); 413 cms_media_too_large over MEDIA_LIMITS.video.maxBytes, 422 cms_media_invalid (details.reason) (Phase 7)
       */
      mediaVideo: '/api/platform/cms/media/video',
    },
    /** GET / PUT PlatformSettingDto (platform-settings.ts) */
    settings: (key: string) => `/api/platform/settings/${key}`,
    /** GET (PlatformSecretStatus[]) / PUT PlatformSecretWrite: write-only, owner only */
    secrets: '/api/platform/secrets',
    secret: (key: string) => `/api/platform/secrets/${encodeURIComponent(key)}`,
    /** Odoo (integrations:test): POST «اختبار الاتصال» (OdooPingResult) and «إرسال رمز تجريبي» OdooTestOtpRequest (OdooTestOtpResponse) */
    integrations: { odooPing: '/api/platform/integrations/odoo/ping', odooTestOtp: '/api/platform/integrations/odoo/test-otp' },
    /**
     * «فواتير الاشتراكات» (Phase 2, saas-billing.ts; B1). Lists are the engine models `saas-invoice` / `saas-payment`
     * (read-only); `id` here is the ENGINE id (billing_invoices.id), never the uuid ref. Reads need `saas-invoice:read`,
     * actions `saas-invoice:manage` (accounting, owner); every action needs a reason and is audited.
     */
    billing: {
      /** GET (SaasInvoiceAdminDetail): the invoice, its payments, events and ops */
      invoice: (id: number) => `/api/platform/billing/invoices/${id}`,
      /**
       * POST SaasAdminInvoiceActionRequest (SaasAdminInvoiceActionResponse): resync = pull now, cancel, credit, refresh-link,
       * cancel-reference, close-missing (closed in ECMS only: Odoo no longer has it)
       */
      invoiceAction: (id: number, action: 'resync' | 'cancel' | 'credit' | 'refresh-link' | 'cancel-reference' | 'close-missing') => `/api/platform/billing/invoices/${id}/${action}`,
      /** POST SaasAdminIssueInvoiceRequest (SaasAdminInvoiceActionResponse): founding → paid, a reactivation, a manual invoice */
      issue: (tenantId: number) => `/api/platform/billing/subscriptions/${tenantId}/issue`,
      /** GET ?from=YYYY-MM&to=YYYY-MM (SaasRevenueReport): invoiced, collected, VAT and net by Cairo month */
      revenue: '/api/platform/billing/revenue',
      /** GET ?asOf=YYYY-MM-DD (SaasAgingReport): open invoices by days past due */
      aging: '/api/platform/billing/aging',
      /** GET ?days=1..35 (SaasReconciliationReport): the nightly reconciliation's findings */
      reconciliation: '/api/platform/billing/reconciliation',
      /** GET (SaasBillingReadiness): «جاهزية الفوترة», the integrations readiness checklist (integrations:test) */
      readiness: '/api/platform/billing/readiness',
      /**
       * Cart payments (B4): an order's detail (GET; saas-order:read — the Odoo mirror, attempts, events, ops) by its
       * ENGINE id (`billing_orders.id`), and its actions (POST {reason}; saas-invoice:manage, audited).
       */
      order: (id: number) => `/api/platform/billing/orders/${id}`,
      orderAction: (id: number, action: 'resync' | 'cancel' | 'reset-payment' | 'apply-late-payment') => `/api/platform/billing/orders/${id}/${action}`,
    },
  },
  /**
   * The center's own SaaS subscription «اشتراك المركز» and self-serve signup (commerce.ts). Never `billing` / `plans`:
   * those are student fees (API.billing).
   */
  saas: {
    /** GET (SaasPlansResponse): public, platform host */
    plans: '/api/public/saas-plans',
    /** public, platform host only (route kind platform) */
    signup: {
      /** POST SignupStartRequest (SignupStartResponse) */
      start: '/api/public/signup/start',
      /** POST (OtpChallengeInfo) */
      resend: (id: string) => `/api/public/signup/${id}/otp/resend`,
      /** POST SignupVerifyRequest (SignupVerifyResponse) */
      verify: (id: string) => `/api/public/signup/${id}/verify`,
      /** POST SignupCompleteRequest (SignupStatusResponse) */
      complete: (id: string) => `/api/public/signup/${id}/complete`,
      /** GET (SignupStatusResponse) */
      status: (id: string) => `/api/public/signup/${id}/status`,
      /**
       * GET (SignupSlugCheck; no-store): `?s=<slug>` checks one address, and with `&id=<signup public id>` also holds an
       * available one for that signup for SIGNUP_LIMITS.slugReserveMinutes; `?name=<Arabic name>&nameEn=` (no `s`)
       * answers suggestions for a center name instead
       */
      slug: '/api/public/signup/slug',
      /**
       * GET (SignupConfigResponse; no-store): what /signup needs before step 1 — the mode, the published signup texts,
       * the legal page versions the consent records, the sales WhatsApp number
       */
      config: '/api/public/signup/config',
    },
    /** «نسيت رابط مركزك؟» */
    findCenter: { start: '/api/public/find-center/start', verify: '/api/public/find-center/verify' },
    /** GET (CenterSubscriptionView): center host, the owner only */
    subscription: '/api/subscription',
    /**
     * The center's billing «الدفع» (Phase 2, saas-billing.ts; B1): center host, the owner (`users.is_owner`; 403
     * owner_only), every route @BillingAccess() — they keep working in `billing_only`. `ref` = the invoice's uuid
     * (`billing_invoices.ref`, the `?inv=` of the return URL).
     */
    subscriptionBilling: {
      /** GET (SaasCenterBillingView): checkout availability and prices, billing details, the open invoice, invoices */
      view: '/api/subscription/billing',
      /** PUT SaasBillingDetailsRequest (SaasBillingDetails): «بيانات الفاتورة» (queued to Odoo as upsert_customer) */
      details: '/api/subscription/billing-details',
      /** POST SaasCheckoutRequest (SaasCheckoutResponse): «الاشتراك الآن» — issue (or re-issue for another period) and pay */
      checkout: '/api/subscription/checkout',
      /** POST (SaasPayResponse): «الدفع الآن» — the pay link, refreshed; records the click */
      pay: (ref: string) => `/api/subscription/invoices/${ref}/pay`,
      /** POST (SaasInvoiceRefreshResponse): «تحديث حالة الدفع» / the return page — pull now */
      refresh: (ref: string) => `/api/subscription/invoices/${ref}/refresh`,
      /** POST (SaasCancelReferenceResponse): «إلغاء الرقم المرجعي» — cancel the pending Pay-at-Fawry reference */
      cancelReference: (ref: string) => `/api/subscription/invoices/${ref}/cancel-reference`,
      /** POST SaasCancelSubscriptionRequest (CenterSubscriptionView): cancel at the period end, or undo it */
      cancel: '/api/subscription/cancel',
      /**
       * Phase 10 (B1): PUT SaasRenewalChoiceRequest (CenterSubscriptionView) — the plan, period and packs of the NEXT
       * renewal (a downgrade, removing packs, monthly ↔ yearly); an unpaid renewal of other lines is voided and re-offered
       */
      renewal: '/api/subscription/renewal',
    },
    /**
     * Cart payments (docs/CART-PAYMENTS-PLAN.md §B.4, saas-orders.ts; B2): center host, the owner only, every route
     * @BillingAccess() and `Cache-Control: no-store`; synchronous (never through the outbox). `ref` = the order's uuid
     * (`billing_orders.ref` = ecms_order_ref). 409 cart_mode_off while billing.mode is `invoice`.
     */
    subscriptionOrders: {
      /** POST SaasCreateOrderRequest (SaasOrderView): «الاستمرار إلى الدفع» — offer() + create_order, run now */
      create: '/api/subscription/orders',
      /** GET (SaasOrderView): resume an order (the checkout / pay / result pages) */
      order: (ref: string) => `/api/subscription/orders/${ref}`,
      /** GET (SaasSavedCardsResponse): the center's saved cards (list_saved_cards) */
      savedCards: (ref: string) => `/api/subscription/orders/${ref}/saved-cards`,
      /** POST SaasCardPayRequest `{tokenId}` (SaasPayStep): a saved card by its token id, no CVV — card data is refused (v1.3) */
      payCard: (ref: string) => `/api/subscription/orders/${ref}/pay/card`,
      /** POST `{}` (SaasCardAddResponse): «إضافة بطاقة جديدة» — Odoo's start_card_tokenization; the page opens Fawry's plugin */
      addCard: (ref: string) => `/api/subscription/orders/${ref}/pay/card/add`,
      /** POST (SaasPayStep): a Pay-at-Fawry reference «إصدار الرقم المرجعي» */
      payReference: (ref: string) => `/api/subscription/orders/${ref}/pay/reference`,
      /** POST SaasWalletPayRequest (SaasPayStep): a mobile wallet (R2P or QR) */
      payWallet: (ref: string) => `/api/subscription/orders/${ref}/pay/wallet`,
      /** POST (SaasPayStep): myFawry (deep link + QR) */
      payMyfawry: (ref: string) => `/api/subscription/orders/${ref}/pay/myfawry`,
      /** POST (SaasOrderView): poll + apply (a live pull at most every 10 s per order); `?display=1` answers the display again */
      poll: (ref: string) => `/api/subscription/orders/${ref}/poll`,
      /** POST (SaasOrderView): «البدء من جديد» — reset_payment (Fawry cancels the live attempt first), run now */
      reset: (ref: string) => `/api/subscription/orders/${ref}/reset`,
      /** DELETE (204): «إزالة» a saved card (P2; archived in Odoo only) */
      deleteSavedCard: (tokenId: number) => `/api/subscription/saved-cards/${tokenId}`,
      /**
       * Phase 10 (B1): POST SaasChangeRequest (SaasChangeQuote) — the prorated price of an upgrade / packs added now;
       * stores nothing (@ReadOnlySafe-like: it only reads)
       */
      changeQuote: '/api/subscription/change/quote',
      /**
       * Phase 10 (B1): POST SaasChangeRequest (SaasOrderView) — a `change` order for that quote (409 change_quote_changed
       * when `expectedGross` differs), create_order run now; then the usual pay routes of the order
       */
      change: '/api/subscription/change',
    },
    /** POST HandoffRequest (AuthResponse): center host, X-ECMS + Origin (1b) */
    handoff: '/api/auth/handoff',
    /**
     * POST: the Odoo doorbell (Phase 2; any host — isPublicPath, @AnyHost() @Public(); raw body; HMAC
     * `X-ECMS-Signature`; 204). OdooCallbackBody, docs/ODOO-ECMS-API.md §11
     */
    odooEvents: '/api/public/billing/odoo-events',
  },
  /** Intake of the public sites (any host, isPublicPath: no tenant resolution except leads on the platform host). */
  publicSite: {
    /** POST LeadRequest (LeadResponse); `leadsForm` = the no-JS form post (303 back to the page) */
    leads: '/api/public/leads',
    leadsForm: '/api/public/leads/form',
    /** POST CollectRequest (204): first-party analytics relay, only after consent */
    collect: '/api/public/collect',
    /** POST RumBeacon (204): Core Web Vitals, no cookie */
    rum: '/api/public/rum',
    /**
     * GET (FormTokenResponse; any host, no-store): the signed time trap of the public forms (`formToken` of the lead
     * form, of signup step 1 and of a center site's inquiry form), fetched when the form is shown; a lead / signup
     * request without one is still accepted, a center inquiry's JSON post is not (SiteInquiryRequest)
     */
    formToken: '/api/public/form-token',
    /**
     * POST SiteInquiryRequest (SiteInquiryResponse) on a CENTER host (Phase 3, A5): the website's inquiry / registration
     * form «طلبات الالتحاق». A normal tenant route (@Public, not in isPublicPath): the only public site path that opens
     * a tenant pool. `inquiriesForm` = the no-JS form post (303 → `/contact?sent=1`, or the page with `?error=`).
     */
    inquiries: '/api/public/site/inquiries',
    inquiriesForm: '/api/public/site/inquiries/form',
  },
  /**
   * The student and guardian portal «بوابة الطلاب وأولياء الأمور» (Phase 4; DTOs in portal.ts). Center hosts only. While
   * the portal is closed for the center (portal.ts header) EVERY route here answers 404 `portal_disabled`. Every
   * response is `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow` (core/http/portal-headers.ts).
   *  - `/api/portal/auth/*`: public (@PortalPublic), rate-limited, the cookie ones with X-ECMS + Origin (A6);
   *  - every other `/api/portal/*`: @PortalApi() — a portal Bearer token (audience `p:<tenantId>`), never a staff one
   *    (the route inventory enforces both rules). Data calls answer 403 portal_notice_required until the privacy
   *    notice is accepted, 404 portal_student_not_found for a student the phone does not see (A7).
   */
  portal: {
    auth: {
      /** GET (PortalAuthConfig): the login page's / shell's needs (lead's PortalPublicController) */
      config: '/api/portal/auth/config',
      /** GET (PortalWebManifest, application/manifest+json): the per-center manifest (lead's PortalPublicController) */
      manifest: '/api/portal/auth/manifest',
      /** POST PortalOtpRequest (PortalOtpRequestResponse): the same answer for every phone (A6) */
      request: '/api/portal/auth/request',
      /** POST PortalOtpVerifyRequest (PortalAuthResponse + the refresh cookie) (A6) */
      verify: '/api/portal/auth/verify',
      /** POST (PortalAuthResponse + a rotated cookie; 204 without any cookie) (A6) */
      refresh: '/api/portal/auth/refresh',
      /** POST (204): ends this device's family, clears the cookie (A6) */
      logout: '/api/portal/auth/logout',
      /** POST PortalLinkRequest (PortalAuthResponse + the refresh cookie): redeem a staff login link (A6) */
      link: '/api/portal/auth/link',
    },
    /** GET (PortalMe) (A6) */
    me: '/api/portal/me',
    /** POST PortalNoticeAcceptRequest (PortalMe): accept the privacy notice (A6) */
    notice: '/api/portal/me/notice',
    /** PATCH TourStatePatch (TourState) «الجولة الإرشادية»: the signed-in identity's own tours (tours.ts; bounded like UserSettings.tours) */
    tours: '/api/portal/me/tours',
    /** GET (PortalSessionDto[]) «الأجهزة»; DELETE (204) = «تسجيل الخروج من الأجهزة الأخرى» (every family but this one) (A6) */
    sessions: '/api/portal/sessions',
    /** DELETE (204): end one device (a family of this identity) (A6) */
    session: (id: number) => `/api/portal/sessions/${id}`,
    /** GET (PortalChildrenResponse) (A7) */
    children: '/api/portal/children',
    /** the student's sections (A7); each GET answers 404 portal_student_not_found / portal_section_off as the rule says */
    student: (id: number) => ({
      /** GET (PortalOverview) */
      overview: `/api/portal/student/${id}/overview`,
      /** GET ?page= (PortalAttendanceResponse) */
      attendance: `/api/portal/student/${id}/attendance`,
      /** GET (PortalMarksResponse) */
      marks: `/api/portal/student/${id}/marks`,
      /** GET (PortalResultsResponse = PublicResultsData) */
      results: `/api/portal/student/${id}/results`,
      /** GET (PortalExamsResponse) */
      exams: `/api/portal/student/${id}/exams`,
      /** GET (PortalScheduleResponse) */
      schedule: `/api/portal/student/${id}/schedule`,
      /** GET (PortalLmsResponse) */
      lms: `/api/portal/student/${id}/lms`,
      /** GET (PortalBalanceResponse), only with showMoney */
      balance: `/api/portal/student/${id}/balance`,
      /** GET (PortalReceiptsResponse), only with showMoney */
      receipts: `/api/portal/student/${id}/receipts`,
      /** GET (PortalBooksResponse): «كتبي» (inventory.ts; prices only with showMoney) */
      books: `/api/portal/student/${id}/books`,
    }),
  },
  /**
   * Staff management of the portal (center hosts, signed-in staff; W7's screens). `portal:manage` = settings; `portal:access`
   * = the student page's «البوابة» panel. Untagged writes: refused in a read_only center like every center write.
   */
  portalAdmin: {
    /** GET (PortalSettingsDto; portal:access) · PUT PortalSettingsWrite (PortalSettingsDto; portal:manage) (A7) */
    settings: '/api/portal-admin/settings',
    /** POST PortalAcceptNoticeRequest (PortalSettingsDto; portal:manage + the center owner) (A7) */
    acceptNotice: '/api/portal-admin/settings/accept-notice',
    /** GET (PortalStudentAccessDto; portal:access): the student page's panel (A7) */
    student: (id: number) => `/api/portal-admin/students/${id}`,
    /** POST PortalContactCreate (PortalContactDto; portal:access) (A7) */
    contacts: '/api/portal-admin/contacts',
    /** DELETE (204; portal:access) (A7) */
    contact: (id: number) => `/api/portal-admin/contacts/${id}`,
    /** POST PortalBlockCreate (PortalBlockDto; portal:access) (A7) */
    blocks: '/api/portal-admin/blocks',
    /** DELETE (204; portal:access) (A7) */
    block: (id: number) => `/api/portal-admin/blocks/${id}`,
    /** POST PortalLoginLinkCreate (PortalLoginLinkResponse; portal:access) (A6) */
    links: '/api/portal-admin/links',
    /** GET ?studentId= (PortalAdminSessionDto[]; portal:access) · DELETE (204; portal:manage): every portal session of the center (A6) */
    sessions: '/api/portal-admin/sessions',
    /** DELETE (204; portal:access): end every session of one identity (token_version + 1) (A6) */
    identitySessions: (identityId: number) => `/api/portal-admin/sessions/${identityId}`,
    // POST PortalEraseRequest (PortalEraseResult; portal:manage; open in read_only): PORTAL_ERASE_PATH in portal.ts — not
    // here: this object is part of the staff app's initial bundle, the erase action is used by a lazy panel only
  },
} as const;
