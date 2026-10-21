/**
 * data-testid values of «التعلّم» (Phase 9 step 0). Like WA_TID / CHAT_TID (Phase 5) they are lazy constants, NOT in
 * testids.ts `TID` (one object in the staff app's initial bundle). The staff menu entry keeps the menu's own convention
 * (`nav-learning`). W2 (staff), W3 (learner) and C1 (console) ADD keys under their own branch only.
 */
export const LRN_TID = {
  /** «التعلّم» overview */
  overview: 'lrn-overview',
  /** placeholder pages (step 0; W2 replaces them) */
  placeholder: 'lrn-placeholder',
  courses: { page: 'lrn-courses', create: 'lrn-course-create', row: 'lrn-course-row' },
  course: { page: 'lrn-course', publish: 'lrn-course-publish', tab: 'lrn-course-tab' },
  lesson: { page: 'lrn-lesson', save: 'lrn-lesson-save', publish: 'lrn-lesson-publish' },
  bank: { page: 'lrn-bank', question: 'lrn-question', import: 'lrn-bank-import' },
  quiz: { page: 'lrn-quiz', publish: 'lrn-quiz-publish', print: 'lrn-quiz-print' },
  settings: { page: 'lrn-settings', enable: 'lrn-settings-enable', acceptNotice: 'lrn-settings-accept-notice' },
  /** the student page's «التعلّم» tab (form extension `learning`) */
  studentTab: { panel: 'lrn-student-tab', issuePin: 'lrn-student-issue-pin' },
  editor: { root: 'lrn-editor', math: 'lrn-editor-math', image: 'lrn-editor-image' },
  /** C1: the console — a center's «الحدود», a plan's «حدود الباقة», Settings → «التعلّم» */
  console: {
    limits: {
      panel: 'lrn-console-limits', edit: 'lrn-console-limits-edit', row: (key: string) => `lrn-console-limit-${key}`,
      field: (key: string) => `lrn-console-limit-field-${key}`, reason: 'lrn-console-limits-reason', save: 'lrn-console-limits-save',
    },
    planLimits: { section: 'lrn-console-plan-limits', field: (key: string) => `lrn-console-plan-limit-${key}` },
    settings: { section: 'lrn-console-settings', all: 'lrn-console-settings-all', tenants: 'lrn-console-settings-tenants', add: 'lrn-console-settings-add' },
  },
} as const;

export const LEARN_TID = {
  /** placeholder (step 0; W3 replaces it) */
  placeholder: 'learn-placeholder',
  home: 'learn-home',
  notice: { panel: 'learn-notice', accept: 'learn-notice-accept' },
  course: { card: 'learn-course-card', page: 'learn-course' },
  lesson: { page: 'learn-lesson', done: 'learn-lesson-done' },
  quiz: { intro: 'learn-quiz-intro', start: 'learn-quiz-start', submit: 'learn-quiz-submit', timer: 'learn-quiz-timer' },
  /** /portal/login «الدخول بكود الطالب» */
  codeLogin: { open: 'learn-code-login', code: 'learn-code', pin: 'learn-pin', submit: 'learn-code-submit' },
  /** the guardian's tab /portal/s/:id?tab=learning */
  guardianTab: 'learn-guardian-tab',
} as const;
