/**
 * The printed student cards «بطاقة الطالب» (pure, no Angular; unit-tested in card-layout.spec.ts): the CR80 size, the two
 * print layouts, the @page rule of each, how the cards fill the A4 sheets, where the crop marks go, and the starting
 * size of the student's name.
 */

/** ISO/IEC 7810 ID-1 («CR80»): bank-card size, in mm. */
export const CARD_MM = { w: 85.6, h: 54 } as const;

/**
 * `a4`: «ورقة A4 (10 بطاقات)» — 2 × 5 cards edge to edge, centred, crop marks in the margins (an office printer, then a
 * paper cutter); `cr80`: «بطاقة في كل صفحة» — one card per page of the card's size (a PVC card printer).
 */
export type CardsLayout = 'a4' | 'cr80';
export const CARDS_LAYOUTS: readonly CardsLayout[] = ['a4', 'cr80'];
export const isCardsLayout = (v: unknown): v is CardsLayout => v === 'a4' || v === 'cr80';

/** The A4 sheet: 2 columns × 5 rows of CR80 cards with no gap (one cut serves two cards), centred on the page. */
export const A4_SHEET = {
  w: 210,
  h: 297,
  cols: 2,
  rows: 5,
  /** left / right margin: (210 − 2 × 85.6) / 2 */
  marginX: (210 - 2 * CARD_MM.w) / 2,
  /** top / bottom margin: (297 − 5 × 54) / 2 */
  marginY: (297 - 5 * CARD_MM.h) / 2,
} as const;
export const CARDS_PER_SHEET = A4_SHEET.cols * A4_SHEET.rows;

/** Crop marks: this far from the card edge, this long (mm), inside the sheet margin. */
export const CROP = { gap: 2, len: 5, stroke: 0.2 } as const;

/** The @page rule of a layout (global CSS; no margin: the sheet places the cards itself). */
export function cardsPageCss(layout: CardsLayout): string {
  return layout === 'a4'
    ? '@page { size: A4 portrait; margin: 0; }'
    : `@page { size: ${CARD_MM.w}mm ${CARD_MM.h}mm; margin: 0; }`;
}

/** The cards of each printed page: 10 per A4 sheet, one per page for a card printer. */
export function paginate<T>(items: readonly T[], layout: CardsLayout): T[][] {
  const per = layout === 'a4' ? CARDS_PER_SHEET : 1;
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += per) pages.push(items.slice(i, i + per));
  return pages;
}

/** One crop mark on an A4 sheet, in mm from the sheet's top-left corner (a hairline box). */
export interface CropMark {
  x: number;
  y: number;
  w: number;
  h: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The crop marks of an A4 sheet holding `count` cards (filled row by row): for every vertical cut a short line above
 * the first row and below the last, for every horizontal cut one left of the grid and one right of it — all in the
 * margins, never over a card. Only the rows and columns in use get marks; `rtl`: the cards fill each row from the right
 * (an Arabic sheet), so a lone card's marks are mirrored to the right column.
 */
export function cropMarks(count: number, rtl = false): CropMark[] {
  const n = Math.max(0, Math.min(count, CARDS_PER_SHEET));
  if (!n) return [];
  const cols = Math.min(n, A4_SHEET.cols);
  const rows = Math.ceil(n / A4_SHEET.cols);
  const left = A4_SHEET.marginX;
  const top = A4_SHEET.marginY;
  const right = left + cols * CARD_MM.w;
  const bottom = top + rows * CARD_MM.h;
  const half = CROP.stroke / 2;
  const marks: CropMark[] = [];
  for (let c = 0; c <= cols; c++) {
    const x = left + c * CARD_MM.w - half;
    marks.push({ x: r2(x), y: r2(top - CROP.gap - CROP.len), w: CROP.stroke, h: CROP.len });
    marks.push({ x: r2(x), y: r2(bottom + CROP.gap), w: CROP.stroke, h: CROP.len });
  }
  for (let r = 0; r <= rows; r++) {
    const y = top + r * CARD_MM.h - half;
    marks.push({ x: r2(left - CROP.gap - CROP.len), y: r2(y), w: CROP.len, h: CROP.stroke });
    marks.push({ x: r2(right + CROP.gap), y: r2(y), w: CROP.len, h: CROP.stroke });
  }
  return rtl ? marks.map((m) => ({ ...m, x: r2(A4_SHEET.w - m.x - m.w) })) : marks;
}

/** The name box: the card's text column is about this wide (mm) and shows at most 2 lines. */
export const NAME_BOX_MM = 50;
export const NAME_LINES = 2;
/** Starting and smallest name size (pt); the card shrinks the text further at runtime if two lines still overflow. */
export const NAME_PT = { max: 13, min: 8 } as const;

/**
 * The name's starting font size (pt), from its length: an average Arabic letter is about half an em wide, so two lines
 * of NAME_BOX_MM hold about 2 × 50 / (0.5 × size × 0.3528) characters, less 15 % lost at line breaks. A long
 * four-part name gets a smaller size; the runtime fit (StudentCard) handles what this estimate misses.
 */
export function nameFontPt(name: string): number {
  const chars = Math.max(1, name.trim().length);
  const ptMm = 0.3528;
  const fit = (0.85 * NAME_LINES * NAME_BOX_MM) / (chars * 0.5 * ptMm);
  const pt = Math.floor(Math.min(NAME_PT.max, Math.max(NAME_PT.min, fit)) * 2) / 2;
  return pt;
}

/** `?ids=1,2,3`: positive integer ids, duplicates dropped, order kept, at most `max`. */
export function parseIds(raw: string | null | undefined, max: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of (raw ?? '').split(',')) {
    const t = part.trim();
    if (!/^\d{1,10}$/.test(t)) continue;
    const id = Number(t);
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** The cards page link of one student or a whole group (opened in a new tab by the headers). */
export function cardsUrl(sel: { ids: readonly number[] } | { groupId: number }): string {
  return 'groupId' in sel ? `/print/cards?groupId=${sel.groupId}` : `/print/cards?ids=${sel.ids.join(',')}`;
}
