/**
 * Full screen by default for the reception screen and the self check-in device. A browser enters full screen only
 * during a user gesture, so: try at once (the page was opened by a click — the menu link — whose activation still
 * holds), else on the first click or key (a scanner's first character counts). With `sticky` (the door device) leaving
 * full screen (Esc) re-arms it for the next touch or scan; without it (the reception screen) the user's choice stands
 * until the page is opened again. When the page goes away it leaves the full screen it entered, so the rest of the app
 * never stays stuck in it. Silently nothing where unsupported (an iframe, an old browser, an iPhone).
 *
 * The full-screen element is `tui-root`, not <html>: Taiga renders its popups (dialogs, confirmations, toasts,
 * dropdowns) only in the tui-root that is itself the full-screen element (TuiRoot.parent / `top`), so <html> in full
 * screen would hide every dialog. The global style lets the page scroll inside it (`tui-root:fullscreen`).
 *
 * Printing: a full-screen element is pinned to the viewport, so a print taken in full screen keeps one screen's height
 * (a long receipt or «ملخص اليوم» would be cut). The print queue calls `suspend()` before printing and `resume()`
 * after: under Chrome's --kiosk the window stays full screen anyway, so nothing visibly changes.
 */
export interface FullscreenTarget {
  requestFullscreen?: () => Promise<void>;
}

export interface FullscreenDoc {
  readonly fullscreenEnabled?: boolean;
  readonly fullscreenElement: Element | null;
  readonly documentElement: FullscreenTarget;
  querySelector?(selector: string): FullscreenTarget | null;
  exitFullscreen(): Promise<void>;
  addEventListener(type: string, listener: (e: Event) => void, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: (e: Event) => void, options?: boolean | EventListenerOptions): void;
}

export interface AutoFullscreenOptions {
  /** enter full screen again on the next touch or key after the user left it (the self check-in device) */
  sticky: boolean;
}

/** The element to put in full screen: the app's tui-root (see above), else the whole page. */
export function fullscreenTarget(doc: FullscreenDoc): FullscreenTarget {
  return doc.querySelector?.('tui-root') ?? doc.documentElement;
}

/** the gestures a browser accepts for requestFullscreen (a click follows the press that activated the page) */
const GESTURES = ['click', 'keydown'] as const;

export class AutoFullscreen {
  private armed = false;
  private running = false;
  private entered = false;
  /** full screen was left for a print (suspend): that exit is not the user's choice */
  private suspended = false;

  constructor(private readonly doc: FullscreenDoc, private readonly opts: AutoFullscreenOptions) {}

  get supported(): boolean {
    return this.doc.fullscreenEnabled !== false && typeof fullscreenTarget(this.doc).requestFullscreen === 'function';
  }

  /** Full screen now if the browser allows it, else on the first click or key. */
  start(): void {
    if (this.running || !this.supported) return;
    this.running = true;
    this.doc.addEventListener('fullscreenchange', this.onChange);
    if (this.doc.fullscreenElement) return;
    this.arm();
    void this.enter();
  }

  /** Stop entering full screen; `exit` also leaves the full screen this page entered (the page is going away). */
  stop(exit = true): void {
    if (!this.running) return;
    this.running = false;
    this.disarm();
    this.doc.removeEventListener('fullscreenchange', this.onChange);
    if (exit && this.entered && this.doc.fullscreenElement) void this.doc.exitFullscreen().catch(() => undefined);
    this.entered = false;
  }

  private readonly onGesture = (e: Event): void => {
    // Esc is how a user leaves full screen: it never brings it back
    if ((e as KeyboardEvent).key === 'Escape') return;
    void this.enter();
  };

  /** Leave full screen for a print (see above); `resume()` comes back. Nothing when not in full screen. */
  async suspend(): Promise<void> {
    if (this.suspended || !this.doc.fullscreenElement) return;
    this.suspended = true;
    this.disarm();
    try {
      await this.doc.exitFullscreen();
    } catch {
      // already out
    }
  }

  /**
   * After the print: full screen again now (the tap that printed still counts as the gesture), else on the next click
   * or key while the page wants full screen. When it was the user's own full screen (the header button, the automatic
   * one switched off), one attempt only.
   */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (this.running) {
      this.arm();
      void this.enter();
      return;
    }
    void Promise.resolve(fullscreenTarget(this.doc).requestFullscreen?.()).catch(() => undefined);
  }

  private readonly onChange = (): void => {
    if (this.doc.fullscreenElement) {
      this.disarm();
      return;
    }
    // left for a print: resume() decides
    if (this.suspended) return;
    // the user (or the browser) left full screen
    if (this.opts.sticky) this.arm();
    else this.disarm();
  };

  private async enter(): Promise<void> {
    if (!this.running || this.doc.fullscreenElement) return;
    try {
      await fullscreenTarget(this.doc).requestFullscreen!();
      if (this.running) {
        this.entered = true;
        this.disarm();
      }
    } catch {
      // no user gesture yet (or refused): the next click or key tries again
    }
  }

  private arm(): void {
    if (this.armed || !this.running) return;
    this.armed = true;
    for (const type of GESTURES) this.doc.addEventListener(type, this.onGesture, true);
  }

  private disarm(): void {
    if (!this.armed) return;
    this.armed = false;
    for (const type of GESTURES) this.doc.removeEventListener(type, this.onGesture, true);
  }
}
