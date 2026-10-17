/**
 * Recording a clip (docs/SHOWCASE.md «Clips»): Chrome's own screencast over CDP (`Page.startScreencast`, JPEG q92 at the
 * page's device pixel ratio), each frame written as it comes with its timestamp, so scripts/showcase/encode.ts can lay
 * them out with their real durations. A soft pointer shows where each click lands (CSSOM only: any page's CSP holds).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CDPSession, Locator, Page } from '@playwright/test';

export interface Frame { file: string; t: number }

export class Screencast {
  private cdp: CDPSession | null = null;
  readonly frames: Frame[] = [];
  private n = 0;
  private started = 0;
  /** the instant of the poster frame (default: the last frame) */
  private posterAt: number | null = null;

  constructor(private readonly page: Page, readonly dir: string) {}

  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    const vp = this.page.viewportSize() ?? { width: 1280, height: 800 };
    const dpr = await this.page.evaluate(() => window.devicePixelRatio);
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      const file = `f${String(++this.n).padStart(5, '0')}.jpg`;
      writeFileSync(resolve(this.dir, file), Buffer.from(f.data, 'base64'));
      this.frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
      void this.cdp?.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
    });
    this.started = Date.now() / 1000;
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: Math.round(vp.width * dpr), maxHeight: Math.round(vp.height * dpr), everyNthFrame: 1 });
  }

  /** The poster is the frame on screen now (a clip whose last frame is not its best: the kiosk's greeting). */
  async markPoster(): Promise<void> {
    await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    this.posterAt = Date.now() / 1000;
  }

  /** Stop; the last frame is held `holdMs` (the loop's rest before it starts again). */
  async stop(holdMs = 1200): Promise<{ frames: Frame[]; end: number }> {
    await this.page.waitForTimeout(holdMs);
    // one more frame, so the hold is recorded even on a still page
    await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    const end = Date.now() / 1000;
    await this.cdp?.send('Page.stopScreencast').catch(() => undefined);
    await this.cdp?.detach().catch(() => undefined);
    this.cdp = null;
    writeFileSync(resolve(this.dir, 'frames.json'), JSON.stringify({ started: this.started, end, posterAt: this.posterAt, frames: this.frames }, null, 1));
    return { frames: this.frames, end };
  }
}

/** The pointer: a soft dot that glides to an element, then the click (or `act`). */
export async function pointAndClick(page: Page, target: Locator, act?: () => Promise<void>): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('pointer target not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(({ x, y }) => {
    let dot = document.querySelector<HTMLElement>('[data-showcase="pointer"]');
    if (!dot) {
      dot = document.createElement('div');
      dot.setAttribute('data-showcase', 'pointer');
      Object.assign(dot.style, {
        position: 'fixed', left: '0px', top: '0px', width: '26px', height: '26px', marginLeft: '-13px', marginTop: '-13px', borderRadius: '50%',
        background: 'rgba(224,24,45,.28)', border: '2px solid rgba(224,24,45,.9)', boxShadow: '0 2px 8px rgba(0,0,0,.25)', zIndex: '2147483647',
        pointerEvents: 'none', transform: `translate(${window.innerWidth * 0.5}px, ${window.innerHeight * 0.85}px)`,
      });
      document.body.appendChild(dot);
    }
    const from = dot.style.transform;
    const to = `translate(${x}px, ${y}px)`;
    dot.animate([{ transform: from }, { transform: to }], { duration: 450, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' });
    dot.style.transform = to;
  }, { x, y });
  await page.waitForTimeout(520);
  await page.evaluate(() => {
    const dot = document.querySelector<HTMLElement>('[data-showcase="pointer"]');
    dot?.animate([{ scale: '1' }, { scale: '0.75' }, { scale: '1' }], { duration: 220 });
  });
  if (act) await act();
  else await target.click();
}

/** Type like a person (the recording shows the text appear). */
export async function typeSlowly(target: Locator, text: string, delay = 55): Promise<void> {
  await target.click();
  await target.pressSequentially(text, { delay });
}
