import type { ScheduleSlot } from '@ecms/shared';

/**
 * Pure helpers shared by the two weekly-schedule editors (engine/form/schedule-editor.ts, the generic json 'schedule'
 * widget, and features/groups/schedule-editor.ts): sanitizing the stored value and keeping the editable rows stable.
 */

/** Sanitize whatever the API/JSON holds into ScheduleSlot[]: integer days only, times cut to 'HH:mm', extra keys (roomId…) kept. */
export function normalizeSchedule(v: unknown): ScheduleSlot[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is ScheduleSlot => !!s && typeof s === 'object' && Number.isInteger((s as ScheduleSlot).day))
    .map((s) => ({ ...s, start: String(s.start ?? '').slice(0, 5), end: String(s.end ?? '').slice(0, 5) }));
}

export const sameSlot = (a: ScheduleSlot, b: ScheduleSlot): boolean => a.day === b.day && a.start === b.start && a.end === b.end;

/** Same slots in the same order (day/start/end only: extra keys do not make a row different). */
export const sameSchedule = (a: readonly ScheduleSlot[], b: readonly ScheduleSlot[]): boolean =>
  a.length === b.length && a.every((s, i) => sameSlot(s, b[i]!));

let lastRowId = 0;
/** A stable `@for` identity for an editable row: unique for the page's lifetime, never reused. */
export const nextRowId = (): number => ++lastRowId;

/** An editable schedule row: stable id (for `@for … track row.id`) + the slot it was built from (keeps extra keys). */
export interface ScheduleRow { id: number; base: ScheduleSlot }

/**
 * writeValue for a row-based editor. The form writes the saved record back after every save: when the incoming slots
 * equal what the rows show, the rows are kept (same ids and form groups, so no DOM rebuild and no lost focus) and only
 * their base slot is refreshed; otherwise fresh rows are built with `make`.
 */
export function reconcileRows<R extends ScheduleRow>(rows: readonly R[], shown: readonly ScheduleSlot[], next: readonly ScheduleSlot[], make: (s: ScheduleSlot) => R): R[] {
  if (rows.length === next.length && sameSchedule(next, shown)) return rows.map((row, i) => ({ ...row, base: next[i]! }));
  return next.map(make);
}
