/**
 * OWNER: player-embeds (Phase 9b, W4). The watermark's tamper checks (docs/PHASE9-LMS-PLAN.md §6.5): a
 * MutationObserver on the overlay and the player's container (every change re-runs the check at once), plus a check
 * every 2 s of the overlay's computed style and rectangle (a style sheet added in devtools changes no attribute). The
 * overlay must stay attached, shown, opaque enough, untransformed, unclipped, unfiltered, ON the picture and with its
 * own text; the picture must not be fullscreen or picture-in-picture without it. Any failure → the player pauses,
 * records `tamper` in its next beat and stops (the API ends the session).
 *
 * The checks never fight the player itself: the player re-places the overlay right before each check (so a moved
 * overlay is simply put back — it cannot be dragged away), and its own writes keep every rule.
 */
import { LEARNING_PLAYBACK } from '@ecms/shared';

export type TamperReason =
  | 'removed' | 'hidden' | 'faded' | 'transformed' | 'clipped' | 'filtered' | 'moved' | 'shrunk' | 'text' | 'fullscreen' | 'pip';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What a check reads (the DOM part fills it; the rules below are pure). */
export interface OverlayReading {
  /** the overlay and the video are still in the player's container */
  attached: boolean;
  display: string;
  visibility: string;
  contentVisibility?: string;
  /** the overlay's computed opacity × its container's */
  opacity: number;
  transform: string;
  clipPath: string;
  filter: string;
  maskImage?: string;
  /** the alpha of the text's colour */
  colorAlpha: number;
  fontSizePx: number;
  rect: Box;
  /** the picture's box (the video's content box) */
  picture: Box;
  text: string;
  expectedText: string;
  /** something other than the player's container is fullscreen (the bare <video>) */
  otherFullscreen: boolean;
  /** the video is picture-in-picture */
  pip: boolean;
}

/** The faintest an overlay may be (the center's lowest opacity, with a margin). */
export const MIN_OPACITY = LEARNING_PLAYBACK.watermark.opacityMin * 0.8;
const TOLERANCE_PX = 2;

const none = (v: string | undefined): boolean => !v || v === 'none';

/** Every rule the reading breaks (none: untouched). */
export function overlayProblems(r: OverlayReading): TamperReason[] {
  const out: TamperReason[] = [];
  if (!r.attached) return ['removed'];
  if (r.display === 'none' || r.visibility !== 'visible' || r.contentVisibility === 'hidden') out.push('hidden');
  if (!(r.opacity >= MIN_OPACITY) || !(r.colorAlpha >= 0.8)) out.push('faded');
  if (!none(r.transform)) out.push('transformed');
  if (!none(r.clipPath) || !none(r.maskImage)) out.push('clipped');
  if (!none(r.filter)) out.push('filtered');
  if (r.rect.width < 20 || r.rect.height < 8 || r.fontSizePx < 10) out.push('shrunk');
  else if (r.picture.width > 0 && r.picture.height > 0) {
    const inside = r.rect.left >= r.picture.left - TOLERANCE_PX && r.rect.top >= r.picture.top - TOLERANCE_PX
      && r.rect.left + r.rect.width <= r.picture.left + r.picture.width + TOLERANCE_PX && r.rect.top + r.rect.height <= r.picture.top + r.picture.height + TOLERANCE_PX;
    if (!inside) out.push('moved');
  }
  if (r.text.replace(/\s+/g, '') !== r.expectedText.replace(/\s+/g, '')) out.push('text');
  if (r.otherFullscreen) out.push('fullscreen');
  if (r.pip) out.push('pip');
  return out;
}

/** The alpha of a computed CSS colour (`rgb(…)` = 1, `rgba(…, a)`, `color(srgb … / a)`); 0 for `transparent`. */
export function colorAlpha(c: string): number {
  const s = c.trim().toLowerCase();
  if (s === 'transparent') return 0;
  const slash = /\/\s*([0-9.]+%?)\s*\)$/.exec(s);
  if (slash) return slash[1]!.endsWith('%') ? parseFloat(slash[1]!) / 100 : parseFloat(slash[1]!);
  const rgba = /^rgba\(\s*[^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/.exec(s);
  if (rgba) return parseFloat(rgba[1]!);
  return 1;
}

/** The picture's box inside a video element's box (object-fit: contain), in the element's coordinates. */
export function pictureBox(el: Box, videoWidth: number, videoHeight: number): Box {
  if (!(videoWidth > 0 && videoHeight > 0 && el.width > 0 && el.height > 0)) return { ...el };
  const scale = Math.min(el.width / videoWidth, el.height / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { left: el.left + (el.width - width) / 2, top: el.top + (el.height - height) / 2, width, height };
}

export interface TamperWatchOptions {
  container: HTMLElement;
  overlay: HTMLElement;
  video: HTMLVideoElement;
  /** the text the overlay must show now */
  expectedText: () => string;
  /** put the overlay where it belongs (called before every check) */
  place: () => void;
  /** the first failure (the watch stops itself) */
  onTamper: (reasons: TamperReason[]) => void;
}

/** The DOM side: the observer, the 2-s check and the readings. */
export class TamperWatch {
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private done = false;

  constructor(private readonly o: TamperWatchOptions) {}

  start(): void {
    if (this.observer || this.done) return;
    this.observer = new MutationObserver(() => this.check());
    this.observer.observe(this.o.overlay, { attributes: true, childList: true, characterData: true, subtree: true });
    this.observer.observe(this.o.container, { attributes: true, attributeFilter: ['style', 'class', 'hidden'], childList: true });
    this.timer = setInterval(() => this.check(), LEARNING_PLAYBACK.watermark.tamperCheckMs);
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Read and judge now (the player calls it too, e.g. after a fullscreen change). */
  check(): TamperReason[] {
    if (this.done) return [];
    // the player's own placement first: an overlay moved by someone is simply put back
    try {
      this.o.place();
    } catch {
      /* a detached overlay: the reading says so */
    }
    // our own writes above queue mutation records: drop them, or the observer would re-run this check forever
    this.observer?.takeRecords();
    const problems = overlayProblems(this.read());
    if (problems.length) {
      this.done = true;
      this.stop();
      this.o.onTamper(problems);
    }
    return problems;
  }

  private read(): OverlayReading {
    const { container, overlay, video } = this.o;
    const attached = container.isConnected && container.contains(overlay) && container.contains(video);
    const cs = getComputedStyle(overlay);
    const parent = getComputedStyle(container);
    const r = overlay.getBoundingClientRect();
    const v = video.getBoundingClientRect();
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const fs = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    const vid = video as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean };
    return {
      attached,
      display: cs.display,
      visibility: cs.visibility,
      contentVisibility: cs.getPropertyValue('content-visibility') || undefined,
      opacity: parseFloat(cs.opacity) * parseFloat(parent.opacity),
      transform: cs.transform,
      clipPath: cs.clipPath,
      filter: cs.filter,
      maskImage: cs.getPropertyValue('mask-image') || cs.getPropertyValue('-webkit-mask-image') || undefined,
      colorAlpha: colorAlpha(cs.color),
      fontSizePx: parseFloat(cs.fontSize),
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      picture: pictureBox({ left: v.left, top: v.top, width: v.width, height: v.height }, video.videoWidth, video.videoHeight),
      text: overlay.textContent ?? '',
      expectedText: this.o.expectedText(),
      otherFullscreen: (!!fs && fs !== container) || !!vid.webkitDisplayingFullscreen,
      pip: typeof document !== 'undefined' && 'pictureInPictureElement' in document && document.pictureInPictureElement === video,
    };
  }
}
