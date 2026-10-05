/**
 * Pure logic of «ربط الدورات بالصفوف» (/lms/courses): the grade × month grid built from GET API.lms.mappings, the cells
 * a course-picker choice applies to (its scope), and the PUT API.lms.mappings body that choice becomes. No Angular here
 * (unit-tested in lms-grid.spec.ts).
 */
import {
  academicMonths, normalizeArabic,
  type LmsCatalogCourse, type LmsCellCount, type LmsMapping, type LmsMappingGrade, type LmsMappingKey, type LmsMappingSet,
  type LmsMappingsResponse, type LmsMappingsUpdate,
} from '@ecms/shared';

/** Where a picker choice applies: this cell, this and the remaining months of the row, or every grade this month. */
export type PickerScope = 'month' | 'rest' | 'grades';
export const PICKER_SCOPES: readonly PickerScope[] = ['month', 'rest', 'grades'];

/** What the picker chose: a course (+ its group), «بدون دورة» (`courseId: null`), or removing the mapping. */
export type PickerAction = { kind: 'set'; courseId: number | null; groupId: number | null } | { kind: 'clear' };

/**
 * What a cell shows:
 * - `mapped`: a course (chip with its short name and group);
 * - `none`: «بدون دورة» (explicitly no course: paid months are excluded);
 * - `unmapped`: a grade-wide cell with nothing mapped («اختيار دورة»);
 * - `inherited`: a subject cell without an override (the grade-wide mapping applies, «حسب الصف»).
 */
export type CellState = 'mapped' | 'none' | 'unmapped' | 'inherited';

export interface GridCell {
  key: LmsMappingKey;
  /** the cell's own mapping */
  mapping: LmsMapping | null;
  /** subject cells: the grade-wide mapping of the same month (what applies without an override) */
  inherited: LmsMapping | null;
  state: CellState;
  /** `no_mapping` rows waiting for this cell (a grade-wide cell sums all its subjects) */
  waiting: number;
}

export interface GridSubjectRow {
  id: number;
  nameAr: string;
  nameEn: string | null;
  cells: GridCell[];
  /** the subject has an override in at least one month */
  overridden: boolean;
}

export interface GridGrade {
  id: number;
  nameAr: string;
  nameEn: string | null;
  cells: GridCell[];
  subjects: GridSubjectRow[];
  /** at least one subject override exists (the grade row starts expanded) */
  hasOverrides: boolean;
  /** waiting rows over the whole year */
  waiting: number;
}

export interface MappingGrid {
  months: string[];
  grades: GridGrade[];
}

/** Stable key of a (grade, subject, month) cell. */
export const cellKey = (k: LmsMappingKey): string => `${k.gradeId}|${k.subjectId ?? 0}|${k.periodMonth.slice(0, 7)}`;

const sameKey = (a: LmsMappingKey, b: LmsMappingKey): boolean => cellKey(a) === cellKey(b);

function waitingIndex(waiting: readonly LmsCellCount[]): { exact: Map<string, number>; byGradeMonth: Map<string, number> } {
  const exact = new Map<string, number>();
  const byGradeMonth = new Map<string, number>();
  for (const w of waiting) {
    if (!w.count) continue;
    const k = cellKey(w);
    exact.set(k, (exact.get(k) ?? 0) + w.count);
    const g = `${w.gradeId}|${w.periodMonth.slice(0, 7)}`;
    byGradeMonth.set(g, (byGradeMonth.get(g) ?? 0) + w.count);
  }
  return { exact, byGradeMonth };
}

/** The grid of GET API.lms.mappings: months = the response's (or academicMonths() when it sent none). */
export function buildGrid(r: Pick<LmsMappingsResponse, 'months' | 'grades' | 'mappings' | 'waiting'>, today?: string): MappingGrid {
  const months = r.months.length ? [...r.months] : academicMonths(null, null, today);
  const byKey = new Map(r.mappings.map((m) => [cellKey(m), m] as const));
  const w = waitingIndex(r.waiting);

  const grades = r.grades.map((g: LmsMappingGrade): GridGrade => {
    const cells = months.map((periodMonth): GridCell => {
      const key: LmsMappingKey = { gradeId: g.id, subjectId: null, periodMonth };
      const mapping = byKey.get(cellKey(key)) ?? null;
      return { key, mapping, inherited: null, state: stateOf(mapping, false), waiting: w.byGradeMonth.get(`${g.id}|${periodMonth.slice(0, 7)}`) ?? 0 };
    });
    // the grade's subjects, plus any subject that still has an override but no active group any more (so it can be cleared)
    const known = new Set(g.subjects.map((s) => s.id));
    const stale = [...new Set(r.mappings.filter((m) => m.gradeId === g.id && m.subjectId != null && !known.has(m.subjectId)).map((m) => m.subjectId!))];
    const subjectDefs = [...g.subjects, ...stale.map((id) => ({ id, nameAr: '', nameEn: null }))];
    const subjects = subjectDefs.map((s): GridSubjectRow => {
      const sCells = months.map((periodMonth, i): GridCell => {
        const key: LmsMappingKey = { gradeId: g.id, subjectId: s.id, periodMonth };
        const mapping = byKey.get(cellKey(key)) ?? null;
        const inherited = cells[i]!.mapping;
        return { key, mapping, inherited, state: stateOf(mapping, true), waiting: w.exact.get(cellKey(key)) ?? 0 };
      });
      return { id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, cells: sCells, overridden: sCells.some((c) => c.mapping) };
    });
    return {
      id: g.id, nameAr: g.nameAr, nameEn: g.nameEn, cells, subjects,
      hasOverrides: subjects.some((s) => s.overridden),
      waiting: cells.reduce((n, c) => n + c.waiting, 0),
    };
  });
  return { months, grades };
}

function stateOf(mapping: LmsMapping | null, subjectRow: boolean): CellState {
  if (mapping) return mapping.courseId == null ? 'none' : 'mapped';
  return subjectRow ? 'inherited' : 'unmapped';
}

/** The cell of a key in the grid (null when the key is outside it). */
export function findCell(grid: MappingGrid, key: LmsMappingKey): GridCell | null {
  const g = grid.grades.find((x) => x.id === key.gradeId);
  if (!g) return null;
  const cells = key.subjectId == null ? g.cells : g.subjects.find((s) => s.id === key.subjectId)?.cells;
  return cells?.find((c) => sameKey(c.key, key)) ?? null;
}

/**
 * The cells a choice made on `cell` applies to:
 * - `month`: the cell itself;
 * - `rest`: the same row (grade, subject) from the cell's month to the end of the grid;
 * - `grades`: the same month in every grade (a subject cell: every grade that teaches the subject).
 */
export function scopeCells(grid: MappingGrid, cell: LmsMappingKey, scope: PickerScope): GridCell[] {
  const self = findCell(grid, cell);
  if (scope === 'month') return self ? [self] : [];
  if (scope === 'rest') {
    const g = grid.grades.find((x) => x.id === cell.gradeId);
    const row = cell.subjectId == null ? g?.cells : g?.subjects.find((s) => s.id === cell.subjectId)?.cells;
    return (row ?? []).filter((c) => c.key.periodMonth >= cell.periodMonth);
  }
  const out: GridCell[] = [];
  for (const g of grid.grades) {
    const row = cell.subjectId == null ? g.cells : g.subjects.find((s) => s.id === cell.subjectId)?.cells;
    const c = row?.find((x) => x.key.periodMonth === cell.periodMonth);
    if (c) out.push(c);
  }
  return out;
}

/** True when `action` would leave the cell exactly as it is (nothing to send for it). */
export function unchanged(cell: GridCell, action: PickerAction): boolean {
  const m = cell.mapping;
  if (action.kind === 'clear') return !m;
  return !!m && m.courseId === action.courseId && (m.groupId ?? null) === (action.courseId == null ? null : action.groupId);
}

/** The cells of a scope that the action really changes. */
export function changedCells(grid: MappingGrid, cell: LmsMappingKey, scope: PickerScope, action: PickerAction): GridCell[] {
  return scopeCells(grid, cell, scope).filter((c) => !unchanged(c, action));
}

/**
 * PUT API.lms.mappings body for a picker choice: `set` for a course or «بدون دورة» (group only when a course is
 * chosen), `clear` for «إزالة الربط». Cells the action would not change are left out; an empty body means nothing to save.
 */
export function expandSelection(grid: MappingGrid, cell: LmsMappingKey, scope: PickerScope, action: PickerAction): LmsMappingsUpdate {
  const cells = changedCells(grid, cell, scope, action);
  const keyOf = (c: GridCell): LmsMappingKey => ({ gradeId: c.key.gradeId, subjectId: c.key.subjectId, periodMonth: c.key.periodMonth });
  if (action.kind === 'clear') return cells.length ? { clear: cells.map(keyOf) } : {};
  if (!cells.length) return {};
  const set: LmsMappingSet[] = cells.map((c) => ({
    ...keyOf(c),
    courseId: action.courseId,
    groupId: action.courseId == null ? null : action.groupId,
  }));
  return { set };
}

/** Number of entries of a PUT body. */
export const updateSize = (u: LmsMappingsUpdate): number => (u.set?.length ?? 0) + (u.clear?.length ?? 0);

/** Subscriptions that already reached the LMS on the cells the action changes: they stay as they are. */
export function activeAffected(grid: MappingGrid, cell: LmsMappingKey, scope: PickerScope, action: PickerAction): number {
  return changedCells(grid, cell, scope, action).reduce((n, c) => n + (c.mapping?.activeCount ?? 0), 0);
}

/** Text of a mapped cell's chip: the course's short name (else its name) and the LMS group. */
export function chipText(m: Pick<LmsMapping, 'courseName' | 'groupName' | 'courseMeta'>): { course: string; group: string | null } {
  const course = (m.courseMeta?.shortName || m.courseName || '').trim();
  return { course, group: m.groupName?.trim() || null };
}

/* ------------------------------------------------------------------ catalog search (course picker) */

/** The course's searchable text: name, short name, display name, category and its dates (as given and as dd/mm/yyyy). */
export function courseSearchText(c: LmsCatalogCourse, formatDate: (iso: string) => string = (d) => d): string {
  const dates = [c.startDate, c.endDate].filter((d): d is string => !!d).flatMap((d) => [d.slice(0, 10), formatDate(d)]);
  return normalizeArabic([c.name, c.shortName, c.displayName, c.categoryName, String(c.id), ...dates].filter(Boolean).join(' '));
}

/** Courses whose text contains every word of the query (Arabic-normalized); all of them for an empty query. */
export function filterCatalog(courses: readonly LmsCatalogCourse[], query: string, formatDate?: (iso: string) => string): LmsCatalogCourse[] {
  const words = normalizeArabic(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...courses];
  return courses.filter((c) => {
    const text = courseSearchText(c, formatDate);
    return words.every((w) => text.includes(w));
  });
}

/** A choice can be saved: «بدون دورة», or a course with one of its groups when it has groups. */
export function choiceComplete(course: Pick<LmsCatalogCourse, 'groups'> | null, noCourse: boolean, groupId: number | null): boolean {
  if (noCourse) return true;
  if (!course) return false;
  return !course.groups.length || course.groups.some((g) => g.id === groupId);
}
