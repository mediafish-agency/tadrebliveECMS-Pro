/**
 * «الجولة الإرشادية»: the browser side of a run — finds anchors by `data-testid` (the first VISIBLE one), waits for them
 * with a MutationObserver, watches a task step's click / visible test id, and draws through TourOverlay. The surface's
 * wrapper (staff TourService, the portal's) supplies the `before` actions, the address and navigation.
 */
import type { TourBeforeAction } from '@ecms/shared';
import { TourOverlay, type OverlayOptions } from './overlay';
import type { StepView, TourHost } from './runner';

/** An element that is rendered and not hidden (display, visibility, a closed <details>, `hidden`). */
export function isShown(e: Element): boolean {
  const he = e as HTMLElement;
  if (typeof he.checkVisibility === 'function') {
    if (!he.checkVisibility({ visibilityProperty: true, opacityProperty: false } as CheckVisibilityOptions)) return false;
  } else if (!(he.offsetWidth || he.offsetHeight || he.getClientRects().length)) return false;
  // inert (the closed phone drawer) or aria-hidden subtrees are not targets
  return !e.closest('[inert]');
}

const selector = (id: string) => `[data-testid="${id.replace(/["\\]/g, '\\$&')}"]`;

/** The first shown element among the ids, in the ids' order (each id: its first shown element). */
export function findShown(root: ParentNode, ids: readonly string[]): Element | null {
  for (const id of ids) {
    for (const e of root.querySelectorAll(selector(id))) if (isShown(e)) return e;
  }
  return null;
}

/** Waits up to `timeoutMs` for one of the ids to be shown (checks on DOM changes and on every frame for CSS changes). */
export function waitForShown(doc: Document, ids: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<Element | null> {
  const now = findShown(doc, ids);
  if (now || timeoutMs <= 0 || signal?.aborted) return Promise.resolve(now);
  return new Promise((resolve) => {
    let raf = 0;
    const done = (e: Element | null) => {
      mo.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      signal?.removeEventListener('abort', onAbort);
      resolve(e);
    };
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const e = findShown(doc, ids);
        if (e) done(e);
      });
    };
    const onAbort = () => done(null);
    const mo = new MutationObserver(check);
    mo.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'data-testid'] });
    const timer = setTimeout(() => done(findShown(doc, ids)), timeoutMs);
    signal?.addEventListener('abort', onAbort);
  });
}

export interface DomHostOptions extends Omit<OverlayOptions, 'doc'> {
  doc?: Document;
  /** the surface's `before` actions (open-drawer, open-group:<key>, close-overlays; click:<tid> is done here) */
  before?: (action: TourBeforeAction, signal: AbortSignal) => Promise<void> | void;
  url: () => string;
  navigate?: (url: string) => Promise<void> | void;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DomTourHost implements TourHost<Element> {
  readonly overlay: TourOverlay;
  private readonly doc: Document;

  constructor(private readonly o: DomHostOptions) {
    this.doc = o.doc ?? document;
    this.overlay = new TourOverlay({ ...o, doc: this.doc });
  }

  waitFor(ids: readonly string[], timeoutMs: number, signal: AbortSignal): Promise<Element | null> {
    return waitForShown(this.doc, ids, timeoutMs, signal);
  }

  async before(action: TourBeforeAction, signal: AbortSignal): Promise<void> {
    if (action.startsWith('click:')) {
      const e = await waitForShown(this.doc, [action.slice(6)], 1500, signal);
      if (e && !signal.aborted) {
        (e as HTMLElement).click();
        await pause(120); // the tab's content renders
      }
      return;
    }
    if (action === 'close-overlays') {
      this.doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await pause(60);
    }
    await this.o.before?.(action, signal);
  }

  render(view: StepView<Element>): void {
    this.overlay.show({
      title: view.step.title, text: view.step.text, index: view.index, total: view.total, first: view.first, last: view.last,
      task: view.task, placement: view.step.placement, cta: view.step.cta, testid: view.step.testid,
    }, view.target);
  }

  renderPaused(): void {
    this.overlay.showPaused();
  }

  clear(): void {
    this.overlay.unmount();
  }

  onClick(target: Element, cb: () => void): () => void {
    let fired = false;
    const h = (e: Event) => {
      if (fired || !(e.target instanceof Node) || !target.contains(e.target)) return;
      fired = true;
      // after the page's own handler (a router link navigates first)
      setTimeout(cb, 0);
    };
    this.doc.addEventListener('click', h, true);
    return () => this.doc.removeEventListener('click', h, true);
  }

  onVisible(id: string, cb: () => void): () => void {
    const ac = new AbortController();
    void waitForShown(this.doc, [id], 24 * 3600_000, ac.signal).then((e) => {
      if (e && !ac.signal.aborted) cb();
    });
    return () => ac.abort();
  }

  url(): string {
    return this.o.url();
  }

  navigate(url: string): Promise<void> | void {
    return this.o.navigate?.(url);
  }
}
