/**
 * The camera scanner's logic, without Angular or the DOM (camera-scan.dialog.ts shows it; unit-tested with fakes in
 * camera-scanner.spec.ts):
 *  - the camera: `getUserMedia` with the back camera preferred (`facingMode: environment`), the camera picked last in
 *    this session when there is one; «تبديل الكاميرا» goes through the cameras when there is more than one; the torch
 *    when the track offers it;
 *  - frames from the framing box go to the decoder (scan-decoder.ts: native BarcodeDetector or ZXing), one at a time;
 *    a native detector that throws is swapped for ZXing once;
 *  - a read: the same text within READ_GATE_MS of the last accepted one is ignored (the card is still in front of the
 *    camera when the scanner is opened again), else a short vibration, every track stopped, `result(text)`;
 *  - every track is stopped on close (cancel, Esc, the page going away) and while the page is hidden (it starts again when
 *    the page is shown while the scanner is still open);
 *  - why it cannot start, as a code the dialog translates (cameraErrorCode). Nothing here throws to the caller.
 */
import type { FrameDecoder, ScanFrame } from './scan-decoder';

export type CameraErrorCode = 'denied' | 'noCamera' | 'busy' | 'insecure' | 'unsupported' | 'failed';
export type ScannerPhase = 'idle' | 'starting' | 'live' | 'paused' | 'error' | 'done' | 'closed';

/** What the dialog shows. */
export interface ScannerView {
  readonly phase: ScannerPhase;
  readonly error: CameraErrorCode | null;
  /** cameras of this device (known once one is running; «تبديل الكاميرا» from 2) */
  readonly cameras: number;
  /** 'none' when the camera has no torch */
  readonly torch: 'none' | 'off' | 'on';
  /** the running camera faces the user (its picture is mirrored) */
  readonly mirrored: boolean;
  readonly decoder: FrameDecoder['kind'] | null;
}

/** The same text again within this long is the same scan (ms). */
export const READ_GATE_MS = 1500;
/** Pause between two decodes: the native detector is cheap; ZXing waits at least as long as its last decode took. */
export const NATIVE_GAP_MS = 60;
export const ZXING_MIN_GAP_MS = 100;
/** No frame yet (the video is still starting): look again after this. */
export const NO_FRAME_MS = 100;
/** The vibration of a read (ms). */
export const VIBRATE_MS = 60;

/* ---------------------------------------------------------------- the browser's parts (structural, so fakes fit) */

export interface TrackLike {
  readonly kind?: string;
  stop(): void;
  getSettings?(): { deviceId?: string; facingMode?: string };
  getCapabilities?(): Record<string, unknown>;
  applyConstraints?(constraints: unknown): Promise<void>;
}
export interface StreamLike {
  getTracks(): TrackLike[];
  getVideoTracks?(): TrackLike[];
}
export interface MediaDevicesLike {
  getUserMedia?(constraints: unknown): Promise<StreamLike>;
  enumerateDevices?(): Promise<readonly { kind: string; deviceId: string }[]>;
}

/** The video element and the canvas the frames are drawn into. */
export interface FrameGrabber {
  /** show the stream (srcObject + play); resolves when frames can be grabbed */
  attach(stream: StreamLike): Promise<void>;
  /** let the video go (no stream) */
  detach(): void;
  /** the framed part of the current frame, null while none is ready */
  grab(): ScanFrame | null;
}

/** The camera chosen in this session (kept between two openings of the scanner). */
export interface CameraMemory {
  deviceId: string | null;
}

export interface ScannerEnv {
  /** window.isSecureContext: browsers give the camera to https (and localhost) pages only */
  readonly secure: boolean;
  readonly media: MediaDevicesLike | null | undefined;
  /** the decoder to use (pickDecoder) and the JS one (when the native one breaks) */
  readonly decoder: () => Promise<FrameDecoder>;
  readonly fallback: () => Promise<FrameDecoder>;
  readonly grabber: FrameGrabber;
  readonly gate: ReadGate;
  readonly memory?: CameraMemory;
  readonly vibrate?: (ms: number) => void;
  /** the page's visibility: hidden() now, and a listener (returns its removal) */
  readonly visibility?: { hidden(): boolean; listen(fn: () => void): () => void };
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface ScannerHooks {
  change(view: ScannerView): void;
  result(text: string): void;
}

/* ---------------------------------------------------------------- pure helpers */

/** Why getUserMedia failed (a DOMException's name, old Chrome names included). */
export function cameraErrorCode(e: unknown): CameraErrorCode {
  const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError': // the camera blocked for the page (permissions policy, the browser's settings)
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'noCamera';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    case 'NotSupportedError': // no media capture in this browser (a headless or locked-down one)
      return 'unsupported';
    default:
      return 'failed';
  }
}

/** Why the camera cannot even be asked for: not https, or no getUserMedia (an old or locked-down browser). */
export function cameraPreflight(secure: boolean, media: MediaDevicesLike | null | undefined): CameraErrorCode | null {
  if (!secure) return 'insecure';
  if (typeof media?.getUserMedia !== 'function') return 'unsupported';
  return null;
}

/** The constraints of a start: a camera picked by hand (exact), the session's camera (ideal), else the back one. */
export function cameraConstraints(device: { id: string; exact: boolean } | null): { video: Record<string, unknown>; audio: false } {
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
  if (device) return { video: { deviceId: device.exact ? { exact: device.id } : { ideal: device.id }, ...size }, audio: false };
  return { video: { facingMode: { ideal: 'environment' }, ...size }, audio: false };
}

/** Ignores the same text read again within `windowMs` of the last accepted read. */
export class ReadGate {
  private last: string | null = null;
  private at = Number.NEGATIVE_INFINITY;

  constructor(readonly windowMs = READ_GATE_MS) {}

  accept(text: string, now: number): boolean {
    if (text === this.last && now - this.at < this.windowMs) return false;
    this.last = text;
    this.at = now;
    return true;
  }
}

const videoTrack = (s: StreamLike | null): TrackLike | null =>
  (s?.getVideoTracks?.()[0] ?? s?.getTracks().find((t) => t.kind === 'video' || t.kind === undefined) ?? null);

/* ---------------------------------------------------------------- the scanner */

export class CameraScanner {
  private view: ScannerView = { phase: 'idle', error: null, cameras: 0, torch: 'none', mirrored: false, decoder: null };
  private stream: StreamLike | null = null;
  private decoder: FrameDecoder | null = null;
  private decoderLoad: Promise<FrameDecoder> | null = null;
  /** a start, a pause or a close cancels what an earlier start is still waiting for */
  private gen = 0;
  private timer: unknown = null;
  private decoding = false;
  /** a camera picked with «تبديل الكاميرا» (exact) */
  private picked: string | null = null;
  private readonly unlisten: (() => void) | null;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly env: ScannerEnv, private readonly hooks: ScannerHooks) {
    this.now = env.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.setTimer = env.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = env.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.unlisten = env.visibility?.listen(() => this.onVisibility()) ?? null;
  }

  get state(): ScannerView {
    return this.view;
  }

  /** Open the camera (again: «إعادة المحاولة», the page shown again). */
  async start(): Promise<void> {
    const phase = this.view.phase;
    if (phase === 'closed' || phase === 'done') return;
    const gen = ++this.gen;
    this.stopStream();
    const blocked = cameraPreflight(this.env.secure, this.env.media);
    if (blocked) {
      this.set({ phase: 'error', error: blocked });
      return;
    }
    if (this.env.visibility?.hidden()) {
      this.set({ phase: 'paused', error: null });
      return;
    }
    this.set({ phase: 'starting', error: null, torch: 'none' });
    // the decoder's chunk loads while the user answers the permission prompt
    const decoder = this.loadDecoder();
    decoder.catch(() => undefined);
    let stream: StreamLike;
    try {
      const memory = this.env.memory?.deviceId ?? null;
      const device = this.picked ? { id: this.picked, exact: true } : memory ? { id: memory, exact: false } : null;
      stream = await this.env.media!.getUserMedia!(cameraConstraints(device));
    } catch (e) {
      if (gen === this.gen) this.fail(cameraErrorCode(e));
      return;
    }
    if (gen !== this.gen) {
      stopTracks(stream); // closed (or restarted) while the prompt was open
      return;
    }
    this.stream = stream;
    try {
      await this.env.grabber.attach(stream);
      if (gen !== this.gen) return;
      this.decoder = this.decoder ?? (await decoder);
    } catch {
      if (gen === this.gen) this.fail('failed');
      return;
    }
    if (gen !== this.gen) return;

    const track = videoTrack(stream);
    const settings = track?.getSettings?.() ?? {};
    if (settings.deviceId && this.env.memory) this.env.memory.deviceId = settings.deviceId;
    const torch = safe(() => track?.getCapabilities?.()?.['torch'] === true, false) ? 'off' : 'none';
    this.set({ phase: 'live', error: null, torch, mirrored: settings.facingMode === 'user', decoder: this.decoder.kind });
    this.schedule(0);
    const cameras = await this.countCameras();
    if (gen === this.gen) this.set({ cameras });
  }

  /** The next camera of this device («تبديل الكاميرا»). */
  async switchCamera(): Promise<void> {
    if (this.view.phase !== 'live' && this.view.phase !== 'error') return;
    const ids = await this.cameraIds();
    if (ids.length < 2) return;
    const current = this.picked ?? safe(() => videoTrack(this.stream)?.getSettings?.()?.deviceId, undefined) ?? this.env.memory?.deviceId ?? null;
    const at = current ? ids.indexOf(current) : -1;
    this.picked = ids[(at + 1) % ids.length]!;
    await this.start();
  }

  /** The torch on or off (only when the camera offers it). */
  async setTorch(on: boolean): Promise<void> {
    const track = videoTrack(this.stream);
    if (this.view.phase !== 'live' || this.view.torch === 'none' || !track?.applyConstraints) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] });
      if (videoTrack(this.stream) === track) this.set({ torch: on ? 'on' : 'off' });
    } catch {
      // the camera refused: the button stays as it was
    }
  }

  /** Stop for good: every track stopped, nothing scheduled, the page's listener removed. Safe to call twice. */
  close(): void {
    if (this.view.phase === 'closed') return;
    this.gen++;
    this.stopStream();
    this.env.grabber.detach();
    this.unlisten?.();
    this.set({ phase: 'closed' });
  }

  /* ---------------------------------------------------------------- the loop */

  private schedule(ms: number): void {
    this.cancelTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.tick();
    }, ms);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.view.phase !== 'live' || this.decoding || !this.decoder) return;
    const gen = this.gen;
    let frame: ScanFrame | null = null;
    try {
      frame = this.env.grabber.grab();
    } catch {
      frame = null;
    }
    if (!frame) {
      this.schedule(NO_FRAME_MS);
      return;
    }
    const decoder = this.decoder;
    const t0 = this.now();
    let text: string | null = null;
    this.decoding = true;
    try {
      text = await decoder.decode(frame);
    } catch {
      text = null;
      if (decoder.kind === 'native' && !(await this.useFallback(gen))) return;
    } finally {
      this.decoding = false;
    }
    if (gen !== this.gen || this.view.phase !== 'live') return;
    if (text && this.env.gate.accept(text, this.now())) {
      this.finish(text);
      return;
    }
    const took = this.now() - t0;
    this.schedule(decoder.kind === 'native' ? NATIVE_GAP_MS : Math.max(ZXING_MIN_GAP_MS, Math.round(took)));
  }

  /** The native detector broke: ZXing from now on. False when even that cannot load (the scanner shows an error). */
  private async useFallback(gen: number): Promise<boolean> {
    try {
      const next = await this.env.fallback();
      if (gen !== this.gen) return false;
      this.decoder = next;
      this.decoderLoad = Promise.resolve(next);
      this.set({ decoder: next.kind });
      return true;
    } catch {
      if (gen === this.gen) this.fail('failed');
      return false;
    }
  }

  private finish(text: string): void {
    this.gen++;
    this.stopStream();
    try {
      this.env.vibrate?.(VIBRATE_MS);
    } catch {
      // no vibration here
    }
    this.set({ phase: 'done' });
    this.hooks.result(text);
  }

  /* ---------------------------------------------------------------- helpers */

  private loadDecoder(): Promise<FrameDecoder> {
    if (!this.decoderLoad) {
      this.decoderLoad = this.env.decoder();
      // a failed load is tried again on the next start
      this.decoderLoad.catch(() => {
        this.decoderLoad = null;
      });
    }
    return this.decoderLoad;
  }

  private async cameraIds(): Promise<string[]> {
    try {
      const list = (await this.env.media?.enumerateDevices?.()) ?? [];
      return [...new Set(list.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId))];
    } catch {
      return [];
    }
  }

  private async countCameras(): Promise<number> {
    return Math.max(1, (await this.cameraIds()).length);
  }

  private onVisibility(): void {
    const hidden = this.env.visibility?.hidden() ?? false;
    const phase = this.view.phase;
    if (hidden && (phase === 'live' || phase === 'starting')) {
      this.gen++;
      this.stopStream();
      this.set({ phase: 'paused' });
    } else if (!hidden && phase === 'paused') {
      void this.start();
    }
  }

  private fail(error: CameraErrorCode): void {
    this.stopStream();
    this.set({ phase: 'error', error });
  }

  private stopStream(): void {
    this.cancelTimer();
    const s = this.stream;
    this.stream = null;
    if (s) {
      stopTracks(s);
      this.env.grabber.detach();
    }
    if (this.view.torch !== 'none') this.view = { ...this.view, torch: 'none' };
  }

  private set(patch: Partial<ScannerView>): void {
    this.view = { ...this.view, ...patch };
    this.hooks.change(this.view);
  }
}

function stopTracks(s: StreamLike): void {
  for (const t of s.getTracks()) {
    try {
      t.stop();
    } catch {
      // already stopped
    }
  }
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
