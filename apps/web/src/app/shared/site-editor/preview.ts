/**
 * The editor's live preview (docs/SAAS-DESIGN.md §1.4 item 7): a sandboxed iframe of `/__preview/<token>` rendered by
 * the same site-kit as the live site.
 *  - Tokens are stateless HMACs that last 5 minutes (CMS_PREVIEW_TTL.editorSec): PreviewTokenKeeper fetches one and
 *    fetches the next a minute before it expires, so a reload never meets an expired token.
 *  - Every autosave reloads the frame (`r=<n>` changes the URL; a fragment-only change would not reload it) with the
 *    scroll position restored through `#y=<px>` (PREVIEW_SCROLL_HASH) and the language as `lang=ar|en`.
 *  - postMessage: a message is accepted only when `event.source === iframe.contentWindow` AND it parses with the
 *    shared zod schema (a sandboxed frame's origin is "null", so the origin cannot be the check); the editor posts back
 *    only validated highlight / scroll commands, with targetOrigin '*' (the frame's origin is opaque).
 */
import { signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  PREVIEW_MESSAGE_SOURCE, PREVIEW_PREFIX, PREVIEW_PROTOCOL_VERSION, PREVIEW_SCROLL_HASH, parsePreviewFromFrame, parsePreviewToFrame,
  type CmsPreviewTokenResponse, type Lang, type PreviewFromFrame, type PreviewToFrame,
} from '@ecms/shared';
import { browserTimers, type Timers } from './draft-saver';

/** The device widths of the preview toggle (phone, tablet, desktop). */
export const PREVIEW_DEVICES = [390, 768, 1280] as const;
export type PreviewDevice = (typeof PREVIEW_DEVICES)[number];

/** Below this scale the preview's text is too small to read: the pane starts on a narrower device. */
export const PREVIEW_MIN_SCALE = 0.55;

/** The widest device the pane shows at a readable scale (the phone when nothing fits); the owner may pick another. */
export function fittingDevice(paneWidth: number): PreviewDevice {
  return [...PREVIEW_DEVICES].reverse().find((d) => paneWidth / d >= PREVIEW_MIN_SCALE) ?? PREVIEW_DEVICES[0];
}

/**
 * The iframe URL: the token's path + `lang` + the reload counter `r` + `#y=<px>`. The API reads `lang` (Arabic when
 * absent) and ignores `r`; the frame's script reads the fragment and scrolls there once it has rendered.
 */
export function previewSrc(url: string, opts: { lang: Lang; reload: number; y: number }): string {
  const sep = url.includes('?') ? '&' : '?';
  const y = Math.max(0, Math.round(opts.y));
  return `${url}${sep}lang=${opts.lang}&r=${opts.reload}#${PREVIEW_SCROLL_HASH}=${y}`;
}

/**
 * Whether `url` is our own preview route and nothing else: `/__preview/<token>` with the token as the API encodes it
 * (site/paths.ts previewPath: encodeURIComponent of a base64url HMAC token). The only URL the editor ever frames.
 */
export const isPreviewUrl = (url: string): boolean => new RegExp(`^${PREVIEW_PREFIX}[A-Za-z0-9._~%-]{8,2048}$`).test(url);

/** An absolute URL for the 24-hour share link («معاينة على الهاتف»), in the language asked for. */
export function shareUrl(origin: string, url: string, lang: Lang): string {
  const abs = /^https?:\/\//.test(url) ? url : `${origin.replace(/\/$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
  return lang === 'ar' ? abs : `${abs}${abs.includes('?') ? '&' : '?'}lang=en`;
}

/** What a MessageEvent offers the check (a stand-in in tests). */
export interface FrameMessageEvent {
  source: unknown;
  data: unknown;
}

/**
 * A message from the preview frame, or null: it must come from THIS iframe's window (never another frame, tab or
 * extension) and match previewFromFrameSchema exactly (unknown types, bad ids, javascript: links are dropped).
 */
export function acceptPreviewMessage(event: FrameMessageEvent, frameWindow: unknown): PreviewFromFrame | null {
  if (!frameWindow || event.source !== frameWindow) return null;
  return parsePreviewFromFrame(event.data);
}

/** Something that can receive a postMessage (an iframe's contentWindow). */
export interface MessageTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** Post a highlight / scroll-to command to the frame; refused (false) when it does not match the shared schema. */
export function postToFrame(target: MessageTarget | null | undefined, msg: Omit<PreviewToFrame, 'source' | 'v'>): boolean {
  const full = { source: PREVIEW_MESSAGE_SOURCE, v: PREVIEW_PROTOCOL_VERSION, ...msg };
  if (!target || !parsePreviewToFrame(full)) return false;
  target.postMessage(full, '*');
  return true;
}

/** Fetch the next token this long before the current one expires. */
export const TOKEN_REFRESH_LEAD_MS = 60_000;
/** Never refresh sooner than this (a clock far off, a very short token). */
export const TOKEN_REFRESH_MIN_MS = 10_000;
/** After a failed fetch, try again after this long. */
export const TOKEN_RETRY_MS = 15_000;

/**
 * Keeps a fresh preview token: `url` is the latest `/__preview/<token>` path. The frame does not reload when the token
 * is replaced (the open document needs no token); the next autosave reload uses the new one.
 */
export class PreviewTokenKeeper {
  readonly url = signal<string | null>(null);
  readonly expiresAt = signal<string | null>(null);
  readonly failed = signal(false);
  private timer: unknown = null;
  private stopped = true;
  private generation = 0;

  constructor(
    private readonly fetchToken: () => Observable<CmsPreviewTokenResponse>,
    private readonly timers: Timers = browserTimers,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    this.stopped = false;
    void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  /** Fetch a token now (start, after a failure, or when the frame reports an expired one). */
  async refresh(): Promise<void> {
    if (this.stopped) return;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    const gen = ++this.generation;
    try {
      const t = await firstValueFrom(this.fetchToken());
      if (gen !== this.generation || this.stopped) return;
      this.url.set(t.url);
      this.expiresAt.set(t.expiresAt);
      this.failed.set(false);
      const left = Date.parse(t.expiresAt) - this.now();
      const wait = Number.isFinite(left) ? Math.max(TOKEN_REFRESH_MIN_MS, left - TOKEN_REFRESH_LEAD_MS) : TOKEN_RETRY_MS;
      this.later(wait);
    } catch {
      if (gen !== this.generation || this.stopped) return;
      this.failed.set(true);
      this.later(TOKEN_RETRY_MS);
    }
  }

  private later(ms: number): void {
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.refresh();
    }, ms);
  }
}
