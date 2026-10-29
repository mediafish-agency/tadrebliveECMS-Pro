/**
 * The printed item labels «ملصقات الأصناف» (pure, no Angular; unit-tested in label-layout.spec.ts): the three layouts
 * (inventory.ts LABEL_LAYOUTS), their sizes and @page rules, how many copies of each item, and how the labels fill the
 * pages. `a4`: an A4 sheet of 3 × 8 labels of 70 × 37 mm (the common office label sheet); `thermal50x25` /
 * `thermal40x30`: one label per page on a label printer's roll (50 × 25 mm or 40 × 30 mm).
 */
import { INV_LIMITS, LABEL_LAYOUTS, type LabelLayout } from '@ecms/shared';

export const isLabelLayout = (v: unknown): v is LabelLayout => (LABEL_LAYOUTS as readonly unknown[]).includes(v);

/** One label's size (mm) per layout. */
export const LABEL_MM: Readonly<Record<LabelLayout, { w: number; h: number }>> = {
  a4: { w: 70, h: 37 },
  thermal50x25: { w: 50, h: 25 },
  thermal40x30: { w: 40, h: 30 },
};

/** The A4 sheet: 3 columns × 8 rows of 70 × 37 mm, edge to edge, centred (the sheet's own margins are 0.5 mm). */
export const A4_LABELS = { cols: 3, rows: 8, w: 210, h: 297 } as const;
export const LABELS_PER_SHEET = A4_LABELS.cols * A4_LABELS.rows;

/** The @page rule of a layout (global CSS; no margin: the sheet places the labels itself). */
export function labelsPageCss(layout: LabelLayout): string {
  if (layout === 'a4') return '@page { size: A4 portrait; margin: 0; }';
  const { w, h } = LABEL_MM[layout];
  return `@page { size: ${w}mm ${h}mm; margin: 0; }`;
}

/** ?copies= → 1 … INV_LIMITS.copiesMax (anything else: 1). */
export function parseCopies(raw: unknown): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, INV_LIMITS.copiesMax) : 1;
}

/** ?ids=1,2,3 → unique positive ids in their order, at most `max`. */
export function parseLabelIds(raw: string | null | undefined, max: number = INV_LIMITS.labelsMax): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of (raw ?? '').split(',')) {
    const t = part.trim();
    if (!/^\d{1,10}$/.test(t)) continue;
    const id = Number(t);
    if (id <= 0 || id >= 2 ** 31 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** Each item `copies` times, in order, capped at INV_LIMITS.labelsMax labels. */
export function expandCopies<T>(items: readonly T[], copies: number): T[] {
  const out: T[] = [];
  for (const it of items) for (let i = 0; i < copies && out.length < INV_LIMITS.labelsMax; i++) out.push(it);
  return out;
}

/** The labels of each printed page: 24 per A4 sheet, one per page on a roll. */
export function paginateLabels<T>(labels: readonly T[], layout: LabelLayout): T[][] {
  const per = layout === 'a4' ? LABELS_PER_SHEET : 1;
  const pages: T[][] = [];
  for (let i = 0; i < labels.length; i += per) pages.push(labels.slice(i, i + per));
  return pages;
}
