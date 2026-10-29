/**
 * The camera scanner's logic (camera-scanner.ts) with a fake camera, decoder and clock: a read stops every track and
 * answers once; the same code again within 1.5 s is ignored (across openings); close, a hidden page and a late camera
 * never leave a track running; why the camera did not start; «تبديل الكاميرا»; the torch; a broken native detector
 * swapped for ZXing.
 */
import { describe, expect, it } from 'vitest';
import {
  CameraScanner, ReadGate, VIBRATE_MS, cameraConstraints, cameraErrorCode, cameraPreflight,
  type CameraMemory, type MediaDevicesLike, type ScannerEnv, type ScannerView,
} from './camera-scanner';
import type { FrameDecoder, ScanFrame } from './scan-decoder';

class FakeTrack {
  readonly kind = 'video';
  stopped = false;
  applied: unknown[] = [];
  constructor(readonly deviceId: string, readonly facingMode = 'environment', readonly torch = false) {}
  stop() {
    this.stopped = true;
  }
  getSettings() {
    return { deviceId: this.deviceId, facingMode: this.facingMode };
  }
  getCapabilities(): Record<string, unknown> {
    return this.torch ? { torch: true } : {};
  }
  async applyConstraints(c: unknown) {
    this.applied.push(c);
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks;
  }
}

const domError = (name: string) => Object.assign(new Error(name), { name });
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

interface Harness {
  scanner: CameraScanner;
  views: ScannerView[];
  results: string[];
  tracks: FakeTrack[];
  calls: unknown[];
  vibrations: number[];
  detached: () => number;
  /** run the scheduled decode ticks `n` times */
  tick(n?: number): Promise<void>;
  clock: { t: number };
  setHidden(h: boolean): void;
  pending: () => number;
}

interface Opts {
  reads?: (string | null | Error)[];
  devices?: { deviceId: string; facing?: string; torch?: boolean }[];
  gum?: (constraints: unknown) => Promise<FakeStream>;
  secure?: boolean;
  media?: MediaDevicesLike | null;
  decoderKind?: FrameDecoder['kind'];
  fallbackReads?: (string | null)[];
  gate?: ReadGate;
  memory?: CameraMemory;
}

function harness(o: Opts = {}): Harness {
  const views: ScannerView[] = [];
  const results: string[] = [];
  const tracks: FakeTrack[] = [];
  const calls: unknown[] = [];
  const vibrations: number[] = [];
  const devices = o.devices ?? [{ deviceId: 'back' }];
  const timers = new Map<number, () => void>();
  let nextId = 1;
  let detached = 0;
  let hidden = false;
  let onVis: (() => void) | null = null;
  const clock = { t: 0 };
  const reads = [...(o.reads ?? [])];
  const fallbackReads = [...(o.fallbackReads ?? [])];
  const frame: ScanFrame = { source: 'canvas', pixels: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) };

  const media: MediaDevicesLike = {
    getUserMedia: o.gum ?? (async (c: unknown) => {
      calls.push(c);
      const want = (c as { video: { deviceId?: { exact?: string; ideal?: string } } }).video.deviceId;
      const d = devices.find((x) => x.deviceId === (want?.exact ?? want?.ideal)) ?? devices[0]!;
      const t = new FakeTrack(d.deviceId, d.facing, d.torch);
      tracks.push(t);
      return new FakeStream([t]);
    }),
    enumerateDevices: async () => [...devices.map((d) => ({ kind: 'videoinput', deviceId: d.deviceId })), { kind: 'audioinput', deviceId: 'mic' }],
  };
  const decoder: FrameDecoder = {
    kind: o.decoderKind ?? 'zxing',
    decode: async () => {
      const r = reads.length ? reads.shift()! : null;
      if (r instanceof Error) throw r;
      return r;
    },
  };
  const fallback: FrameDecoder = { kind: 'zxing', decode: async () => (fallbackReads.length ? fallbackReads.shift()! : null) };
  const env: ScannerEnv = {
    secure: o.secure ?? true,
    media: o.media === undefined ? media : o.media,
    decoder: async () => decoder,
    fallback: async () => fallback,
    grabber: { attach: async () => undefined, detach: () => void detached++, grab: () => frame },
    gate: o.gate ?? new ReadGate(),
    memory: o.memory,
    vibrate: (ms) => void vibrations.push(ms),
    visibility: { hidden: () => hidden, listen: (fn) => ((onVis = fn), () => (onVis = null)) },
    now: () => clock.t,
    setTimer: (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimer: (h) => void timers.delete(h as number),
  };
  const scanner = new CameraScanner(env, { change: (v) => views.push(v), result: (t) => results.push(t) });
  return {
    scanner, views, results, tracks, calls, vibrations, clock,
    detached: () => detached,
    pending: () => timers.size,
    async tick(n = 1) {
      for (let i = 0; i < n; i++) {
        const fns = [...timers.values()];
        timers.clear();
        for (const fn of fns) fn();
        await flush();
      }
    },
    setHidden(h) {
      hidden = h;
      onVis?.();
    },
  };
}

describe('the camera scanner', () => {
  it('asks for the back camera; a read answers once, stops every track and vibrates', async () => {
    const h = harness({ reads: [null, null, 'ST00042'] });
    await h.scanner.start();
    expect(h.calls).toEqual([cameraConstraints(null)]);
    expect(cameraConstraints(null).video['facingMode']).toEqual({ ideal: 'environment' });
    expect(h.scanner.state).toMatchObject({ phase: 'live', error: null, cameras: 1, torch: 'none', decoder: 'zxing', mirrored: false });
    await h.tick(2);
    expect(h.results).toEqual([]);
    expect(h.tracks[0]!.stopped).toBe(false);
    await h.tick();
    expect(h.results).toEqual(['ST00042']);
    expect(h.tracks[0]!.stopped).toBe(true);
    expect(h.vibrations).toEqual([VIBRATE_MS]);
    expect(h.scanner.state.phase).toBe('done');
    // nothing more is decoded or answered
    await h.tick(3);
    expect(h.results).toEqual(['ST00042']);
    expect(h.pending()).toBe(0);
  });

  it('the same code again within 1.5 s is ignored — also when the scanner is opened again; another code is not', async () => {
    const gate = new ReadGate();
    const a = harness({ gate, reads: ['ST00042'] });
    await a.scanner.start();
    await a.tick();
    expect(a.results).toEqual(['ST00042']);

    const b = harness({ gate, reads: ['ST00042', 'ST00042', '9789770001236'] });
    b.clock.t = 1_000;
    await b.scanner.start();
    await b.tick(2); // the card still in front of the camera: ignored
    expect(b.results).toEqual([]);
    expect(b.tracks[0]!.stopped).toBe(false);
    await b.tick(); // a book
    expect(b.results).toEqual(['9789770001236']);

    const c = harness({ gate, reads: ['ST00042'] });
    c.clock.t = 1_000 + 1_500;
    await c.scanner.start();
    await c.tick();
    expect(c.results).toEqual(['ST00042']);

    const g = new ReadGate(1500);
    expect([g.accept('x', 0), g.accept('x', 1499), g.accept('y', 1499), g.accept('y', 2998), g.accept('y', 2999)]).toEqual([true, false, true, false, true]);
  });

  it('close (cancel, Esc, the page going away) stops every track and the loop; a camera that answers after close is stopped at once', async () => {
    const h = harness();
    await h.scanner.start();
    h.scanner.close();
    expect(h.tracks[0]!.stopped).toBe(true);
    expect(h.scanner.state.phase).toBe('closed');
    expect(h.pending()).toBe(0);
    expect(h.detached()).toBeGreaterThan(0);
    h.scanner.close(); // twice is fine
    await h.scanner.start(); // and never starts again
    expect(h.tracks).toHaveLength(1);

    let answer!: (s: FakeStream) => void;
    const late = new FakeTrack('back');
    const slow = harness({ gum: () => new Promise<FakeStream>((r) => (answer = r)) });
    const started = slow.scanner.start();
    expect(slow.scanner.state.phase).toBe('starting');
    slow.scanner.close(); // the permission prompt was still open
    answer(new FakeStream([late]));
    await started;
    expect(late.stopped).toBe(true);
    expect(slow.scanner.state.phase).toBe('closed');
    expect(slow.results).toEqual([]);
  });

  it('a hidden page stops the camera; shown again (still open) it starts again', async () => {
    const h = harness();
    await h.scanner.start();
    h.setHidden(true);
    expect(h.tracks[0]!.stopped).toBe(true);
    expect(h.scanner.state.phase).toBe('paused');
    expect(h.pending()).toBe(0);
    h.setHidden(false);
    await flush();
    expect(h.tracks).toHaveLength(2);
    expect(h.tracks[1]!.stopped).toBe(false);
    expect(h.scanner.state.phase).toBe('live');
    h.scanner.close();
    expect(h.tracks[1]!.stopped).toBe(true);
  });

  it('why the camera did not start: each browser error, http, no camera API; «إعادة المحاولة» tries again', async () => {
    const cases: [string, string][] = [
      ['NotAllowedError', 'denied'], ['PermissionDeniedError', 'denied'], ['SecurityError', 'denied'],
      ['NotFoundError', 'noCamera'], ['DevicesNotFoundError', 'noCamera'], ['OverconstrainedError', 'noCamera'],
      ['NotReadableError', 'busy'], ['TrackStartError', 'busy'], ['AbortError', 'busy'], ['NotSupportedError', 'unsupported'],
      ['TypeError', 'failed'],
    ];
    for (const [name, code] of cases) expect(cameraErrorCode(domError(name))).toBe(code);
    expect(cameraErrorCode('nope')).toBe('failed');
    expect(cameraErrorCode(null)).toBe('failed');
    expect(cameraPreflight(false, { getUserMedia: async () => new FakeStream([]) })).toBe('insecure');
    expect(cameraPreflight(true, undefined)).toBe('unsupported');
    expect(cameraPreflight(true, {})).toBe('unsupported');

    let refuse = true;
    const t = new FakeTrack('back');
    const h = harness({ gum: async () => { if (refuse) throw domError('NotAllowedError'); return new FakeStream([t]); } });
    await h.scanner.start();
    expect(h.scanner.state).toMatchObject({ phase: 'error', error: 'denied' });
    refuse = false;
    await h.scanner.start();
    expect(h.scanner.state).toMatchObject({ phase: 'live', error: null });

    const insecure = harness({ secure: false });
    await insecure.scanner.start();
    expect(insecure.scanner.state).toMatchObject({ phase: 'error', error: 'insecure' });
    expect(insecure.calls).toEqual([]);
    const old = harness({ media: null });
    await old.scanner.start();
    expect(old.scanner.state).toMatchObject({ phase: 'error', error: 'unsupported' });
  });

  it('«تبديل الكاميرا»: shown from two cameras, goes to the next one, the session remembers it', async () => {
    const memory: CameraMemory = { deviceId: null };
    const h = harness({ memory, devices: [{ deviceId: 'back' }, { deviceId: 'front', facing: 'user' }] });
    await h.scanner.start();
    expect(h.scanner.state.cameras).toBe(2);
    expect(memory.deviceId).toBe('back');
    await h.scanner.switchCamera();
    expect(h.calls[1]).toEqual(cameraConstraints({ id: 'front', exact: true }));
    expect(h.tracks[0]!.stopped).toBe(true);
    expect(h.scanner.state).toMatchObject({ phase: 'live', mirrored: true });
    expect(memory.deviceId).toBe('front');
    await h.scanner.switchCamera();
    expect(h.calls[2]).toEqual(cameraConstraints({ id: 'back', exact: true }));
    h.scanner.close();

    // opened again in this session: that camera first (ideal, so a camera unplugged since is no error)
    const again = harness({ memory, devices: [{ deviceId: 'back' }, { deviceId: 'front', facing: 'user' }] });
    await again.scanner.start();
    expect(again.calls[0]).toEqual(cameraConstraints({ id: 'back', exact: false }));
    again.scanner.close();

    const one = harness();
    await one.scanner.start();
    await one.scanner.switchCamera();
    expect(one.calls).toHaveLength(1);
  });

  it('the torch only when the camera has one', async () => {
    const h = harness({ devices: [{ deviceId: 'back', torch: true }] });
    await h.scanner.start();
    expect(h.scanner.state.torch).toBe('off');
    await h.scanner.setTorch(true);
    expect(h.tracks[0]!.applied).toEqual([{ advanced: [{ torch: true }] }]);
    expect(h.scanner.state.torch).toBe('on');
    await h.scanner.setTorch(false);
    expect(h.scanner.state.torch).toBe('off');

    const none = harness();
    await none.scanner.start();
    expect(none.scanner.state.torch).toBe('none');
    await none.scanner.setTorch(true);
    expect(none.tracks[0]!.applied).toEqual([]);
  });

  it('a native detector that throws is replaced by ZXing, which then reads', async () => {
    const h = harness({ decoderKind: 'native', reads: [new Error('NotSupportedError')], fallbackReads: [null, 'ST00042'] });
    await h.scanner.start();
    expect(h.scanner.state.decoder).toBe('native');
    await h.tick();
    expect(h.scanner.state).toMatchObject({ phase: 'live', decoder: 'zxing' });
    await h.tick(2);
    expect(h.results).toEqual(['ST00042']);
    expect(h.tracks[0]!.stopped).toBe(true);
  });
});
