/**
 * OWNER: player-embeds (Phase 9b, W4). The protected player's core (docs/PHASE9-LMS-PLAN.md §4.5, §6.2–§6.5, §9.2):
 * one playback session of one lesson — the start (`PlayStart`), the engine (hls.js's light build, passed in lazily by
 * the UI, or the browser's own HLS where MSE / MMS are missing), the per-session playlists and keys (ticketed URLs from
 * the API; the CDN's segments carry no bearer), the beats, the transparent renewal before the 6-hour end, the stops
 * (taken over, revoked, limit, tamper), the moving watermark inside the container that goes fullscreen (never the bare
 * <video>), and its tamper checks. Framework-free DOM code: the web component (and later the app) owns the elements,
 * the controls and the messages, and renders `LrnPlayerSnapshot`.
 */
import type { LrnPlayDrm, PlayBeat, PlayBeatAnswer, PlayStart, PlayStartRequest } from '@ecms/shared';
import {
  BeatLedger, beatBody, codeOfBody, renewDue, restartAllowed, stopOfAnswer, stopOfCode, type BeatEvent, type LrnStopReason,
} from './beats';
import { chooseEngine, corsVideo, levelCapIndex, lrnHlsConfig, qualityLevels, renditionOf, type LrnEngine } from './player-config';
import { TamperWatch, pictureBox, type TamperReason } from './tamper';
import { WatermarkMotion, watermarkLines } from './watermark';

/** How the core reaches the API (the portal's learner calls, or the staff preview's). */
export interface LrnPlayTransport {
  start(body: PlayStartRequest): Promise<PlayStart>;
  /** the answer, or a thrown error carrying the API's `code` (HttpErrorResponse.error.code or `.code`) */
  beat(sid: string, body: PlayBeat): Promise<PlayBeatAnswer>;
  /** best effort, the page may be going away (a keepalive write) */
  end(sid: string, pos: number): void;
  /** the bearer of the moment for hls.js's same-origin /api/ requests (optional: the URLs are ticketed) */
  bearer(): string | null;
}

/** The part of hls.js the core uses (the light build's class is passed in: @ecms/client never imports it). */
export interface HlsLike {
  readonly levels: readonly { height: number; width: number; bitrate: number }[];
  currentLevel: number;
  autoLevelCapping: number;
  loadSource(url: string): void;
  attachMedia(media: HTMLMediaElement): void;
  startLoad(startPosition?: number): void;
  recoverMediaError(): void;
  destroy(): void;
  on(event: string, listener: (event: string, data: never) => void): void;
}
export interface HlsStatic {
  new (config: Record<string, unknown>): HlsLike;
  isSupported(): boolean;
  readonly Events: { readonly MANIFEST_PARSED: string; readonly LEVEL_SWITCHED: string; readonly FRAG_LOADED: string; readonly ERROR: string };
  readonly ErrorTypes: { readonly NETWORK_ERROR: string; readonly MEDIA_ERROR: string };
}

/**
 * The L-DRM seam (CONTRACTS «Phase 9b — step 0»: `learning/seams.ts`, `PlayStart.drm`; inert as shipped — the API sends
 * `drm` only when LEARN_DRM_SYSTEMS lists a system, and it is unset): an engine the UI loads lazily (Shaka Player) that
 * plays the session's DRM manifest on the same <video>, the same watermark, beats and stops around it.
 */
export interface LrnDrmEngine {
  attach(video: HTMLVideoElement, drm: LrnPlayDrm, o: { origin: string; bearer: () => string | null; startPosition: number }): Promise<{ destroy(): void }>;
}

export type LrnPlayerStatus = 'idle' | 'starting' | 'ready' | 'stopped' | 'failed';

export interface LrnPlayerSnapshot {
  status: LrnPlayerStatus;
  /** why it stopped (status `stopped`) */
  stop: LrnStopReason | null;
  /** the start's refusal (status `failed`): the API's error as thrown by the transport */
  failure: unknown;
  engine: LrnEngine | 'drm' | null;
  playing: boolean;
  waiting: boolean;
  ended: boolean;
  time: number;
  duration: number;
  /** seconds buffered ahead of the position */
  buffered: number;
  speed: number;
  /** the quality menu (highest first); empty with the browser's own HLS */
  levels: { index: number; height: number }[];
  /** the chosen level (-1: automatic) */
  level: number;
  /** the height playing now */
  playingHeight: number | null;
  fullscreen: boolean;
  /** an iPhone has no element fullscreen: the container fills the screen by CSS */
  pseudoFullscreen: boolean;
  /** the watermark's session code (staff search it) */
  sessionCode: string | null;
  /** autoplay was refused (the press must be repeated) */
  needsPress: boolean;
  /** stalled clocks nudged (see checkStall) */
  nudges: number;
}

export interface LrnPlayerOptions {
  video: HTMLVideoElement;
  /** the element that goes fullscreen: it holds the video, the watermark and the controls */
  container: HTMLElement;
  /** the watermark's element (empty: the core fills it) */
  overlay: HTMLElement;
  transport: LrnPlayTransport;
  /** hls.js's light build (the UI's dynamic import) */
  loadHls: () => Promise<HlsStatic>;
  /** the DRM engine (the UI's dynamic import of Shaka Player), reached only when the start answers `drm` */
  loadDrm?: () => Promise<LrnDrmEngine>;
  /** the lesson's duration until the media says it (seconds) */
  durationHint?: number;
  onChange: (s: LrnPlayerSnapshot) => void;
}

const BEAT_EVENT_GAP_MS = 1500;
const WATERMARK_TICK_MS = 500;
const RENEW_CHECK_MS = 5000;
const MEDIA_RECOVER_GAP_MS = 10_000;
/** a picture that should be moving (playing, data enough, not seeking) but whose clock has not moved this long is nudged */
const STALL_MS = 3000;
const STALL_TICK_MS = 1000;

/** The API error's `code` of whatever the transport threw. */
function codeOf(e: unknown): string | null {
  const o = e as { code?: unknown; error?: { code?: unknown } } | null;
  const c = o?.error?.code ?? o?.code;
  return typeof c === 'string' ? c : null;
}

export class LrnPlayerCore {
  private hls: HlsLike | null = null;
  private drmHandle: { destroy(): void } | null = null;
  private drmEngine: LrnDrmEngine | null = null;
  private Hls: HlsStatic | null = null;
  private session: PlayStart | null = null;
  private motion: WatermarkMotion | null = null;
  private sessionStartedAt = 0;
  private readonly ledger = new BeatLedger();
  private tamper: TamperWatch | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private unlisten: (() => void)[] = [];
  private inFlight = false;
  private beatAgain = false;
  private lastEventBeat = 0;
  private restarts: number[] = [];
  private lines: string[] = [];
  private networkRetries = 0;
  private lastMediaRecover = 0;
  private devtoolsSeen = false;
  private destroyed = false;
  private renewing = false;
  private stall = { at: 0, t: -1, tries: 0 };
  private snap: LrnPlayerSnapshot = {
    status: 'idle', stop: null, failure: null, engine: null, playing: false, waiting: false, ended: false, time: 0, duration: 0, buffered: 0,
    speed: 1, levels: [], level: -1, playingHeight: null, fullscreen: false, pseudoFullscreen: false, sessionCode: null, needsPress: false, nudges: 0,
  };

  constructor(private readonly o: LrnPlayerOptions) {
    this.snap.duration = o.durationHint ?? 0;
    corsVideo(o.video);
  }

  get state(): LrnPlayerSnapshot {
    return this.snap;
  }

  private set(p: Partial<LrnPlayerSnapshot>): void {
    this.snap = { ...this.snap, ...p };
    this.o.onChange(this.snap);
  }

  /* ------------------------------------------------------------------ start */

  /** The press: unlock the media element inside the gesture (iOS), then start the session and play. */
  async start(): Promise<void> {
    if (this.destroyed || this.snap.status === 'starting') return;
    const v = this.o.video;
    // inside the user's gesture: an iPhone allows the later play() only for an element played in a gesture
    v.play().catch(() => undefined);
    this.set({ status: 'starting', stop: null, failure: null, ended: false, needsPress: false });
    const w = window as Window & { ManagedMediaSource?: unknown };
    let engine = chooseEngine({ mse: 'MediaSource' in window, mms: !!w.ManagedMediaSource, nativeHls: v.canPlayType('application/vnd.apple.mpegurl') !== '' });
    if (engine === 'hls') {
      try {
        this.Hls = await this.o.loadHls();
      } catch {
        return this.fail(new Error('player_load_failed'));
      }
      if (!this.Hls.isSupported()) engine = v.canPlayType('application/vnd.apple.mpegurl') !== '' ? 'native' : 'none';
    }
    if (engine === 'none') return this.stopPlayer('unsupported');
    let s: PlayStart;
    try {
      s = await this.o.transport.start({ client: engine === 'native' ? 'native' : 'mse' });
    } catch (e) {
      return this.fail(e);
    }
    if (this.destroyed) {
      this.o.transport.end(s.sessionId, s.resumeAt);
      return;
    }
    this.listenOnce();
    this.useSession(s);
    if (s.drm) {
      // L-DRM (inert as shipped): the session's DRM manifest through the lazily loaded engine
      try {
        this.drmEngine ??= this.o.loadDrm ? await this.o.loadDrm() : null;
        if (!this.drmEngine) return this.stopPlayer('unsupported');
        await this.attachDrm(s, s.resumeAt);
      } catch {
        return this.stopPlayer('unsupported');
      }
      this.set({ status: 'ready', engine: 'drm' });
    } else {
      this.attach(engine, s, s.resumeAt);
      this.set({ status: 'ready', engine });
    }
    this.startTimers();
    this.tamper ??= new TamperWatch({
      container: this.o.container, overlay: this.o.overlay, video: this.o.video,
      expectedText: () => this.lines.join(''), place: () => this.place(), onTamper: (r) => void this.onTamper(r),
    });
    this.tamper.start();
    await this.playNow();
  }

  private async playNow(): Promise<void> {
    try {
      await this.o.video.play();
      this.set({ needsPress: false });
    } catch {
      // autoplay refused (no gesture left after the awaits): the big button again
      this.set({ needsPress: true });
    }
  }

  private fail(e: unknown): void {
    this.set({ status: 'failed', failure: e, playing: false });
  }

  /** A session's watermark: its seed, opacity and code. */
  private useSession(s: PlayStart): void {
    this.session = s;
    this.sessionStartedAt = Date.now();
    this.motion = new WatermarkMotion(s.watermark.seed, s.watermark.opacity);
    this.lines = watermarkLines(s.watermark, new Date());
    this.set({ sessionCode: s.watermark.code });
    this.place();
  }

  /** The engine on the session's master playlist. */
  private attach(engine: LrnEngine, s: PlayStart, at: number): void {
    const v = this.o.video;
    if (engine === 'native') {
      corsVideo(v);
      v.src = s.masterUrl;
      if (at > 0) {
        const seek = () => {
          v.currentTime = at;
          v.removeEventListener('loadedmetadata', seek);
        };
        v.addEventListener('loadedmetadata', seek);
      }
      return;
    }
    const Hls = this.Hls!;
    const hls = new Hls(lrnHlsConfig({ origin: location.origin, bearer: () => this.o.transport.bearer(), startPosition: at }));
    this.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const cap = s.levelsCap ?? null;
      hls.autoLevelCapping = levelCapIndex(hls.levels, cap);
      this.set({ levels: qualityLevels(hls.levels, cap), level: -1 });
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_e, d: { level: number }) => {
      this.set({ playingHeight: hls.levels[d.level]?.height ?? null });
    });
    hls.on(Hls.Events.FRAG_LOADED, (_e, d: { frag?: { stats?: { loaded?: number } } }) => {
      this.ledger.addBytes(d.frag?.stats?.loaded ?? 0);
    });
    hls.on(Hls.Events.ERROR, (_e, d: { fatal: boolean; type: string; details: string; response?: { code?: number; text?: unknown } }) => void this.onHlsError(hls, d));
    hls.loadSource(s.masterUrl);
    hls.attachMedia(v);
  }

  private async attachDrm(s: PlayStart, at: number): Promise<void> {
    this.drmHandle = await this.drmEngine!.attach(this.o.video, s.drm!, { origin: location.origin, bearer: () => this.o.transport.bearer(), startPosition: at });
  }

  private detach(): void {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.drmHandle) {
      this.drmHandle.destroy();
      this.drmHandle = null;
    }
  }

  private async onHlsError(hls: HlsLike, d: { fatal: boolean; type: string; details: string; response?: { code?: number; text?: unknown } }): Promise<void> {
    if (hls !== this.hls || this.snap.status !== 'ready') return;
    // a session's end said by a key or a playlist (409 / 410 with its code): stop at once, whatever hls.js would retry
    const code = codeOfBody(d.response?.text);
    const stop = stopOfCode(code);
    if (stop) return this.onStop(stop);
    if (!d.fatal) return;
    if (d.type === this.Hls!.ErrorTypes.MEDIA_ERROR && Date.now() - this.lastMediaRecover > MEDIA_RECOVER_GAP_MS) {
      this.lastMediaRecover = Date.now();
      hls.recoverMediaError();
      return;
    }
    // ask the session why (a beat answers the stop when the API ended it), then load again once or twice
    const answered = await this.beatNow();
    if (answered || this.snap.status !== 'ready') return;
    if (++this.networkRetries <= 2) {
      hls.startLoad(this.o.video.currentTime);
      return;
    }
    this.stopPlayer('network');
  }

  /* ------------------------------------------------------------------ the media element and the page */

  private listenOnce(): void {
    if (this.unlisten.length) return;
    const v = this.o.video;
    const on = (t: EventTarget, ev: string, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(ev, fn, opts);
      this.unlisten.push(() => t.removeEventListener(ev, fn, opts));
    };
    const buffered = (): number => {
      const b = v.buffered;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= v.currentTime + 0.25 && b.end(i) >= v.currentTime) return Math.max(0, b.end(i) - v.currentTime);
      return 0;
    };
    on(v, 'timeupdate', () => this.set({ time: v.currentTime, buffered: buffered() }));
    on(v, 'durationchange', () => Number.isFinite(v.duration) && v.duration > 0 && this.set({ duration: v.duration }));
    on(v, 'play', () => {
      this.set({ playing: true, ended: false });
      this.eventBeat();
    });
    on(v, 'pause', () => {
      this.set({ playing: false });
      this.eventBeat();
    });
    on(v, 'waiting', () => this.set({ waiting: true }));
    on(v, 'playing', () => this.set({ waiting: false, playing: true }));
    on(v, 'ratechange', () => this.set({ speed: v.playbackRate }));
    // the key route's window follows the last beat's position: say the new one before the keys are asked
    on(v, 'seeking', () => this.eventBeat(true));
    on(v, 'seeked', () => this.eventBeat());
    on(v, 'ended', () => {
      this.set({ ended: true, playing: false });
      this.eventBeat(true);
    });
    on(v, 'loadedmetadata', () => this.place());
    on(v, 'contextmenu', (e) => e.preventDefault());
    on(document, 'visibilitychange', () => {
      this.eventBeat(true);
      if (document.visibilityState === 'visible') this.checkRenew();
    });
    const fsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fs = (document.fullscreenElement ?? doc.webkitFullscreenElement ?? null) === this.o.container;
      this.set({ fullscreen: fs });
      this.place();
      this.tamper?.check();
    };
    on(document, 'fullscreenchange', fsChange);
    on(document, 'webkitfullscreenchange', fsChange);
    on(window, 'pagehide', () => this.endSession());
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => this.place());
      ro.observe(this.o.container);
      this.unlisten.push(() => ro.disconnect());
    }
  }

  private startTimers(): void {
    if (this.timers.length) return;
    this.timers.push(setInterval(() => void this.beatNow(), (this.session?.heartbeatSec ?? 30) * 1000));
    this.timers.push(setInterval(() => this.tickWatermark(), WATERMARK_TICK_MS));
    this.timers.push(setInterval(() => this.checkRenew(), RENEW_CHECK_MS));
    this.timers.push(setInterval(() => this.checkStall(), STALL_TICK_MS));
  }

  private stopTimers(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /* ------------------------------------------------------------------ beats */

  private reading() {
    const v = this.o.video;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return {
      pos: v.currentTime,
      playing: !v.paused && !v.ended,
      level: renditionOf(this.snap.playingHeight ?? (v.videoHeight || null)),
      buffered: this.snap.buffered,
      visible: document.visibilityState === 'visible',
      fullscreen: (document.fullscreenElement ?? doc.webkitFullscreenElement ?? null) === this.o.container || this.snap.pseudoFullscreen,
    };
  }

  /** An event beat: at once when none is in flight (coalesced otherwise: the latest position wins). */
  private eventBeat(urgent = false): void {
    if (this.snap.status !== 'ready') return;
    if (!urgent && Date.now() - this.lastEventBeat < BEAT_EVENT_GAP_MS) {
      this.beatAgain = true;
      return;
    }
    this.lastEventBeat = Date.now();
    void this.beatNow();
  }

  /** One beat; true when its answer stopped (or restarted) the player. */
  private async beatNow(): Promise<boolean> {
    const s = this.session;
    if (!s || this.snap.status !== 'ready') return false;
    if (this.inFlight) {
      this.beatAgain = true;
      return false;
    }
    this.inFlight = true;
    const taken = this.ledger.take();
    let stop: LrnStopReason | null = null;
    try {
      const a = await this.o.transport.beat(s.sessionId, beatBody(this.reading(), taken));
      stop = stopOfAnswer(a);
    } catch (e) {
      taken.restore();
      stop = stopOfCode(codeOf(e));
    } finally {
      this.inFlight = false;
    }
    if (s !== this.session) return false;
    if (stop) {
      await this.onStop(stop);
      return true;
    }
    if (this.beatAgain) {
      this.beatAgain = false;
      this.lastEventBeat = Date.now();
      void this.beatNow();
    }
    return false;
  }

  /** The API's stop: `expired` restarts transparently (a few times), every other one stops the player. */
  private async onStop(reason: LrnStopReason): Promise<void> {
    if (reason === 'expired' && document.visibilityState === 'visible' && restartAllowed(this.restarts, Date.now())) {
      this.restarts.push(Date.now());
      await this.renew();
      return;
    }
    this.stopPlayer(reason);
  }

  private stopPlayer(reason: LrnStopReason): void {
    const v = this.o.video;
    try {
      v.pause();
    } catch {
      /* nothing playing */
    }
    this.detach();
    if (this.snap.engine === 'native') {
      v.removeAttribute('src');
      v.load();
    }
    this.stopTimers();
    this.tamper?.stop();
    const ended = reason === 'taken_over' || reason === 'revoked' || reason === 'tamper' || reason === 'limit' || reason === 'expired';
    if (!ended) this.endSession();
    else this.session = null;
    this.set({ status: 'stopped', stop: reason, playing: false, waiting: false });
  }

  /**
   * A stalled clock: playing, enough data (readyState ≥ 3, buffer ahead) or a seek that does not end — the position has not moved for
   * 3 s (WebKit's MSE / MMS pipeline does this now and then at the start: the clock held at ~0.2 s). Nudged twice (0.3 s,
   * then 1 s, inside the buffer: a seek restarts the pipeline), then paused and played again; hls.js's gap controller
   * covers holes. Counted in the snapshot (`nudges`).
   */
  private checkStall(): void {
    const v = this.o.video;
    const now = Date.now();
    let ahead = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.25 && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime;
    // a seek that never completes counts too (WebKit: `seeking` stays true at the start's ~0.1 s jump)
    if (this.snap.status !== 'ready' || v.paused || v.ended || (!v.seeking && v.readyState < 3) || ahead < 1 || v.currentTime !== this.stall.t) {
      this.stall = { at: now, t: v.currentTime, tries: v.currentTime === this.stall.t ? this.stall.tries : 0 };
      return;
    }
    if (now - this.stall.at < STALL_MS) return;
    this.stall = { at: now, t: v.currentTime, tries: this.stall.tries + 1 };
    this.set({ nudges: this.snap.nudges + 1 });
    if (this.stall.tries <= 2) {
      // a hundredth of a second is not enough for WebKit: a third, then a full second (inside the buffer)
      v.currentTime = Math.min(v.currentTime + (this.stall.tries === 1 ? 0.3 : 1), v.currentTime + ahead - 0.1);
      return;
    }
    this.stall.tries = 0;
    v.pause();
    void this.playNow();
  }

  /* ------------------------------------------------------------------ renewal (6 h) */

  private checkRenew(): void {
    const s = this.session;
    if (s && this.snap.status === 'ready' && renewDue(s.expiresAt, Date.now())) void this.renew();
  }

  /** A new session at the same position (a new watermark code); the old one ends. */
  private async renew(): Promise<void> {
    if (this.renewing || this.destroyed) return;
    this.renewing = true;
    const v = this.o.video;
    const at = v.currentTime;
    const wasPlaying = !v.paused && !v.ended;
    const old = this.session;
    try {
      const s = await this.o.transport.start({ client: this.snap.engine === 'native' ? 'native' : 'mse' });
      if (this.destroyed) {
        this.o.transport.end(s.sessionId, at);
        return;
      }
      if (old) this.o.transport.end(old.sessionId, at);
      this.detach();
      this.useSession(s);
      if (s.drm && this.drmEngine) await this.attachDrm(s, at);
      else this.attach(this.snap.engine === 'native' ? 'native' : 'hls', s, at);
      if (this.snap.status !== 'ready') {
        this.set({ status: 'ready', stop: null });
        this.startTimers();
        this.tamper?.start();
      }
      if (wasPlaying) await this.playNow();
    } catch (e) {
      const stop = stopOfCode(codeOf(e));
      if (stop && stop !== 'expired') this.stopPlayer(stop);
      else this.fail(e);
    } finally {
      this.renewing = false;
    }
  }

  /* ------------------------------------------------------------------ the watermark */

  private tickWatermark(): void {
    const now = new Date();
    const s = this.session;
    if (s) {
      const lines = watermarkLines(s.watermark, now);
      if (lines.join('\n') !== this.lines.join('\n')) this.lines = lines;
    }
    this.place();
    // developer tools: counted, never blocking (false positives are common)
    if (!this.devtoolsSeen && (window.outerWidth - window.innerWidth > 220 || window.outerHeight - window.innerHeight > 280) && window.outerWidth > 0) {
      this.devtoolsSeen = true;
      this.ledger.event('devtools');
    }
  }

  /**
   * The overlay where the schedule says, on the PICTURE (letterboxing left out), with its own text. Values are compared
   * with what the element HOLDS (not with what was written last), so whatever moved or re-wrote it is put back — it
   * cannot be dragged away; only a change is written (the tamper observer then sees the player's own writes only).
   */
  place(): void {
    const { overlay, video, container } = this.o;
    if (!this.motion) return;
    if (overlay.textContent !== this.lines.join('') || overlay.children.length !== this.lines.length) {
      overlay.replaceChildren(...this.lines.map((l) => {
        const span = document.createElement('span');
        span.textContent = l;
        return span;
      }));
    }
    const c = container.getBoundingClientRect();
    const r = video.getBoundingClientRect();
    const pic = pictureBox({ left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height }, video.videoWidth, video.videoHeight);
    const st = this.motion.at(Date.now() - this.sessionStartedAt);
    const font = `${Math.round(Math.min(18, Math.max(14, pic.width / 45)))}px`;
    if (overlay.style.fontSize !== font) overlay.style.fontSize = font;
    const ow = overlay.offsetWidth;
    const oh = overlay.offsetHeight;
    const left = `${Math.round(pic.left + st.x * Math.max(0, pic.width - ow))}px`;
    const top = `${Math.round(pic.top + st.y * Math.max(0, pic.height - oh))}px`;
    const opacity = String(st.opacity);
    if (overlay.style.left !== left) overlay.style.left = left;
    if (overlay.style.top !== top) overlay.style.top = top;
    if (overlay.style.opacity !== opacity) overlay.style.opacity = opacity;
    if (st.flash !== overlay.hasAttribute('data-flash')) {
      if (st.flash) overlay.setAttribute('data-flash', '');
      else overlay.removeAttribute('data-flash');
    }
  }

  private async onTamper(reasons: TamperReason[]): Promise<void> {
    if (this.snap.status !== 'ready') return;
    try {
      this.o.video.pause();
    } catch {
      /* nothing playing */
    }
    this.ledger.event('tamper');
    // the beat carries the event: the API ends the session (its answer, or not, the player stops here)
    this.inFlight = false;
    await this.beatNow();
    if (this.snap.status === 'ready') this.stopPlayer('tamper');
    void reasons;
  }

  /* ------------------------------------------------------------------ the controls */

  toggle(): void {
    const v = this.o.video;
    if (this.snap.status !== 'ready') return;
    if (v.paused || v.ended) void this.playNow();
    else v.pause();
  }

  seekTo(sec: number): void {
    const v = this.o.video;
    if (this.snap.status !== 'ready') return;
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : this.snap.duration;
    v.currentTime = Math.min(Math.max(0, sec), Math.max(0, d - 0.25));
  }

  skip(delta: number): void {
    this.seekTo(this.o.video.currentTime + delta);
  }

  setSpeed(rate: number): void {
    this.o.video.playbackRate = rate;
  }

  /** -1: automatic; else a level's index (switches at once). */
  setLevel(index: number): void {
    if (!this.hls) return;
    this.hls.currentLevel = index;
    this.set({ level: index });
  }

  async toggleFullscreen(): Promise<void> {
    const c = this.o.container as HTMLElement & { webkitRequestFullscreen?: () => void };
    const doc = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
    const current = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (this.snap.pseudoFullscreen) return this.set({ pseudoFullscreen: false });
    try {
      if (current) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else doc.webkitExitFullscreen?.();
        return;
      }
      if (c.requestFullscreen) await c.requestFullscreen({ navigationUI: 'hide' });
      else if (c.webkitRequestFullscreen) c.webkitRequestFullscreen();
      else this.set({ pseudoFullscreen: true });
    } catch {
      // refused (an iPhone: no element fullscreen) — the container fills the screen by CSS instead
      this.set({ pseudoFullscreen: !current });
    }
  }

  /** A new session after a stop (e.g. «المشاهدة على هذا الجهاز» after a takeover). */
  async restart(): Promise<void> {
    if (this.destroyed) return;
    this.set({ status: 'idle', stop: null, failure: null });
    await this.start();
  }

  /** count an event for the next beat (e.g. the UI saw something) */
  note(kind: BeatEvent): void {
    this.ledger.event(kind);
  }

  private endSession(): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.o.transport.end(s.sessionId, this.o.video.currentTime || 0);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopTimers();
    this.tamper?.stop();
    this.detach();
    this.endSession();
    for (const off of this.unlisten) off();
    this.unlisten = [];
  }
}
