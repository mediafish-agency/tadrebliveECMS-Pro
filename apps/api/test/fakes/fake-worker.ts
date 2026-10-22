/**
 * A stand-in for the transcoding worker (apps/transcode) speaking protocol v1 to the API (Phase 9b, L-V1; docs/PHASE9-
 * LMS-PLAN.md §4.6, §5.1; @ecms/shared WORKER_PATHS / worker-protocol.ts). Self-contained (node: built-ins only, type
 * syntax Node strips), so Node 22 runs it directly — for specs (import it) and e2e stacks (the CLI below):
 *
 *   node apps/api/test/fakes/fake-worker.ts --api http://127.0.0.1:3461 --token <worker token> [--host admin.ecms.localhost]
 *        [--source <dir of a clear HLS ladder: <rendition>/{init.mp4,NNNNN.m4s,clear.m3u8}>] [--once]
 *
 * It does what the real worker does to the API and the bucket — never ffmpeg: claim → (heartbeat) → probe → 16-byte
 * CSPRNG keys per 60-s group (PUT keys) → upload URLs → each segment ENCRYPTED exactly as the worker must (AES-128-CBC,
 * PKCS#7, the key of group floor((n − 1) / 10), IV = n as 16 big-endian bytes; init.mp4 and the poster clear) PUT to its
 * presigned URL with the signed headers → rendition (sizes, MD5s, durations) → poster → complete. The media is either
 * SYNTHETIC (random "segments": the API's checks only) or REAL (`clearLadderFromDir`: ffmpeg's clear CMAF output, e.g.
 * spike/s3/make-media.sh on p9b-spike) — then the result plays in hls.js like the real worker's.
 */
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Rendition = '1080p' | '720p' | '480p' | '360p';

export interface ClearRendition {
  init: Buffer;
  /** clear segments, n = index + 1 */
  segments: Buffer[];
  durations: number[];
  codecs: string;
  resolution: string;
  frameRate: number;
}

export interface FakeSource {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  rotation?: 0 | 90 | 180 | 270;
  vCodec: string;
  aCodec: string | null;
  /** what the "encoder" produced per rendition (the API's answer to the probe picks which are uploaded) */
  ladder: Partial<Record<Rendition, ClearRendition>>;
  poster: Buffer;
}

export interface ClaimedJobLike {
  id: number;
  leaseToken: string;
  leaseSec: number;
  kind: string;
  attempt: number;
  src: { url: string; bytes: number };
  limits: { maxDurationMs: number };
  ladderPlan: Rendition[];
  segmentSec: number;
  gopSec: number;
  keyGroupSegments: number;
  out: { prefix: string };
}

export interface FakeWorkerOptions {
  /** the API's origin (the console host in production) */
  api: string;
  token: string;
  workerId?: string;
  version?: string;
  /** extra request headers (a spec's test host) */
  headers?: Record<string, string>;
  /** how API calls go out (default: fetch to `api`); a spec may route them through node:http with a Host header */
  transport?: (method: string, path: string, headers: Record<string, string>, body: string | undefined) => Promise<{ status: number; text: string }>;
}

export interface CallResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** AES-128-CBC + PKCS#7 of one segment, IV = its sequence number as 16 big-endian bytes (RFC 8216 §5.2). */
export function encryptSegment(clear: Buffer, key: Buffer, n: number): Buffer {
  const iv = Buffer.alloc(16);
  iv.writeBigUInt64BE(BigInt(n), 8);
  const c = createCipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([c.update(clear), c.final()]);
}

export const md5Hex = (b: Buffer): string => createHash('md5').update(b).digest('hex');
const pad5 = (n: number): string => String(n).padStart(5, '0');

const LADDER_RES: Record<Rendition, string> = { '1080p': '1920x1080', '720p': '1280x720', '480p': '854x480', '360p': '640x360' };
/** H.264 High at LRN_LADDER's level per rendition (4.1 / 3.1 / 3.1 / 3.0 — 480p is 3.1: 854×480 at 30 fps is over 3.0's
 * macroblock rate) + AAC-LC: the CODECS the real worker reports. */
const LADDER_CODECS: Record<Rendition, string> = { '1080p': 'avc1.640029,mp4a.40.2', '720p': 'avc1.64001f,mp4a.40.2', '480p': 'avc1.64001f,mp4a.40.2', '360p': 'avc1.64001e,mp4a.40.2' };

/** A synthetic source: `seconds` long, random "segments" of `segBytes` per rendition up to `height`. */
export function syntheticSource(seconds: number, o: { height?: number; segBytes?: number; renditions?: Rendition[]; vCodec?: string } = {}): FakeSource {
  const height = o.height ?? 720;
  const renditions = o.renditions ?? (['1080p', '720p', '480p', '360p'] as Rendition[]);
  const count = Math.ceil(seconds / 6);
  const ladder: Partial<Record<Rendition, ClearRendition>> = {};
  for (const r of renditions) {
    ladder[r] = {
      init: randomBytes(700),
      segments: Array.from({ length: count }, () => randomBytes(o.segBytes ?? 1500)),
      durations: Array.from({ length: count }, (_, i) => (i < count - 1 ? 6 : seconds - 6 * (count - 1) || 6)),
      codecs: LADDER_CODECS[r], resolution: LADDER_RES[r], frameRate: 30,
    };
  }
  return { durationMs: Math.round(seconds * 1000), width: Math.round((height * 16) / 9), height, fps: 30, vCodec: o.vCodec ?? 'h264', aCodec: 'aac', ladder, poster: randomBytes(2048) };
}

/** A real clear ladder (ffmpeg's `-f hls -hls_segment_type fmp4 -start_number 1` output per rendition directory). */
export function clearLadderFromDir(dir: string, poster?: Buffer): FakeSource {
  const ladder: Partial<Record<Rendition, ClearRendition>> = {};
  let durationMs = 0;
  let height = 0;
  for (const r of ['1080p', '720p', '480p', '360p'] as Rendition[]) {
    let names: string[];
    try {
      names = readdirSync(join(dir, r));
    } catch {
      continue;
    }
    const m3u8 = readFileSync(join(dir, r, 'clear.m3u8'), 'utf8').split('\n');
    const durations = m3u8.filter((l) => l.startsWith('#EXTINF:')).map((l) => Number(l.slice(8).split(',')[0]));
    const segs = names.filter((f) => /^\d{5}\.m4s$/.test(f)).sort();
    ladder[r] = {
      init: readFileSync(join(dir, r, 'init.mp4')), segments: segs.map((f) => readFileSync(join(dir, r, f))), durations,
      codecs: LADDER_CODECS[r], resolution: LADDER_RES[r], frameRate: 30,
    };
    durationMs = Math.max(durationMs, Math.round(durations.reduce((a, b) => a + b, 0) * 1000));
    height = Math.max(height, Number(LADDER_RES[r].split('x')[1]));
  }
  return { durationMs, width: Math.round((height * 16) / 9), height, fps: 30, vCodec: 'h264', aCodec: 'aac', ladder, poster: poster ?? randomBytes(4096) };
}

export interface ProcessResult {
  job: ClaimedJobLike;
  ladder: Rendition[];
  keyGroups: number;
  keys: Buffer[];
  /** the encrypted bytes uploaded, by path (`720p/00001.m4s`) */
  uploaded: Map<string, Buffer>;
}

export class FakeWorker {
  readonly workerId: string;
  readonly version: string;
  /** every call made: method, path, status (no token, no URL query) */
  readonly calls: { method: string; path: string; status: number }[] = [];

  private readonly o: FakeWorkerOptions;

  constructor(o: FakeWorkerOptions) {
    this.o = o;
    this.workerId = o.workerId ?? 'fake1';
    this.version = o.version ?? '1.0.0';
  }

  async call(method: string, path: string, body?: unknown, o: { token?: string; workerHeader?: string } = {}): Promise<CallResult> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${o.token ?? this.o.token}`, 'x-ecms-worker': o.workerHeader ?? `${this.workerId}/${this.version}`, ...(this.o.headers ?? {}),
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const res = this.o.transport
      ? await this.o.transport(method, path, headers, payload)
      : await fetch(`${this.o.api}${path}`, { method, headers, body: payload }).then(async (r) => ({ status: r.status, text: await r.text() }));
    const text = res.text;
    this.calls.push({ method, path, status: res.status });
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }

  config(): Promise<CallResult> {
    return this.call('GET', '/api/worker/v1/config');
  }

  claim(capacity: Partial<{ freeDiskBytes: number; memAvailBytes: number; load1: number; ffmpeg: string }> = {}): Promise<CallResult> {
    return this.call('POST', '/api/worker/v1/claim', {
      capacity: { freeDiskBytes: 100 * 1024 ** 3, memAvailBytes: 2 * 1024 ** 3, load1: 0.2, ffmpeg: '6.1.1', ...capacity }, kinds: ['transcode'],
    });
  }

  heartbeat(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, b: { stage?: string; rendition?: Rendition; progress?: number; paused?: boolean; pauseReason?: string; needSrcUrl?: boolean; activeSec?: number } = {}): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/heartbeat`, {
      leaseToken: job.leaseToken, stage: b.stage ?? 'encode', progress: b.progress ?? 0.1, paused: b.paused ?? false,
      ...(b.rendition ? { rendition: b.rendition } : {}), ...(b.pauseReason ? { pauseReason: b.pauseReason } : {}), ...(b.needSrcUrl ? { needSrcUrl: true } : {}),
      ...(b.activeSec !== undefined ? { activeSec: b.activeSec } : {}),
    });
  }

  probe(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, s: Pick<FakeSource, 'durationMs' | 'width' | 'height' | 'fps' | 'rotation' | 'vCodec' | 'aCodec'>): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/probe`, {
      leaseToken: job.leaseToken, durationMs: s.durationMs, width: s.width, height: s.height, fps: s.fps, rotation: s.rotation ?? 0,
      vCodec: s.vCodec, aCodec: s.aCodec, hasAudio: s.aCodec !== null,
    });
  }

  putKeys(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, keys: readonly Buffer[]): Promise<CallResult> {
    return this.call('PUT', `/api/worker/v1/jobs/${job.id}/keys`, { leaseToken: job.leaseToken, groups: keys.map((k, no) => ({ no, key: k.toString('base64') })) });
  }

  uploadUrls(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, paths: readonly string[]): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/upload-urls`, { leaseToken: job.leaseToken, paths });
  }

  rendition(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, b: Record<string, unknown>): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/rendition`, { leaseToken: job.leaseToken, ...b });
  }

  complete(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, posterBytes: number): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/complete`, { leaseToken: job.leaseToken, poster: { bytes: posterBytes } });
  }

  fail(job: Pick<ClaimedJobLike, 'id' | 'leaseToken'>, code: string, retryable: boolean, detail = 'fake failure'): Promise<CallResult> {
    return this.call('POST', `/api/worker/v1/jobs/${job.id}/fail`, { leaseToken: job.leaseToken, code, retryable, detail });
  }

  /** PUT bytes to presigned URLs (4 in flight, as the worker); throws on a non-2xx. */
  async putAll(urls: { path: string; url: string; headers: Record<string, string> }[], bytesOf: (path: string) => Buffer): Promise<void> {
    let next = 0;
    const run = async () => {
      while (next < urls.length) {
        const u = urls[next++]!;
        const body = bytesOf(u.path);
        const res = await fetch(u.url, { method: 'PUT', headers: u.headers, body: new Uint8Array(body) });
        if (!res.ok) throw new Error(`PUT ${u.path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
      }
    };
    await Promise.all(Array.from({ length: 4 }, run));
  }

  /**
   * Process the claimed job end to end (see the module comment). `stopAfter` leaves the job mid-way (a spec's crash /
   * lease loss); `keys` replaces the CSPRNG keys (a spec's conflict).
   */
  async process(job: ClaimedJobLike, src: FakeSource, o: { stopAfter?: 'probe' | 'keys' | 'upload' | 'rendition'; keys?: Buffer[] } = {}): Promise<ProcessResult> {
    const ok = (r: CallResult, what: string) => {
      if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await this.heartbeat(job, { stage: 'download', progress: 0 });
    const probed = ok(await this.probe(job, src), 'probe') as { ladder: Rendition[]; keyGroups: number };
    const out: ProcessResult = { job, ladder: probed.ladder, keyGroups: probed.keyGroups, keys: [], uploaded: new Map() };
    if (o.stopAfter === 'probe') return out;
    out.keys = o.keys ?? Array.from({ length: probed.keyGroups }, () => randomBytes(16));
    ok(await this.putKeys(job, out.keys), 'keys');
    if (o.stopAfter === 'keys') return out;
    for (const r of probed.ladder) {
      const c = src.ladder[r];
      if (!c) throw new Error(`the source has no ${r}`);
      await this.heartbeat(job, { stage: 'encode', rendition: r, progress: 0.5 });
      const files = new Map<string, Buffer>([[`${r}/init.mp4`, c.init]]);
      c.segments.forEach((seg, i) => files.set(`${r}/${pad5(i + 1)}.m4s`, encryptSegment(seg, out.keys[Math.floor(i / 10)]!, i + 1)));
      const paths = [...files.keys()];
      for (let i = 0; i < paths.length; i += 200) {
        const urls = ok(await this.uploadUrls(job, paths.slice(i, i + 200)), 'upload-urls').urls as { path: string; url: string; headers: Record<string, string> }[];
        await this.putAll(urls, (p) => files.get(p)!);
      }
      for (const [p, b] of files) out.uploaded.set(p, b);
      if (o.stopAfter === 'upload') return out;
      const segs = c.segments.map((_, i) => files.get(`${r}/${pad5(i + 1)}.m4s`)!);
      const totalBits = segs.reduce((t, b) => t + b.length * 8, 0);
      const totalDur = c.durations.reduce((t, d) => t + d, 0);
      const peak = Math.max(...segs.map((b, i) => (b.length * 8) / (c.durations[i] || 6)));
      ok(await this.rendition(job, {
        name: r, bandwidth: Math.max(1, Math.round(peak)), avgBandwidth: Math.max(1, Math.round(totalBits / (totalDur || 1))), codecs: c.codecs,
        resolution: c.resolution, frameRate: c.frameRate, init: { bytes: c.init.length },
        segments: segs.map((b, i) => ({ n: i + 1, dur: c.durations[i] ?? 6, bytes: b.length, md5: md5Hex(b) })),
      }), 'rendition');
    }
    if (o.stopAfter === 'rendition') return out;
    const posterUrls = ok(await this.uploadUrls(job, ['poster.jpg']), 'upload-urls').urls as { path: string; url: string; headers: Record<string, string> }[];
    await this.putAll(posterUrls, () => src.poster);
    await this.heartbeat(job, { stage: 'complete', progress: 1 });
    ok(await this.complete(job, src.poster.length), 'complete');
    return out;
  }

  /** Claim and process every job the API hands out (until a 204). */
  async drain(src: FakeSource | ((job: ClaimedJobLike) => FakeSource)): Promise<ProcessResult[]> {
    const done: ProcessResult[] = [];
    for (;;) {
      const c = await this.claim();
      if (c.status === 204) return done;
      if (c.status !== 200) throw new Error(`claim: ${c.status} ${JSON.stringify(c.body)}`);
      const job = c.body as ClaimedJobLike;
      done.push(await this.process(job, typeof src === 'function' ? src(job) : src));
    }
  }
}

/* ------------------------------------------------------------------ CLI (e2e stacks) */

const isMain = process.argv[1] && /fake-worker\.ts$/.test(process.argv[1]);
if (isMain) {
  const arg = (k: string) => {
    const i = process.argv.indexOf(`--${k}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const api = arg('api') ?? 'http://127.0.0.1:3300';
  const token = arg('token') ?? process.env['WORKER_TOKEN'] ?? '';
  const host = arg('host');
  const source = arg('source');
  const w = new FakeWorker({ api, token, headers: host ? { host } : {} });
  const run = async () => {
    const done = await w.drain((job) => (source ? clearLadderFromDir(source) : syntheticSource(Math.min(180, job.src.bytes / 100_000 || 60))));
    for (const d of done) console.log(`job ${d.job.id}: ${d.ladder.join(', ')} (${d.keyGroups} key groups) under ${d.job.out.prefix}`);
  };
  void (async () => {
    do {
      await run().catch((e: unknown) => console.error(e instanceof Error ? e.message : e));
      if (process.argv.includes('--once')) break;
      await new Promise((r) => setTimeout(r, 5000));
    } while (true);
  })();
}
