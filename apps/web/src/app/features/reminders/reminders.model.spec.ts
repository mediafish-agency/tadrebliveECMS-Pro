import { describe, expect, it } from 'vitest';
import { REMINDER_MESSAGE_MAX, type AbsenceReminderRow, type AttendanceSheetRow, type DueReminderRow } from '@ecms/shared';
import {
  absenceItem, absenceItems, canSend, dueItems, pruneSelection, queueOf, queueStatus, resultItems, selectionState, sheetAbsenceRow,
  sheetMessageItems, sheetReminderItems, visibleItems, withSent,
} from './reminders.model';

const absence = (studentId: number, v: Partial<AbsenceReminderRow> = {}): AbsenceReminderRow => ({
  studentId, studentName: `طالب ${studentId}`, code: `ST${studentId}`, guardianName: null, phone: `+2010000000${String(studentId).padStart(2, '0')}`,
  phoneSource: 'guardian', groupId: 1, groupName: 'كيمياء', sessionId: 9, date: '2026-10-03', startTime: '16:00', lastSentAt: null, ...v,
});

const due = (studentId: number, v: Partial<DueReminderRow> = {}): DueReminderRow => ({
  studentId, studentName: `طالب ${studentId}`, code: `ST${studentId}`, guardianName: 'ولي', phone: '+201000000099', phoneSource: 'student',
  dueNow: 300, overdue: 300, nextDue: null, oldestDueDate: '2026-09-01', installmentIds: [4, 5], lastSentAt: null, ...v,
});

const center = { template: null, name: 'مركز النور' };

describe('absenceItems / dueItems', () => {
  it('render the default template and build the wa.me link', () => {
    const [item] = absenceItems([absence(1)], center);
    expect(item).toMatchObject({ key: 'a-9-1', kind: 'absence', ref: { sessionId: 9, date: '2026-10-03' } });
    expect(item!.message).toContain('بغياب طالب 1 عن حصة كيمياء يوم السبت 03/10/2026 الساعة 4:00 م.');
    expect(item!.link).toBe(`https://wa.me/201000000001?text=${encodeURIComponent(item!.message)}`);
  });

  it('use the center template when there is one and leave rows without a number unsendable', () => {
    const [item] = absenceItems([absence(2, { phone: null, phoneSource: null })], { template: '{student} غاب – {center}', name: 'X' });
    expect(item!.message).toBe('طالب 2 غاب – X');
    expect(item!.link).toBeNull();
  });

  it('dues carry the amounts and the installments they are about', () => {
    const [item] = dueItems([due(3, { dueNow: 1250 })], { template: 'المستحق {amount} منذ {due_date}', name: '' });
    expect(item).toMatchObject({ key: 'd-3', message: 'المستحق 1,250 جنيه منذ 01/09/2026', ref: { installmentIds: [4, 5] }, due: { dueNow: 1250 } });
  });
});

describe('queue mode', () => {
  const items = absenceItems([
    absence(1), absence(2, { lastSentAt: '2026-10-03T13:10:00Z' }), absence(3, { phone: null, phoneSource: null }), absence(4), absence(5),
  ], center);

  it('walks the unsent rows with a number, in list order', () => {
    expect(queueOf(items, new Set()).map((i) => i.studentId)).toEqual([1, 4, 5]);
  });

  it('only walks the selected rows when some are selected', () => {
    expect(queueOf(items, new Set(['a-9-5', 'a-9-2', 'a-9-1'])).map((i) => i.studentId)).toEqual([1, 5]);
  });

  it('advances once a row is marked sent locally', () => {
    const after = withSent(items, new Map([['a-9-1', { at: '2026-10-03T14:00:00Z', logged: true }]]));
    expect(queueOf(after, new Set()).map((i) => i.studentId)).toEqual([4, 5]);
    expect(after.find((i) => i.studentId === 1)).toMatchObject({ lastSentAt: '2026-10-03T14:00:00Z', notLogged: false });
    expect(withSent(items, new Map())).toBe(items);
  });

  it('filters «لم تُرسل بعد»', () => {
    expect(visibleItems(items, true).map((i) => i.studentId)).toEqual([1, 3, 4, 5]);
    expect(visibleItems(items, false)).toHaveLength(5);
  });

  it('reports the select-all state over the rows that have a number', () => {
    expect(selectionState(items, new Set())).toBe('none');
    expect(selectionState(items, new Set(['a-9-1']))).toBe('some');
    expect(selectionState(items, new Set(['a-9-1', 'a-9-2', 'a-9-4', 'a-9-5']))).toBe('all');
  });

  it('drops selections of rows that are gone or cannot be sent', () => {
    expect([...pruneSelection(items, new Set(['a-9-1', 'a-9-3', 'a-7-7']))]).toEqual(['a-9-1']);
  });
});

describe('a chat that was opened but not recorded', () => {
  it('stays sent (the queue moves on) and is flagged, never rolled back to unsent', () => {
    const items = absenceItems([absence(1), absence(4)], center);
    const after = withSent(items, new Map([['a-9-1', { at: '2026-10-03T14:00:00Z', logged: false }]]));
    expect(after[0]).toMatchObject({ lastSentAt: '2026-10-03T14:00:00Z', notLogged: true });
    expect(queueOf(after, new Set()).map((i) => i.studentId)).toEqual([4]);
  });
});

describe('message length', () => {
  const long = { template: '{student} '.repeat(1), name: 'X' };
  it('a text over REMINDER_MESSAGE_MAX gets no link (checked before anything opens) and is not queued or selectable', () => {
    const name = 'غ'.repeat(REMINDER_MESSAGE_MAX + 1);
    const [item] = absenceItems([absence(1, { studentName: name })], long);
    expect(item).toMatchObject({ tooLong: true, link: null, phone: '+201000000001' });
    expect(canSend(item!)).toBe(false);
    expect(queueOf([item!], new Set())).toEqual([]);
    const [ok] = absenceItems([absence(1, { studentName: 'غ'.repeat(REMINDER_MESSAGE_MAX) })], long);
    expect(ok).toMatchObject({ tooLong: false });
    expect(ok!.link).not.toBeNull();
  });
});

describe('queueStatus (the queue bar)', () => {
  const rows = [absence(1), absence(2), absence(3, { phone: null, phoneSource: null }), absence(4)];
  const sentAll = (keys: string[]) => new Map(keys.map((k) => [k, { at: '2026-10-03T14:00:00Z', logged: true }]));

  it('names the next row and how many are left', () => {
    const s = queueStatus(absenceItems(rows, center), new Set());
    expect(s).toMatchObject({ kind: 'next', remaining: 3 });
    expect(s.next!.studentId).toBe(1);
  });

  it('says the selection is done (not «all sent») while other rows are still unsent', () => {
    const items = withSent(absenceItems(rows, center), sentAll(['a-9-2']));
    expect(queueStatus(items, new Set(['a-9-2']))).toMatchObject({ kind: 'selectionDone', rest: 2, next: null });
  });

  it('says nothing is sendable when only rows without a number (or with a too-long text) are left', () => {
    const items = withSent(absenceItems(rows, center), sentAll(['a-9-1', 'a-9-2', 'a-9-4']));
    expect(queueStatus(items, new Set())).toMatchObject({ kind: 'blocked', noPhone: 1, tooLong: 0 });
    const none = absenceItems([absence(5, { phone: null, phoneSource: null })], center);
    expect(queueStatus(none, new Set())).toMatchObject({ kind: 'blocked', noPhone: 1 });
    const long = absenceItems([absence(6, { studentName: 'غ'.repeat(REMINDER_MESSAGE_MAX + 1) })], center);
    expect(queueStatus(long, new Set())).toMatchObject({ kind: 'blocked', noPhone: 0, tooLong: 1 });
  });

  it('says «all sent» only when every row was sent', () => {
    const items = withSent(absenceItems(rows.filter((r) => r.phone), center), sentAll(['a-9-1', 'a-9-2', 'a-9-4']));
    expect(queueStatus(items, new Set())).toMatchObject({ kind: 'done' });
    expect(queueStatus(items, new Set(['a-9-1']))).toMatchObject({ kind: 'done' });
  });
});

describe('the attendance sheet message', () => {
  const sheetRow = (v: Partial<AttendanceSheetRow> = {}): AttendanceSheetRow => ({
    studentId: 7, code: 'ST7', name: 'Youssef Ahmed', nameAr: 'يوسف أحمد', phone: '01198765432', guardianPhone: '0223456789', guardianName: 'أحمد',
    whatsapp: null, enrollmentId: 1, status: 'absent', note: null, checkInAt: null, balanceDue: 0, guest: false, ...v,
  });
  const session = { id: 9, groupId: 3, groupName: 'فيزياء', date: '2026-10-03', startTime: '16:30' };

  it('always uses the Arabic name and the Arabic 12h time, exactly like /reminders', () => {
    const row = sheetAbsenceRow(sheetRow(), session);
    expect(row).toMatchObject({ studentName: 'يوسف أحمد', phone: '+201198765432', phoneSource: 'student', sessionId: 9, startTime: '16:30' });
    const item = absenceItem(row, center);
    expect(item.message).toContain('بغياب يوسف أحمد عن حصة فيزياء يوم السبت 03/10/2026 الساعة 4:30 م.');
    expect(item.message).not.toContain('Youssef');
    expect(item).toMatchObject({ key: 'a-9-7', ref: { sessionId: 9, date: '2026-10-03' } });
    // the same text /reminders renders for that absence
    expect(item.message).toBe(absenceItems([{ ...row, lastSentAt: null }], center)[0]!.message);
  });

  it('prefers the guardian mobile, then the student\'s WhatsApp number', () => {
    expect(sheetAbsenceRow(sheetRow({ guardianPhone: '01012345678' }), session)).toMatchObject({ phone: '+201012345678', phoneSource: 'guardian' });
    expect(sheetAbsenceRow(sheetRow({ whatsapp: '01266677788' }), session)).toMatchObject({ phone: '+201266677788', phoneSource: 'student' });
    expect(sheetAbsenceRow(sheetRow({ phone: null }), session)).toMatchObject({ phone: null, phoneSource: null });
  });
});

describe('the session time in a WhatsApp message is 12-hour Arabic on both screens', () => {
  // the API sends times as 'HH24:MI' ('16:00'); a guardian reads «4:00 م», never «16:00»
  const session = { id: 9, groupId: 3, groupName: 'فيزياء', date: '2026-10-03', startTime: '16:00', state: 'done' as const };
  const sheetRow: AttendanceSheetRow = {
    studentId: 7, code: 'ST7', name: 'Youssef Ahmed', nameAr: 'يوسف أحمد', phone: null, guardianPhone: '01012345678', guardianName: 'أحمد',
    whatsapp: null, enrollmentId: 1, status: 'absent', note: null, checkInAt: null, balanceDue: 0, guest: false,
  };
  const timeOnly = { template: 'الساعة {time}', name: 'X' };

  it('/reminders (absenceItems)', () => {
    const [item] = absenceItems([absence(1, { startTime: '16:00' })], center);
    expect(item!.message).toContain('الساعة 4:00 م.');
    expect(item!.message).not.toContain('16:00');
    expect(absenceItems([absence(1, { startTime: '16:00' })], timeOnly)[0]!.message).toBe('الساعة 4:00 م');
  });

  it('the attendance sheet (sheetReminderItems)', () => {
    const item = sheetReminderItems([sheetRow], new Set([7]), session, center).get(7)!;
    expect(item.message).toContain('الساعة 4:00 م.');
    expect(item.message).not.toContain('16:00');
    expect(sheetReminderItems([sheetRow], new Set([7]), session, timeOnly).get(7)!.message).toBe('الساعة 4:00 م');
    // the same text /reminders renders for that absence
    expect(item.message).toBe(absenceItems([{ ...sheetAbsenceRow(sheetRow, session), lastSentAt: null }], center)[0]!.message);
  });
});

describe('sheetReminderItems (the attendance sheet links)', () => {
  const session = { id: 9, groupId: 3, groupName: 'فيزياء', date: '2026-10-03', startTime: '16:00', state: 'scheduled' as const };
  const row = (studentId: number, v: Partial<AttendanceSheetRow> = {}): AttendanceSheetRow => ({
    studentId, code: `ST${studentId}`, name: `S${studentId}`, nameAr: `طالب ${studentId}`, phone: null,
    guardianPhone: `0101234567${studentId}`, guardianName: null, whatsapp: null, enrollmentId: studentId, status: 'absent', note: null,
    checkInAt: null, balanceDue: 0, guest: false, ...v,
  });

  it('one item per saved absent mark only', () => {
    const items = sheetReminderItems([row(1), row(2), row(3)], new Set([1, 3]), session, center);
    expect([...items.keys()]).toEqual([1, 3]);
    expect(items.get(1)).toMatchObject({ key: 'a-9-1', phone: '+201012345671', ref: { sessionId: 9, date: '2026-10-03' } });
    expect(items.get(1)!.link).not.toBeNull();
  });

  it('nothing on a cancelled session', () => {
    expect(sheetReminderItems([row(1)], new Set([1]), { ...session, state: 'cancelled' }, center).size).toBe(0);
  });

  it('keeps a saved absence that cannot be messaged (no mobile / text too long), without a link, so the sheet says why', () => {
    const items = sheetReminderItems(
      [row(1, { guardianPhone: '0223456789' }), row(2, { nameAr: 'غ'.repeat(REMINDER_MESSAGE_MAX + 1) })], new Set([1, 2]), session, center,
    );
    expect(items.get(1)).toMatchObject({ phone: null, link: null, tooLong: false });
    expect(items.get(2)).toMatchObject({ phone: '+201012345672', link: null, tooLong: true });
  });
});

describe('the attendance sheet\'s marks messages', () => {
  const row = (studentId: number, v: Partial<AttendanceSheetRow> = {}): AttendanceSheetRow => ({
    studentId, code: `ST${studentId}`, name: `Student ${studentId}`, nameAr: `طالب ${studentId}`, phone: '01112345678', guardianPhone: '01012345678',
    guardianName: null, whatsapp: null, enrollmentId: 1, status: 'present', note: null, checkInAt: null, balanceDue: 0, guest: false,
    resultsUrl: `https://x.ecms.tadreb.live/s/${'A'.repeat(21)}${studentId}`, lastSent: {}, ...v,
  });
  // the sheet in the English UI: `subject` is English, the messages take the Arabic name (subjectAr)
  const session = { id: 9, groupId: 1, groupName: 'كيمياء', subject: 'Chemistry', subjectAr: 'الكيمياء', date: '2026-10-03', startTime: '16:00', state: 'done' as const };
  const centerT = { templates: {}, name: 'مركز النور' };
  const marks = { recitation: { score: 18, max: 20 }, homework: null };

  it('one message to the guardian and one to the student, each with its own number, the marks and the link', () => {
    const [g, s] = resultItems(row(1), marks, session, centerT, 'https://l/s/abc');
    expect(g).toMatchObject({ key: 'r-9-1', kind: 'result', phone: '+201012345678', phoneSource: 'guardian', ref: { sessionId: 9 } });
    expect(s).toMatchObject({ key: 'rs-9-1', kind: 'result_student', phone: '+201112345678', phoneSource: 'student' });
    expect(g!.message).toContain('التسميع: 18 من 20 (ممتاز)');
    expect(g!.message).toContain('https://l/s/abc');
    expect(s!.message.startsWith('مرحبًا طالب 1،')).toBe(true);
    expect(g!.link).toContain('https://wa.me/201012345678?text=');
  });

  it('{subject} is the Arabic subject name whatever the UI language', () => {
    const [g] = resultItems(row(1), marks, session, { templates: { result: 'مادة {subject}: {marks}' }, name: 'م' }, 'u');
    expect(g!.message).toBe('مادة الكيمياء: التسميع: 18 من 20 (ممتاز)');
    expect(g!.message).not.toContain('Chemistry');
  });

  it('a landline guardian keeps a blocked item (the row says why); no student number → no student item', () => {
    const items = resultItems(row(2, { guardianPhone: '0223456789', phone: null }), marks, session, centerT, 'u');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'result', phone: null, link: null });
    // the student's number equal to the guardian's: one message only
    expect(resultItems(row(3, { phone: '01012345678' }), marks, session, centerT, 'u').map((i) => i.kind)).toEqual(['result']);
  });

  it('sheetMessageItems: absence for saved absences, marks for saved results, only the kinds the user may log, lastSent from the server', () => {
    const rows = [row(1), row(2, { status: 'absent', lastSent: { absence: '2026-10-03T15:00:00.000Z' } }), row(3)];
    const saved = { absent: new Set([2]), results: new Map([[1, marks]]) };
    const all = sheetMessageItems(rows, saved, session, centerT, () => true);
    expect([...all.keys()]).toEqual([1, 2]);
    expect(all.get(1)!.map((i) => i.kind)).toEqual(['result', 'result_student']);
    expect(all.get(2)!).toMatchObject([{ kind: 'absence', lastSentAt: '2026-10-03T15:00:00.000Z' }]);
    // an assistant: nothing; a teacher-like user without dues: everything here
    expect(sheetMessageItems(rows, saved, session, centerT, () => false).size).toBe(0);
    expect([...sheetMessageItems(rows, saved, session, centerT, (k) => k === 'absence').keys()]).toEqual([2]);
    // no results link (the user may not send results): no marks messages
    expect(sheetMessageItems([row(1, { resultsUrl: null })], saved, session, centerT, () => true).size).toBe(0);
    // nothing on a cancelled session
    expect(sheetMessageItems(rows, saved, { ...session, state: 'cancelled' }, centerT, () => true).size).toBe(0);
  });

  it('the queue walks every unsent message in row order', () => {
    const rows = [row(1), row(2, { status: 'absent' })];
    const items = [...sheetMessageItems(rows, { absent: new Set([2]), results: new Map([[1, marks]]) }, session, centerT, () => true).values()].flat();
    expect(queueStatus(items, new Set())).toMatchObject({ kind: 'next', remaining: 3, next: { key: 'r-9-1' } });
    const sent = withSent(items, new Map([['r-9-1', { at: 'x', logged: true }]]));
    expect(queueStatus(sent, new Set()).next!.key).toBe('rs-9-1');
  });
});
