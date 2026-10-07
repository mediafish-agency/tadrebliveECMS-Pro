import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_TEMPLATES, DUES_READ_PERMS, REMINDER_KINDS, REMINDER_MESSAGE_MAX, REMINDER_PLACEHOLDERS, REMINDER_TEMPLATE_FIELD,
  absenceReminderVars, canLogReminder, canSendDueReminders, canSendReminders, canSendResults, examReminderVars, marksLine, recipientFor,
  reminderRecipients, reminderTooLong, dueReminderVars, reminderAmount, reminderDate, reminderKey, reminderPhone, reminderTemplate, reminderTime,
  reminderWeekday, renderTemplate, resultReminderVars, sampleReminderVars, unknownPlaceholders, whatsappLink,
} from '../src/reminders.js';
import type { ReminderKind } from '../src/api.js';
import { SEEDED_ROLES, hasPerm, isTeacherLimited, type PermUser } from '../src/perms.js';

describe('renderTemplate', () => {
  it('fills {key} and {{key}} placeholders, with or without inner spaces', () => {
    expect(renderTemplate('أهلاً {student} — {{group}} — {{ time }}', { student: 'منة', group: 'كيمياء', time: '4:00 م' }))
      .toBe('أهلاً منة — كيمياء — 4:00 م');
  });

  it('is case-insensitive on keys and replaces every occurrence', () => {
    expect(renderTemplate('{Student} / {STUDENT} / {student}', { student: 'يوسف' })).toBe('يوسف / يوسف / يوسف');
  });

  it('keeps unknown placeholders as written so a typo is visible', () => {
    expect(renderTemplate('{studnet} غاب', { student: 'يوسف' })).toBe('{studnet} غاب');
  });

  it('renders null/undefined values empty and tidies the spaces they leave', () => {
    expect(renderTemplate('يا أستاذ {guardian} ، {student}  غاب', { guardian: null, student: 'يوسف' })).toBe('يا أستاذ ، يوسف غاب');
    expect(renderTemplate('  {a}\n\n\n\n{b}  ', { a: 'x', b: undefined })).toBe('x');
    expect(renderTemplate('{a}\n\n\n{b}', { a: 'x', b: 'y' })).toBe('x\n\ny');
  });

  it('accepts numbers and leaves plain braces alone', () => {
    expect(renderTemplate('{n} حصص {} {1}', { n: 3 })).toBe('3 حصص {} {1}');
  });
});

describe('templates', () => {
  it('fall back to the Egyptian Arabic defaults when the center has none', () => {
    expect(reminderTemplate('absence', null)).toBe(DEFAULT_REMINDER_TEMPLATES.absence);
    expect(reminderTemplate('due', '   ')).toBe(DEFAULT_REMINDER_TEMPLATES.due);
    expect(reminderTemplate('due', 'ادفع يا {student}')).toBe('ادفع يا {student}');
  });

  it('defaults only use placeholders of their own kind', () => {
    for (const k of REMINDER_KINDS) expect(unknownPlaceholders(k, DEFAULT_REMINDER_TEMPLATES[k]), k).toEqual([]);
    expect(unknownPlaceholders('absence', '{student} {amount} {AMOUNT} {foo}')).toEqual(['amount', 'foo']);
  });

  it('every placeholder has a bilingual label and a sample', () => {
    for (const list of Object.values(REMINDER_PLACEHOLDERS)) {
      for (const p of list) {
        expect(p.key).toMatch(/^[a-z_]+$/);
        expect(p.label.ar && p.label.en && p.sample).toBeTruthy();
      }
    }
  });

  it('render the default absence message for a real row', () => {
    const vars = absenceReminderVars(
      { studentName: 'منة الله محمود', guardianName: null, groupName: 'كيمياء الثالث الثانوي', date: '2026-10-03', startTime: '16:00' },
      'مركز النور',
    );
    expect(vars).toMatchObject({ day: 'السبت', date: '03/10/2026', time: '4:00 م', guardian: '' });
    const text = renderTemplate(reminderTemplate('absence', null), vars);
    expect(text.startsWith('السيد ولي أمر الطالب المحترم،\nالسلام عليكم ورحمة الله وبركاته،\n')).toBe(true);
    expect(text).toContain('نحيط سيادتكم علمًا بغياب منة الله محمود عن حصة كيمياء الثالث الثانوي يوم السبت 03/10/2026 الساعة 4:00 م.');
    expect(text.endsWith('مركز النور')).toBe(true);
    expect(text).not.toMatch(/[{}]/);
  });

  it('render the default dues message with the amount due and since when', () => {
    const vars = dueReminderVars(
      { studentName: 'يوسف أحمد', guardianName: 'أحمد', dueNow: 1250, overdue: 300, oldestDueDate: '2026-09-01', nextDue: '2026-11-01' },
      'مركز النور',
    );
    expect(vars).toMatchObject({ amount: '1,250 جنيه', overdue: '300 جنيه', due_date: '01/09/2026', guardian: 'أحمد' });
    const text = renderTemplate(reminderTemplate('due', null), vars);
    expect(text).toContain('نود تذكير سيادتكم بأن مستحقات يوسف أحمد البالغة 1,250 جنيه واجبة السداد منذ 01/09/2026.');
    expect(text).not.toMatch(/[{}]/);
  });

  it('sample values cover every placeholder and use the center name', () => {
    const vars = sampleReminderVars('due', 'مركز الأمل');
    expect(Object.keys(vars).sort()).toEqual(REMINDER_PLACEHOLDERS.due.map((p) => p.key).sort());
    expect(vars['center']).toBe('مركز الأمل');
    expect(sampleReminderVars('absence', ' ')['center']).toBe('مركز النور');
  });
});

describe('value formatting', () => {
  it('formats 12-hour Egyptian times', () => {
    expect(reminderTime('00:05')).toBe('12:05 ص');
    expect(reminderTime('09:30:00')).toBe('9:30 ص');
    expect(reminderTime('12:00')).toBe('12:00 م');
    expect(reminderTime('16:00')).toBe('4:00 م');
    expect(reminderTime('23:59')).toBe('11:59 م');
    expect(reminderTime(null)).toBe('');
  });

  it('formats dates day-first and weekdays in Arabic', () => {
    expect(reminderDate('2026-10-04')).toBe('04/10/2026');
    expect(reminderDate('bad')).toBe('');
    expect(reminderWeekday('2026-10-04')).toBe('الأحد');
    expect(reminderWeekday(null)).toBe('');
  });

  it('formats amounts in pounds, piasters only when present', () => {
    expect(reminderAmount(350)).toBe('350 جنيه');
    expect(reminderAmount(350.5)).toBe('350.50 جنيه');
    expect(reminderAmount(12500)).toBe('12,500 جنيه');
    expect(reminderAmount(null)).toBe('0 جنيه');
  });
});

describe('reminderPhone / whatsappLink / reminderKey', () => {
  it('prefers the guardian mobile, falls back to the student, skips landlines', () => {
    expect(reminderPhone('01012345678', '01198765432')).toEqual({ phone: '+201012345678', source: 'guardian' });
    expect(reminderPhone(null, '+201198765432')).toEqual({ phone: '+201198765432', source: 'student' });
    expect(reminderPhone('0223456789', '01198765432')).toEqual({ phone: '+201198765432', source: 'student' });
    expect(reminderPhone('0223456789', null)).toEqual({ phone: null, source: null });
    // the student's WhatsApp number beats their plain mobile
    expect(reminderPhone(null, '01198765432', '01266677788')).toEqual({ phone: '+201266677788', source: 'student' });
    expect(reminderPhone('01012345678', null, '01266677788')).toEqual({ phone: '+201012345678', source: 'guardian' });
  });

  it('builds an encoded wa.me link', () => {
    expect(whatsappLink('+201012345678', 'غاب اليوم & بكرة\nشكرًا')).toBe(
      `https://wa.me/201012345678?text=${encodeURIComponent('غاب اليوم & بكرة\nشكرًا')}`,
    );
    expect(whatsappLink(null, 'x')).toBeNull();
  });

  it('keys absences per session and dues per student', () => {
    expect(reminderKey('absence', 7, 42)).toBe('a-42-7');
    expect(reminderKey('due', 7)).toBe('d-7');
  });

  it('keys the marks messages per kind, subject (session / exam) and student', () => {
    expect(reminderKey('result', 7, 42)).toBe('r-42-7');
    expect(reminderKey('result_student', 7, 42)).toBe('rs-42-7');
    expect(reminderKey('exam', 7, 9)).toBe('e-9-7');
    expect(reminderKey('exam_student', 7, 9)).toBe('es-9-7');
    expect(new Set(REMINDER_KINDS.map((k) => reminderKey(k, 1, 1))).size).toBe(REMINDER_KINDS.length);
  });
});

describe('marks messages', () => {
  it('six kinds, each with its own settings column', () => {
    expect(REMINDER_KINDS).toEqual(['absence', 'due', 'result', 'result_student', 'exam', 'exam_student']);
    expect(new Set(Object.values(REMINDER_TEMPLATE_FIELD)).size).toBe(6);
    expect(REMINDER_TEMPLATE_FIELD.result_student).toBe('waResultStudentTemplate');
  });

  it('recipients: the guardian\'s mobile and the student\'s own; a landline is blocked; one number is never sent twice', () => {
    expect(reminderRecipients('01012345678', '01112345678', null)).toEqual({ guardian: '+201012345678', student: '+201112345678' });
    expect(reminderRecipients('0223456789', '01112345678', '01212345678')).toEqual({ guardian: null, student: '+201212345678' });
    expect(reminderRecipients('01012345678', '01012345678', null)).toEqual({ guardian: '+201012345678', student: null });
    expect(reminderRecipients(null, null, null)).toEqual({ guardian: null, student: null });
    const r = reminderRecipients('01012345678', '01112345678');
    expect(recipientFor('result', r)).toBe('+201012345678');
    expect(recipientFor('exam_student', r)).toBe('+201112345678');
  });

  it('marksLine lists the marks the row has, with their ratings', () => {
    expect(marksLine({ score: 9, max: 10 }, { score: 8, max: 10 })).toBe('التسميع: 9 من 10 (ممتاز)\nالواجب: 8 من 10 (جيد جدًا)');
    expect(marksLine(null, { score: 4.5, max: 10 })).toBe('الواجب: 4.5 من 10 (ضعيف)');
    expect(marksLine(null, null)).toBe('');
  });

  it('renders the default session-marks messages (guardian and student)', () => {
    const vars = resultReminderVars({
      studentName: 'منة الله محمود', guardianName: null, groupName: 'كيمياء الثالث الثانوي', subject: 'الكيمياء', date: '2026-10-03',
      recitation: { score: 18, max: 20 }, homework: null,
    }, 'https://x.ecms.tadreb.live/s/AbCdEfGhIjKlMnOpQrSt_-', 'مركز النور');
    expect(vars).toMatchObject({ day: 'السبت', date: '03/10/2026', recitation: '18 من 20', homework: '', marks: 'التسميع: 18 من 20 (ممتاز)' });
    const guardian = renderTemplate(reminderTemplate('result', null), vars);
    expect(guardian).toContain('نحيط سيادتكم علمًا بدرجات منة الله محمود في حصة كيمياء الثالث الثانوي يوم السبت 03/10/2026:');
    expect(guardian).toContain('\nالتسميع: 18 من 20 (ممتاز)\n');
    expect(guardian).toContain('https://x.ecms.tadreb.live/s/AbCdEfGhIjKlMnOpQrSt_-');
    expect(guardian.endsWith('مركز النور')).toBe(true);
    expect(renderTemplate(reminderTemplate('result_student', null), vars)).toMatch(/^مرحبًا منة الله محمود،\nدرجاتك في حصة/);
  });

  it('renders the default exam messages with score, maximum, percentage and rating', () => {
    const vars = examReminderVars({
      studentName: 'يوسف أحمد', guardianName: 'أحمد', groupName: 'رياضيات', subject: 'الرياضيات', examTitle: 'اختبار الوحدة الأولى',
      examDate: '2026-10-05', score: 16.5, max: 20,
    }, 'https://l', 'مركز');
    expect(vars).toMatchObject({ score: '16.5', max: '20', percent: '82.5%', rating: 'جيد جدًا', date: '05/10/2026' });
    const text = renderTemplate(reminderTemplate('exam', null), vars);
    expect(text).toContain('الدرجة: 16.5 من 20 (82.5%)');
    expect(text).toContain('التقدير: جيد جدًا');
    expect(renderTemplate(reminderTemplate('exam_student', null), vars)).toContain('نتيجتك في اختبار مادة الرياضيات:');
  });

  it('the default texts stay well under the message limit', () => {
    for (const k of REMINDER_KINDS) expect(reminderTooLong(renderTemplate(reminderTemplate(k, null), sampleReminderVars(k, 'مركز'))), k).toBe(false);
  });
});

describe('canLogReminder: who may record which kind', () => {
  const seeded = (key: string): PermUser => ({ isOwner: false, roles: [key], perms: SEEDED_ROLES.find((r) => r.key === key)!.permissions });
  const kinds = (u: PermUser) => REMINDER_KINDS.filter((k: ReminderKind) => canLogReminder(u, k));

  it('matches the seeded roles', () => {
    expect(kinds({ isOwner: true, roles: ['owner'], perms: [] })).toEqual([...REMINDER_KINDS]);
    expect(kinds(seeded('admin'))).toEqual([...REMINDER_KINDS]);
    expect(kinds(seeded('secretary'))).toEqual([...REMINDER_KINDS]);
    expect(kinds(seeded('accountant'))).toEqual([...REMINDER_KINDS]);
    // teachers: absences of their own sheets and the marks messages, never dues
    expect(kinds(seeded('teacher'))).toEqual(['absence', 'result', 'result_student', 'exam', 'exam_student']);
    // assistants enter marks but send nothing (no unrecorded links either)
    expect(kinds(seeded('assistant'))).toEqual([]);
    expect(canSendResults(seeded('assistant'))).toBe(false);
  });

  it('reminder:send alone: absences and dues rules as before, no marks messages', () => {
    const u: PermUser = { isOwner: false, roles: ['clerk'], perms: ['reminder:send', 'payment:read'] };
    expect(kinds(u)).toEqual(['absence', 'due']);
    expect(kinds({ isOwner: false, roles: ['clerk'], perms: ['result:send'] })).toEqual(['absence', 'result', 'result_student', 'exam', 'exam_student']);
    expect(kinds(null as unknown as PermUser)).toEqual([]);
  });
});

describe('reminder:send permission', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
  it('is seeded for admin, secretary and accountant, not teachers or assistants', () => {
    for (const key of ['admin', 'secretary', 'accountant', 'owner']) expect(hasPerm(role(key), 'reminder:send'), key).toBe(true);
    for (const key of ['teacher', 'assistant']) expect(hasPerm(role(key), 'reminder:send'), key).toBe(false);
  });
});

describe('who may send reminders (shared by the API guards and the web)', () => {
  const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });
  const seeded = (key: string) => user([key], SEEDED_ROLES.find((r) => r.key === key)!.permissions);

  it('absences need reminder:send; the owner always may', () => {
    expect(canSendReminders(user(['owner'], [], true))).toBe(true);
    expect(canSendReminders(seeded('secretary'))).toBe(true);
    expect(canSendReminders(seeded('assistant'))).toBe(false);
    expect(canSendReminders(user(['x'], ['reminder:*']))).toBe(true);
    expect(canSendReminders(null)).toBe(false);
  });

  it('money due also needs a money permission and is never open to a teacher-limited user', () => {
    expect(DUES_READ_PERMS).toEqual(['payment:read', 'installment:read', 'payment:collect', 'report:finance']);
    for (const key of ['admin', 'secretary', 'accountant']) expect(canSendDueReminders(seeded(key)), key).toBe(true);
    expect(canSendDueReminders(user(['owner'], [], true))).toBe(true);
    expect(canSendDueReminders(user(['clerk'], ['reminder:send']))).toBe(false);
    for (const p of DUES_READ_PERMS) expect(canSendDueReminders(user(['clerk'], ['reminder:send', p])), p).toBe(true);
    expect(canSendDueReminders(user(['clerk'], ['payment:read']))).toBe(false);
    expect(canSendDueReminders(user(['teacher'], ['reminder:send', 'payment:read']))).toBe(false);
    // an owner who also has the teacher role is not limited
    expect(isTeacherLimited({ isOwner: true, roles: ['teacher'] })).toBe(false);
    expect(isTeacherLimited({ isOwner: false, roles: ['secretary', 'teacher'] })).toBe(true);
  });

  it('a text longer than REMINDER_MESSAGE_MAX is too long (surrounding spaces do not count)', () => {
    expect(reminderTooLong('غ'.repeat(REMINDER_MESSAGE_MAX))).toBe(false);
    expect(reminderTooLong(` ${'غ'.repeat(REMINDER_MESSAGE_MAX)}\n`)).toBe(false);
    expect(reminderTooLong('غ'.repeat(REMINDER_MESSAGE_MAX + 1))).toBe(true);
  });
});
