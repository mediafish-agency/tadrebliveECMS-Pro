/**
 * WhatsApp messages to guardians and students: absences, money due, session marks («الدرجات») and exam results.
 * Placeholders, the default templates (formal Arabic, as a school writes to a parent), who may send what, the numbers a
 * message goes to and a pure renderer.
 * The web app renders the text it opens in WhatsApp (wa.me) and the API stores that exact text; a future
 * WhatsApp Business API sender renders on the server with the same functions.
 *
 * Messages always go out in Arabic (they are read by Egyptian guardians), whatever the staff UI language is.
 */
import type { L } from './i18n.js';
import type { AbsenceReminderRow, CenterSettings, DueReminderRow, ReminderKind, ReminderPhoneSource } from './api.js';
import { WEEKDAY_LABELS, weekdayOf } from './eg/calendar.js';
import { normalizeEgMobile, whatsappNumber } from './eg/phone.js';
import { MARK_FIELD_LABELS, markPercent, markRating, markRatingDef, formatScore, percentText, scoreText, type MarkValue } from './marks.js';
import { isTeacherLimited, userCan, type PermUser } from './perms.js';

/** Every kind, in the order the settings section shows the templates. */
export const REMINDER_KINDS: readonly ReminderKind[] = ['absence', 'due', 'result', 'result_student', 'exam', 'exam_student'];

/** Session marks («الدرجات» after a session) and published exam results: one kind per recipient. */
export const RESULT_KINDS = ['result', 'result_student'] as const satisfies readonly ReminderKind[];
export const EXAM_KINDS = ['exam', 'exam_student'] as const satisfies readonly ReminderKind[];

/** Whom a kind is written to: 'guardian' (absence and due fall back to the student's own number) or 'student'. */
export const REMINDER_AUDIENCE: Readonly<Record<ReminderKind, 'guardian' | 'student'>> = {
  absence: 'guardian', due: 'guardian', result: 'guardian', result_student: 'student', exam: 'guardian', exam_student: 'student',
};

/** The center_settings column (CenterSettings key) holding each kind's template (null = DEFAULT_REMINDER_TEMPLATES). */
export const REMINDER_TEMPLATE_FIELD = {
  absence: 'waAbsenceTemplate',
  due: 'waDueTemplate',
  result: 'waResultTemplate',
  result_student: 'waResultStudentTemplate',
  exam: 'waExamTemplate',
  exam_student: 'waExamStudentTemplate',
} as const satisfies Readonly<Record<ReminderKind, keyof CenterSettings>>;
export type ReminderTemplateField = (typeof REMINDER_TEMPLATE_FIELD)[ReminderKind];

/** Longest text a reminder may carry (WhatsApp allows far more; a reminder is a few lines). */
export const REMINDER_MESSAGE_MAX = 2000;

/** The rendered text is too long to send (the API refuses it with 422 message_too_long; nothing is cut silently). */
export const reminderTooLong = (message: string): boolean => message.trim().length > REMINDER_MESSAGE_MAX;

/* ------------------------------------------------------------------ who may send what (API + web) */

/** Sending any reminder (and reading the absences list / the send log). */
export const REMINDER_SEND_PERM = 'reminder:send';

/**
 * A money-due reminder shows what a student owes, so besides `reminder:send` it needs one of these (reading a
 * balance = reading payments, installments or the finance reports), and is never open to a teacher-limited user.
 */
export const DUES_READ_PERMS: readonly string[] = ['payment:read', 'installment:read', 'payment:collect', 'report:finance'];

/**
 * May see students' balances (what they owe) outside the billing screens — the attendance sheet's amount-due tag: one of
 * DUES_READ_PERMS and not teacher-limited (teachers never see money; same rule as the dashboard's finance KPIs).
 */
export function canSeeBalances(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && DUES_READ_PERMS.some((p) => userCan(u, p));
}

export function canSendReminders(u: PermUser | null | undefined): boolean {
  return userCan(u, REMINDER_SEND_PERM);
}

/** May see money-due reminders: the /dues list, POST log kind 'due', and 'due' rows of a student's history. */
export function canSendDueReminders(u: PermUser | null | undefined): boolean {
  return !!u && canSendReminders(u) && !isTeacherLimited(u) && DUES_READ_PERMS.some((p) => userCan(u, p));
}

/** Sending marks and exam results (and absences from a teacher's own sheet): teachers have it for their own groups. */
export const RESULT_SEND_PERM = 'result:send';

export function canSendResults(u: PermUser | null | undefined): boolean {
  return userCan(u, RESULT_SEND_PERM);
}

/**
 * May record (POST API.reminders.log) — and so be offered a link for — a message of this kind:
 * - absence: `reminder:send` or `result:send` (a teacher marks absences on their own sheet);
 * - due: canSendDueReminders (never a teacher-limited user);
 * - result / exam kinds: `result:send`.
 * The API applies the teacher scope on top (their own sessions and exams only).
 */
export function canLogReminder(u: PermUser | null | undefined, kind: ReminderKind): boolean {
  switch (kind) {
    case 'absence':
      return canSendReminders(u) || canSendResults(u);
    case 'due':
      return canSendDueReminders(u);
    case 'result':
    case 'result_student':
    case 'exam':
    case 'exam_student':
      return canSendResults(u);
  }
}

export interface ReminderPlaceholder {
  /** written in a template as `{key}` (`{{key}}` works too) */
  key: string;
  label: L;
  /** shown in the settings preview */
  sample: string;
}

const P = {
  student: { key: 'student', label: { ar: 'اسم الطالب', en: 'Student name' }, sample: 'يوسف أحمد محمود' },
  guardian: { key: 'guardian', label: { ar: 'اسم ولي الأمر', en: 'Guardian name' }, sample: 'أحمد محمود' },
  group: { key: 'group', label: { ar: 'المجموعة', en: 'Group' }, sample: 'رياضيات الثالث الثانوي' },
  day: { key: 'day', label: { ar: 'اليوم', en: 'Weekday' }, sample: 'السبت' },
  date: { key: 'date', label: { ar: 'التاريخ', en: 'Date' }, sample: '04/10/2026' },
  time: { key: 'time', label: { ar: 'الساعة', en: 'Time' }, sample: '4:00 م' },
  center: { key: 'center', label: { ar: 'اسم المركز', en: 'Center name' }, sample: 'مركز النور' },
  amount: { key: 'amount', label: { ar: 'المبلغ المستحق', en: 'Amount due' }, sample: '350 جنيه' },
  overdue: { key: 'overdue', label: { ar: 'المبلغ المتأخر', en: 'Overdue amount' }, sample: '350 جنيه' },
  dueDate: { key: 'due_date', label: { ar: 'تاريخ الاستحقاق', en: 'Due since' }, sample: '01/10/2026' },
  subject: { key: 'subject', label: { ar: 'المادة', en: 'Subject' }, sample: 'الرياضيات' },
  recitation: { key: 'recitation', label: { ar: 'درجة التسميع', en: 'Recitation mark' }, sample: '9 من 10' },
  homework: { key: 'homework', label: { ar: 'درجة الواجب', en: 'Homework mark' }, sample: '8 من 10' },
  marks: { key: 'marks', label: { ar: 'الدرجات', en: 'Marks' }, sample: 'التسميع: 9 من 10 (ممتاز)\nالواجب: 8 من 10 (جيد جدًا)' },
  link: { key: 'link', label: { ar: 'رابط النتائج', en: 'Results link' }, sample: 'https://alnour.ecms.tadreb.live/s/k3J9xQ2vT8mN4pR6wZ1aBc' },
  exam: { key: 'exam', label: { ar: 'اسم الاختبار', en: 'Exam' }, sample: 'اختبار الوحدة الأولى' },
  score: { key: 'score', label: { ar: 'الدرجة', en: 'Score' }, sample: '18' },
  max: { key: 'max', label: { ar: 'الدرجة العظمى', en: 'Maximum' }, sample: '20' },
  percent: { key: 'percent', label: { ar: 'النسبة المئوية', en: 'Percentage' }, sample: '90%' },
  rating: { key: 'rating', label: { ar: 'التقدير', en: 'Rating' }, sample: 'ممتاز' },
} satisfies Record<string, ReminderPlaceholder>;

const RESULT_PLACEHOLDERS = [P.student, P.guardian, P.group, P.subject, P.day, P.date, P.recitation, P.homework, P.marks, P.link, P.center];
const EXAM_PLACEHOLDERS = [P.student, P.guardian, P.group, P.subject, P.exam, P.date, P.score, P.max, P.percent, P.rating, P.link, P.center];

/** The placeholders each kind of message understands, in the order the settings chips show them. */
export const REMINDER_PLACEHOLDERS: Record<ReminderKind, readonly ReminderPlaceholder[]> = {
  absence: [P.student, P.guardian, P.group, P.day, P.date, P.time, P.center],
  due: [P.student, P.guardian, P.amount, P.overdue, P.dueDate, P.center],
  result: RESULT_PLACEHOLDERS,
  result_student: RESULT_PLACEHOLDERS,
  exam: EXAM_PLACEHOLDERS,
  exam_student: EXAM_PLACEHOLDERS,
};

/** Used when the center has not written its own template (center_settings.wa*Template is empty). */
export const DEFAULT_REMINDER_TEMPLATES: Record<ReminderKind, string> = {
  absence: [
    'السيد ولي أمر الطالب المحترم،',
    'السلام عليكم ورحمة الله وبركاته،',
    'نحيط سيادتكم علمًا بغياب {student} عن حصة {group} يوم {day} {date} الساعة {time}.',
    'نرجو التكرم بالتواصل معنا للاطمئنان، وإفادتنا بأي ظرف طارئ.',
    '{center}',
  ].join('\n'),
  due: [
    'السيد ولي أمر الطالب المحترم،',
    'السلام عليكم ورحمة الله وبركاته،',
    'نود تذكير سيادتكم بأن مستحقات {student} البالغة {amount} واجبة السداد منذ {due_date}.',
    'نرجو التكرم بالسداد في أقرب وقت، وإن كنتم قد سددتم بالفعل فنشكركم ونعتذر عن الإزعاج.',
    '{center}',
  ].join('\n'),
  result: [
    'السيد ولي أمر الطالب المحترم،',
    'السلام عليكم ورحمة الله وبركاته،',
    'نحيط سيادتكم علمًا بدرجات {student} في حصة {group} يوم {day} {date}:',
    '{marks}',
    'لمتابعة جميع الدرجات والنتائج: {link}',
    '{center}',
  ].join('\n'),
  result_student: [
    'مرحبًا {student}،',
    'درجاتك في حصة {group} يوم {day} {date}:',
    '{marks}',
    'لمتابعة جميع درجاتك ونتائجك: {link}',
    '{center}',
  ].join('\n'),
  exam: [
    'السيد ولي أمر الطالب المحترم،',
    'السلام عليكم ورحمة الله وبركاته،',
    'نحيط سيادتكم علمًا بنتيجة {student} في اختبار مادة {subject}:',
    'الاختبار: {exam}',
    'التاريخ: {date}',
    'الدرجة: {score} من {max} ({percent})',
    'التقدير: {rating}',
    'لمتابعة جميع الدرجات والنتائج: {link}',
    '{center}',
  ].join('\n'),
  exam_student: [
    'مرحبًا {student}،',
    'نتيجتك في اختبار مادة {subject}:',
    'الاختبار: {exam}',
    'التاريخ: {date}',
    'الدرجة: {score} من {max} ({percent})',
    'التقدير: {rating}',
    'لمتابعة جميع درجاتك ونتائجك: {link}',
    '{center}',
  ].join('\n'),
};

export type ReminderVars = Readonly<Record<string, string | number | null | undefined>>;

const TOKEN = /\{\{?\s*([A-Za-z_]+)\s*\}?\}/g;

/**
 * Fill `{key}` / `{{key}}` placeholders. A placeholder missing from `vars` stays as written (a typo shows up in the
 * preview instead of silently disappearing); null/undefined values render empty. Runs of spaces left by empty
 * values are collapsed and every line is trimmed.
 */
export function renderTemplate(template: string, vars: ReminderVars): string {
  const filled = template.replace(TOKEN, (token, key: string) => {
    const k = key.toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(vars, k)) return token;
    const v = vars[k];
    return v === null || v === undefined ? '' : String(v);
  });
  return filled
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Placeholder keys used in a template that this kind of message does not know (for the settings editor). */
export function unknownPlaceholders(kind: ReminderKind, template: string): string[] {
  const known = new Set(REMINDER_PLACEHOLDERS[kind].map((p) => p.key));
  const out = new Set<string>();
  for (const m of template.matchAll(TOKEN)) {
    const k = m[1]!.toLowerCase();
    if (!known.has(k)) out.add(k);
  }
  return [...out];
}

/** The center's template, or the default when it is empty. */
export function reminderTemplate(kind: ReminderKind, centerTemplate: string | null | undefined): string {
  return centerTemplate?.trim() ? centerTemplate : DEFAULT_REMINDER_TEMPLATES[kind];
}

/* ------------------------------------------------------------------ values as guardians read them */

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' (the order every date in the app uses). */
export function reminderDate(date: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** 'HH:mm[:ss]' → «4:00 م» / «10:30 ص» (12-hour Egyptian style). */
export function reminderTime(time: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  if (!m) return '';
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${h < 12 ? 'ص' : 'م'}`;
}

/** 1250 → «1,250 جنيه», 350.5 → «350.50 جنيه». */
export function reminderAmount(amount: number | null | undefined): string {
  const n = Number(amount ?? 0);
  const frac = Math.round(n * 100) % 100 !== 0;
  const s = new Intl.NumberFormat('en-US', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 }).format(n);
  return `${s} جنيه`;
}

/** 'YYYY-MM-DD' → «السبت». */
export function reminderWeekday(date: string | null | undefined): string {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? (WEEKDAY_LABELS[weekdayOf(date)]?.ar ?? '') : '';
}

export function absenceReminderVars(
  row: Pick<AbsenceReminderRow, 'studentName' | 'guardianName' | 'groupName' | 'date' | 'startTime'>, center: string,
): Record<string, string> {
  return {
    student: row.studentName, guardian: row.guardianName ?? '', group: row.groupName, day: reminderWeekday(row.date),
    date: reminderDate(row.date), time: reminderTime(row.startTime), center,
  };
}

export function dueReminderVars(
  row: Pick<DueReminderRow, 'studentName' | 'guardianName' | 'dueNow' | 'overdue' | 'oldestDueDate' | 'nextDue'>, center: string,
): Record<string, string> {
  return {
    student: row.studentName, guardian: row.guardianName ?? '', amount: reminderAmount(row.dueNow), overdue: reminderAmount(row.overdue),
    due_date: reminderDate(row.oldestDueDate ?? row.nextDue), center,
  };
}

/**
 * «التسميع: 9 من 10 (ممتاز)» and «الواجب: 8 من 10 (جيد جدًا)», one line each, for the marks the row has (the {marks}
 * placeholder). Empty when it has neither.
 */
export function marksLine(recitation: MarkValue | null | undefined, homework: MarkValue | null | undefined): string {
  const line = (field: 'recitation' | 'homework', m: MarkValue | null | undefined) => {
    if (!m) return null;
    const rating = markRating(m.score, m.max);
    return `${MARK_FIELD_LABELS[field].ar}: ${scoreText(m.score, m.max)}${rating ? ` (${markRatingDef(rating).label.ar})` : ''}`;
  };
  return [line('recitation', recitation), line('homework', homework)].filter(Boolean).join('\n');
}

/** What a session-marks message (kinds 'result' / 'result_student') is built from. */
export interface ResultReminderRow {
  /** always the Arabic name */
  studentName: string;
  guardianName: string | null;
  groupName: string;
  subject: string | null;
  /** the session date 'YYYY-MM-DD' */
  date: string;
  recitation: MarkValue | null;
  homework: MarkValue | null;
}

export function resultReminderVars(row: ResultReminderRow, link: string, center: string): Record<string, string> {
  return {
    student: row.studentName, guardian: row.guardianName ?? '', group: row.groupName, subject: row.subject ?? '',
    day: reminderWeekday(row.date), date: reminderDate(row.date),
    recitation: row.recitation ? scoreText(row.recitation.score, row.recitation.max) : '',
    homework: row.homework ? scoreText(row.homework.score, row.homework.max) : '',
    marks: marksLine(row.recitation, row.homework), link, center,
  };
}

/** What an exam-result message (kinds 'exam' / 'exam_student') is built from: a scored student of a published exam. */
export interface ExamReminderRow {
  studentName: string;
  guardianName: string | null;
  groupName: string;
  subject: string | null;
  examTitle: string;
  /** 'YYYY-MM-DD' */
  examDate: string;
  score: number;
  max: number;
}

export function examReminderVars(row: ExamReminderRow, link: string, center: string): Record<string, string> {
  const rating = markRating(row.score, row.max);
  return {
    student: row.studentName, guardian: row.guardianName ?? '', group: row.groupName, subject: row.subject ?? '', exam: row.examTitle,
    date: reminderDate(row.examDate), score: formatScore(row.score), max: formatScore(row.max),
    percent: percentText(markPercent(row.score, row.max)), rating: rating ? markRatingDef(rating).label.ar : '', link, center,
  };
}

/** Sample values for the template editor preview. */
export function sampleReminderVars(kind: ReminderKind, center: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const p of REMINDER_PLACEHOLDERS[kind]) vars[p.key] = p.sample;
  if (center.trim()) vars['center'] = center;
  return vars;
}

/* ------------------------------------------------------------------ phone + link */

/**
 * The number a reminder goes to: the guardian's mobile, else the student's own (their WhatsApp number first, then
 * their mobile). Landlines and invalid numbers are skipped (WhatsApp needs a mobile). Returns E.164.
 */
export function reminderPhone(
  guardianPhone: string | null | undefined, studentPhone: string | null | undefined, studentWhatsapp?: string | null,
): { phone: string | null; source: ReminderPhoneSource | null } {
  const g = normalizeEgMobile(guardianPhone);
  if (g) return { phone: g, source: 'guardian' };
  const s = normalizeEgMobile(studentWhatsapp) ?? normalizeEgMobile(studentPhone);
  if (s) return { phone: s, source: 'student' };
  return { phone: null, source: null };
}

/**
 * The two numbers of the marks and exam messages: the guardian's mobile ('result' / 'exam') and the student's own
 * (WhatsApp number first, then mobile; '_student' kinds). A landline or an invalid number is null (WhatsApp needs a
 * mobile: the row shows the no-number hint); the student's number is dropped when it is the guardian's (one message).
 */
export interface ReminderRecipients {
  guardian: string | null;
  student: string | null;
}

export function reminderRecipients(
  guardianPhone: string | null | undefined, studentPhone: string | null | undefined, studentWhatsapp?: string | null,
): ReminderRecipients {
  const guardian = normalizeEgMobile(guardianPhone);
  const own = normalizeEgMobile(studentWhatsapp) ?? normalizeEgMobile(studentPhone);
  return { guardian, student: own && own !== guardian ? own : null };
}

/** The number a marks / exam message of `kind` goes to (absence and due use reminderPhone). */
export function recipientFor(kind: ReminderKind, r: ReminderRecipients): string | null {
  return REMINDER_AUDIENCE[kind] === 'student' ? r.student : r.guardian;
}

/** https://wa.me/<digits>?text=<encoded>, or null without a number. */
export function whatsappLink(phone: string | null | undefined, message: string): string | null {
  const digits = whatsappNumber(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

const KEY_PREFIX: Readonly<Record<ReminderKind, string>> = {
  absence: 'a', due: 'd', result: 'r', result_student: 'rs', exam: 'e', exam_student: 'es',
};

/**
 * Stable identity of a reminder row: one per student for dues; otherwise one per (kind, what it is about, student),
 * `refId` = the session (absence, result kinds) or the exam (exam kinds).
 */
export function reminderKey(kind: ReminderKind, studentId: number, refId?: number | null): string {
  return kind === 'due' ? `d-${studentId}` : `${KEY_PREFIX[kind]}-${refId ?? 0}-${studentId}`;
}
