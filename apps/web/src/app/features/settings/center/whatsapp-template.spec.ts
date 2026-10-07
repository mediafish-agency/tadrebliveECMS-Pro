import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_TEMPLATES, REMINDER_KINDS, REMINDER_TEMPLATE_FIELD } from '@ecms/shared';
import { insertToken, templatePatch } from './whatsapp-template';

describe('insertToken', () => {
  it('inserts at the cursor as a word of its own', () => {
    expect(insertToken('أهلاً يا', 8, 8, '{guardian}')).toEqual({ value: 'أهلاً يا {guardian}', caret: 19 });
    expect(insertToken('السلام عليكم', 0, 0, '{guardian}')).toEqual({ value: '{guardian} السلام عليكم', caret: 11 });
    expect(insertToken('غاب  اليوم', 4, 4, '{student}')).toEqual({ value: 'غاب {student} اليوم', caret: 13 });
  });

  it('does not add a space before punctuation that follows', () => {
    expect(insertToken('عن حصة .', 7, 7, '{group}')).toEqual({ value: 'عن حصة {group}.', caret: 14 });
    expect(insertToken('يا ،', 3, 3, '{guardian}')).toEqual({ value: 'يا {guardian}،', caret: 13 });
  });

  it('replaces a selection and clamps out-of-range positions', () => {
    expect(insertToken('يوم XXX الساعة', 4, 7, '{day}').value).toBe('يوم {day} الساعة');
    expect(insertToken('', 5, 9, '{center}')).toEqual({ value: '{center}', caret: 8 });
    expect(insertToken('abc', 10, 2, '{x}')).toEqual({ value: 'abc {x}', caret: 7 });
  });
});

describe('templatePatch', () => {
  it('stores the default (or nothing) as null', () => {
    expect(templatePatch('absence', DEFAULT_REMINDER_TEMPLATES.absence)).toBeNull();
    expect(templatePatch('due', `  ${DEFAULT_REMINDER_TEMPLATES.due.replace(/\n/g, '\r\n')}\n`)).toBeNull();
    expect(templatePatch('due', '   ')).toBeNull();
  });

  it('keeps a custom text trimmed with Unix line ends', () => {
    expect(templatePatch('absence', ' {student} غاب\r\nشكرًا ')).toBe('{student} غاب\nشكرًا');
  });
});

describe('the six templates (REMINDER_TEMPLATE_FIELD)', () => {
  it('every kind has its own CenterSettings column and its default is stored as null', () => {
    const fields = REMINDER_KINDS.map((k) => REMINDER_TEMPLATE_FIELD[k]);
    expect(fields).toEqual([
      'waAbsenceTemplate', 'waDueTemplate', 'waResultTemplate', 'waResultStudentTemplate', 'waExamTemplate', 'waExamStudentTemplate',
    ]);
    for (const k of REMINDER_KINDS) {
      expect(templatePatch(k, DEFAULT_REMINDER_TEMPLATES[k]), k).toBeNull();
      expect(templatePatch(k, 'نص خاص {student}'), k).toBe('نص خاص {student}');
    }
  });
});
