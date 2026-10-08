import { describe, expect, it } from 'vitest';
import { AutoFullscreen, fullscreenTarget, type FullscreenDoc } from './auto-fullscreen';

/** A document whose requestFullscreen succeeds only during a "gesture" (as browsers do). */
class FakeDoc implements FullscreenDoc {
  fullscreenEnabled = true;
  fullscreenElement: Element | null = null;
  gesture = false;
  requests = 0;
  exits = 0;
  private listeners = new Map<string, Set<(e: Event) => void>>();
  readonly documentElement = {
    requestFullscreen: async () => {
      this.requests++;
      if (!this.gesture) throw new TypeError('Permissions check failed');
      this.setFullscreen(true);
    },
  };
  async exitFullscreen() {
    this.exits++;
    this.setFullscreen(false);
  }
  addEventListener(type: string, l: (e: Event) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(l);
  }
  removeEventListener(type: string, l: (e: Event) => void) {
    this.listeners.get(type)?.delete(l);
  }
  count(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
  setFullscreen(on: boolean) {
    this.fullscreenElement = on ? ({} as Element) : null;
    for (const l of [...(this.listeners.get('fullscreenchange') ?? [])]) l(new Event('fullscreenchange'));
  }
  /** a user gesture: dispatch to the capture listeners while the gesture lasts */
  async fire(type: 'click' | 'keydown', key = 'a') {
    this.gesture = true;
    const e = Object.assign(new Event(type), { key });
    for (const l of [...(this.listeners.get(type) ?? [])]) l(e);
    await Promise.resolve();
    await Promise.resolve();
    this.gesture = false;
  }
}

const flush = async () => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('AutoFullscreen', () => {
  it('opened by a click (activation still holds): full screen at once, no listeners left', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    const fs = new AutoFullscreen(doc, { sticky: false });
    fs.start();
    await flush();
    expect(doc.fullscreenElement).not.toBeNull();
    expect(doc.count('click') + doc.count('keydown')).toBe(0);
  });

  it('opened directly (no gesture): full screen on the first click or key — a scanner key counts', async () => {
    const doc = new FakeDoc();
    const fs = new AutoFullscreen(doc, { sticky: false });
    fs.start();
    await flush();
    expect(doc.fullscreenElement).toBeNull();
    expect(doc.count('click')).toBe(1);
    expect(doc.count('keydown')).toBe(1);
    await doc.fire('keydown', 'S');
    expect(doc.fullscreenElement).not.toBeNull();
    expect(doc.count('click') + doc.count('keydown')).toBe(0);
  });

  it('Esc never enters full screen', async () => {
    const doc = new FakeDoc();
    new AutoFullscreen(doc, { sticky: true }).start();
    await flush();
    await doc.fire('keydown', 'Escape');
    expect(doc.fullscreenElement).toBeNull();
    await doc.fire('click');
    expect(doc.fullscreenElement).not.toBeNull();
  });

  it('reception screen (not sticky): after the user leaves full screen, it stays out', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    new AutoFullscreen(doc, { sticky: false }).start();
    await flush();
    doc.gesture = false;
    doc.setFullscreen(false);
    expect(doc.count('click') + doc.count('keydown')).toBe(0);
    await doc.fire('click');
    expect(doc.fullscreenElement).toBeNull();
  });

  it('self check-in device (sticky): after leaving full screen, the next touch or scan brings it back', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    new AutoFullscreen(doc, { sticky: true }).start();
    await flush();
    doc.gesture = false;
    doc.setFullscreen(false);
    expect(doc.count('click')).toBe(1);
    await doc.fire('click');
    expect(doc.fullscreenElement).not.toBeNull();
  });

  it('stop(): leaves the full screen it entered, removes every listener, and never enters again', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    const fs = new AutoFullscreen(doc, { sticky: true });
    fs.start();
    await flush();
    fs.stop();
    expect(doc.fullscreenElement).toBeNull();
    expect(doc.exits).toBe(1);
    expect(doc.count('click') + doc.count('keydown') + doc.count('fullscreenchange')).toBe(0);
    await doc.fire('click');
    expect(doc.fullscreenElement).toBeNull();
  });

  it('stop(false) keeps the full screen; a full screen it did not enter is never left', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    const a = new AutoFullscreen(doc, { sticky: false });
    a.start();
    await flush();
    a.stop(false);
    expect(doc.fullscreenElement).not.toBeNull();
    // already full screen when started (Chrome --kiosk, or the user's own toggle): leaving the page keeps it
    const b = new AutoFullscreen(doc, { sticky: false });
    b.start();
    b.stop();
    expect(doc.fullscreenElement).not.toBeNull();
    expect(doc.exits).toBe(0);
  });

  it('a print leaves full screen and comes back after it (a long print would keep one screen\'s height)', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    const fs = new AutoFullscreen(doc, { sticky: false });
    fs.start();
    await flush();
    await fs.suspend();
    expect(doc.fullscreenElement).toBeNull();
    // leaving for the print is not the user's choice: no "stay out", and resume() brings it back
    fs.resume();
    await flush();
    expect(doc.fullscreenElement).not.toBeNull();
  });

  it('resume() without a gesture: back on the next click or key (even on the non-sticky reception screen)', async () => {
    const doc = new FakeDoc();
    doc.gesture = true;
    const fs = new AutoFullscreen(doc, { sticky: false });
    fs.start();
    await flush();
    doc.gesture = false;
    await fs.suspend();
    fs.resume();
    await flush();
    expect(doc.fullscreenElement).toBeNull();
    await doc.fire('click');
    expect(doc.fullscreenElement).not.toBeNull();
  });

  it('suspend() when not in full screen does nothing; resume() without suspend() does nothing', async () => {
    const doc = new FakeDoc();
    const fs = new AutoFullscreen(doc, { sticky: false });
    await fs.suspend();
    fs.resume();
    expect(doc.requests).toBe(0);
    expect(doc.exits).toBe(0);
  });

  it('the full-screen element is tui-root when the app has one (Taiga renders its dialogs only there), else <html>', () => {
    const doc = new FakeDoc();
    expect(fullscreenTarget(doc)).toBe(doc.documentElement);
    const root = { requestFullscreen: async () => undefined };
    const withRoot = Object.assign(new FakeDoc(), { querySelector: (s: string) => (s === 'tui-root' ? root : null) });
    expect(fullscreenTarget(withRoot)).toBe(root);
  });

  it('unsupported (iframe, iPhone): does nothing', async () => {
    const doc = new FakeDoc();
    doc.fullscreenEnabled = false;
    new AutoFullscreen(doc, { sticky: true }).start();
    await doc.fire('click');
    expect(doc.requests).toBe(0);
    expect(doc.count('click')).toBe(0);
  });
});
