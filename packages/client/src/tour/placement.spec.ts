import { describe, expect, it } from 'vitest';
import { dimRects, dockCard, needsScroll, physicalSide, placeCard, revealPlan } from './placement';

const VP = { width: 1440, height: 900 };
const CARD = { width: 360, height: 200 };

describe('tour card placement', () => {
  it('logical sides mirror with the direction: start = right in RTL, left in LTR', () => {
    expect(physicalSide('start', 'rtl')).toBe('right');
    expect(physicalSide('end', 'rtl')).toBe('left');
    expect(physicalSide('start', 'ltr')).toBe('left');
    expect(physicalSide('end', 'ltr')).toBe('right');
    expect(physicalSide('top', 'rtl')).toBe('top');
  });

  it('auto: below the target when there is room, centered on it, inside the viewport', () => {
    const p = placeCard({ top: 100, left: 600, width: 200, height: 40 }, CARD, VP, { dir: 'rtl' });
    expect(p).toEqual({ top: 152, left: 520, side: 'bottom' });
  });

  it('auto: above when the bottom is full; then the end side (left in RTL, right in LTR)', () => {
    expect(placeCard({ top: 700, left: 600, width: 200, height: 150 }, CARD, VP, { dir: 'rtl' }).side).toBe('top');
    // a tall target in the middle: no room above or below
    const tall = { top: 50, left: 500, width: 300, height: 800 };
    expect(placeCard(tall, CARD, VP, { dir: 'rtl' }).side).toBe('left');
    expect(placeCard(tall, CARD, VP, { dir: 'ltr' }).side).toBe('right');
  });

  it('a wanted side is kept when it fits, mirrored for start / end, and flips when it does not', () => {
    // the side menu's group in RTL sits at the right edge: `end` = left, where the room is
    const rtlMenu = { top: 200, left: 1200, width: 240, height: 44 };
    expect(placeCard(rtlMenu, CARD, VP, { dir: 'rtl', placement: 'end' })).toMatchObject({ side: 'left', left: 1200 - 12 - 360 });
    // the same in LTR sits at the left edge: `end` = right
    const ltrMenu = { top: 200, left: 0, width: 240, height: 44 };
    expect(placeCard(ltrMenu, CARD, VP, { dir: 'ltr', placement: 'end' })).toMatchObject({ side: 'right', left: 240 + 12 });
    // `start` in RTL on the right edge has no room: it flips (below)
    expect(placeCard(rtlMenu, CARD, VP, { dir: 'rtl', placement: 'start' }).side).toBe('bottom');
  });

  it('clamped into the viewport near the edges', () => {
    const p = placeCard({ top: 100, left: 1400, width: 30, height: 30 }, CARD, VP, { dir: 'ltr' });
    expect(p.left).toBe(1440 - 360 - 8);
    const q = placeCard({ top: 100, left: 5, width: 30, height: 30 }, CARD, VP, { dir: 'rtl' });
    expect(q.left).toBe(8);
  });

  it('no target or `center`: the middle of the viewport; no room anywhere: the roomier vertical side', () => {
    expect(placeCard(null, CARD, VP, { dir: 'rtl' })).toEqual({ top: 350, left: 540, side: 'center' });
    expect(placeCard({ top: 0, left: 0, width: 10, height: 10 }, CARD, VP, { dir: 'rtl', placement: 'center' }).side).toBe('center');
    const phone = { width: 390, height: 700 };
    const big = { top: 20, left: 10, width: 370, height: 660 };
    const p = placeCard(big, { width: 374, height: 220 }, phone, { dir: 'rtl' });
    expect(p.side === 'top' || p.side === 'bottom').toBe(true);
    expect(p.top + 220).toBeLessThanOrEqual(700);
  });

  it('the dim rectangles leave the target (plus padding) open and cover the rest', () => {
    const rects = dimRects({ top: 100, left: 200, width: 100, height: 50 }, VP, 6);
    expect(rects).toEqual([
      { top: 0, left: 0, width: 1440, height: 94 },
      { top: 156, left: 0, width: 1440, height: 744 },
      { top: 94, left: 0, width: 194, height: 62 },
      { top: 94, left: 306, width: 1134, height: 62 },
    ]);
    expect(dimRects(null, VP)).toEqual([{ top: 0, left: 0, width: 1440, height: 900 }]);
  });

  it('reveal: the middle of each vertical scroll container, then of the window; never sideways', () => {
    const PHONE = { width: 390, height: 844 };
    // the reception screen at 390: Taiga's root scrolls both ways (469 px wide inside), the amount field below the fold
    // and 39 px past its start edge — only the vertical move is planned (there is no sideways move at all)
    const root = { top: 0, clientHeight: 844, scrollTop: 0, scrollHeight: 2000 };
    const plan = revealPlan({ top: 1000, left: -39, width: 300, height: 48 }, [root], PHONE);
    expect(plan).toEqual({ moves: [{ i: 0, top: 1000 + 24 - 422 }], windowBy: 0 });
    // already in the middle, or nothing to scroll there: no move (the window does it)
    expect(revealPlan({ top: 398, left: 0, width: 300, height: 48 }, [root], PHONE).moves).toEqual([]);
    expect(revealPlan({ top: 1000, left: 0, width: 300, height: 48 }, [{ ...root, scrollHeight: 844 }], PHONE)).toEqual({ moves: [], windowBy: 1000 + 24 - 422 });
    // clamped to what the container can scroll; the window takes the rest
    expect(revealPlan({ top: 1300, left: 0, width: 300, height: 48 }, [{ ...root, scrollHeight: 1400 }], PHONE))
      .toEqual({ moves: [{ i: 0, top: 1400 - 844 }], windowBy: 1300 - 556 + 24 - 422 });
    // a target taller than the container keeps its top in view
    expect(revealPlan({ top: 600, left: 0, width: 300, height: 2000 }, [{ ...root, scrollHeight: 4000 }], PHONE).moves).toEqual([{ i: 0, top: 600 }]);
    // an inner list scrolled 100 down moves the target 100 up for the page around it
    const inner = { top: 600, clientHeight: 200, scrollTop: 0, scrollHeight: 600 };
    expect(revealPlan({ top: 780, left: 0, width: 390, height: 40 }, [inner, root], PHONE).moves)
      .toEqual([{ i: 0, top: 780 + 20 - 700 }, { i: 1, top: 780 - 100 + 20 - 422 }]);
  });

  it('scrolls a target out of view to the middle first', () => {
    expect(needsScroll({ top: -40, left: 0, width: 10, height: 10 }, VP)).toBe(true);
    expect(needsScroll({ top: 880, left: 0, width: 10, height: 40 }, VP)).toBe(true);
    expect(needsScroll({ top: 300, left: 0, width: 10, height: 40 }, VP)).toBe(false);
  });

  it('a task card docks in a bottom corner (inline-end first), at the top when the target is under both', () => {
    expect(dockCard({ top: 100, left: 600, width: 200, height: 40 }, CARD, VP, 'rtl')).toEqual({ top: 900 - 200 - 16, left: 16, side: 'bottom' });
    expect(dockCard({ top: 100, left: 600, width: 200, height: 40 }, CARD, VP, 'ltr')).toEqual({ top: 684, left: 1440 - 360 - 16, side: 'bottom' });
    // the target under the bottom inline-end corner: the other bottom corner
    expect(dockCard({ top: 800, left: 20, width: 200, height: 40 }, CARD, VP, 'rtl')).toEqual({ top: 684, left: 1440 - 360 - 16, side: 'bottom' });
    // a wide target across the whole bottom: the top
    expect(dockCard({ top: 700, left: 0, width: 1440, height: 120 }, CARD, VP, 'rtl')).toEqual({ top: 16, left: 1440 - 360 - 16, side: 'top' });
  });
});
