import { LRN_Q2_TID, LRN_TID } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «التعلّم» (features/learning; help 21 «التعلّم: المقررات والاختبارات الإلكترونية», 23 «دروس الفيديو المحمي», 24
 * «الاختبارات الإلكترونية: أنواع الأسئلة والتصحيح», 25 «أدوات كتابة الدروس»). Every tour needs the center feature
 * `learning` (AppContext.learning(): the platform made it available) and the screen's own permissions, as the routes'
 * guards (features/learning/learning-access.ts): authoring `learning:teach` (canTeach, which `learning:manage` implies),
 * the quizzes' read screens `learning:teach` or `quiz:grade`, the settings and the protection alerts `learning:manage`
 * (navCan: never a teacher-limited user). Protection wording only per docs/design/copy/learning/claims.md.
 */
const TEACH = ['learning:teach'] as const;
const QUIZZES = ['learning:teach', 'quiz:grade'] as const;
const MANAGE = ['learning:manage'] as const;
const ANY = ['learning:teach', 'learning:manage', 'quiz:grade'] as const;
const LEARNING = ['learning'] as const;

/** /learning «نظرة عامة» (the menu's «التعلّم»): the tabs, what learners see now, the storage, «ابدأ من هنا». */
export const LEARNING_TOUR = defineTour({
  id: 'learning',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning',
  perms: ANY,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.overviewStorage,
  steps: [
    { id: 'tabs', anchors: [LRN_TID.nav], placement: 'auto' },
    { id: 'state', anchors: [LRN_TID.overviewState], placement: 'bottom' },
    { id: 'storage', anchors: [LRN_TID.overviewStorage], placement: 'auto' },
    { id: 'next', anchors: [LRN_TID.overviewNext], perms: TEACH, placement: 'top' },
    { id: 'settings', anchors: [LRN_TID.navTab('settings')], perms: MANAGE, placement: 'auto' },
  ],
});

/** /learning/courses «المقررات»: the search, the status filter, «مقرر جديد», a course's card. */
export const LEARNING_COURSES_TOUR = defineTour({
  id: 'learning-courses',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/courses',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.courses.create,
  steps: [
    { id: 'search', anchors: [LRN_TID.courses.search], placement: 'bottom' },
    { id: 'status', anchors: [LRN_TID.courses.statusTab('all')], placement: 'bottom' },
    { id: 'create', anchors: [LRN_TID.courses.create], placement: 'bottom' },
    { id: 'card', anchors: [LRN_TID.courses.row], placement: 'auto' },
  ],
});

/** /learning/courses/:id — the course builder: its state, «نشر المقرر», the tabs, the units and lessons, the access rules. */
export const LEARNING_COURSE_TOUR = defineTour({
  id: 'learning-course',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/courses/:id',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.course.status,
  steps: [
    { id: 'status', anchors: [LRN_TID.course.status], placement: 'bottom' },
    { id: 'publish', anchors: [LRN_TID.course.publish, LRN_TID.course.unpublish], placement: 'bottom' },
    { id: 'tabs', anchors: [LRN_TID.course.tabOf('content')], placement: 'bottom' },
    { id: 'units', anchors: [LRN_TID.course.addUnit], placement: 'top' },
    { id: 'lesson', anchors: [LRN_TID.course.addLesson], placement: 'auto' },
    { id: 'access', anchors: [LRN_TID.course.tabOf('access')], placement: 'bottom' },
    { id: 'learners', anchors: [LRN_TID.course.tabOf('learners')], placement: 'bottom' },
  ],
});

/**
 * /learning/lessons/:id — the lesson editor, whatever its kind: the save state, the content (text, a link, a PDF, a quiz),
 * the editor's tools (help 25), the release, «معاينة مجانية», «معاينة», «نشر الدرس».
 */
export const LEARNING_LESSON_TOUR = defineTour({
  id: 'learning-lesson',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/lessons/:id',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.lesson.status,
  steps: [
    { id: 'status', anchors: [LRN_TID.lesson.status], placement: 'bottom' },
    {
      id: 'content',
      anchors: [LRN_TID.lesson.body, LRN_TID.lesson.youtube, LRN_TID.lesson.embed, LRN_TID.lesson.allowDownload, LRN_TID.lesson.quizOption, LRN_TID.lesson.newQuiz],
      placement: 'auto',
    },
    { id: 'tools', anchors: [LRN_TID.editor.tool('math'), LRN_TID.editor.tool('callout')], placement: 'bottom' },
    { id: 'release', anchors: [LRN_TID.lesson.releaseOf('now')], placement: 'auto' },
    { id: 'free', anchors: [LRN_TID.lesson.freePreview], placement: 'auto' },
    { id: 'preview', anchors: [LRN_TID.lesson.preview], placement: 'bottom' },
    { id: 'publish', anchors: [LRN_TID.lesson.publish, LRN_TID.lesson.unpublish], placement: 'bottom' },
  ],
});

/** /learning/quizzes «الاختبارات الإلكترونية»: the status filter, «التصحيح», «اختبار جديد», a quiz's row. */
export const LEARNING_QUIZZES_TOUR = defineTour({
  id: 'learning-quizzes',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/quizzes',
  perms: QUIZZES,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_TID.quiz.list,
  steps: [
    { id: 'status', anchors: [LRN_TID.quiz.list], placement: 'bottom' },
    { id: 'grading', anchors: [LRN_Q2_TID.quiz.gradingLink], placement: 'bottom' },
    { id: 'create', anchors: [LRN_TID.quiz.create], perms: TEACH, placement: 'bottom' },
    { id: 'row', anchors: [LRN_TID.quiz.row], placement: 'auto' },
  ],
});

/**
 * /learning/quizzes/:id — the quiz builder (a grader reads it): the state, its questions, the settings, the link to
 * «الاختبارات», the attempts / grading / analysis, «طباعة», «نشر الاختبار».
 */
export const LEARNING_QUIZ_TOUR = defineTour({
  id: 'learning-quiz',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/quizzes/:id',
  perms: QUIZZES,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_TID.quiz.status,
  steps: [
    { id: 'status', anchors: [LRN_TID.quiz.status], placement: 'bottom' },
    { id: 'items', anchors: [LRN_TID.quiz.addQuestions], perms: TEACH, placement: 'auto' },
    { id: 'settings', anchors: [LRN_TID.quiz.settings], placement: 'top' },
    { id: 'exams', anchors: [LRN_TID.quiz.exams], perms: TEACH, placement: 'top' },
    { id: 'links', anchors: [LRN_TID.quiz.attemptsLink], placement: 'bottom' },
    { id: 'print', anchors: [LRN_TID.quiz.print], perms: TEACH, placement: 'bottom' },
    { id: 'publish', anchors: [LRN_TID.quiz.publish], perms: TEACH, placement: 'bottom' },
  ],
});

/** /learning/bank «بنك الأسئلة»: the banks, «سؤال جديد», the imports and the export, the search, a question's row. */
export const LEARNING_BANK_TOUR = defineTour({
  id: 'learning-bank',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/bank',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_TID.bank.newBank,
  steps: [
    { id: 'banks', anchors: [LRN_TID.bank.bank, LRN_TID.bank.newBank], placement: 'auto' },
    { id: 'new', anchors: [LRN_TID.bank.newQuestion], placement: 'bottom' },
    { id: 'import', anchors: [LRN_Q2_TID.bank.wordImport, LRN_TID.bank.import], placement: 'bottom' },
    { id: 'search', anchors: [LRN_TID.bank.search], placement: 'bottom' },
    { id: 'row', anchors: [LRN_TID.bank.row], placement: 'auto' },
  ],
});

/** /learning/bank/questions/:id (or `new`) — the question editor: the type, the text, the answer, the points, the preview, «حفظ». */
export const LEARNING_QUESTION_TOUR = defineTour({
  id: 'learning-question',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/bank/questions/:id',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_TID.bank.questionSave,
  steps: [
    { id: 'type', anchors: [LRN_Q2_TID.question.typeSelect, LRN_Q2_TID.question.typeFixed], placement: 'auto' },
    { id: 'stem', anchors: [LRN_TID.bank.questionStem], placement: 'auto' },
    { id: 'answer', anchors: [LRN_TID.bank.questionAnswer], placement: 'auto' },
    { id: 'points', anchors: [LRN_TID.bank.questionPoints], placement: 'auto' },
    { id: 'preview', anchors: [LRN_TID.bank.questionPreview], placement: 'auto' },
    { id: 'save', anchors: [LRN_TID.bank.questionSave], placement: 'bottom' },
  ],
});

/** /learning/media «ملفات التعلّم»: the kind filter, a file's row, why a file cannot be deleted. */
export const LEARNING_MEDIA_TOUR = defineTour({
  id: 'learning-media',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/media',
  perms: TEACH,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.media.page,
  steps: [
    { id: 'kinds', anchors: [LRN_TID.media.page], placement: 'bottom' },
    { id: 'row', anchors: [LRN_TID.media.row], placement: 'auto' },
    { id: 'delete', anchors: [LRN_TID.media.delete], placement: 'auto' },
  ],
});

/** /learning/grading «التصحيح» (help 24 step 6): the queue, an attempt waiting, how grading ends. */
export const LEARNING_GRADING_TOUR = defineTour({
  id: 'learning-grading',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/grading',
  perms: QUIZZES,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_Q2_TID.grading.hint,
  steps: [
    { id: 'queue', anchors: [LRN_Q2_TID.grading.hint], placement: 'bottom' },
    { id: 'row', anchors: [LRN_Q2_TID.grading.row, LRN_Q2_TID.grading.empty], placement: 'auto' },
    centerStep('grade'),
  ],
});

/** /learning/quizzes/:id/attempts «المحاولات والتصحيح» (help 24 steps 7, 9, 11): filters, an attempt, the signals, void /
 * reopen, «إعادة التصحيح», the export. */
export const LEARNING_ATTEMPTS_TOUR = defineTour({
  id: 'learning-attempts',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/quizzes/:id/attempts',
  perms: QUIZZES,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_Q2_TID.attempts.flagsNote,
  steps: [
    { id: 'filters', anchors: [LRN_Q2_TID.attempts.needsGrading], placement: 'bottom' },
    { id: 'row', anchors: [LRN_TID.quiz.attempt], placement: 'auto' },
    { id: 'flags', anchors: [LRN_Q2_TID.attempts.flagsNote], placement: 'bottom' },
    { id: 'void', anchors: [LRN_TID.quiz.attemptVoid, LRN_TID.quiz.attemptReopen], placement: 'auto' },
    { id: 'regrade', anchors: [LRN_Q2_TID.attempts.regrade], placement: 'bottom' },
    { id: 'export', anchors: [LRN_Q2_TID.attempts.export], placement: 'bottom' },
  ],
});

/** /learning/quizzes/:id/analysis «تحليل الأسئلة» (help 24 step 8). */
export const LEARNING_ANALYSIS_TOUR = defineTour({
  id: 'learning-analysis',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/quizzes/:id/analysis',
  perms: QUIZZES,
  features: LEARNING,
  help: '/help/learning/quiz-questions-and-grading',
  ready: LRN_Q2_TID.analysis.figures,
  steps: [
    { id: 'approximate', anchors: [LRN_Q2_TID.analysis.approximate], placement: 'bottom' },
    // no submitted attempt yet: the page shows only «لا توجد محاولات مسلّمة بعد», and «؟» still explains it
    { id: 'figures', anchors: [LRN_Q2_TID.analysis.figures], orCenter: true, placement: 'bottom' },
    { id: 'item', anchors: [LRN_Q2_TID.analysis.item], placement: 'auto' },
    { id: 'legend', anchors: [LRN_Q2_TID.analysis.legend], placement: 'top' },
  ],
});

/** /learning/settings «إعدادات التعلّم» (help 21 steps 1–2; 23 for «الفيديو المحمي»). */
export const LEARNING_SETTINGS_TOUR = defineTour({
  id: 'learning-settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/settings',
  perms: MANAGE,
  features: LEARNING,
  help: '/help/learning/learning',
  ready: LRN_TID.settings.page,
  steps: [
    { id: 'before', anchors: [LRN_TID.settings.page], placement: 'bottom' },
    { id: 'notice', anchors: [LRN_TID.settings.acceptNotice, LRN_TID.settings.notice], placement: 'auto' },
    { id: 'enable', anchors: [LRN_TID.settings.enable], placement: 'auto' },
    { id: 'signin', anchors: [LRN_TID.settings.signInModes], placement: 'auto' },
    { id: 'statuses', anchors: [LRN_TID.settings.statuses], placement: 'auto' },
    { id: 'save', anchors: [LRN_TID.settings.save], placement: 'top' },
    { id: 'video', anchors: [LRN_TID.settings.video], placement: 'top' },
  ],
});

/** /learning/security «تنبيهات الحماية» (help 23 steps 10–11; protected video only — the route's own guard). */
export const LEARNING_SECURITY_TOUR = defineTour({
  id: 'learning-security',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/learning/security',
  perms: MANAGE,
  features: LEARNING,
  help: '/help/learning/protected-video',
  ready: LRN_TID.security.search,
  steps: [
    { id: 'search', anchors: [LRN_TID.security.search], placement: 'bottom' },
    { id: 'events', anchors: [LRN_TID.security.events], placement: 'top' },
    { id: 'event', anchors: [LRN_TID.security.event], placement: 'auto' },
    centerStep('limits'),
  ],
});

export const LEARNING_TOURS = [
  LEARNING_TOUR, LEARNING_COURSES_TOUR, LEARNING_COURSE_TOUR, LEARNING_LESSON_TOUR, LEARNING_QUIZZES_TOUR, LEARNING_QUIZ_TOUR,
  LEARNING_BANK_TOUR, LEARNING_QUESTION_TOUR, LEARNING_MEDIA_TOUR, LEARNING_GRADING_TOUR, LEARNING_ATTEMPTS_TOUR,
  LEARNING_ANALYSIS_TOUR, LEARNING_SETTINGS_TOUR, LEARNING_SECURITY_TOUR,
] as const;
