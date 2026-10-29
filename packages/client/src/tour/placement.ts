/**
 * «الجولة الإرشادية»: where the tour card goes (pure; packages/client/src/tour/placement.spec.ts). Logical sides are
 * mirrored by the document's direction: `start` is the right side in RTL, the left in LTR.
 */
import type { TourPlacement } from '@ecms/shared';

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type PhysicalSide = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface CardPosition {
  top: number;
  left: number;
  /** the side of the target the card ended on (`center` = no target, or no room anywhere) */
  side: PhysicalSide;
}

export interface PlacementOptions {
  placement?: TourPlacement;
  dir: 'rtl' | 'ltr';
  /** space between the target and the card */
  gap?: number;
  /** the least space kept between the card and the viewport's edges */
  margin?: number;
}

/** A logical placement → the physical side for this direction. */
export function physicalSide(p: Exclude<TourPlacement, 'auto' | 'center'>, dir: 'rtl' | 'ltr'): PhysicalSide {
  if (p === 'start') return dir === 'rtl' ? 'right' : 'left';
  if (p === 'end') return dir === 'rtl' ? 'left' : 'right';
  return p;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/**
 * The card's top-left corner. The wanted side first (`auto` = below, above, then the end and start sides), else the
 * next side with room, else centered on the viewport. The card always stays inside the viewport (by `margin`).
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, viewport: { width: number; height: number }, opts: PlacementOptions): CardPosition {
  const gap = opts.gap ?? 12;
  const margin = opts.margin ?? 8;
  const centered = (): CardPosition => ({
    top: clamp((viewport.height - card.height) / 2, margin, Math.max(margin, viewport.height - card.height - margin)),
    left: clamp((viewport.width - card.width) / 2, margin, Math.max(margin, viewport.width - card.width - margin)),
    side: 'center',
  });
  if (!target || opts.placement === 'center') return centered();

  const room: Record<Exclude<PhysicalSide, 'center'>, number> = {
    top: target.top - gap - margin,
    bottom: viewport.height - (target.top + target.height) - gap - margin,
    left: target.left - gap - margin,
    right: viewport.width - (target.left + target.width) - gap - margin,
  };
  const fits = (s: Exclude<PhysicalSide, 'center'>) => (s === 'top' || s === 'bottom' ? room[s] >= card.height : room[s] >= card.width);
  const wanted = opts.placement && opts.placement !== 'auto' ? physicalSide(opts.placement, opts.dir) : null;
  const order: Exclude<PhysicalSide, 'center'>[] = [
    ...(wanted && wanted !== 'center' ? [wanted] : []),
    'bottom', 'top', physicalSide('end', opts.dir) as 'left' | 'right', physicalSide('start', opts.dir) as 'left' | 'right',
  ];
  const side = order.find(fits);
  if (!side) {
    // no side has room (a target taller than the screen, a tiny phone): keep the card on the roomier vertical side,
    // over the target if need be, rather than in the middle of nowhere
    const s: 'top' | 'bottom' = room.bottom >= room.top ? 'bottom' : 'top';
    const top = s === 'bottom' ? viewport.height - card.height - margin : margin;
    const left = clamp(target.left + target.width / 2 - card.width / 2, margin, Math.max(margin, viewport.width - card.width - margin));
    return { top, left, side: s };
  }
  const maxLeft = Math.max(margin, viewport.width - card.width - margin);
  const maxTop = Math.max(margin, viewport.height - card.height - margin);
  if (side === 'top' || side === 'bottom') {
    // aligned with the target's start edge when the card is wider than the target is half of, else centered on it
    const centerLeft = target.left + target.width / 2 - card.width / 2;
    return {
      top: side === 'bottom' ? target.top + target.height + gap : target.top - gap - card.height,
      left: clamp(centerLeft, margin, maxLeft),
      side,
    };
  }
  return {
    top: clamp(target.top + target.height / 2 - card.height / 2, margin, maxTop),
    left: side === 'right' ? target.left + target.width + gap : target.left - gap - card.width,
    side,
  };
}

/** The target is (mostly) out of view: scroll it to the middle first. */
export function needsScroll(target: Box, viewport: { width: number; height: number }): boolean {
  return target.top < 0 || target.top + Math.min(target.height, viewport.height * 0.6) > viewport.height;
}

/** A scroll container on the way from a target up to the page: its padding box's top on screen, its scroll state. */
export interface ScrollBox {
  top: number;
  clientHeight: number;
  scrollTop: number;
  scrollHeight: number;
}

/**
 * Brings a target to the middle of each vertical scroll container on its way (`moves`: the new scrollTop of the
 * container at index `i`, inner first; each move counts the inner ones), then of the window (`windowBy`). Never
 * sideways: Element.scrollIntoView's `inline` also moved the page — the reception screen at 390 px is wider than the
 * screen (Taiga's root scrolls 79 px sideways), and its tour left the whole page shifted (tour-int, 2026-10-29). The
 * tour only ever scrolls because a target is above or below the screen (needsScroll), so a page's own sideways strips
 * keep their own reveal (the portal's tab strip, revealTab). A target taller than its container keeps its top in view.
 */
export function revealPlan(target: Box, chain: readonly ScrollBox[], viewport: { width: number; height: number }): { moves: { i: number; top: number }[]; windowBy: number } {
  let dy = 0;
  const moves: { i: number; top: number }[] = [];
  chain.forEach((c, i) => {
    if (c.scrollHeight <= c.clientHeight + 1) return;
    const delta = target.top - dy + Math.min(target.height, c.clientHeight) / 2 - (c.top + c.clientHeight / 2);
    const next = clamp(c.scrollTop + delta, 0, c.scrollHeight - c.clientHeight);
    if (Math.abs(next - c.scrollTop) < 1) return;
    moves.push({ i, top: next });
    dy += next - c.scrollTop;
  });
  return { moves, windowBy: target.top - dy + Math.min(target.height, viewport.height) / 2 - viewport.height / 2 };
}

/** The four dim rectangles around a hole (the target plus `pad`), clipped to the viewport. */
export function dimRects(hole: Box | null, viewport: { width: number; height: number }, pad = 6): Box[] {
  if (!hole) return [{ top: 0, left: 0, width: viewport.width, height: viewport.height }];
  const top = clamp(hole.top - pad, 0, viewport.height);
  const bottom = clamp(hole.top + hole.height + pad, 0, viewport.height);
  const left = clamp(hole.left - pad, 0, viewport.width);
  const right = clamp(hole.left + hole.width + pad, 0, viewport.width);
  return [
    { top: 0, left: 0, width: viewport.width, height: top },
    { top: bottom, left: 0, width: viewport.width, height: viewport.height - bottom },
    { top, left: 0, width: left, height: bottom - top },
    { top, left: right, width: viewport.width - right, height: bottom - top },
  ];
}

/**
 * A task step's card («أرني كيف»): docked in a bottom corner, away from the form the owner fills, its dropdowns and the
 * page header's buttons — the inline-end corner first (left in RTL), then the inline-start one; at the top (inline-start
 * first) only when the target sits under both bottom corners.
 */
export function dockCard(target: Box | null, card: { width: number; height: number }, viewport: { width: number; height: number }, dir: 'rtl' | 'ltr', margin = 16): CardPosition {
  const leftEdge = margin;
  const rightEdge = Math.max(margin, viewport.width - card.width - margin);
  const [end, start] = dir === 'rtl' ? [leftEdge, rightEdge] : [rightEdge, leftEdge];
  const bottom = Math.max(margin, viewport.height - card.height - margin);
  const free = (left: number, top: number) =>
    !target || target.left >= left + card.width || target.left + target.width <= left || target.top >= top + card.height || target.top + target.height <= top;
  // at the top, the inline-start corner first: a page header keeps its buttons at its inline end
  for (const [left, top, side] of [[end, bottom, 'bottom'], [start, bottom, 'bottom'], [start, margin, 'top'], [end, margin, 'top']] as const) {
    if (free(left, top)) return { top, left, side };
  }
  return { top: bottom, left: end, side: 'bottom' };
}
