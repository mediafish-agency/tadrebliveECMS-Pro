import { TID, type TourDef } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «تسجيل الحضور» (/attendance; help 03 §1): the day's sessions as cards, by state, with their attendance bar. The menu's
 * rule: attendance:mark. `ready` = the day's sessions (the cards, or «لا توجد حصص في هذا اليوم») once they loaded.
 */
export const ATTENDANCE_DAY_TOUR = defineTour({
  id: 'attendance-day',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/attendance',
  perms: ['attendance:mark'],
  help: '/help/attendance/take-attendance',
  ready: TID.attendance.daySessions,
  steps: [
    { id: 'day', anchors: [TID.attendance.dayNav], placement: 'bottom' },
    { id: 'sessions', anchors: [TID.attendance.daySessions], placement: 'top' },
    // the first session's card (skipped on a day without sessions)
    { id: 'open', anchors: [TID.attendance.card(0)], placement: 'bottom' },
  ],
});

/**
 * The session register «كشف الحضور» (/attendance/:sessionId; help 03 §2–§7, help 08 for the marks). The page records
 * with attendance:mark (canMark; the menu's rule for the day view that opens it); the keyboard shortcuts are hidden below
 * 600 px, so the statuses step has a phone variant. WhatsApp links show once an absence or marks are saved, for
 * reminder:send / result:send (canLogReminder).
 */
export const ATTENDANCE_SHEET_TOUR = defineTour({
  id: 'attendance-sheet',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/attendance/:sessionId',
  perms: ['attendance:mark'],
  help: '/help/attendance/take-attendance',
  ready: TID.attendance.scan,
  steps: [
    { id: 'statuses', anchors: [TID.attendance.rows], phone: 'skip', placement: 'top' },
    { id: 'statuses-phone', anchors: [TID.attendance.rows], phone: 'only', placement: 'top' },
    { id: 'scan', anchors: [TID.attendance.scan], placement: 'bottom' },
    { id: 'bulk', anchors: [TID.attendance.allPresent], placement: 'bottom' },
    { id: 'guest', anchors: [TID.attendance.addGuest], placement: 'bottom' },
    // «رقم الحصة» in the header (shown to those who record attendance, on a session that is not cancelled)
    { id: 'lesson', anchors: [TID.attendance.lessonNo], placement: 'bottom' },
    // the first row's «تسميع» / «واجب» (only while a mark is on in «إعدادات المركز» ← «الدرجات»)
    { id: 'marks', anchors: [TID.attendance.scores], placement: 'auto' },
    // the queue bar once there is a message to send, else the rows where the links appear
    { id: 'whatsapp', anchors: [TID.attendance.waQueue, TID.attendance.rows], perms: ['reminder:send', 'result:send'], placement: 'top' },
    { id: 'save', anchors: [TID.attendance.savebar], placement: 'top' },
  ],
});

/**
 * «سجل الحضور» (/m/attendance): the engine list, after the generic list tour's steps (`extends: 'list'`; its intro line
 * is `list.intro.attendance`). Its own: the marks columns only «الأعمدة» shows, and grouping by date. Read-only list
 * (no «جديد»). Help 28 (lists); no article covers the log itself.
 */
export const ATTENDANCE_LOG_TOUR = defineTour({
  id: 'attendance-log',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model',
  model: 'attendance',
  extends: 'list',
  help: '/help/admin/lists-filters-export',
  ready: TID.cp.search,
  steps: [
    // the table's columns (the phone shows cards)
    { id: 'columns', anchors: [TID.cp.columns], phone: 'skip', placement: 'bottom' },
    { id: 'group', anchors: [TID.cp.toggle], placement: 'bottom' },
  ],
});

/**
 * «رسائل واتساب» (/reminders; help 09): the absences and fees tabs, the day, «لم تُرسل بعد», the ready messages and
 * «إرسال إلى التالي». The menu's rule: reminder:send; the fees tab needs the dues permissions too (canSendDues), and
 * «تعديل نصوص الرسائل» settings:center.
 */
export const REMINDERS_TOUR = defineTour({
  id: 'reminders',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/reminders',
  perms: ['reminder:send'],
  help: '/help/messages/whatsapp-messages',
  ready: TID.reminders.tabs,
  steps: [
    { id: 'tabs', anchors: [TID.reminders.tabs], placement: 'bottom' },
    // the absences tab (the default one)
    { id: 'day', anchors: [TID.reminders.dayNav], placement: 'bottom' },
    { id: 'unsent', anchors: [TID.reminders.unsentOnly], placement: 'bottom' },
    { id: 'list', anchors: [TID.reminders.list], placement: 'top' },
    { id: 'queue', anchors: [TID.reminders.queue], placement: 'top' },
    { id: 'templates', anchors: [TID.reminders.editTemplates], perms: ['settings:center'], placement: 'bottom' },
  ],
});

export const ATTENDANCE_TOURS: readonly TourDef[] = [ATTENDANCE_DAY_TOUR, ATTENDANCE_SHEET_TOUR, ATTENDANCE_LOG_TOUR, REMINDERS_TOUR];
