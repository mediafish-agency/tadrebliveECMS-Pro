import { describe, expect, it } from 'vitest';
import { blankDraft, isMoneyKind, kindsFor, missing, monthChoices, needs, toInput } from './access-model';

describe('the «الإتاحة» rules', () => {
  it('money kinds only for whoever sees balances', () => {
    expect(kindsFor(false)).toEqual(['all_students', 'group', 'group_family', 'grade']);
    expect(kindsFor(true)).toContain('paid_month');
    expect(isMoneyKind('paid_full')).toBe(true);
    expect(isMoneyKind('grade')).toBe(false);
  });

  it('each kind needs its own columns (as the API normalizes them)', () => {
    expect(needs('all_students', null)).toEqual([]);
    expect(needs('group', null)).toEqual(['groupId']);
    expect(needs('group_family', null)).toEqual(['teacherId', 'subjectId', 'gradeId']);
    expect(needs('paid_month', 'family')).toEqual(['scope', 'periodMonth', 'teacherId', 'subjectId', 'gradeId']);
    expect(needs('paid_full', null)).toEqual(['scope']);
  });

  it('a draft lists what is missing; dates must be in order', () => {
    const d = { ...blankDraft(-1), kind: 'group' as const };
    expect(missing(d)).toEqual(['groupId']);
    expect(missing({ ...d, groupId: 3 })).toEqual([]);
    expect(missing({ ...d, groupId: 3, startsOn: '2026-11-01', endsOn: '2026-10-01' })).toEqual(['endsOn']);
    expect(missing({ ...d, masked: true })).toEqual([]);
  });

  it('the input carries only the kind\'s columns; a new rule has no id', () => {
    const d = { ...blankDraft(-2), kind: 'grade' as const, gradeId: 4, subjectId: 2, groupId: 9, teacherId: 7 };
    expect(toInput(d)).toEqual({ unitId: null, kind: 'grade', scope: null, groupId: null, teacherId: null, subjectId: 2, gradeId: 4, periodMonth: null, startsOn: null, endsOn: null, active: true });
    const paid = { ...blankDraft(5), kind: 'paid_month' as const, scope: 'group' as const, groupId: 3, periodMonth: '2026-10-01', gradeId: 1 };
    expect(toInput(paid)).toMatchObject({ id: 5, kind: 'paid_month', scope: 'group', groupId: 3, gradeId: null, periodMonth: '2026-10-01' });
  });

  it('months: thirteen firsts of a month around this one', () => {
    const m = monthChoices('2026-10-21');
    expect(m).toHaveLength(13);
    expect(m[0]).toBe('2026-04-01');
    expect(m[6]).toBe('2026-10-01');
    expect(m[12]).toBe('2027-04-01');
  });
});
