import { describe, expect, it } from 'vitest';
import { tabEdges, tabRevealDelta } from './tab-reveal';

/** A 390-px phone: the strip spans 16…374; tabs are ~110 px wide. */
const STRIP = { left: 16, right: 374 };

describe('the portal tab strip reveals the open tab (item 1)', () => {
  it('a tab already in view: no scroll', () => {
    expect(tabRevealDelta(STRIP, { left: 60, right: 170 })).toBe(0);
  });

  it('past the left edge (the end of an RTL strip): scroll left by the overflow and the pad', () => {
    // «التعلّم», the last tab, in an Arabic page lies left of the strip
    expect(tabRevealDelta(STRIP, { left: -300, right: -190 })).toBe(-340);
  });

  it('past the right edge (the end of an LTR strip): scroll right', () => {
    expect(tabRevealDelta(STRIP, { left: 600, right: 710 })).toBe(360);
  });

  it('partly hidden under the edge fade: revealed with the pad', () => {
    expect(tabRevealDelta(STRIP, { left: 300, right: 380 })).toBe(30);
    expect(tabRevealDelta(STRIP, { left: 20, right: 120 })).toBe(-20);
  });

  it('a tab wider than the strip keeps its start in view; nothing measured, nothing moves', () => {
    expect(tabRevealDelta(STRIP, { left: 100, right: 600 })).toBe(84);
    expect(tabRevealDelta({ left: 0, right: 0 }, { left: 10, right: 20 })).toBe(0);
    expect(tabRevealDelta(STRIP, { left: 50, right: 50 })).toBe(0);
  });
});

describe('the strip fades only an edge that hides tabs', () => {
  it('a strip that fits: no fade', () => {
    expect(tabEdges({ scrollLeft: 0, scrollWidth: 358, clientWidth: 358 })).toEqual({ start: false, end: false });
    expect(tabEdges({ scrollLeft: 0, scrollWidth: 359, clientWidth: 358 })).toEqual({ start: false, end: false });
  });

  it('at the start: only the end fades (RTL and LTR)', () => {
    expect(tabEdges({ scrollLeft: 0, scrollWidth: 820, clientWidth: 358 })).toEqual({ start: false, end: true });
  });

  it('in the middle: both edges fade', () => {
    expect(tabEdges({ scrollLeft: -200, scrollWidth: 820, clientWidth: 358 })).toEqual({ start: true, end: true });
    expect(tabEdges({ scrollLeft: 200, scrollWidth: 820, clientWidth: 358 })).toEqual({ start: true, end: true });
  });

  it('at the end («التعلّم» revealed): only the start fades, the open tab is clear', () => {
    expect(tabEdges({ scrollLeft: -462, scrollWidth: 820, clientWidth: 358 })).toEqual({ start: true, end: false });
    expect(tabEdges({ scrollLeft: 652.5, scrollWidth: 1011, clientWidth: 358 })).toEqual({ start: true, end: false });
  });
});
