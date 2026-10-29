import { TID } from '@ecms/shared';
import { defineTour, type TourDefInput } from './helpers';

/**
 * «أرني كيف» — one task tour per onboarding step («ابدأ مركزك خطوة بخطوة», @ecms/shared onboarding.ts), the owner's.
 * Started from the checklist (never by itself). The engine opens the task's first page (TASK_START in tour-engine.ts)
 * and starts at the first step whose `at` matches the address; each task step then waits for the owner's own action
 * (`advanceOn`). Leaving the path pauses the tour («استكمال الجولة»). When the tour ends, the engine asks the API
 * whether the step is done and names the next one.
 */
const task = (def: Omit<TourDefInput, 'surface' | 'kind' | 'route' | 'version' | 'ownerOnly'> & { version?: number }) =>
  defineTour({ version: 1, surface: 'staff', kind: 'task', route: '/', ownerOnly: true, ...def });

/** logo: «هوية المركز» → pick the file (it uploads at once) → the preview shows */
export const TASK_LOGO = task({
  id: 'task-logo', task: 'logo', help: '/help/admin/center-settings',
  steps: [
    { id: 'upload', at: '/settings/center/identity', anchors: [TID.settings.logoDrop], advanceOn: `visible:${TID.settings.logoPreview}`, placement: 'bottom' },
    { id: 'done', anchors: [TID.settings.logoPreview], placement: 'end' },
  ],
});

/** teacher: «المدرسون» → «جديد» → the name and the mobile → «حفظ» */
export const TASK_TEACHER = task({
  id: 'task-teacher', task: 'teacher', help: '/help/getting-started/master-data',
  steps: [
    { id: 'new', at: '/m/teacher', anchors: [TID.cp.new], advanceOn: 'route:/m/teacher/new', placement: 'bottom' },
    { id: 'fill', at: '/m/teacher/new', anchors: [TID.form.field('nameAr')], advanceOn: 'route:/m/teacher/:id', placement: 'bottom' },
    { id: 'done', placement: 'center' },
  ],
});

/** group: «جديد» → the name, subject, teacher and grade → «إضافة موعد» → the schedule → «حفظ» → «توليد الحصص» */
export const TASK_GROUP = task({
  id: 'task-group', task: 'group', help: '/help/getting-started/groups-and-schedules',
  steps: [
    { id: 'new', at: '/m/group', anchors: [TID.cp.new], advanceOn: 'route:/m/group/new', placement: 'bottom' },
    { id: 'fill', at: '/m/group/new', anchors: [TID.form.field('name')], advanceOn: `visible:${TID.schedule.day(0)}`, placement: 'bottom' },
    { id: 'schedule', at: '/m/group/new', anchors: [TID.form.field('schedule')], advanceOn: 'route:/m/group/:id', placement: 'top' },
    { id: 'generate', at: '/m/group/:id', anchors: [TID.group.generateSessions], advanceOn: 'click', placement: 'bottom' },
  ],
});

/** students: «استيراد من إكسل» (the wizard to its end), or «جديد» for one student → «حفظ» */
export const TASK_STUDENTS = task({
  id: 'task-students', task: 'students', help: '/help/getting-started/import-students',
  steps: [
    { id: 'choose', at: '/m/student', anchors: [TID.cp.actions, TID.cp.new], advanceOn: 'route:/m/student/*', placement: 'bottom' },
    { id: 'import', at: '/m/student/import', anchors: [TID.import.fileZone], advanceOn: `visible:${TID.import.done}`, placement: 'bottom' },
    { id: 'one', at: '/m/student/new', anchors: [TID.form.field('nameAr')], advanceOn: 'route:/m/student/:id', placement: 'bottom' },
  ],
});

/** cards: the group's «طباعة بطاقات الطلاب» (a new page) → «طباعة» there */
export const TASK_CARDS = task({
  id: 'task-cards', task: 'cards', help: '/help/attendance/self-check-in-and-cards',
  steps: [
    { id: 'open', at: '/m/group', anchors: [TID.list.row(0)], advanceOn: 'route:/m/group/:id', placement: 'bottom' },
    { id: 'print', at: '/m/group/:id', anchors: [TID.cards.printGroup], advanceOn: 'click', placement: 'bottom' },
    { id: 'done', anchors: [TID.cards.printGroup], placement: 'bottom' },
  ],
});

/** attendance: today's session → its register → mark → saved automatically */
export const TASK_ATTENDANCE = task({
  id: 'task-attendance', task: 'attendance', help: '/help/attendance/take-attendance',
  steps: [
    { id: 'session', at: '/attendance', anchors: [TID.attendance.card(0)], orCenter: true, advanceOn: 'route:/attendance/:id', placement: 'bottom' },
    { id: 'mark', at: '/attendance/:id', anchors: [TID.attendance.allPresent], advanceOn: `visible:${TID.attendance.saved}`, placement: 'bottom' },
    { id: 'done', anchors: [TID.attendance.saved], placement: 'top' },
  ],
});

/** payment: «شاشة الاستقبال» → scan or search → the amount and the method → «تحصيل وطباعة» → the receipt */
export const TASK_PAYMENT = task({
  id: 'task-payment', task: 'payment', help: '/help/reception/collect-and-receipts',
  steps: [
    { id: 'scan', at: '/pos', anchors: [TID.pos.scan], advanceOn: `visible:${TID.pos.card}`, placement: 'bottom' },
    // the whole area, «تحصيل وطباعة» included: the docked card keeps clear of the button it asks for
    { id: 'collect', at: '/pos', anchors: [TID.pos.collectArea], advanceOn: `visible:${TID.pos.collected}`, placement: 'start' },
    { id: 'done', anchors: [TID.pos.collected], placement: 'top' },
  ],
});

export const TASK_TOURS = [TASK_LOGO, TASK_TEACHER, TASK_GROUP, TASK_STUDENTS, TASK_CARDS, TASK_ATTENDANCE, TASK_PAYMENT] as const;
