import { DUES_READ_PERMS, TID } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * The engine's generic list (every `/m/:model`; help 28 «القوائم والتصفية والتصدير»): the first step is the model's own
 * line (`tour.list.intro.<model>`, LIST_INTRO_MODELS; `list.intro.generic` for the others), then the tools every list
 * shares. One tour for all models: it runs by itself on the first list opened, and «؟» replays it on any list.
 */
export const LIST_TOUR = defineTour({
  id: 'list',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model',
  help: '/help/admin/lists-filters-export',
  ready: TID.cp.search,
  steps: [
    { id: 'intro', anchors: [TID.cp.title], title: 'list.intro.title', text: 'list.intro.{model}', fallbackText: 'list.intro.generic', placement: 'bottom' },
    { id: 'search', anchors: [TID.cp.search], placement: 'bottom' },
    { id: 'filters', anchors: [TID.cp.toggle], placement: 'bottom' },
    { id: 'pin', anchors: [TID.pin.toggle], placement: 'bottom' },
    { id: 'new', anchors: [TID.cp.new], placement: 'bottom' },
    { id: 'actions', anchors: [TID.cp.actions], placement: 'bottom' },
    { id: 'select', anchors: [TID.list.selectAll], phone: 'skip', placement: 'bottom' },
    { id: 'open', anchors: [TID.list.row(0)], phone: 'skip', placement: 'bottom' },
    { id: 'cards', anchors: [TID.list.row(0), TID.list.cards], phone: 'only', placement: 'top' },
  ],
});

/**
 * The engine's generic form (every `/m/:model/:id`; help 27 «صفحة الطالب» for the shared parts). A model's own form
 * tour (`form-student`, `form-group`; Package B: `form-exam`, `form-teacher`…) sets `extends: 'form'` and lists only its
 * own steps: these run first while `form` is unseen, and on every replay.
 */
export const FORM_TOUR = defineTour({
  id: 'form',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  ready: TID.form.root,
  steps: [
    { id: 'crumbs', anchors: [TID.form.crumbs], placement: 'bottom' },
    { id: 'fields', anchors: [TID.form.body], placement: 'top' },
    { id: 'save', anchors: [TID.form.save], placement: 'bottom' },
    { id: 'pager', anchors: [TID.form.pager], placement: 'bottom' },
    { id: 'more', anchors: [TID.form.more], placement: 'bottom' },
  ],
});

/** The student page (help 27): the header and its dues, the tabs, «إضافة إلى مجموعة», «تحصيل دفعة». */
export const FORM_STUDENT_TOUR = defineTour({
  id: 'form-student',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'student',
  extends: 'form',
  help: '/help/getting-started/student-page',
  ready: TID.student.header,
  steps: [
    { id: 'header', anchors: [TID.student.header], placement: 'bottom' },
    { id: 'card', anchors: [TID.cards.printStudent], placement: 'bottom' },
    { id: 'due', anchors: [TID.student.due], perms: DUES_READ_PERMS, placement: 'bottom' },
    { id: 'tabs', anchors: [TID.student.tabs], placement: 'bottom' },
    { id: 'enroll', anchors: [TID.group.enroll], before: [`click:${TID.form.tab('groups')}`], perms: ['enrollment:create'], placement: 'bottom' },
    { id: 'collect', anchors: [TID.payment.collect], before: [`click:${TID.form.tab('billing')}`], perms: ['payment:collect'], placement: 'bottom' },
  ],
});

/** The group page (help 17): the schedule, «توليد الحصص», «تسجيل طلاب», «طباعة بطاقات الطلاب», the tabs. */
export const FORM_GROUP_TOUR = defineTour({
  id: 'form-group',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'group',
  extends: 'form',
  help: '/help/getting-started/groups-and-schedules',
  ready: TID.group.header,
  steps: [
    { id: 'header', anchors: [TID.group.header], placement: 'bottom' },
    { id: 'schedule', anchors: [TID.form.field('schedule')], placement: 'top' },
    { id: 'generate', anchors: [TID.group.generateSessions], placement: 'bottom' },
    { id: 'enroll', anchors: [TID.group.enroll], perms: ['enrollment:create'], placement: 'bottom' },
    { id: 'cards', anchors: [TID.cards.printGroup], placement: 'bottom' },
    { id: 'tabs', anchors: [TID.form.tab('students'), TID.form.tab('sessions')], placement: 'top' },
  ],
});

export const ENGINE_TOURS = [LIST_TOUR, FORM_TOUR, FORM_STUDENT_TOUR, FORM_GROUP_TOUR] as const;
