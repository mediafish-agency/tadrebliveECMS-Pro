/**
 * OWNER: player-embeds (Phase 9b, item 1). The portal student page's tab strip scrolls on a phone (three or four tabs at
 * a time), so an open tab past its edge — «التعلّم» is the last one, opened from `?tab=learning` — is brought into the
 * strip's view. Only the strip scrolls (never the page: no scrollIntoView), by the physical distance between the two
 * rectangles, which reads the same in RTL and LTR (scrollBy's `left` is physical in every engine). An edge fades only while
 * it hides tabs (`tabEdges`), so a revealed tab at the strip's very end is never under a fade.
 */

export interface RectX {
  left: number;
  right: number;
}

/** How far the strip must scroll (px, physical; 0 = the tab is in view with `pad` to spare or cannot be). */
export function tabRevealDelta(strip: RectX, tab: RectX, pad = 24): number {
  const room = strip.right - strip.left;
  if (room <= 0 || tab.right - tab.left <= 0) return 0;
  // a tab wider than the strip: its start in view (the reading start: the caller passes the rectangles as they are)
  if (tab.left < strip.left + pad) return Math.round(tab.left - strip.left - pad);
  if (tab.right > strip.right - pad) return Math.round(Math.min(tab.right - strip.right + pad, tab.left - strip.left));
  return 0;
}

/** Bring `tab` into `strip`'s view (smoothly unless it is the page's first reveal or the reader asked for less motion). */
export function revealTab(strip: HTMLElement | null | undefined, tab: HTMLElement | null | undefined, first: boolean): void {
  if (!strip || !tab) return;
  const dx = tabRevealDelta(strip.getBoundingClientRect(), tab.getBoundingClientRect());
  if (!dx) return;
  const still = first || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  strip.scrollBy({ left: dx, behavior: still ? 'instant' : 'smooth' });
}

export interface ScrollX {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

/**
 * Which edges of the strip hide tabs — the fade goes there (`start` / `end` in reading order). scrollLeft is 0 at the
 * start and grows toward the end in LTR, falls below 0 in RTL (every current engine): its size is the distance from the
 * start either way. A strip that fits hides nothing.
 */
export function tabEdges(s: ScrollX): { start: boolean; end: boolean } {
  const room = s.scrollWidth - s.clientWidth;
  if (room <= 1) return { start: false, end: false };
  const at = Math.abs(s.scrollLeft);
  return { start: at > 1, end: at < room - 1 };
}
