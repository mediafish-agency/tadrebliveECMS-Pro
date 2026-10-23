/**
 * OWNER: player-embeds (Phase 9b, W4). The protected player's engine choice and hls.js configuration
 * (docs/PHASE9-LMS-PLAN.md §9.2, §6.3; CONTRACTS «Phase 9b — step 0 / S», S3's binding findings). Taiga-free and
 * engine-free: the web component imports hls.js's LIGHT build lazily and passes it in (packages/client imports only
 * @ecms/shared, client/boundary.spec.ts); the app (P3) will do the same.
 *
 * S3 (binding): hls.js buffers max(maxBufferLength, maxBufferSize / bitrate) seconds, capped by maxMaxBufferLength
 * (600 s by default) — at 360p the whole lecture at once, with every key far outside §6.3's window (g ∈ [group(pos) − 1,
 * group(pos) + 2]) that the key route refuses. So: maxBufferLength 30, maxBufferSize 0, maxMaxBufferLength 60,
 * backBufferLength 30. The worker is a FILE (`workerPath`, worker-src 'self': no blob: worker); the bearer goes to
 * same-origin `/api/` URLs only, never to the CDN; a key refused on a seek (429) is retried 3 × 500 ms.
 */
import { LEARNING_PLAYBACK, LRN_RENDITIONS, type LrnRendition } from '@ecms/shared';

/** Where the web serves hls.js's worker (scripts/sync-learning-assets.mjs copies it from node_modules/hls.js/dist). */
export const LRN_HLS_WORKER_PATH = '/media/hls/hls.worker.js';

/** S3's buffer settings — the binding numbers (a spec pins them). */
export const LRN_HLS_BUFFER = { maxBufferLength: 30, maxBufferSize: 0, maxMaxBufferLength: 60, backBufferLength: 30 } as const;

/** The key retry after a 429 on a seek (LEARNING_PLAYBACK.keyRetries × keyRetryDelayMs). */
export const LRN_KEY_LOAD_POLICY = {
  default: {
    maxTimeToFirstByteMs: 8000,
    maxLoadTimeMs: 20000,
    timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 },
    errorRetry: {
      maxNumRetry: LEARNING_PLAYBACK.keyRetries,
      retryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs,
      maxRetryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs,
      shouldRetry: (cfg: { maxNumRetry: number }, count: number, timeout: boolean, res: { code?: number } | undefined, retry: boolean): boolean =>
        keyRetry(cfg.maxNumRetry, count, res?.code, retry),
    },
  },
} as const;

/**
 * hls.js retries no 4xx by default; a key refused on a seek is a 429 (§6.3 rules 4–5: the beat with the new position
 * is on its way) — retried. A session's end (403 / 409 / 410) never is: the player stops with its reason at once.
 */
export function keyRetry(max: number, count: number, status: number | undefined, retry: boolean): boolean {
  if (status === 429) return count < max;
  if (status === 403 || status === 409 || status === 410) return false;
  return retry;
}

/** A URL of this page's origin under `/api/` (the only requests that carry the bearer). */
export function isSameOriginApi(url: string, origin: string): boolean {
  try {
    const u = new URL(url, origin);
    return u.origin === origin && u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export interface LrnHlsConfigInput {
  /** this page's origin (location.origin) */
  origin: string;
  /** the bearer of the moment (null: none — the playlists and keys are ticketed; the bearer is optional) */
  bearer: () => string | null;
  /** where to start, seconds (the resume point) */
  startPosition: number;
}

/** The hls.js configuration of the protected player (plain data + one function: xhrSetup). */
export function lrnHlsConfig(i: LrnHlsConfigInput): Record<string, unknown> {
  return {
    workerPath: LRN_HLS_WORKER_PATH,
    enableWorker: true,
    ...LRN_HLS_BUFFER,
    capLevelToPlayerSize: true,
    startPosition: Math.max(0, i.startPosition || 0),
    lowLatencyMode: false,
    // WebKit's ManagedMediaSource (hls.js prefers it): the <video> carries disableremoteplayback (S3 finding 4)
    preferManagedMediaSource: true,
    keyLoadPolicy: LRN_KEY_LOAD_POLICY,
    xhrSetup: (xhr: XMLHttpRequest, url: string) => {
      if (!isSameOriginApi(url, i.origin)) return;
      const token = i.bearer();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    },
  };
}

export type LrnEngine = 'hls' | 'native' | 'none';

export interface EngineSupport {
  /** window.MediaSource with hls.js's isSupported() */
  mse: boolean;
  /** window.ManagedMediaSource (WebKit, iOS 17.1+) */
  mms: boolean;
  /** <video>.canPlayType('application/vnd.apple.mpegurl') !== '' */
  nativeHls: boolean;
}

/**
 * hls.js wherever MSE or MMS exist; the browser's own HLS only where neither does (an iPhone before iOS 17.1) — the
 * API decides whether the center allows it (`native_hls`; the start's `client: 'native'`).
 */
export function chooseEngine(s: EngineSupport): LrnEngine {
  if (s.mse || s.mms) return 'hls';
  return s.nativeHls ? 'native' : 'none';
}

/** A level's rendition name for the beats (`720p`…), null when it is not one of the ladder's. */
export function renditionOf(height: number | null | undefined): LrnRendition | null {
  if (!height) return null;
  const name = `${Math.round(height)}p`;
  return (LRN_RENDITIONS as readonly string[]).includes(name) ? (name as LrnRendition) : null;
}

/** The quality menu: «تلقائي» + each level by its height, highest first, at most `cap` (the bandwidth policy's 480p). */
export function qualityLevels(levels: readonly { height: number }[], cap?: '480p' | null): { index: number; height: number }[] {
  const max = cap ? parseInt(cap, 10) : Infinity;
  return levels
    .map((l, index) => ({ index, height: l.height }))
    .filter((l) => l.height > 0 && l.height <= max)
    .sort((a, b) => b.height - a.height);
}

/** hls.js's autoLevelCapping for a cap (-1: none): the highest level at or under it. */
export function levelCapIndex(levels: readonly { height: number }[], cap?: '480p' | null): number {
  if (!cap) return -1;
  const allowed = qualityLevels(levels, cap);
  return allowed.length ? allowed[0]!.index : -1;
}

/** The playback speeds of the controls (§9.2: 0.75–2×). */
export const LRN_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/** «12:34» / «1:02:03» (Western digits: the owner's default). */
export function clockOf(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

/**
 * The media element fetches in CORS mode, whatever the engine (no credentials: the playlists and keys are same-origin
 * API URLs carrying their tickets, the segments public on the learning CDN). hls.js fetches by XHR — always with an
 * Origin — but the BROWSER's HLS (an iPhone without MSE / ManagedMediaSource: `native`) fetches the CDN's init and
 * segments itself: without `crossorigin` those requests carry no Origin, and a CDN that does not vary by Origin
 * (DigitalOcean's is not documented to) could keep that no-CORS answer for its whole TTL and break every hls.js
 * viewer of the file. `anonymous` on the element keeps every fetch of it the same.
 */
export function corsVideo(v: Pick<HTMLVideoElement, 'crossOrigin'>): void {
  if (v.crossOrigin !== 'anonymous') v.crossOrigin = 'anonymous';
}
