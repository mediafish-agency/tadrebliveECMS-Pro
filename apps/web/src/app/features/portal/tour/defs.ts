/**
 * «الجولة الإرشادية» of the student and guardian portal (surface `portal`; Package B writes them — docs/TOURS.md).
 * Texts: the i18n scope `portal-tour` (apps/web/public/i18n/portal-tour/{ar,en}.json), keys `<tourId>.<stepId>.title|text`.
 * Lazy like the staff ones: the portal shell imports this file with import() when a tour starts. Never import staff
 * code here (portal-boundary.spec.ts): only @ecms/shared and @ecms/client/tour/*.
 *
 * The portal knows no permissions (TourViewer.can is always false): no tour or step here sets `perms`. What a center
 * shows decides what a step points at instead — a tab the center hides (money above all: «المستحقات والإيصالات» only
 * when the portal shows them, `sections.balance` / `receipts`) has no tab button and no panel, so its steps find no
 * anchor and are skipped. Help: 14 «تفعيل بوابة الطلاب وأولياء الأمور» («ما يراه ولي الأمر»), 33 «التعلّم للطلاب
 * وأولياء الأمور».
 */
import { LEARN_TID, TID, defineTour, type TourDef, type TourDefInput, type TourId, type TourStepInput } from '@ecms/shared';

const PORTAL_HELP = '/help/portal/portal';
const LEARN_HELP = '/help/learning/learning-for-students-and-guardians';

/** The tab key of every `portal-tab-<key>` id of TOUR_IDS (a new tab's tour: its id there, then one `tabTour` line). */
type PortalTabTourId = Extract<TourId, `portal-tab-${string}`>;
export type PortalTabTourKey = PortalTabTourId extends `portal-tab-${infer K}` ? K : never;

/**
 * A tab's tour: id `portal-tab-<tab>`, route `/portal/s/:id?tab=<tab>` (the tab is in the address, portal-student.page
 * `select`). The first step is the tab's own button. Adding a tab (e.g. «كتبي» from the books release) is one line in
 * PORTAL_TAB_TOURS, plus its id in TOUR_IDS and its texts.
 */
export function tabTour(tab: PortalTabTourKey, steps: readonly TourStepInput[], extra: Partial<TourDefInput> = {}): TourDef {
  return defineTour({
    id: `portal-tab-${tab}` as PortalTabTourId,
    version: 1,
    surface: 'portal',
    kind: 'screen',
    route: `/portal/s/:id?tab=${tab}`,
    help: PORTAL_HELP,
    ready: TID.portal.panelHead,
    steps: [{ id: 'tab', anchors: [TID.portal.tab(tab)], placement: 'bottom' }, ...steps],
    ...extra,
  });
}

/** The first sign-in on /portal: the students, a student's page and its tabs, «التعلّم», «الأجهزة», the language, «؟». */
export const PORTAL_WELCOME_TOUR = defineTour({
  id: 'portal-welcome',
  version: 1,
  surface: 'portal',
  kind: 'welcome',
  route: '/portal',
  help: PORTAL_HELP,
  ready: TID.portal.children,
  steps: [
    { id: 'hello', placement: 'center' },
    { id: 'students', anchors: [TID.portal.children], placement: 'auto' },
    { id: 'tabs', placement: 'center' },
    { id: 'learn', anchors: [LEARN_TID.entry], placement: 'bottom' },
    { id: 'devices', anchors: [TID.portal.devicesLink], placement: 'bottom' },
    { id: 'lang', anchors: [TID.portal.lang], placement: 'bottom' },
    { id: 'help', anchors: [TID.tour.help], placement: 'bottom' },
  ],
});

/** /portal «الطلاب»: a student's card and its figures, «إضافة إلى الشاشة الرئيسية», «تسجيل الخروج». */
export const PORTAL_HOME_TOUR = defineTour({
  id: 'portal-home',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal',
  help: PORTAL_HELP,
  ready: TID.portal.children,
  steps: [
    { id: 'cards', anchors: [TID.portal.children], placement: 'auto' },
    { id: 'install', anchors: [TID.portal.installHint], placement: 'top' },
    { id: 'logout', anchors: [TID.portal.logout], placement: 'bottom' },
  ],
});

/** /portal/devices «الأجهزة». */
export const PORTAL_DEVICES_TOUR = defineTour({
  id: 'portal-devices',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/devices',
  help: PORTAL_HELP,
  ready: TID.portal.deviceList,
  steps: [
    { id: 'list', anchors: [TID.portal.deviceList], placement: 'auto' },
    { id: 'others', anchors: [TID.portal.endOthers], placement: 'top' },
    { id: 'here', anchors: [TID.portal.logoutHere], placement: 'top' },
  ],
});

/**
 * /portal/s/:id with no `?tab=`: «نظرة عامة» is the tab the page opens on, and selecting it REMOVES the query
 * (portal-student.page `select`), so this tour's route has none (the other tabs' own routes are more specific). The
 * switcher shows for a number that follows several students only.
 */
export const PORTAL_TAB_OVERVIEW_TOUR = defineTour({
  id: 'portal-tab-overview',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/s/:id',
  help: PORTAL_HELP,
  ready: TID.portal.head,
  steps: [
    { id: 'switcher', anchors: [TID.portal.switcher], placement: 'bottom' },
    { id: 'head', anchors: [TID.portal.head], placement: 'bottom' },
    { id: 'tabs', anchors: [TID.portal.tabs], placement: 'bottom' },
    { id: 'rate', anchors: [TID.portal.attendanceRate], placement: 'auto' },
    { id: 'next', anchors: [TID.portal.nextSession], placement: 'auto' },
    { id: 'money', anchors: [TID.portal.tab('money')], placement: 'bottom' },
  ],
});

/** Every tab but the overview (portal-tabs.ts PortalTabKey): its button, then what its panel shows. */
export const PORTAL_TAB_TOURS: readonly TourDef[] = [
  tabTour('attendance', [
    { id: 'rows', anchors: [TID.portal.rows], placement: 'auto' },
    { id: 'status', anchors: [TID.portal.chip], placement: 'auto' },
    { id: 'more', anchors: [TID.portal.more], placement: 'top' },
  ]),
  tabTour('marks', [
    { id: 'rows', anchors: [TID.portal.rows], placement: 'auto' },
    { id: 'scores', anchors: [TID.portal.score], placement: 'auto' },
  ]),
  tabTour('exams', [
    { id: 'rows', anchors: [TID.portal.rows], placement: 'auto' },
    { id: 'score', anchors: [TID.portal.score], placement: 'auto' },
  ]),
  tabTour('results', [
    { id: 'period', anchors: [TID.portal.panelHead], placement: 'bottom' },
    { id: 'subject', anchors: [TID.portal.subject], placement: 'auto' },
  ]),
  tabTour('schedule', [
    { id: 'groups', anchors: [TID.portal.group], placement: 'auto' },
    { id: 'upcoming', anchors: [TID.portal.rows], placement: 'auto' },
  ]),
  tabTour('lms', [
    { id: 'rows', anchors: [TID.portal.rows], placement: 'auto' },
    { id: 'status', anchors: [TID.portal.chip], placement: 'auto' },
  ]),
  tabTour('learning', [
    { id: 'courses', anchors: [LEARN_TID.guardian.course], placement: 'auto' },
    { id: 'quizzes', anchors: [LEARN_TID.guardian.quiz], placement: 'auto' },
  ], { help: LEARN_HELP }),
  // «كتبي» (inventory phase 1): the orders and the free copies received; the panel has no panel head of its own
  tabTour('books', [
    { id: 'orders', anchors: [TID.portal.bookOrders], placement: 'auto' },
    { id: 'given', anchors: [TID.portal.bookGiven(0)], placement: 'auto' },
  ], { ready: TID.portal.section('books'), help: '/help/books/books-orders-and-returns' }),
  // money: the tab exists only when the center shows the dues or the receipts (portal-tabs.ts portalTabs, `showMoney`)
  tabTour('money', [
    { id: 'balance', anchors: [TID.portal.section('balance')], placement: 'auto' },
    { id: 'receipts', anchors: [TID.portal.section('receipts')], placement: 'auto' },
  ], { ready: TID.portal.tab('money') }),
];

/** /portal/learn — the study scope (a guardian who may study with several children; one student goes straight on). */
export const PORTAL_LEARN_TOUR = defineTour({
  id: 'portal-learn',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/learn',
  help: LEARN_HELP,
  ready: LEARN_TID.home,
  steps: [
    { id: 'home', anchors: [LEARN_TID.home], placement: 'bottom' },
    { id: 'learner', anchors: [LEARN_TID.learner], placement: 'auto' },
    { id: 'follow', placement: 'center' },
  ],
});

/** /portal/learn/s/:id «مقرراتي». */
export const PORTAL_LEARN_COURSES_TOUR = defineTour({
  id: 'portal-learn-courses',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/learn/s/:id',
  help: LEARN_HELP,
  ready: LEARN_TID.courses.page,
  steps: [
    { id: 'resume', anchors: [LEARN_TID.courses.resume], placement: 'bottom' },
    { id: 'course', anchors: [LEARN_TID.course.card], placement: 'auto' },
    { id: 'quizzes', anchors: [LEARN_TID.courses.upcoming], placement: 'auto' },
    { id: 'locked', anchors: [LEARN_TID.courses.locked], placement: 'auto' },
    { id: 'pin', anchors: [LEARN_TID.courses.pin], placement: 'bottom' },
  ],
});

/** /portal/learn/s/:id/c/:courseId — a course. */
export const PORTAL_LEARN_COURSE_TOUR = defineTour({
  id: 'portal-learn-course',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/learn/s/:id/c/:courseId',
  help: LEARN_HELP,
  ready: LEARN_TID.course.hero,
  steps: [
    { id: 'hero', anchors: [LEARN_TID.course.hero], placement: 'bottom' },
    { id: 'next', anchors: [LEARN_TID.course.next], placement: 'bottom' },
    { id: 'units', anchors: [LEARN_TID.course.unit], placement: 'auto' },
    { id: 'states', placement: 'center' },
  ],
});

/** /portal/learn/s/:id/l/:lessonId — a lesson: its content by kind, «تم», «السابق» / «التالي». */
export const PORTAL_LEARN_LESSON_TOUR = defineTour({
  id: 'portal-learn-lesson',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/learn/s/:id/l/:lessonId',
  help: LEARN_HELP,
  steps: [
    {
      id: 'content',
      anchors: [LEARN_TID.lesson.body, LEARN_TID.lesson.youtube, LEARN_TID.lesson.embed, LEARN_TID.lesson.pdf, LEARN_TID.lesson.quiz],
      placement: 'auto',
    },
    { id: 'done', anchors: [LEARN_TID.lesson.done, LEARN_TID.lesson.completed], placement: 'top' },
    { id: 'pager', anchors: [LEARN_TID.lesson.next, LEARN_TID.lesson.prev], placement: 'top' },
  ],
});

/** /portal/learn/s/:id/q/:quizId — a quiz's intro, before «بدء الاختبار». */
export const PORTAL_LEARN_QUIZ_TOUR = defineTour({
  id: 'portal-learn-quiz',
  version: 1,
  surface: 'portal',
  kind: 'screen',
  route: '/portal/learn/s/:id/q/:quizId',
  help: LEARN_HELP,
  ready: LEARN_TID.quiz.rules,
  steps: [
    { id: 'rules', anchors: [LEARN_TID.quiz.rules], placement: 'bottom' },
    { id: 'start', anchors: [LEARN_TID.quiz.start, LEARN_TID.quiz.blocked], placement: 'top' },
    { id: 'submit', placement: 'center' },
    { id: 'previous', anchors: [LEARN_TID.quiz.previous], placement: 'top' },
  ],
});

export const PORTAL_TOURS: readonly TourDef[] = [
  PORTAL_WELCOME_TOUR, PORTAL_HOME_TOUR, PORTAL_DEVICES_TOUR, PORTAL_TAB_OVERVIEW_TOUR, ...PORTAL_TAB_TOURS,
  PORTAL_LEARN_TOUR, PORTAL_LEARN_COURSES_TOUR, PORTAL_LEARN_COURSE_TOUR, PORTAL_LEARN_LESSON_TOUR, PORTAL_LEARN_QUIZ_TOUR,
];
