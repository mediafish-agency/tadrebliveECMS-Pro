import { describe, expect, it } from 'vitest';
import type { LmsCatalogCourse, LmsMapping, LmsMappingsResponse } from '@ecms/shared';
import {
  activeAffected, buildGrid, cellKey, chipText, choiceComplete, expandSelection, filterCatalog, findCell, scopeCells, unchanged, updateSize,
} from './lms-grid';

const MONTHS = ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'];

let nextId = 1;
const mapping = (gradeId: number, periodMonth: string, v: Partial<LmsMapping> = {}): LmsMapping => ({
  id: nextId++, gradeId, subjectId: null, periodMonth, courseId: 9001, groupId: 9501, courseName: 'Physics Sec 3', groupName: 'Group A',
  courseMeta: { shortName: 'PHY3' }, activeCount: 0, updatedAt: '2026-10-01T10:00:00Z', ...v,
});

const response = (v: Partial<LmsMappingsResponse> = {}): LmsMappingsResponse => ({
  environment: 'test', instanceId: 1001, months: MONTHS,
  grades: [
    { id: 1, nameAr: 'الأول الثانوي', nameEn: 'Secondary 1', subjects: [{ id: 10, nameAr: 'الفيزياء', nameEn: 'Physics' }, { id: 11, nameAr: 'الكيمياء', nameEn: 'Chemistry' }] },
    { id: 2, nameAr: 'الثاني الثانوي', nameEn: 'Secondary 2', subjects: [{ id: 10, nameAr: 'الفيزياء', nameEn: 'Physics' }] },
    { id: 3, nameAr: 'الثالث الثانوي', nameEn: 'Secondary 3', subjects: [] },
  ],
  mappings: [], waiting: [], ...v,
});

describe('buildGrid', () => {
  it('lays grades out as rows and the response months as columns, with a subject row per subject of the grade', () => {
    const g = buildGrid(response());
    expect(g.months).toEqual(MONTHS);
    expect(g.grades.map((x) => x.id)).toEqual([1, 2, 3]);
    expect(g.grades[0]!.cells.map((c) => c.key.periodMonth)).toEqual(MONTHS);
    expect(g.grades[0]!.subjects.map((s) => s.id)).toEqual([10, 11]);
    expect(g.grades[2]!.subjects).toEqual([]);
    expect(g.grades[0]!.cells.every((c) => c.state === 'unmapped')).toBe(true);
    expect(g.grades[0]!.subjects[0]!.cells.every((c) => c.state === 'inherited')).toBe(true);
  });

  it('falls back to the academic year (September → August) when the response has no months', () => {
    const g = buildGrid(response({ months: [] }), '2026-10-05');
    expect(g.months).toHaveLength(12);
    expect(g.months[0]).toBe('2026-09-01');
    expect(g.months[11]).toBe('2027-08-01');
  });

  it('places mappings by (grade, subject, month): course → mapped, «بدون دورة» → none; subject cells see the grade mapping', () => {
    const g = buildGrid(response({
      mappings: [
        mapping(1, '2026-10-01'),
        mapping(1, '2026-11-01', { courseId: null, groupId: null, courseName: null, groupName: null, courseMeta: null }),
        mapping(1, '2026-10-01', { subjectId: 11, courseId: 9002, courseName: 'Chemistry', groupId: null, groupName: null }),
      ],
    }));
    const grade = g.grades[0]!;
    expect(grade.cells.map((c) => c.state)).toEqual(['unmapped', 'mapped', 'none', 'unmapped']);
    const chem = grade.subjects.find((s) => s.id === 11)!;
    expect(chem.cells[1]!.state).toBe('mapped');
    expect(chem.cells[1]!.mapping?.courseId).toBe(9002);
    expect(chem.cells[1]!.inherited?.courseId).toBe(9001);
    expect(chem.overridden).toBe(true);
    expect(grade.hasOverrides).toBe(true);
    expect(grade.subjects.find((s) => s.id === 10)!.cells[1]!.state).toBe('inherited');
    expect(g.grades[1]!.hasOverrides).toBe(false);
  });

  it('keeps a subject override whose subject is no longer taught in the grade, so it can be removed', () => {
    const g = buildGrid(response({ mappings: [mapping(3, '2026-09-01', { subjectId: 44 })] }));
    expect(g.grades[2]!.subjects.map((s) => s.id)).toEqual([44]);
    expect(g.grades[2]!.subjects[0]!.cells[0]!.state).toBe('mapped');
  });

  it('counts waiting rows per cell; a grade-wide cell sums every subject (and the plans without a group)', () => {
    const g = buildGrid(response({
      waiting: [
        { gradeId: 1, subjectId: 10, periodMonth: '2026-10-01', count: 2 },
        { gradeId: 1, subjectId: 11, periodMonth: '2026-10-01', count: 1 },
        { gradeId: 1, subjectId: null, periodMonth: '2026-10-01', count: 4 },
        { gradeId: 1, subjectId: 10, periodMonth: '2026-11-01', count: 3 },
      ],
    }));
    const grade = g.grades[0]!;
    expect(grade.cells.map((c) => c.waiting)).toEqual([0, 7, 3, 0]);
    expect(grade.subjects[0]!.cells.map((c) => c.waiting)).toEqual([0, 2, 3, 0]);
    expect(grade.subjects[1]!.cells.map((c) => c.waiting)).toEqual([0, 1, 0, 0]);
    expect(grade.waiting).toBe(10);
  });

  it('ignores mappings of months outside the grid', () => {
    const g = buildGrid(response({ mappings: [mapping(1, '2027-05-01')] }));
    expect(g.grades[0]!.cells.every((c) => !c.mapping)).toBe(true);
  });
});

describe('scopeCells', () => {
  const g = buildGrid(response());

  it('month: the cell itself', () => {
    expect(scopeCells(g, { gradeId: 1, subjectId: null, periodMonth: '2026-10-01' }, 'month').map((c) => cellKey(c.key))).toEqual(['1|0|2026-10']);
  });

  it('rest: the same row from that month to the end of the grid', () => {
    expect(scopeCells(g, { gradeId: 2, subjectId: null, periodMonth: '2026-10-01' }, 'rest').map((c) => c.key.periodMonth)).toEqual(MONTHS.slice(1));
    expect(scopeCells(g, { gradeId: 1, subjectId: 11, periodMonth: '2026-11-01' }, 'rest').map((c) => cellKey(c.key)))
      .toEqual(['1|11|2026-11', '1|11|2026-12']);
  });

  it('grades: that month in every grade; a subject cell only in the grades that teach the subject', () => {
    expect(scopeCells(g, { gradeId: 1, subjectId: null, periodMonth: '2026-09-01' }, 'grades').map((c) => c.key.gradeId)).toEqual([1, 2, 3]);
    expect(scopeCells(g, { gradeId: 1, subjectId: 10, periodMonth: '2026-09-01' }, 'grades').map((c) => cellKey(c.key)))
      .toEqual(['1|10|2026-09', '2|10|2026-09']);
  });

  it('nothing for a key outside the grid', () => {
    expect(scopeCells(g, { gradeId: 99, subjectId: null, periodMonth: '2026-09-01' }, 'month')).toEqual([]);
    expect(findCell(g, { gradeId: 1, subjectId: null, periodMonth: '2030-01-01' })).toBeNull();
  });
});

describe('expandSelection: picker choice → PUT API.lms.mappings', () => {
  const g = buildGrid(response({
    mappings: [
      mapping(1, '2026-11-01', { courseId: 9001, groupId: 9501, activeCount: 4 }),
      mapping(2, '2026-09-01', { courseId: 9001, groupId: 9501, activeCount: 2 }),
    ],
  }));

  it('this month: one `set` with the course and its group', () => {
    expect(expandSelection(g, { gradeId: 1, subjectId: null, periodMonth: '2026-10-01' }, 'month', { kind: 'set', courseId: 9002, groupId: 9600 }))
      .toEqual({ set: [{ gradeId: 1, subjectId: null, periodMonth: '2026-10-01', courseId: 9002, groupId: 9600 }] });
  });

  it('the remaining months: one entry per month from the cell on, leaving out cells that already have exactly this choice', () => {
    const body = expandSelection(g, { gradeId: 1, subjectId: null, periodMonth: '2026-10-01' }, 'rest', { kind: 'set', courseId: 9001, groupId: 9501 });
    expect(body.set?.map((s) => s.periodMonth)).toEqual(['2026-10-01', '2026-12-01']);
    expect(body.clear).toBeUndefined();
  });

  it('every grade this month (subject override): the grades teaching the subject, with the subject id', () => {
    const body = expandSelection(g, { gradeId: 2, subjectId: 10, periodMonth: '2026-09-01' }, 'grades', { kind: 'set', courseId: 9003, groupId: null });
    expect(body.set).toEqual([
      { gradeId: 1, subjectId: 10, periodMonth: '2026-09-01', courseId: 9003, groupId: null },
      { gradeId: 2, subjectId: 10, periodMonth: '2026-09-01', courseId: 9003, groupId: null },
    ]);
  });

  it('«بدون دورة» is a `set` with courseId null and no group, whatever group was picked before', () => {
    expect(expandSelection(g, { gradeId: 3, subjectId: null, periodMonth: '2026-09-01' }, 'month', { kind: 'set', courseId: null, groupId: 9501 }))
      .toEqual({ set: [{ gradeId: 3, subjectId: null, periodMonth: '2026-09-01', courseId: null, groupId: null }] });
  });

  it('«إزالة الربط» clears only the cells of the scope that have a mapping', () => {
    expect(expandSelection(g, { gradeId: 1, subjectId: null, periodMonth: '2026-09-01' }, 'rest', { kind: 'clear' }))
      .toEqual({ clear: [{ gradeId: 1, subjectId: null, periodMonth: '2026-11-01' }] });
    expect(expandSelection(g, { gradeId: 3, subjectId: null, periodMonth: '2026-09-01' }, 'rest', { kind: 'clear' })).toEqual({});
  });

  it('an unchanged choice sends nothing', () => {
    const body = expandSelection(g, { gradeId: 1, subjectId: null, periodMonth: '2026-11-01' }, 'month', { kind: 'set', courseId: 9001, groupId: 9501 });
    expect(body).toEqual({});
    expect(updateSize(body)).toBe(0);
    expect(unchanged(findCell(g, { gradeId: 1, subjectId: null, periodMonth: '2026-11-01' })!, { kind: 'set', courseId: 9001, groupId: 9600 })).toBe(false);
  });

  it('counts the subscriptions already on the LMS among the cells that change (they are not moved)', () => {
    const cell = { gradeId: 1, subjectId: null, periodMonth: '2026-09-01' };
    expect(activeAffected(g, cell, 'month', { kind: 'set', courseId: 9002, groupId: null })).toBe(0);
    expect(activeAffected(g, cell, 'rest', { kind: 'set', courseId: 9002, groupId: null })).toBe(4);
    expect(activeAffected(g, cell, 'rest', { kind: 'set', courseId: 9001, groupId: 9501 })).toBe(0);
    expect(activeAffected(g, cell, 'grades', { kind: 'clear' })).toBe(2);
  });
});

describe('chip text, catalog search, choice', () => {
  it('chip: the short name (else the name) and the group', () => {
    expect(chipText({ courseName: 'Physics Sec 3', groupName: 'Group A', courseMeta: { shortName: 'PHY3' } })).toEqual({ course: 'PHY3', group: 'Group A' });
    expect(chipText({ courseName: 'Physics', groupName: null, courseMeta: null })).toEqual({ course: 'Physics', group: null });
  });

  const course = (id: number, v: Partial<LmsCatalogCourse> = {}): LmsCatalogCourse => ({
    id, name: `Course ${id}`, shortName: null, displayName: null, categoryId: null, categoryName: null, groups: [], startDate: null, endDate: null, ...v,
  });
  const catalog = [
    course(1, { name: 'الفيزياء للصف الثالث الثانوي', shortName: 'PHY3', categoryName: 'العلوم / الفيزياء', startDate: '2026-10-01T00:00:00Z' }),
    course(2, { name: 'Chemistry Sec 2', shortName: 'CHE2', categoryName: 'Science' }),
    course(3, { name: 'إنجليزي', shortName: 'ENG', endDate: '2027-06-30T00:00:00Z' }),
  ];

  it('matches every word against name, short name, category and dates (Arabic-normalized, any case)', () => {
    expect(filterCatalog(catalog, '').map((c) => c.id)).toEqual([1, 2, 3]);
    expect(filterCatalog(catalog, 'phy3').map((c) => c.id)).toEqual([1]);
    expect(filterCatalog(catalog, 'الفيزياء الثالث').map((c) => c.id)).toEqual([1]);
    expect(filterCatalog(catalog, 'science').map((c) => c.id)).toEqual([2]);
    expect(filterCatalog(catalog, 'انجليزي').map((c) => c.id)).toEqual([3]);
    expect(filterCatalog(catalog, '2027-06').map((c) => c.id)).toEqual([3]);
    expect(filterCatalog(catalog, '01/10/2026', (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4)).map((c) => c.id)).toEqual([1]);
    expect(filterCatalog(catalog, '٢٠٢٧').map((c) => c.id)).toEqual([3]);
    expect(filterCatalog(catalog, 'nothing like it')).toEqual([]);
  });

  it('a course with groups needs one of its groups; «بدون دورة» is always complete', () => {
    expect(choiceComplete(null, true, null)).toBe(true);
    expect(choiceComplete(null, false, null)).toBe(false);
    expect(choiceComplete({ groups: [] }, false, null)).toBe(true);
    expect(choiceComplete({ groups: [{ id: 9501, name: 'A' }] }, false, null)).toBe(false);
    expect(choiceComplete({ groups: [{ id: 9501, name: 'A' }] }, false, 9999)).toBe(false);
    expect(choiceComplete({ groups: [{ id: 9501, name: 'A' }] }, false, 9501)).toBe(true);
  });
});
