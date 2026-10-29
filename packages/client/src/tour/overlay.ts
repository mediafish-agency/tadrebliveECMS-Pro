/**
 * «الجولة الإرشادية»: the DOM overlay (framework-free, no Taiga: the staff app and the portal both use it).
 *  - four dim rectangles around the target and a ring on it; an explain step also blocks clicks on the target, a task
 *    step («أرني كيف») lets every click through (the page's own dropdowns must work) and docks its card in a bottom
 *    corner, away from the form the owner fills;
 *  - the card: «الخطوة 2 من 6», the title, the text, «اقرأ الدليل الكامل», «عدم إظهار الجولات تلقائيًا», «تخطي الجولة»,
 *    «السابق», «التالي» / «إنهاء»;
 *  - mounted in `document.fullscreenElement ?? document.body` (Taiga's full-screen root on the POS) and moved on
 *    `fullscreenchange`; repositioned on the next frame after a scroll (capture), a resize or a ResizeObserver change;
 *  - a11y: role="dialog" labelled by its title (aria-modal on explain steps, with Tab kept inside), focus moves in and
 *    returns afterwards, Esc skips, ← / → move (mirrored in RTL), an aria-live line announces each step, 44 px targets
 *    on phones, prefers-reduced-motion, light and dark through the app's CSS tokens.
 * Inline styles only (one <style> element: CSP style-src allows 'unsafe-inline'); no inline script.
 */
import type { TourPlacement } from '@ecms/shared';
import { dimRects, dockCard, needsScroll, placeCard, revealPlan, type Box, type ScrollBox } from './placement';

export interface TourLabels {
  next: string;
  prev: string;
  finish: string;
  skip: string;
  close: string;
  /** «الخطوة 2 من 6» */
  progress: (n: number, total: number) => string;
  readGuide: string;
  /** «عدم إظهار الجولات تلقائيًا»; empty = no such button */
  never: string;
  /** the line under a task step («نفّذ الخطوة للمتابعة») */
  taskHint: string;
  resume: string;
  resumeClose: string;
}

export interface OverlayStep {
  title: string;
  text: string;
  index: number;
  total: number;
  first: boolean;
  last: boolean;
  task: boolean;
  placement?: TourPlacement;
  /** a card with its own buttons: `primary` → finish, `secondary` → skip (no «السابق» / «عدم الإظهار») */
  cta?: { primary: string; secondary?: string };
  /** the card's data-testid (default tour-card) */
  testid?: string;
}

export interface OverlayHandlers {
  next(): void;
  prev(): void;
  skip(): void;
  finish(): void;
  never(): void;
  resume(): void;
  /** the paused chip's × */
  closePaused(): void;
}

export interface OverlayOptions {
  doc: Document;
  labels: TourLabels;
  dir: 'rtl' | 'ltr';
  lang: string;
  /** «اقرأ الدليل الكامل» (absolute URL); null = none */
  helpUrl: string | null;
  handlers: OverlayHandlers;
  /** below this width the card spans the screen (a phone) */
  phoneMax?: number;
}

/** data-testid values of the overlay (the same as TID.tour in @ecms/shared; kept literal: no registry import here). */
const T = {
  card: 'tour-card', title: 'tour-title', text: 'tour-text', progress: 'tour-progress', next: 'tour-next', prev: 'tour-prev',
  finish: 'tour-finish', skip: 'tour-skip', close: 'tour-close', readGuide: 'tour-read-guide', never: 'tour-never', ring: 'tour-ring',
  dim: 'tour-dim', resume: 'tour-resume', resumeClose: 'tour-resume-close',
} as const;

const STYLE_ID = 'ecms-tour-style';
const CSS = `
.ecms-tour{position:fixed;inset:0;z-index:10050;pointer-events:none;font:var(--ecms-font-body,14px/1.5 system-ui,sans-serif);color:var(--ecms-text,#1c1c1c)}
.ecms-tour *{box-sizing:border-box}
.ecms-tour-dim{position:fixed;background:rgb(20 20 20 / 50%);pointer-events:auto;transition:all 200ms ease}
.ecms-tour.task .ecms-tour-dim{pointer-events:none;background:rgb(20 20 20 / 28%)}
.ecms-tour-block{position:fixed;pointer-events:auto;background:transparent}
.ecms-tour.task .ecms-tour-block{display:none}
.ecms-tour-ring{position:fixed;border-radius:10px;box-shadow:0 0 0 3px var(--ecms-signal,#d4202c),0 0 0 6px rgb(255 255 255 / 55%);pointer-events:none;transition:all 200ms ease}
.ecms-tour-ring[hidden],.ecms-tour-block[hidden]{display:none}
.ecms-tour-card{position:fixed;pointer-events:auto;inline-size:min(360px,calc(100vw - 32px));max-block-size:calc(100dvh - 32px);overflow:auto;
 background:var(--ecms-surface,#fff);color:var(--ecms-text,#1c1c1c);border:1px solid var(--ecms-border,#e4e4e4);border-radius:var(--ecms-radius-l,16px);
 box-shadow:var(--ecms-elevation-3,0 12px 32px rgb(0 0 0 / 22%));padding:16px;display:flex;flex-direction:column;gap:8px;outline:none;transition:top 200ms ease,left 200ms ease}
.ecms-tour-card:focus-visible{outline:2px solid var(--ecms-focus,#1a73e8);outline-offset:2px}
.ecms-tour-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ecms-tour-progress{font:var(--ecms-font-caption,12px/1.4 system-ui);color:var(--ecms-text-2,#5f5f5f)}
.ecms-tour-title{margin:0;font:var(--ecms-font-subheading,600 16px/1.4 system-ui);font-weight:600;color:var(--ecms-text,#1c1c1c)}
.ecms-tour-text{margin:0;color:var(--ecms-text-2,#444)}
.ecms-tour-hint{margin:0;font:var(--ecms-font-caption,12px/1.4 system-ui);color:var(--ecms-signal-ink,var(--ecms-signal,#b3141f));font-weight:600}
.ecms-tour-guide{color:var(--ecms-link,#1a5fb4);font:var(--ecms-font-caption,12px/1.4 system-ui);text-decoration:underline;align-self:flex-start}
.ecms-tour-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-block-start:4px}
.ecms-tour-foot .grow{flex:1 1 auto}
.ecms-tour button{font:inherit;cursor:pointer;border-radius:var(--ecms-radius-m,10px);min-block-size:36px;padding-block:0;padding-inline:14px;border:1px solid transparent}
.ecms-tour button:focus-visible,.ecms-tour a:focus-visible{outline:2px solid var(--ecms-focus,#1a73e8);outline-offset:2px}
.ecms-tour .primary{background:var(--ecms-ink,#1c1c1c);color:var(--ecms-on-ink,#fff);font-weight:600}
.ecms-tour .secondary{background:var(--ecms-surface-2,#f2f2f2);color:var(--ecms-text,#1c1c1c);border-color:var(--ecms-border,#e4e4e4)}
.ecms-tour .flat{background:transparent;color:var(--ecms-text-2,#5f5f5f);padding-inline:8px}
.ecms-tour .icon{min-inline-size:36px;padding:0;font-size:18px;line-height:1}
.ecms-tour .never{font:var(--ecms-font-caption,12px/1.4 system-ui);padding-inline:0;min-block-size:32px;text-decoration:underline;flex:1 0 100%;text-align:start}
.ecms-tour-live{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ecms-tour-chip{position:fixed;inset-block-end:16px;inset-inline-start:50%;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:4px;
 background:var(--ecms-ink,#1c1c1c);color:var(--ecms-on-ink,#fff);border-radius:var(--ecms-radius-pill,999px);padding:4px;box-shadow:var(--ecms-elevation-3,0 12px 32px rgb(0 0 0 / 22%))}
[dir=rtl] .ecms-tour-chip{transform:translateX(50%)}
.ecms-tour-chip button{background:transparent;color:inherit;font-weight:600;border-radius:var(--ecms-radius-pill,999px)}
@media (max-width:599.98px){.ecms-tour button{min-block-size:44px}.ecms-tour .icon{min-inline-size:44px}.ecms-tour-card{inline-size:calc(100vw - 16px)}}
@media (prefers-reduced-motion:reduce){.ecms-tour-dim,.ecms-tour-ring,.ecms-tour-card{transition:none}}
@media print{.ecms-tour{display:none!important}}
`;

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls?: string, tid?: string): HTMLElementTagNameMap[K] => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (tid) e.setAttribute('data-testid', tid);
  return e;
};

const boxOf = (e: Element): Box => {
  const r = e.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

const FOCUSABLE = 'button:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';

let seq = 0;

export class TourOverlay {
  private readonly doc: Document;
  private readonly root: HTMLDivElement;
  private readonly dims: HTMLDivElement[];
  private readonly block: HTMLDivElement;
  private readonly ring: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly live: HTMLDivElement;
  private chip: HTMLDivElement | null = null;
  private target: Element | null = null;
  private step: OverlayStep | null = null;
  private raf = 0;
  private ro: ResizeObserver | null = null;
  private returnFocus: HTMLElement | null = null;
  private readonly id = `ecms-tour-${++seq}`;
  private readonly off: (() => void)[] = [];

  constructor(private readonly o: OverlayOptions) {
    this.doc = o.doc;
    if (!this.doc.getElementById(STYLE_ID)) {
      const style = el(this.doc, 'style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      this.doc.head.appendChild(style);
    }
    this.root = el(this.doc, 'div', 'ecms-tour');
    this.root.setAttribute('dir', o.dir);
    this.root.setAttribute('lang', o.lang);
    this.dims = [0, 1, 2, 3].map((i) => {
      const d = el(this.doc, 'div', 'ecms-tour-dim', i === 0 ? T.dim : undefined);
      d.setAttribute('aria-hidden', 'true');
      return d;
    });
    this.block = el(this.doc, 'div', 'ecms-tour-block');
    this.block.setAttribute('aria-hidden', 'true');
    this.ring = el(this.doc, 'div', 'ecms-tour-ring', T.ring);
    this.ring.setAttribute('aria-hidden', 'true');
    this.card = el(this.doc, 'div', 'ecms-tour-card', T.card);
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-labelledby', `${this.id}-title`);
    this.card.setAttribute('aria-describedby', `${this.id}-text`);
    this.card.tabIndex = -1;
    this.live = el(this.doc, 'div', 'ecms-tour-live');
    this.live.setAttribute('aria-live', 'polite');
    this.live.setAttribute('role', 'status');
    this.root.append(...this.dims, this.block, this.ring, this.card, this.live);
  }

  /** puts the overlay on the page and starts following the target */
  mount(): void {
    if (this.root.isConnected) return;
    const active = this.doc.activeElement;
    this.returnFocus = active instanceof HTMLElement && active !== this.doc.body ? active : null;
    this.container().appendChild(this.root);
    const win = this.doc.defaultView!;
    const onFrame = () => this.schedule();
    const onKey = (e: KeyboardEvent) => this.onKey(e);
    const onFs = () => this.container().appendChild(this.root);
    win.addEventListener('resize', onFrame);
    this.doc.addEventListener('scroll', onFrame, true);
    this.doc.addEventListener('keydown', onKey, true);
    this.doc.addEventListener('fullscreenchange', onFs);
    this.off.push(
      () => win.removeEventListener('resize', onFrame),
      () => this.doc.removeEventListener('scroll', onFrame, true),
      () => this.doc.removeEventListener('keydown', onKey, true),
      () => this.doc.removeEventListener('fullscreenchange', onFs),
    );
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(onFrame);
      this.ro.observe(this.card);
    }
  }

  /** removes everything and gives the focus back */
  unmount(): void {
    for (const f of this.off.splice(0)) f();
    this.ro?.disconnect();
    this.ro = null;
    cancelAnimationFrame(this.raf);
    this.root.remove();
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }

  /** shows a step on `target` (null = a centered card) */
  show(step: OverlayStep, target: Element | null): void {
    this.mount();
    this.hideChip();
    this.step = step;
    if (this.target !== target) {
      if (this.target) this.ro?.unobserve(this.target);
      this.target = target;
      if (target) this.ro?.observe(target);
    }
    this.root.classList.toggle('task', step.task);
    this.root.hidden = false;
    this.renderCard(step);
    if (target) {
      const vp = this.viewport();
      const box = boxOf(target);
      // a task step docks its card at the bottom: a target in that band goes to the middle first
      if (needsScroll(box, vp) || (step.task && box.top + Math.min(box.height, vp.height / 2) > vp.height - 260)) {
        const reduce = this.doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        this.reveal(target, box, reduce ? 'auto' : 'smooth');
      }
    }
    this.position();
    this.live.textContent = step.total > 1 ? `${this.o.labels.progress(step.index + 1, step.total)}: ${step.title}` : step.title;
    // focus into the card (not into the page under a task step: the user acts there; the card is still reachable)
    const focusTo = step.task ? null : (this.card.querySelector<HTMLElement>('.primary') ?? this.card);
    focusTo?.focus({ preventScroll: true });
  }

  /** the «استكمال الجولة» chip of a paused task tour */
  showPaused(): void {
    this.mount();
    this.target = null;
    this.step = null;
    for (const d of [...this.dims, this.block, this.ring, this.card]) d.hidden = true;
    if (!this.chip) {
      const chip = el(this.doc, 'div', 'ecms-tour-chip', T.resume);
      chip.setAttribute('role', 'group');
      chip.setAttribute('aria-label', this.o.labels.resume);
      const resume = el(this.doc, 'button', undefined);
      resume.type = 'button';
      resume.textContent = this.o.labels.resume;
      resume.addEventListener('click', () => this.o.handlers.resume());
      const close = el(this.doc, 'button', 'icon', T.resumeClose);
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label', this.o.labels.resumeClose);
      close.addEventListener('click', () => this.o.handlers.closePaused());
      chip.append(resume, close);
      this.chip = chip;
      this.root.appendChild(chip);
    }
    this.chip.hidden = false;
    this.live.textContent = this.o.labels.resume;
  }

  private hideChip(): void {
    if (this.chip) this.chip.hidden = true;
    for (const d of [...this.dims, this.card]) d.hidden = false;
  }

  /** the document's full-screen element (Taiga's root on the POS), else <body> */
  private container(): Element {
    return this.doc.fullscreenElement ?? this.doc.body;
  }

  /**
   * The target to the middle of the screen (placement.ts revealPlan): each vertical scroll container on the way, then
   * the window — never sideways, so a page wider than the screen (the reception screen on a phone) is not shifted, as
   * scrollIntoView's `inline` did.
   */
  private reveal(target: Element, box: Box, behavior: ScrollBehavior): void {
    const win = this.doc.defaultView!;
    const els: Element[] = [];
    const chain: ScrollBox[] = [];
    for (let e = target.parentElement; e && e !== this.doc.body && e !== this.doc.documentElement; e = e.parentElement) {
      if (!/^(?:auto|scroll|overlay)$/.test(win.getComputedStyle(e).overflowY)) continue;
      els.push(e);
      chain.push({ top: e.getBoundingClientRect().top + e.clientTop, clientHeight: e.clientHeight, scrollTop: e.scrollTop, scrollHeight: e.scrollHeight });
    }
    const plan = revealPlan(box, chain, this.viewport());
    for (const m of plan.moves) els[m.i]!.scrollTo({ top: m.top, behavior });
    if (Math.abs(plan.windowBy) >= 1) win.scrollBy({ top: plan.windowBy, behavior });
  }

  private viewport(): { width: number; height: number } {
    const w = this.doc.defaultView!;
    return { width: w.innerWidth, height: w.innerHeight };
  }

  private renderCard(s: OverlayStep): void {
    const L = this.o.labels;
    const d = this.doc;
    const card = this.card;
    card.replaceChildren();
    card.setAttribute('aria-modal', s.task ? 'false' : 'true');
    card.setAttribute('data-testid', s.testid ?? T.card);

    const head = el(d, 'div', 'ecms-tour-head');
    const progress = el(d, 'span', 'ecms-tour-progress', T.progress);
    progress.textContent = s.total > 1 ? L.progress(s.index + 1, s.total) : '';
    const close = el(d, 'button', 'flat icon', T.close);
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', L.close);
    close.addEventListener('click', () => this.o.handlers.skip());
    head.append(progress, close);

    const title = el(d, 'h2', 'ecms-tour-title', T.title);
    title.id = `${this.id}-title`;
    title.textContent = s.title;
    const text = el(d, 'p', 'ecms-tour-text', T.text);
    text.id = `${this.id}-text`;
    text.textContent = s.text;
    card.append(head, title, text);

    if (s.task) {
      const hint = el(d, 'p', 'ecms-tour-hint');
      hint.textContent = L.taskHint;
      card.appendChild(hint);
    }
    if (this.o.helpUrl) {
      const a = el(d, 'a', 'ecms-tour-guide', T.readGuide);
      a.href = this.o.helpUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = L.readGuide;
      card.appendChild(a);
    }

    const foot = el(d, 'div', 'ecms-tour-foot');
    if (s.cta) {
      foot.appendChild(el(d, 'span', 'grow'));
      if (s.cta.secondary) {
        const secondary = el(d, 'button', 'flat', T.skip);
        secondary.type = 'button';
        secondary.textContent = s.cta.secondary;
        secondary.addEventListener('click', () => this.o.handlers.skip());
        foot.appendChild(secondary);
      }
      const primary = el(d, 'button', 'primary', T.finish);
      primary.type = 'button';
      primary.textContent = s.cta.primary;
      primary.addEventListener('click', () => this.o.handlers.finish());
      foot.appendChild(primary);
      card.appendChild(foot);
      return;
    }
    if (L.never) {
      const never = el(d, 'button', 'flat never', T.never);
      never.type = 'button';
      never.textContent = L.never;
      never.addEventListener('click', () => this.o.handlers.never());
      foot.appendChild(never);
    }
    foot.appendChild(el(d, 'span', 'grow'));
    if (!s.last || s.task) {
      const skip = el(d, 'button', 'flat', T.skip);
      skip.type = 'button';
      skip.textContent = L.skip;
      skip.addEventListener('click', () => this.o.handlers.skip());
      foot.appendChild(skip);
    }
    if (!s.first && !s.task) {
      const prev = el(d, 'button', 'secondary', T.prev);
      prev.type = 'button';
      prev.textContent = L.prev;
      prev.addEventListener('click', () => this.o.handlers.prev());
      foot.appendChild(prev);
    }
    if (!s.task) {
      const last = s.last;
      const next = el(d, 'button', 'primary', last ? T.finish : T.next);
      next.type = 'button';
      next.textContent = last ? L.finish : L.next;
      next.addEventListener('click', () => (last ? this.o.handlers.finish() : this.o.handlers.next()));
      foot.appendChild(next);
    }
    card.appendChild(foot);
  }

  private schedule(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.position());
  }

  private position(): void {
    if (!this.step) return;
    const vp = this.viewport();
    const t = this.target?.isConnected ? boxOf(this.target) : null;
    const visible = !!t && t.width > 0 && t.height > 0;
    const hole = visible && this.step.placement !== 'center' ? t : null;
    const rects = dimRects(hole, vp);
    this.dims.forEach((d, i) => {
      const r = rects[i];
      d.hidden = !r;
      if (r) Object.assign(d.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
    });
    this.ring.hidden = !hole;
    this.block.hidden = !hole;
    if (hole) {
      const pad = 6;
      const box = { top: `${hole.top - pad}px`, left: `${hole.left - pad}px`, width: `${hole.width + pad * 2}px`, height: `${hole.height + pad * 2}px` };
      Object.assign(this.ring.style, box);
      Object.assign(this.block.style, box);
    }
    const card = { width: this.card.offsetWidth, height: this.card.offsetHeight };
    const pos = this.step.task ? dockCard(hole, card, vp, this.o.dir) : placeCard(hole, card, vp, { placement: this.step.placement, dir: this.o.dir });
    this.card.style.top = `${Math.round(pos.top)}px`;
    this.card.style.left = `${Math.round(pos.left)}px`;
    this.card.dataset['side'] = pos.side;
  }

  private onKey(e: KeyboardEvent): void {
    const s = this.step;
    if (!s || this.card.hidden) return;
    const inCard = this.card.contains(this.doc.activeElement);
    if (e.key === 'Escape') {
      // a task step leaves Esc to the page (its dropdowns) unless the focus is on the card
      if (s.task && !inCard) return;
      e.preventDefault();
      e.stopPropagation();
      this.o.handlers.skip();
      return;
    }
    if (s.task) return; // the page is the user's while a task step waits
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !s.cta) {
      const forward = (e.key === 'ArrowLeft') === (this.o.dir === 'rtl');
      e.preventDefault();
      if (forward) {
        if (s.last) this.o.handlers.finish();
        else this.o.handlers.next();
      } else if (!s.first) this.o.handlers.prev();
      return;
    }
    if (e.key === 'Tab') {
      // aria-modal: Tab stays in the card
      const items = [...this.card.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) return;
      const i = items.indexOf(this.doc.activeElement as HTMLElement);
      const nextI = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1);
      e.preventDefault();
      items[nextI]!.focus();
    }
  }
}
