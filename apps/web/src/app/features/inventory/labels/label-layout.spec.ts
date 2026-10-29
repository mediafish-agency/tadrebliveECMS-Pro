import { describe, expect, it } from 'vitest';
import { INV_LIMITS, LABEL_LAYOUTS } from '@ecms/shared';
import { LABELS_PER_SHEET, LABEL_MM, expandCopies, isLabelLayout, labelsPageCss, paginateLabels, parseCopies, parseLabelIds } from './label-layout';

describe('label layouts', () => {
  it('the three layouts, their sizes and @page rules', () => {
    expect(LABEL_LAYOUTS).toEqual(['a4', 'thermal50x25', 'thermal40x30']);
    expect(LABEL_MM.thermal50x25).toEqual({ w: 50, h: 25 });
    expect(labelsPageCss('a4')).toBe('@page { size: A4 portrait; margin: 0; }');
    expect(labelsPageCss('thermal50x25')).toBe('@page { size: 50mm 25mm; margin: 0; }');
    expect(labelsPageCss('thermal40x30')).toBe('@page { size: 40mm 30mm; margin: 0; }');
    expect(isLabelLayout('a4')).toBe(true);
    expect(isLabelLayout('cr80')).toBe(false);
  });

  it('the A4 sheet holds 24 labels that fit the page', () => {
    expect(LABELS_PER_SHEET).toBe(24);
    expect(3 * LABEL_MM.a4.w).toBeLessThanOrEqual(210);
    expect(8 * LABEL_MM.a4.h).toBeLessThanOrEqual(297);
  });

  it('ids, copies, pages', () => {
    expect(parseLabelIds('3,1,3,x,0,-2, 7 ')).toEqual([3, 1, 7]);
    expect(parseLabelIds(null)).toEqual([]);
    expect(parseCopies('4')).toBe(4);
    expect(parseCopies('0')).toBe(1);
    expect(parseCopies('abc')).toBe(1);
    expect(parseCopies('100000')).toBe(INV_LIMITS.copiesMax);
    expect(expandCopies(['a', 'b'], 3)).toEqual(['a', 'a', 'a', 'b', 'b', 'b']);
    expect(expandCopies(['a'], INV_LIMITS.copiesMax).length).toBeLessThanOrEqual(INV_LIMITS.labelsMax);
    const many = expandCopies(['x'], 30);
    expect(paginateLabels(many, 'a4').map((p) => p.length)).toEqual([24, 6]);
    expect(paginateLabels(['a', 'b'], 'thermal50x25')).toEqual([['a'], ['b']]);
  });
});
