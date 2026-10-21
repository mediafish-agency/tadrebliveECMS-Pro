/**
 * The equation palettes of the editor's math popover and of the help article (Phase 9; docs/PHASE9-LMS-PLAN.md §7.6).
 * Step 0 fixes the TYPES and the GROUPS; the ENTRIES are W1's (this file is the one shared file W1 edits: it fills
 * `entries`, never renames a group). Each entry inserts `latex` (`#?` = a placeholder MathLive / the LaTeX tab selects)
 * or wraps the selection (`wrap`). Plain data, any chunk.
 */
import type { L } from '../i18n.js';

export interface LrnPaletteEntry {
  latex: string;
  label: L;
  kind: 'insert' | 'wrap';
}

export const LRN_PALETTE_GROUP_KEYS = ['algebra', 'calculus', 'geometry', 'vectors', 'physics', 'chemistry', 'greek', 'sets'] as const;
export type LrnPaletteGroupKey = (typeof LRN_PALETTE_GROUP_KEYS)[number];

export interface LrnPaletteGroup {
  key: LrnPaletteGroupKey;
  label: L;
  entries: LrnPaletteEntry[];
}

/** The groups in display order (W1 fills the entries; §7.6 lists the examples of each group). */
export const LRN_PALETTES: readonly LrnPaletteGroup[] = [
  { key: 'algebra', label: { ar: 'الجبر', en: 'Algebra' }, entries: [] },
  { key: 'calculus', label: { ar: 'التفاضل والتكامل', en: 'Calculus' }, entries: [] },
  { key: 'geometry', label: { ar: 'الهندسة وحساب المثلثات', en: 'Geometry and trigonometry' }, entries: [] },
  { key: 'vectors', label: { ar: 'المتجهات والمصفوفات', en: 'Vectors and matrices' }, entries: [] },
  { key: 'physics', label: { ar: 'الفيزياء', en: 'Physics' }, entries: [] },
  { key: 'chemistry', label: { ar: 'الكيمياء', en: 'Chemistry' }, entries: [] },
  { key: 'greek', label: { ar: 'الحروف اليونانية', en: 'Greek letters' }, entries: [] },
  { key: 'sets', label: { ar: 'المجموعات والمنطق', en: 'Sets and logic' }, entries: [] },
];
