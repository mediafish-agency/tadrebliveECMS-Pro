/**
 * Every «التعلّم» API path (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §4). Like WA_PATHS / CHAT_PATHS (Phase 5), they are
 * NOT in routes.ts `API`: that object is in the staff app's initial bundle, and these are read only by lazy chunks and
 * the API. Each comment names the DTO, the permission / gate and the owning work package.
 *
 * Gates (auth/decorators.ts; the route inventory checks them):
 *   - staff `/api/learning/*`  → `@LearningStaff()` (404 learn_disabled until the platform lists the center) + `@Can(…)`;
 *     writes untagged (402 in read_only) except where noted;
 *   - learner `/api/portal/learn/*` and `/api/portal/student/:id/learn/*` → `@PortalApi()` + `@LearningLearner()` (404
 *     learn_disabled unless available + lrn_settings.enabled) + `@AllowReadOnly()` on writes (D17);
 *   - playlists and keys `/api/portal/learn/play/*` (P2) → `@PortalPlay()`; beats / end → `@PortalApi()` + learner gate;
 *   - worker `/api/worker/v1/*` (P2) → `@PlatformApi() @Public() @WorkerApi()`;
 *   - console → `@PlatformApi()` + `@Can(<platform perm>)`.
 */

/** Staff (center hosts). A1 = settings / access / usage / grants / student tab; A2 = credentials; A3 = authoring + files; Q1 = bank + quizzes; V1 = video (P2). */
export const LEARNING_PATHS = {
  /** GET (LrnSettingsDto; learning:teach) · PUT LrnSettingsWrite (LrnSettingsDto; learning:manage) — A1 */
  settings: '/api/learning/settings',
  /** POST LrnAcceptNoticeRequest (LrnSettingsDto; learning:manage + the OWNER) — A1 */
  acceptNotice: '/api/learning/settings/accept-notice',
  /** GET (LrnUsageDto; learning:teach) — A1 */
  usage: '/api/learning/usage',
  /** GET ?status&teacherId&q (LrnCourseRow[]) · POST LrnCourseCreate (LrnCourseDto) — A3 */
  courses: '/api/learning/courses',
  /** GET (LrnCourseDto) · PATCH LrnCoursePatch (LrnCourseDto; 409 learn_stale) · DELETE (204: archive) — A3 */
  course: (id: number) => `/api/learning/courses/${id}`,
  /** POST (LrnCourseDto; 422 learn_publish_blocked {checks}) — A3 */
  coursePublish: (id: number) => `/api/learning/courses/${id}/publish`,
  /** POST (LrnCourseDto) — A3 */
  courseUnpublish: (id: number) => `/api/learning/courses/${id}/unpublish`,
  /** PUT LrnOutlineWrite (LrnCourseDto) — A3 */
  courseOutline: (id: number) => `/api/learning/courses/${id}/outline`,
  /** GET · PUT LrnAccessRulesWrite (LrnAccessRulesResponse; paid kinds: learning:manage + canSeeBalances) — A1 */
  courseAccess: (id: number) => `/api/learning/courses/${id}/access`,
  /** GET ?source&q&page (LrnCourseLearnersResponse) — A1 */
  courseLearners: (id: number) => `/api/learning/courses/${id}/learners`,
  /** GET (LrnCourseAnalyticsDto) — A1 */
  courseAnalytics: (id: number) => `/api/learning/courses/${id}/analytics`,
  /** POST LrnUnitWrite (LrnUnitDto) — A3 */
  courseUnits: (courseId: number) => `/api/learning/courses/${courseId}/units`,
  /** PATCH LrnUnitWrite (LrnUnitDto) · DELETE (204; only when empty) — A3 */
  unit: (id: number) => `/api/learning/units/${id}`,
  /** POST LrnLessonCreate (LrnLessonDto) — A3 */
  unitLessons: (unitId: number) => `/api/learning/units/${unitId}/lessons`,
  /** GET (LrnLessonDto) · PATCH LrnLessonPatch (LrnLessonDto) · DELETE (204) — A3 */
  lesson: (id: number) => `/api/learning/lessons/${id}`,
  /** POST (LrnLessonDto) — A3 */
  lessonPublish: (id: number) => `/api/learning/lessons/${id}/publish`,
  lessonUnpublish: (id: number) => `/api/learning/lessons/${id}/unpublish`,
  /** POST LrnContentCheckRequest (LrnContentCheckResponse; @ReadOnlySafe) — A3 */
  contentCheck: '/api/learning/content/check',
  /** GET ?studentId&courseId (LrnGrantDto[]) · POST LrnGrantCreate (LrnGrantDto) (learning:manage) — A1 */
  grants: '/api/learning/grants',
  /** DELETE (204: revoke) — A1 */
  grant: (id: number) => `/api/learning/grants/${id}`,
  /** GET (LrnStudentTabDto; learning:teach, own courses) — A1 */
  student: (id: number) => `/api/learning/students/${id}`,
  /** POST (LrnCredentialIssued: the PIN once) · DELETE (204: disable, ends its sessions) (learning:manage or portal:access) — A2 */
  studentCredential: (id: number) => `/api/learning/students/${id}/credential`,
  /** DELETE (204) «إعادة ضبط الأجهزة» (learning:manage; P2 data) — A1 */
  studentDevices: (id: number) => `/api/learning/students/${id}/devices`,
  studentDevice: (id: number, deviceId: number) => `/api/learning/students/${id}/devices/${deviceId}`,
  /** GET ?kind&studentId&before (LrnSecurityEventRow[]; learning:manage; P2) — V1 */
  securityEvents: '/api/learning/security-events',

  /* ---- files (A3; video jobs are V1's, P2) */
  /** POST LrnUploadStart (LrnUploadStartResponse) */
  uploads: '/api/learning/uploads',
  /** POST LrnUploadPartsRequest (LrnUploadPartsResponse) */
  uploadParts: (mediaId: number) => `/api/learning/uploads/${mediaId}/parts`,
  /** POST LrnUploadCompleteRequest (LrnMediaDto) */
  uploadComplete: (mediaId: number) => `/api/learning/uploads/${mediaId}/complete`,
  /** DELETE (204: abort; the reservation is released) */
  upload: (mediaId: number) => `/api/learning/uploads/${mediaId}`,
  /** POST multipart (meta: LrnImageUploadMeta + the variants) (LrnMediaDto) */
  images: '/api/learning/images',
  /** GET ?kind&status&q&before (LrnMediaListResponse) */
  media: '/api/learning/media',
  /** GET (LrnMediaDto) · PATCH LrnMediaPatch · DELETE (204; 409 learn_media_in_use) */
  mediaItem: (id: number) => `/api/learning/media/${id}`,
  /** POST (LrnMediaDto): a failed video back to queued (P2) */
  mediaRetry: (id: number) => `/api/learning/media/${id}/retry`,
  /** GET (LrnFileLink): PDF, a 5-minute presigned GET */
  mediaFile: (id: number) => `/api/learning/media/${id}/file`,
  /** POST (PlayStart): a staff preview session (P2) — V1 */
  mediaPlay: (id: number) => `/api/learning/media/${id}/play`,
  /**
   * Phase 9b (V1): the staff preview's playlists and keys — the same machinery as LEARN_PATHS.play* under the staff
   * token (no device limit, one preview per user, the member's name in the watermark). GET, `?t=` ticket.
   */
  staffPlayMaster: (sid: string) => `/api/learning/play/${sid}/master.m3u8`,
  staffPlayMedia: (sid: string, rendition: string) => `/api/learning/play/${sid}/${rendition}.m3u8`,
  staffPlayKey: (sid: string, group: number) => `/api/learning/play/${sid}/k/${group}`,
  /** POST PlayBeat (PlayBeatAnswer) / POST {pos} (204) */
  staffPlayBeat: (sid: string) => `/api/learning/play/${sid}/beat`,
  staffPlayEnd: (sid: string) => `/api/learning/play/${sid}/end`,
  /** GET ?studentId&wmCode&before (LrnPlaySessionsResponse; learning:manage) — V1 */
  playSessions: '/api/learning/play-sessions',
  /** POST (204; learning:manage): «إيقاف الجلسة» — its next beat / key answers learn_play_revoked — V1 */
  playSessionRevoke: (sid: string) => `/api/learning/play-sessions/${sid}/revoke`,
  /** POST LrnEmbedInput (LrnEmbedCheckResponse; learning:teach; @ReadOnlySafe): the editor's server-side parse — player-embeds */
  embedCheck: '/api/learning/embeds/check',

  /* ---- question bank and quizzes (Q1) */
  /** GET (LrnBankDto[]) · POST LrnBankWrite (LrnBankDto) */
  banks: '/api/learning/banks',
  /** PATCH LrnBankWrite (LrnBankDto) */
  bank: (id: number) => `/api/learning/banks/${id}`,
  /** GET ?bankId&type&tags&difficulty&gradeId&subjectId&unit&status&q&before (LrnQuestionListResponse) · POST LrnQuestionWrite (LrnQuestionSaveResponse) */
  questions: '/api/learning/questions',
  /** GET (LrnQuestionDto) · PATCH LrnQuestionWrite (LrnQuestionSaveResponse: a new version) */
  question: (id: number) => `/api/learning/questions/${id}`,
  /** POST (LrnQuestionDto) */
  questionAction: (id: number, action: 'retire' | 'activate') => `/api/learning/questions/${id}/${action}`,
  /** POST multipart (the Excel file + bankId) (LrnQuestionImportPreview) */
  questionsImport: '/api/learning/questions/import',
  /** POST (LrnQuestionImportResult) */
  questionsImportCommit: (jobId: string) => `/api/learning/questions/import/${encodeURIComponent(jobId)}/commit`,
  /** GET (the Excel template, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet) */
  questionsTemplate: '/api/learning/questions/template',
  /** GET ?status&courseId (LrnQuizRow[]) · POST LrnQuizWrite (LrnQuizDto) */
  quizzes: '/api/learning/quizzes',
  /** GET (LrnQuizDto) · PATCH LrnQuizWrite (LrnQuizDto) */
  quiz: (id: number) => `/api/learning/quizzes/${id}`,
  /** POST (LrnQuizDto): freeze a publication (422 learn_pool_too_small) */
  quizPublish: (id: number) => `/api/learning/quizzes/${id}/publish`,
  /** POST (LrnQuizDto): end availability; open attempts finalize at their deadline */
  quizClose: (id: number) => `/api/learning/quizzes/${id}/close`,
  /** PUT LrnQuizExamsWrite (LrnQuizDto; learning:teach + exam:create) */
  quizExams: (id: number) => `/api/learning/quizzes/${id}/exams`,
  /** GET ?status&flagged (LrnAttemptRow[]; quiz:grade) */
  quizAttempts: (id: number) => `/api/learning/quizzes/${id}/attempts`,
  /** GET ?form=A|B&key=1 (LrnPrintQuizDto) */
  quizPrint: (id: number) => `/api/learning/quizzes/${id}/print`,
  /** POST (P2) regrade dry run / apply */
  quizRegrade: (id: number) => `/api/learning/quizzes/${id}/regrade`,
  /** GET (P2) item analysis */
  quizAnalysis: (id: number) => `/api/learning/quizzes/${id}/analysis`,
  /** GET ?status&flagged&needsGrading=1 (Excel; quiz:grade) — Q2 */
  quizAttemptsExport: (id: number) => `/api/learning/quizzes/${id}/attempts/export`,
  /** POST LrnQuestionBulkRequest (LrnQuestionBulkResponse): the Word import's check / commit — Q2 */
  questionsBulk: '/api/learning/questions/bulk',
  /** GET ?bankId (the bank as the Excel template, xlsx) — Q2 */
  questionsExport: '/api/learning/questions/export',
  /** GET ?quizId (LrnGradingQueueRow[]; quiz:grade) — L-T */
  gradingQueue: '/api/learning/grading',
  /** GET ?q&before (LrnDiagramDto[]) · POST LrnDiagramWrite (LrnDiagramDto) — L-D */
  diagrams: '/api/learning/diagrams',
  /** GET (LrnDiagramDto) · PUT LrnDiagramWrite (LrnDiagramDto: a new version) — L-D */
  diagram: (id: number) => `/api/learning/diagrams/${id}`,
  /** POST LrnMoleculeRequest (LrnMoleculeDto) — L-D */
  molecules: '/api/learning/molecules',
  /** GET (LrnAttemptDetailDto; quiz:grade) */
  attempt: (id: number) => `/api/learning/attempts/${id}`,
  /** POST grade LrnAttemptGradeRequest · void LrnAttemptVoidRequest · reopen (an extra attempt) (LrnAttemptDetailDto; quiz:grade) */
  attemptAction: (id: number, action: 'grade' | 'void' | 'reopen') => `/api/learning/attempts/${id}/${action}`,
} as const;

/** The learner (portal; @PortalApi + the learner gate). A4 = courses / lessons / progress / summary; Q1 = quizzes and attempts; V1 = playback (P2). */
export const LEARN_PATHS = {
  /** GET (LearnMe; callable before the addendum) — A4 */
  me: '/api/portal/learn/me',
  /** POST LearnNoticeAcceptRequest (LearnMe; before the addendum) — A4 */
  notice: '/api/portal/learn/notice',
  /** the study scope's student (`:id` ∈ ctx().portal.learnerIds, else 404 portal_student_not_found); the summary is the FOLLOW scope */
  student: (id: number) => ({
    /** GET (LearnCoursesResponse) — A4 */
    courses: `/api/portal/student/${id}/learn/courses`,
    /** GET (LearnCourseView) — A4 */
    course: (courseId: number) => `/api/portal/student/${id}/learn/courses/${courseId}`,
    /** GET (LearnLessonView) — A4 */
    lesson: (lessonId: number) => `/api/portal/student/${id}/learn/lessons/${lessonId}`,
    /** GET (LrnFileLink) — A4 */
    pdf: (lessonId: number) => `/api/portal/student/${id}/learn/lessons/${lessonId}/pdf`,
    /** POST LearnProgressRequest (204) — A4 */
    progress: (lessonId: number) => `/api/portal/student/${id}/learn/lessons/${lessonId}/progress`,
    /** POST PlayStartRequest (PlayStart) — V1 (P2) */
    play: (lessonId: number) => `/api/portal/student/${id}/learn/lessons/${lessonId}/play`,
    /** GET (QuizIntro) — Q1 */
    quiz: (quizId: number) => `/api/portal/student/${id}/learn/quizzes/${quizId}`,
    /** POST (AttemptView): start or resume — Q1 */
    attempts: (quizId: number) => `/api/portal/student/${id}/learn/quizzes/${quizId}/attempts`,
    /** GET (AttemptView) — Q1 */
    attempt: (attemptId: number) => `/api/portal/student/${id}/learn/attempts/${attemptId}`,
    /** PUT AttemptAnswersRequest (AttemptSaved) — Q1 */
    answers: (attemptId: number) => `/api/portal/student/${id}/learn/attempts/${attemptId}/answers`,
    /** POST AttemptNextRequest (AttemptView) — Q1 */
    next: (attemptId: number) => `/api/portal/student/${id}/learn/attempts/${attemptId}/next`,
    /** POST (AttemptResult) — Q1 */
    submit: (attemptId: number) => `/api/portal/student/${id}/learn/attempts/${attemptId}/submit`,
    /** GET (AttemptReview) — Q1 */
    review: (attemptId: number) => `/api/portal/student/${id}/learn/attempts/${attemptId}/review`,
    /** GET (LearnSummary; the FOLLOW scope: studentIds) — A4 */
    summary: `/api/portal/student/${id}/learn/summary`,
  }),
  /** P2 (V1): `@PortalPlay()` (a valid ticket `t`; the bearer optional) */
  playMaster: (sid: string) => `/api/portal/learn/play/${sid}/master.m3u8`,
  playMedia: (sid: string, rendition: string) => `/api/portal/learn/play/${sid}/${rendition}.m3u8`,
  playKey: (sid: string, group: number) => `/api/portal/learn/play/${sid}/k/${group}`,
  /** P2 (V1): `@PortalApi()` — POST PlayBeat (PlayBeatAnswer) / POST {pos} (204) */
  playBeat: (sid: string) => `/api/portal/learn/play/${sid}/beat`,
  playEnd: (sid: string) => `/api/portal/learn/play/${sid}/end`,
} as const;

/** Student sign-in additions (portal/auth; A2). */
export const LEARN_SIGN_IN_PATHS = {
  /** POST PortalCodeSignInRequest (PortalAuthResponse + the refresh cookie; @PortalPublic) */
  code: '/api/portal/auth/code',
  /** POST (with Phase 8: the mobile variant; MobilePortalAuthResponse) */
  mobileCode: '/api/portal/auth/mobile/code',
  /** POST PortalPinChangeRequest (204; @PortalApi, a code identity) */
  pin: '/api/portal/me/pin',
} as const;

/** The transcoding worker, protocol v1 (P2; console host only). */
export const WORKER_PATHS = {
  config: '/api/worker/v1/config',
  claim: '/api/worker/v1/claim',
  heartbeat: (jobId: number) => `/api/worker/v1/jobs/${jobId}/heartbeat`,
  probe: (jobId: number) => `/api/worker/v1/jobs/${jobId}/probe`,
  keys: (jobId: number) => `/api/worker/v1/jobs/${jobId}/keys`,
  uploadUrls: (jobId: number) => `/api/worker/v1/jobs/${jobId}/upload-urls`,
  rendition: (jobId: number) => `/api/worker/v1/jobs/${jobId}/rendition`,
  complete: (jobId: number) => `/api/worker/v1/jobs/${jobId}/complete`,
  fail: (jobId: number) => `/api/worker/v1/jobs/${jobId}/fail`,
} as const;

/** The console (admin.ecms.tadreb.live, @PlatformApi). C1 = limits + the `learning` setting section; C2 = jobs / usage (P2). */
export const LEARNING_PLATFORM_PATHS = {
  /** GET (TenantLimitsDto) · PUT TenantLimitsWrite (TenantLimitsDto) (centers:manage; audited) — C1 */
  tenantLimits: (tenantId: number) => `/api/platform/tenants/${tenantId}/limits`,
  /** GET ?status&tenantId (P2) — C2 */
  jobs: '/api/platform/learning/jobs',
  /** POST (P2) — C2 */
  jobAction: (id: number, action: 'retry' | 'cancel' | 'prioritize') => `/api/platform/learning/jobs/${id}/${action}`,
  /** GET ?month= (P2) — C2 */
  usage: '/api/platform/learning/usage',
  /** GET ?month= (text/csv; centers:read) — C2 */
  usageCsv: '/api/platform/learning/usage.csv',
} as const;

/** The SPA's routes (staff under the shell; learner inside the portal; print outside the shell). */
export const LEARNING_WEB_PATHS = {
  staff: '/learning',
  print: { quiz: (id: number) => `/print/learning/quiz/${id}`, credentials: '/print/learning/credentials' },
  learner: '/portal/learn',
  /**
   * Phase 9b (L-DK): the player-only page — the desktop shell opens it in its PROTECTED pop-up (apps/desktop
   * src/protect.rs PROTECTED_PATH_PREFIXES = ['/portal/learn/play/'], Phase 8 p8-rel), and small screens may use it.
   */
  learnerPlayer: (studentId: number, lessonId: number) => `/portal/learn/play/${studentId}/${lessonId}`,
} as const;
