/**
 * data-testid values of «التعلّم» (Phase 9 step 0). Like WA_TID / CHAT_TID (Phase 5) they are lazy constants, NOT in
 * testids.ts `TID` (one object in the staff app's initial bundle). The staff menu entry keeps the menu's own convention
 * (`nav-learning`). W2 (staff), W3 (learner) and C1 (console) ADD keys under their own branch only.
 */
export const LRN_TID = {
  /** «التعلّم» overview */
  overview: 'lrn-overview',
  /** W2: the frame's tabs (`lrn-nav-<key>`) */
  nav: 'lrn-nav',
  /** placeholder pages (step 0; W2 replaces them) */
  placeholder: 'lrn-placeholder',
  courses: {
    page: 'lrn-courses', create: 'lrn-course-create', row: 'lrn-course-row',
    /* W2 */
    search: 'lrn-courses-search', filterStatus: 'lrn-courses-status', createTitle: 'lrn-course-create-title', createTeacher: 'lrn-course-create-teacher',
    createSave: 'lrn-course-create-save',
  },
  course: {
    page: 'lrn-course', publish: 'lrn-course-publish', tab: 'lrn-course-tab',
    /* W2: the header, the outline, the settings, the access rules, the learners */
    unpublish: 'lrn-course-unpublish', status: 'lrn-course-status', checks: 'lrn-course-checks',
    unit: 'lrn-course-unit', unitEdit: 'lrn-course-unit-edit', unitTitle: 'lrn-course-unit-title', unitSave: 'lrn-course-unit-save', addUnit: 'lrn-course-add-unit',
    lesson: 'lrn-course-lesson', addLesson: 'lrn-course-add-lesson', lessonKind: 'lrn-course-lesson-kind', lessonTitle: 'lrn-course-lesson-title',
    lessonCreate: 'lrn-course-lesson-create',
    settings: 'lrn-course-settings', summary: 'lrn-course-summary', visibility: 'lrn-course-visibility', slug: 'lrn-course-slug',
    sequential: 'lrn-course-sequential', save: 'lrn-course-save',
    access: 'lrn-course-access', matching: 'lrn-course-matching', accessSave: 'lrn-course-access-save', accessRule: 'lrn-course-access-rule',
    accessKind: 'lrn-course-access-kind', accessAdd: 'lrn-course-access-add', accessGroup: 'lrn-course-access-group', accessGrade: 'lrn-course-access-grade',
    learners: 'lrn-course-learners',
  },
  lesson: {
    page: 'lrn-lesson', save: 'lrn-lesson-save', publish: 'lrn-lesson-publish',
    /* W2 */
    unpublish: 'lrn-lesson-unpublish', status: 'lrn-lesson-status', saveState: 'lrn-lesson-save-state', preview: 'lrn-lesson-preview',
    checks: 'lrn-lesson-checks', title: 'lrn-lesson-title', body: 'lrn-lesson-body', youtube: 'lrn-lesson-youtube', upload: 'lrn-lesson-upload',
    allowDownload: 'lrn-lesson-allow-download', quizOption: 'lrn-lesson-quiz-option', newQuiz: 'lrn-lesson-new-quiz', release: 'lrn-lesson-release',
    freePreview: 'lrn-lesson-free-preview',
  },
  bank: {
    page: 'lrn-bank', question: 'lrn-question', import: 'lrn-bank-import',
    /* W2: the bank page, its dialogs and the question editor */
    bank: 'lrn-bank-item', newBank: 'lrn-bank-new', bankTitle: 'lrn-bank-title', bankSave: 'lrn-bank-save', newQuestion: 'lrn-bank-new-question',
    search: 'lrn-bank-search', row: 'lrn-bank-row', importDialog: 'lrn-bank-import-dialog', importFile: 'lrn-bank-import-file',
    importCommit: 'lrn-bank-import-commit', questionSave: 'lrn-question-save', questionType: 'lrn-question-type', questionStem: 'lrn-question-stem',
    questionTf: 'lrn-question-tf', questionChoice: 'lrn-question-choice', questionCorrect: 'lrn-question-correct', questionAddChoice: 'lrn-question-add-choice',
    questionBank: 'lrn-question-bank', questionPoints: 'lrn-question-points',
  },
  quiz: {
    page: 'lrn-quiz', publish: 'lrn-quiz-publish', print: 'lrn-quiz-print',
    /* W2: the list, the builder, its dialogs and the attempts */
    list: 'lrn-quizzes', create: 'lrn-quiz-create', row: 'lrn-quiz-row', status: 'lrn-quiz-status', save: 'lrn-quiz-save', close: 'lrn-quiz-close',
    title: 'lrn-quiz-title', item: 'lrn-quiz-item', addQuestions: 'lrn-quiz-add-questions', addPool: 'lrn-quiz-add-pool', settings: 'lrn-quiz-settings',
    time: 'lrn-quiz-time', review: 'lrn-quiz-review', pickDialog: 'lrn-quiz-pick', pickRow: 'lrn-quiz-pick-row', pickAdd: 'lrn-quiz-pick-add',
    poolDialog: 'lrn-quiz-pool', poolCount: 'lrn-quiz-pool-count', poolAdd: 'lrn-quiz-pool-add',
    attempts: 'lrn-quiz-attempts', attempt: 'lrn-quiz-attempt', attemptDetail: 'lrn-quiz-attempt-detail', attemptVoid: 'lrn-quiz-attempt-void',
    attemptReason: 'lrn-quiz-attempt-reason', attemptVoidConfirm: 'lrn-quiz-attempt-void-confirm', attemptReopen: 'lrn-quiz-attempt-reopen',
  },
  settings: {
    page: 'lrn-settings', enable: 'lrn-settings-enable', acceptNotice: 'lrn-settings-accept-notice',
    /* W2 */
    notice: 'lrn-settings-notice', signIn: 'lrn-settings-sign-in', save: 'lrn-settings-save',
  },
  /** W2: «ملفات التعلّم» */
  media: { page: 'lrn-media', row: 'lrn-media-row', delete: 'lrn-media-delete' },
  /** the student page's «التعلّم» tab (form extension `learning`) */
  studentTab: {
    panel: 'lrn-student-tab', issuePin: 'lrn-student-issue-pin',
    /* W2 */
    disablePin: 'lrn-student-disable-pin', credState: 'lrn-student-cred-state', slip: 'lrn-student-slip', slipCode: 'lrn-student-slip-code',
    slipPin: 'lrn-student-slip-pin', print: 'lrn-student-slip-print',
  },
  /** W2: the print pages */
  print: {
    slips: 'lrn-print-slips', slip: 'lrn-print-slip', slipsPrint: 'lrn-print-slips-print', slipsMissing: 'lrn-print-slips-missing',
    slipsIssue: 'lrn-print-slips-issue', form: 'lrn-print-form', formBadge: 'lrn-print-form-badge', key: 'lrn-print-key', keyPage: 'lrn-print-key-page',
    item: 'lrn-print-item',
  },
  editor: { root: 'lrn-editor', math: 'lrn-editor-math', image: 'lrn-editor-image' },
  /** C1: the console — a center's «الحدود», a plan's «حدود الباقة», Settings → «التعلّم» */
  console: {
    limits: {
      panel: 'lrn-console-limits', edit: 'lrn-console-limits-edit', row: (key: string) => `lrn-console-limit-${key}`,
      field: (key: string) => `lrn-console-limit-field-${key}`, reason: 'lrn-console-limits-reason', save: 'lrn-console-limits-save',
    },
    planLimits: { section: 'lrn-console-plan-limits', field: (key: string) => `lrn-console-plan-limit-${key}` },
    settings: { section: 'lrn-console-settings', all: 'lrn-console-settings-all', tenants: 'lrn-console-settings-tenants', add: 'lrn-console-settings-add' },
    /** p9c: Settings → «التعلّم»'s «الفيديو المحمي» (off / all / some + the centers) and «معالجة الفيديو» (the worker) */
    video: {
      mode: (m: string) => `lrn-console-video-${m}`, tenants: 'lrn-console-video-tenants', add: 'lrn-console-video-add', noLearning: 'lrn-console-video-no-learning',
      paused: 'lrn-console-worker-paused', from: 'lrn-console-worker-from', to: 'lrn-console-worker-to', duty: 'lrn-console-worker-duty',
      queue: 'lrn-console-worker-queue',
    },
  },
} as const;

export const LEARN_TID = {
  /** /portal/learn: the frame (LearnMe + the addendum), the study scope's picker, a learner's card; /portal's entry */
  frame: 'learn-frame',
  home: 'learn-home',
  learner: 'learn-learner',
  entry: 'learn-entry',
  notice: { panel: 'learn-notice', accept: 'learn-notice-accept' },
  /** «مقرراتي» */
  courses: { page: 'learn-courses', resume: 'learn-resume', locked: 'learn-locked-course', upcoming: 'learn-upcoming-quiz', pin: 'learn-pin-open' },
  course: { card: 'learn-course-card', page: 'learn-course', next: 'learn-next', unit: 'learn-unit' },
  lesson: {
    page: 'learn-lesson', done: 'learn-lesson-done', completed: 'learn-lesson-completed', youtube: 'learn-youtube', youtubePlay: 'learn-youtube-play',
    pdf: 'learn-pdf-open', quiz: 'learn-lesson-quiz', prev: 'learn-prev', next: 'learn-next-lesson',
  },
  quiz: {
    intro: 'learn-quiz-intro', start: 'learn-quiz-start', submit: 'learn-quiz-submit', timer: 'learn-quiz-timer', blocked: 'learn-quiz-blocked',
    previous: 'learn-quiz-previous', taker: 'learn-attempt', item: 'learn-quiz-item', choice: 'learn-choice', save: 'learn-save-state',
    warning: 'learn-timer-warning', next: 'learn-quiz-next', prev: 'learn-quiz-prev', confirm: 'learn-submit-confirm', confirmYes: 'learn-submit-confirm-yes',
    result: 'learn-quiz-result', score: 'learn-quiz-score', openReview: 'learn-open-review',
  },
  review: { page: 'learn-review', item: 'learn-review-item', score: 'learn-review-score' },
  /** /portal/login «الدخول بكود الطالب» */
  codeLogin: { open: 'learn-code-login', code: 'learn-code', pin: 'learn-pin', submit: 'learn-code-submit', error: 'learn-code-error' },
  /** «تغيير الرقم السري» (a code identity) */
  pin: { form: 'learn-pin-form' },
  /** the guardian's tab /portal/s/:id?tab=learning */
  guardianTab: 'learn-guardian-tab',
  guardian: { course: 'learn-guardian-course', quiz: 'learn-guardian-quiz' },
} as const;
