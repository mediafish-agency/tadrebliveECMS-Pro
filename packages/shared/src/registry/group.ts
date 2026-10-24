import type { ModelDef } from '../model.js';
import { markPercentSql } from '../marks.js';
import { ACTIVE_FIELD, CREATED_AT, opt } from './common.js';

export const groupModel: ModelDef = {
  name: 'group', table: 'groups', scope: 'tenant', icon: 'users',
  label: { one: { ar: 'مجموعة', en: 'Group' }, many: { ar: 'المجموعات', en: 'Groups' } },
  rec: 'name', order: 'id desc', archivable: true, searchText: true, importable: true, exportable: true,
  upsertKeys: [['code'], ['name']],
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    code: { type: 'char', label: { ar: 'الكود', en: 'Code' }, readonly: true, search: true, sort: true, list: true, imp: true, exp: true },
    name: { type: 'char', label: { ar: 'اسم المجموعة', en: 'Group name' }, required: true, search: true, sort: true, list: true, imp: true, exp: true, aliases: ['المجموعة', 'الاسم'] },
    subjectId: { type: 'many2one', label: { ar: 'المادة', en: 'Subject' }, required: true, relation: { model: 'subject', display: 'nameAr', importKeys: ['code', 'nameAr', 'nameEn'] }, filter: true, groupBy: true, list: true, imp: true, exp: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, required: true, relation: { model: 'teacher', display: 'nameAr', importKeys: ['code', 'nameAr', 'phone'] }, filter: true, groupBy: true, list: true, imp: true, exp: true },
    gradeId: { type: 'many2one', label: { ar: 'الصف الدراسي', en: 'Grade' }, required: true, relation: { model: 'grade', display: 'nameAr', importKeys: ['nameAr', 'shortAr', 'nameEn'] }, filter: true, groupBy: true, list: true, imp: true, exp: true },
    roomId: { type: 'many2one', label: { ar: 'القاعة', en: 'Room' }, relation: { model: 'room', display: 'name', importKeys: ['name'] }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true },
    capacity: { type: 'int', label: { ar: 'السعة', en: 'Capacity' }, required: true, default: 30, min: 1, list: 'optional', imp: true, exp: true },
    enrolledCount: { type: 'int', label: { ar: 'عدد المشتركين', en: 'Enrolled' }, sql: "(select count(*)::int from enrollments e where e.group_id = t.id and e.state = 'active')", sort: true, list: true },
    seatsLeft: { type: 'int', label: { ar: 'الأماكن المتاحة', en: 'Seats left' }, sql: "(t.capacity - (select count(*)::int from enrollments e where e.group_id = t.id and e.state = 'active'))", filter: true, sort: true, list: 'optional' },
    audience: {
      type: 'selection', label: { ar: 'الفئة', en: 'Audience' }, filter: true, groupBy: true, imp: true, exp: true, default: 'mixed',
      options: [opt('mixed', 'مختلط', 'Mixed'), opt('boys', 'بنين', 'Boys', undefined, ['ولاد']), opt('girls', 'بنات', 'Girls')],
    },
    schedule: { type: 'json', label: { ar: 'المواعيد', en: 'Schedule' }, widget: 'schedule' },
    startDate: { type: 'date', label: { ar: 'تاريخ البداية', en: 'Start date' }, required: true, filter: true, sort: true, list: 'optional', imp: true, exp: true },
    endDate: { type: 'date', label: { ar: 'تاريخ النهاية', en: 'End date' }, filter: true, sort: true, imp: true, exp: true },
    defaultPlanId: { type: 'many2one', label: { ar: 'خطة الدفع', en: 'Payment plan' }, required: true, relation: { model: 'payment-plan', display: 'nameAr', importKeys: ['nameAr', 'nameEn'] }, filter: true, groupBy: true, list: 'optional', imp: true, exp: true, aliases: ['الخطة'] },
    planAmount: { type: 'money', label: { ar: 'القيمة', en: 'Fee' }, sql: '(select p.amount from payment_plans p where p.id = t.default_plan_id)', sort: true, list: true },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, required: true, default: 'active', filter: true, groupBy: true, list: true, imp: true, exp: true, aliases: ['State'],
      options: [opt('draft', 'قيد الإعداد', 'Draft', 'muted', ['تحت التجهيز']), opt('active', 'نشطة', 'Running', 'ok', ['شغالة']), opt('closed', 'منتهية', 'Closed', 'info', ['خلصت'])],
    },
    color: { type: 'char', label: { ar: 'اللون', en: 'Color' }, widget: 'color' },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', imp: true, exp: true },
    active: ACTIVE_FIELD,
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'running', group: 'state', label: { ar: 'نشطة', en: 'Running' }, domain: ['state', '=', 'active'] },
    { key: 'has_seats', group: 'seats', label: { ar: 'بها أماكن متاحة', en: 'Has seats' }, domain: ['seatsLeft', '>', 0] },
    { key: 'mine', group: 'mine', label: { ar: 'مجموعاتي', en: 'My groups' }, domain: ['teacherId', '=', '$teacher_id'] },
    { key: 'archived', group: 'archive', label: { ar: 'المؤرشف', en: 'Archived' }, domain: ['active', '=', false] },
  ],
  defaultFilters: ['running'],
  form: [
    { label: { ar: 'بيانات المجموعة', en: 'Group' }, fields: ['name', 'code', 'subjectId', 'teacherId', 'gradeId', 'roomId', 'capacity', 'audience', 'state'] },
    { label: { ar: 'المواعيد', en: 'Schedule' }, fields: ['schedule', 'startDate', 'endDate'] },
    { label: { ar: 'الحسابات', en: 'Billing' }, fields: ['defaultPlanId'] },
    { label: { ar: 'أخرى', en: 'Other' }, fields: ['color', 'notes'] },
  ],
};

export const ENROLLMENT_STATES = [
  opt('active', 'مشترك', 'Active', 'ok'),
  opt('waitlist', 'قائمة انتظار', 'Waitlist', 'warn'),
  opt('suspended', 'موقوف', 'Suspended', 'warn'),
  opt('withdrawn', 'منسحب', 'Withdrawn', 'muted', ['انسحب']),
  opt('completed', 'مكتمل', 'Completed', 'info', ['خلص']),
];

export const enrollmentModel: ModelDef = {
  name: 'enrollment', table: 'enrollments', scope: 'tenant', icon: 'user-check',
  label: { one: { ar: 'اشتراك', en: 'Enrollment' }, many: { ar: 'الاشتراكات', en: 'Enrollments' } },
  rec: 'id', order: 'id desc', importable: true, exportable: true,
  upsertKeys: [['studentId', 'groupId']],
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, required: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code', 'nationalId', 'phone', 'nameAr'] }, filter: true, search: true, list: true, imp: true, exp: true, aliases: ['الطالب', 'اسم الطالب', 'كود الطالب'] },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, required: true, relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, filter: true, groupBy: true, search: true, list: true, imp: true, exp: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, sql: '(select g.teacher_id from groups g where g.id = t.group_id)', relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: ENROLLMENT_STATES, required: true, default: 'active', filter: true, groupBy: true, list: true, imp: true, exp: true, aliases: ['State'] },
    /** bulkEdit: «تعديل جماعي» — the enrollment's update hook re-plans an active enrollment's dues from the new start */
    startDate: { type: 'date', label: { ar: 'من', en: 'From' }, required: true, filter: true, sort: true, list: true, imp: true, exp: true, bulkEdit: true },
    endDate: { type: 'date', label: { ar: 'إلى', en: 'To' }, filter: true, sort: true, list: 'optional', imp: true, exp: true },
    withdrawReason: { type: 'char', label: { ar: 'سبب الانسحاب', en: 'Withdraw reason' }, exp: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea', imp: true, exp: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'active', group: 'state', label: { ar: 'مشترك', en: 'Active' }, domain: ['state', '=', 'active'] },
    { key: 'waitlist', group: 'state', label: { ar: 'قائمة انتظار', en: 'Waitlist' }, domain: ['state', '=', 'waitlist'] },
  ],
  defaultFilters: ['active'],
};

export const ATTENDANCE_STATUS = [
  opt('present', 'حاضر', 'Present', 'ok', ['ح', 'حضر', 'p']),
  opt('absent', 'غائب', 'Absent', 'bad', ['غايب', 'غ', 'a']),
  opt('late', 'متأخر', 'Late', 'warn', ['متاخر', 'l']),
  opt('excused', 'بعذر', 'Excused', 'info', ['معتذر', 'e']),
];

/**
 * The status a mark counts as: the stored one, except an `absent` the student made up by attending the same lesson
 * (same lesson number) in another equivalent group (same teacher, subject and grade) → `covered`. Derived in SQL by
 * ecms_covered_by (tenant migration 0004), never stored.
 */
export const EFFECTIVE_ATTENDANCE_STATUS = [
  ...ATTENDANCE_STATUS,
  opt('covered', 'حضر في مجموعة أخرى', 'Attended in another group', 'ok'),
];

/** SQL of the effective status of an attendance row aliased `t` (EFFECTIVE_ATTENDANCE_STATUS). */
export const EFFECTIVE_STATUS_SQL =
  "case when t.status = 'absent' and ecms_covered_by(t.student_id, t.session_id) is not null then 'covered' else t.status end";

export const sessionModel: ModelDef = {
  name: 'session', table: 'classSessions', scope: 'tenant', icon: 'calendar',
  label: { one: { ar: 'حصة', en: 'Session' }, many: { ar: 'الحصص', en: 'Sessions' } },
  rec: 'date', order: 'date desc, startTime desc', exportable: true,
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, required: true, relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, required: true, filter: true, sort: true, groupBy: ['day', 'week', 'month'], list: true, exp: true },
    startTime: { type: 'time', label: { ar: 'من', en: 'From' }, required: true, sort: true, list: true, exp: true },
    endTime: { type: 'time', label: { ar: 'إلى', en: 'To' }, required: true, list: true, exp: true },
    startsAt: { type: 'datetime', label: { ar: 'وقت البدء', en: 'Starts at' }, readonly: true, sort: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, relation: { model: 'teacher', display: 'nameAr', importKeys: ['code', 'nameAr'] }, filter: true, groupBy: true, list: 'optional', exp: true },
    roomId: { type: 'many2one', label: { ar: 'القاعة', en: 'Room' }, relation: { model: 'room', display: 'name', importKeys: ['name'] }, filter: true, groupBy: true, list: 'optional', exp: true },
    kind: {
      type: 'selection', label: { ar: 'النوع', en: 'Kind' }, default: 'regular', filter: true, groupBy: true, list: 'optional', exp: true,
      // a session kind is a category, not a state (the state field carries the colour)
      options: [opt('regular', 'عادية', 'Regular'), opt('makeup', 'تعويضية', 'Make-up'), opt('exam', 'اختبار', 'Exam', undefined, ['امتحان']), opt('review', 'مراجعة', 'Review')],
    },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, default: 'scheduled', filter: true, groupBy: true, list: true, exp: true,
      options: [opt('scheduled', 'مجدولة', 'Scheduled', 'muted'), opt('done', 'تم تسجيل الحضور', 'Done', 'ok'), opt('cancelled', 'ملغاة', 'Cancelled', 'bad')],
    },
    /** same number in equivalent groups (same teacher, subject and grade) = the same lesson (ecms_covered_by) */
    lessonNo: { type: 'int', label: { ar: 'رقم الحصة', en: 'Lesson no.' }, min: 1, max: 32767, filter: true, sort: true, list: true, exp: true },
    topic: { type: 'char', label: { ar: 'عنوان الدرس', en: 'Lesson title' }, search: true, list: true, exp: true },
    presentCount: { type: 'int', label: { ar: 'حضور', en: 'Present' }, sql: "(select count(*)::int from attendance a where a.session_id = t.id and a.status in ('present','late'))", list: true },
    // an absent student who attended this lesson in another group is not absent (ecms_covered_by)
    absentCount: { type: 'int', label: { ar: 'غياب', en: 'Absent' }, sql: "(select count(*)::int from attendance a where a.session_id = t.id and a.status = 'absent' and ecms_covered_by(a.student_id, t.id) is null)", list: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, widget: 'textarea' },
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['date', '=', '$today'] },
    { key: 'this_week', group: 'date', label: { ar: 'هذا الأسبوع', en: 'This week' }, domain: ['date', 'range', 'this_week'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['date', 'range', 'this_month'] },
    { key: 'pending', group: 'state', label: { ar: 'لم يُسجَّل الحضور بعد', en: 'Attendance pending' }, domain: ['state', '=', 'scheduled'] },
  ],
};

export const attendanceModel: ModelDef = {
  name: 'attendance', table: 'attendance', scope: 'tenant', icon: 'clipboard-check',
  label: { one: { ar: 'حضور', en: 'Attendance' }, many: { ar: 'سجل الحضور', en: 'Attendance' } },
  rec: 'id', order: 'sessionDate desc, id desc', exportable: true,
  crud: { create: false, delete: false },
  recordRules: [{ role: 'teacher', domain: ['teacherId', '=', '$teacher_id'] }],
  fields: {
    sessionDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'week', 'month'], list: true, exp: true },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, readonly: true, relation: { model: 'group', display: 'name', importKeys: ['code', 'name'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code', 'nameAr'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    sessionId: { type: 'many2one', label: { ar: 'الحصة', en: 'Session' }, readonly: true, relation: { model: 'session', display: 'date', importKeys: [] }, filter: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, sql: '(select g.teacher_id from groups g where g.id = t.group_id)', relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    status: { type: 'selection', label: { ar: 'الحالة المسجلة', en: 'Recorded status' }, options: ATTENDANCE_STATUS, required: true, filter: true, groupBy: true, list: 'optional', exp: true },
    /** the recorded status, or «حضر في مجموعة أخرى» for an absence made up in another group (derived, never stored) */
    effectiveStatus: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: EFFECTIVE_ATTENDANCE_STATUS, sql: EFFECTIVE_STATUS_SQL, filter: true, groupBy: true, list: true, exp: true },
    /** a visit to another group's session (not enrolled in it): not counted in the student's own attendance rate */
    guest: { type: 'bool', label: { ar: 'زيارة لمجموعة أخرى', en: 'Visit to another group' }, sql: 't.enrollment_id is null', filter: true, groupBy: true, list: 'optional', exp: true },
    checkInAt: { type: 'datetime', label: { ar: 'وقت الحضور', en: 'Check-in' }, readonly: true, list: 'optional', exp: true },
    markedBy: { type: 'many2one', label: { ar: 'سُجّل بواسطة', en: 'Marked by' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, exp: true },
    note: { type: 'char', label: { ar: 'ملاحظة', en: 'Note' }, list: 'optional', exp: true },
    /**
     * Session marks «التسميع» / «الواجب» (marks.ts): written only by the sheet (PUT /api/sessions/:id/attendance), each
     * score with the maximum copied onto it; the percentages are computed (truncated to one decimal).
     */
    recitationScore: { type: 'decimal', label: { ar: 'درجة التسميع', en: 'Recitation' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    recitationMax: { type: 'decimal', label: { ar: 'الدرجة العظمى للتسميع', en: 'Recitation maximum' }, readonly: true, list: 'optional', exp: true },
    recitationPercent: {
      type: 'decimal', label: { ar: 'نسبة التسميع', en: 'Recitation %' }, sql: markPercentSql('t.recitation_score', 't.recitation_max'),
      filter: true, sort: true, agg: 'avg', list: 'optional', exp: true,
    },
    homeworkScore: { type: 'decimal', label: { ar: 'درجة الواجب', en: 'Homework' }, readonly: true, filter: true, sort: true, list: 'optional', exp: true },
    homeworkMax: { type: 'decimal', label: { ar: 'الدرجة العظمى للواجب', en: 'Homework maximum' }, readonly: true, list: 'optional', exp: true },
    homeworkPercent: {
      type: 'decimal', label: { ar: 'نسبة الواجب', en: 'Homework %' }, sql: markPercentSql('t.homework_score', 't.homework_max'),
      filter: true, sort: true, agg: 'avg', list: 'optional', exp: true,
    },
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['sessionDate', '=', '$today'] },
    { key: 'this_week', group: 'date', label: { ar: 'هذا الأسبوع', en: 'This week' }, domain: ['sessionDate', 'range', 'this_week'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['sessionDate', 'range', 'this_month'] },
    { key: 'absent', group: 'status', label: { ar: 'غياب', en: 'Absent' }, domain: ['effectiveStatus', '=', 'absent'] },
    { key: 'late', group: 'status', label: { ar: 'تأخير', en: 'Late' }, domain: ['status', '=', 'late'] },
    { key: 'covered', group: 'status', label: { ar: 'حضر في مجموعة أخرى', en: 'Attended in another group' }, domain: ['effectiveStatus', '=', 'covered'] },
    { key: 'visits', group: 'kind', label: { ar: 'زيارات لمجموعات أخرى', en: 'Visits to other groups' }, domain: ['guest', '=', true] },
  ],
};
