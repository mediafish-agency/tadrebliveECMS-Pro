/**
 * One claimed transcode job, end to end (docs/PHASE9-LMS-PLAN.md §5.1 steps 5–12, §5.5): download → probe → poster →
 * keys → per rendition, largest first: encode (one ffmpeg) → encrypt + upload (4 PUTs in flight, each clear segment
 * deleted once uploaded) → POST rendition → the source deleted after the last encode → poster upload → complete.
 * Heartbeats every 30 s (also while paused) carry the stage and progress; `cancel` or a lost lease drops the job; an
 * unreachable API pauses it (backoff 5 s → 5 min) while the lease is kept by the retried heartbeat. The work directory
 * is removed on every way out (`finally`).
 */
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Api, ApiDown, ApiRefused, LeaseLost, ProtocolMismatch, Unauthorized, apiBackoffMs, type FetchFn } from './api.js';
import type { WorkerEnv } from './config.js';
import { encryptSegment, groupOf, md5hex, newKeys } from './crypt.js';
import { parseClearPlaylist } from './hls.js';
import { LADDER, OVERRUN_ABORT_MS, codecsOf, eligible, encodeArgs, largestFirst, outputFps, outputSize, posterArgs, renditionLimitMs } from './ladder.js';
import { failDetail, type Logger } from './log.js';
import { probeArgs, parseProbe, type ProbeResult } from './probe.js';
import { runChild, sweepStrays, type ChildHandle } from './proc.js';
import {
  LIMITS, PATHS, RENDITIONS, UPLOAD_PATH_RE, type ClaimedJob, type FailureCode, type HeartbeatAnswer, type ProbeAnswer,
  type ProbeReject, type Rendition, type RenditionBody, type Stage, type UploadUrlsAnswer,
} from './protocol.js';
import { freeDisk, oomKills } from './readings.js';
import { TransferError, download, putObject, putRetryMs } from './transfer.js';

export interface FailReport { code: FailureCode; retryable: boolean; detail: string }

/** The job stops: with a failure to report, or without (cancelled, lease lost: the API already knows). */
export class JobAbort extends Error {
  constructor(readonly report: FailReport | null, why: string) {
    super(why);
  }
}

const fail = (code: FailureCode, retryable: boolean, detail: string): JobAbort => new JobAbort({ code, retryable, detail }, `${code}: ${detail}`);

export interface JobDeps {
  env: WorkerEnv;
  api: Api;
  log: Logger;
  fetchImpl?: FetchFn;
  /** the console's current limits */
  limits: () => { maxSourceBytes: number; minFreeDiskBytes: number };
  /** the worker's cgroup directory (memory.events: an OOM kill), null when unknown */
  cgroupDir: string | null;
  heartbeatMs?: number;
  /** tests: the per-rendition watchdog (default ladder.ts renditionLimitMs) */
  renditionLimitMs?: (durationMs: number, r: Rendition) => number;
}

export type JobOutcome = 'done' | 'failed' | 'dropped';

/**
 * A heartbeat's `activeSec`: the job's active time (pauses excluded) not yet reported, at most 600 s a beat (the rest
 * carried to the next one), in tenths of a second; `reportedMs` advances by exactly what is sent (no drift).
 */
export function activeChunk(activeMs: number, reportedMs: number): { sec: number; reportedMs: number } {
  const ms = Math.min(600_000, Math.max(0, activeMs - reportedMs));
  const sec = Math.floor(ms / 100) / 10;
  return { sec, reportedMs: reportedMs + sec * 1000 };
}

const PROBE_TIMEOUT_MS = 60_000;
const POSTER_TIMEOUT_MS = 120_000;

export class JobRun {
  stage: Stage = 'download';
  rendition: Rendition | null = null;
  progress = 0;
  pausedBy: string | null = null;
  apiDown = false;
  /** a protocol mismatch or a refused token seen by this job: the worker idles */
  fatal: Error | null = null;
  readonly dir: string;
  private child: ChildHandle | null = null;
  private waiters: (() => void)[] = [];
  private aborted: JobAbort | null = null;
  private finished = false;
  /** the pending sleeps (the heartbeat's, a retry's): an abort or the end wakes them all */
  private wakers = new Set<() => void>();
  private srcUrl: string;
  private srcUrlAt = Date.now();
  private keys: Buffer[] = [];
  private readonly startedAt = Date.now();
  private pausedMs = 0;
  private pausedSince: number | null = null;
  /** the active time the API has been told of (heartbeats' activeSec) */
  private reportedActiveMs = 0;
  private durationMs: number | null = null;
  private weights: { done: number; total: number; cur: number } = { done: 0, total: 1, cur: 0 };

  constructor(readonly job: ClaimedJob, private readonly d: JobDeps) {
    this.dir = join(d.env.workDir, `job-${job.id}`);
    this.srcUrl = job.src.url;
  }

  get id(): number {
    return this.job.id;
  }

  childPids(): number[] {
    return this.child && this.child.pid > 0 ? [this.child.pid] : [];
  }

  /** The guard rails' verdict, applied: a reason pauses (SIGSTOP to the child's group; the transfers wait), null resumes. */
  setPause(reason: string | null): void {
    if (reason && !this.pausedBy) {
      this.pausedBy = reason;
      this.pausedSince = Date.now();
      this.child?.stop();
      this.d.log('info', 'job paused', { job: this.id, reason, stage: this.stage });
    } else if (reason && this.pausedBy !== reason) {
      this.pausedBy = reason;
    } else if (!reason && this.pausedBy) {
      this.d.log('info', 'job resumed', { job: this.id, after: this.pausedBy, stage: this.stage });
      this.pausedBy = null;
      if (this.pausedSince !== null) this.pausedMs += Date.now() - this.pausedSince;
      this.pausedSince = null;
      this.child?.cont();
      for (const w of this.waiters.splice(0)) w();
    }
  }

  /** Stop the job: the child is killed, waiting transfers throw. */
  abort(a: JobAbort): void {
    if (this.aborted || this.finished) return;
    this.aborted = a;
    this.child?.kill();
    for (const w of this.waiters.splice(0)) w();
    this.wakeAll();
  }

  /** Time spent running, pauses excluded. */
  activeMs(now = Date.now()): number {
    return now - this.startedAt - this.pausedMs - (this.pausedSince === null ? 0 : now - this.pausedSince);
  }

  /** §5.6 «Wall clock»: the source's duration × 8 of active time (at least 30 min), at most 24 h. */
  activeLimitMs(): number {
    const d = this.durationMs;
    return d === null ? 24 * 3600_000 : Math.min(24 * 3600_000, Math.max(30 * 60_000, d * 8));
  }

  private async gate(): Promise<void> {
    for (;;) {
      if (this.aborted) throw this.aborted;
      if (!this.pausedBy) return;
      await new Promise<void>((ok) => this.waiters.push(ok));
    }
  }

  private sleep(ms: number): Promise<void> {
    if (this.finished || this.aborted) return Promise.resolve();
    return new Promise((ok) => {
      const wake = (): void => {
        clearTimeout(t);
        this.wakers.delete(wake);
        ok();
      };
      const t = setTimeout(wake, ms);
      this.wakers.add(wake);
    });
  }

  private wakeAll(): void {
    for (const w of [...this.wakers]) w();
  }

  /** A job call: an unreachable API is retried (5 s → 5 min) while the job pauses; the rest throws. */
  private async call<T>(method: 'POST' | 'PUT', path: string, body: object): Promise<T | null> {
    for (let n = 0; ; n++) {
      if (this.aborted) throw this.aborted;
      try {
        const r = await this.d.api.call<T>(method, path, { leaseToken: this.job.leaseToken, ...body });
        if (this.apiDown) this.apiDown = false;
        return r.body;
      } catch (e) {
        if (!(e instanceof ApiDown)) throw e;
        this.apiDown = true;
        this.d.log('warn', 'api unreachable; retrying', { job: this.id, why: e.why, retry: n + 1 });
        await this.sleep(apiBackoffMs(n));
      }
    }
  }

  private async beat(needSrcUrl = false): Promise<void> {
    // the active seconds since the previous beat the API took (a beat that failed leaves its chunk to the next one)
    const chunk = activeChunk(this.activeMs(), this.reportedActiveMs);
    const r = await this.d.api.call<HeartbeatAnswer>('POST', PATHS.heartbeat(this.id), {
      leaseToken: this.job.leaseToken, stage: this.stage, ...(this.rendition ? { rendition: this.rendition } : {}),
      progress: Math.round(Math.min(1, Math.max(0, this.progress)) * 1000) / 1000, paused: !!this.pausedBy,
      ...(this.pausedBy ? { pauseReason: this.pausedBy.slice(0, 60) } : {}), ...(needSrcUrl ? { needSrcUrl: true } : {}),
      activeSec: chunk.sec,
    });
    this.reportedActiveMs = chunk.reportedMs;
    this.apiDown = false;
    if (r.body?.srcUrl) {
      this.srcUrl = r.body.srcUrl;
      this.srcUrlAt = Date.now();
    }
    if (r.body?.cancel) this.abort(new JobAbort(null, 'cancelled by the API (media deleted)'));
  }

  private async heartbeats(): Promise<void> {
    let failures = 0;
    let first = true;
    while (!this.finished) {
      if (!first) await this.sleep(failures ? apiBackoffMs(failures - 1) : this.d.heartbeatMs ?? LIMITS.heartbeatSec * 1000);
      first = false;
      if (this.finished || this.aborted) return;
      try {
        await this.beat();
        failures = 0;
      } catch (e) {
        if (e instanceof ApiDown) {
          failures++;
          this.apiDown = true;
          this.d.log('warn', 'heartbeat failed; the job pauses', { job: this.id, why: e.why, retry: failures });
        } else if (e instanceof LeaseLost) {
          this.abort(new JobAbort(null, 'lease lost'));
          return;
        } else if (e instanceof ProtocolMismatch || e instanceof Unauthorized) {
          this.fatal = e;
          this.abort(new JobAbort(null, e.message));
          return;
        } else {
          failures = 0;
          this.d.log('warn', 'heartbeat refused', { job: this.id, err: e instanceof Error ? e.message : 'error' });
        }
      }
      if (this.activeMs() > this.activeLimitMs()) this.abort(fail('timeout', true, 'the job ran longer than its time limit'));
    }
  }

  /** POST fail, retried ~75 s while the API is unreachable (then the lease's expiry requeues the job anyway). */
  private async report(f: FailReport): Promise<void> {
    for (let n = 0; n < 5; n++) {
      try {
        await this.d.api.call('POST', PATHS.fail(this.id), { leaseToken: this.job.leaseToken, code: f.code, retryable: f.retryable, detail: failDetail(f.detail, this.d.env.workDir) });
        return;
      } catch (e) {
        if (!(e instanceof ApiDown) || n === 4) return; // lease lost, refused: the API decides (the lease expiry requeues)
        await new Promise((ok) => setTimeout(ok, apiBackoffMs(n)));
      }
    }
  }

  private setProgress(stageFrac: number): void {
    // download 5 %, probe + poster + keys 1 %, the renditions 90 % by their weights (encode 90 / upload 10), complete 4 %
    const { done, total, cur } = this.weights;
    switch (this.stage) {
      case 'download': this.progress = 0.05 * stageFrac; break;
      case 'probe': case 'keys': this.progress = 0.05 + 0.01 * stageFrac; break;
      case 'encode': this.progress = 0.06 + 0.9 * (done + cur * 0.9 * stageFrac) / total; break;
      case 'upload': this.progress = 0.06 + 0.9 * (done + cur * (0.9 + 0.1 * stageFrac)) / total; break;
      case 'poster': this.progress = this.weights.cur ? 0.06 : 0.96; break;
      case 'complete': this.progress = 0.96 + 0.04 * stageFrac; break;
    }
  }

  /** Runs the job to its end; never throws. The work directory is gone before a failure is reported. */
  async run(): Promise<JobOutcome> {
    let report: FailReport | null = null;
    const outcome = await this.attempt((f) => (report = f));
    if (report) await this.report(report);
    return outcome;
  }

  private async attempt(toReport: (f: FailReport) => void): Promise<JobOutcome> {
    const log = this.d.log;
    const hb = this.heartbeats();
    log('info', 'job started', { job: this.id, attempt: this.job.attempt, bytes: this.job.src.bytes, plan: this.job.ladderPlan.join(',') });
    try {
      await rm(this.dir, { recursive: true, force: true });
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const lim = this.d.limits();
      if (this.job.kind !== 'transcode') throw fail('unsupported', false, `job kind ${this.job.kind}`);
      if (this.job.src.bytes > lim.maxSourceBytes) throw fail('too_large', false, 'the source is larger than allowed');
      const free = await freeDisk(this.d.env.workDir);
      if (free - this.job.src.bytes * 2.2 < lim.minFreeDiskBytes) throw fail('disk', true, 'not enough free disk for this source');

      const src = join(this.dir, 'src');
      await this.fetchSource(src);
      const p = await this.probe(src);
      this.durationMs = p.durationMs;
      const ans = await this.sendProbe(p);
      const ladder = largestFirst(ans.ladder);
      const can = eligible(p.displayW, p.displayH, true);
      for (const r of ladder) if (!can.includes(r)) log('warn', 'the API asked for a rendition above the source', { job: this.id, rendition: r });
      this.weights = { done: 0, total: ladder.reduce((s, r) => s + LADDER[r].weight, 0), cur: 0 };

      this.stage = 'poster';
      const poster = join(this.dir, 'poster.jpg');
      await this.makePoster(src, p, poster);

      this.stage = 'keys';
      this.setProgress(0.5);
      this.keys = newKeys(ans.keyGroups);
      try {
        await this.call('PUT', PATHS.keys(this.id), { groups: this.keys.map((k, no) => ({ no, key: k.toString('base64') })) });
      } catch (e) {
        if (e instanceof ApiRefused) throw fail('key_store', true, `keys refused (${e.status})`);
        throw e;
      }

      for (const [i, r] of ladder.entries()) {
        this.rendition = r;
        this.weights.cur = LADDER[r].weight;
        const out = join(this.dir, r);
        this.stage = 'encode';
        this.setProgress(0);
        await this.encode(r, src, out, p);
        // S4: the source's pages are the cgroup's biggest cache: gone as soon as the last rendition has it
        if (i === ladder.length - 1) await rm(src, { force: true });
        this.stage = 'upload';
        this.setProgress(0);
        const body = await this.upload(r, out, p);
        try {
          await this.call('POST', PATHS.rendition(this.id), body);
        } catch (e) {
          if (e instanceof ApiRefused) throw fail('upload', true, `rendition refused (${e.status}${e.code ? ` ${e.code}` : ''})`);
          throw e;
        }
        await rm(out, { recursive: true, force: true });
        this.weights.done += this.weights.cur;
        this.weights.cur = 0;
        log('info', 'rendition uploaded', { job: this.id, rendition: r, segments: body.segments.length, avgBandwidth: body.avgBandwidth });
      }

      this.stage = 'poster';
      this.rendition = null;
      this.setProgress(1);
      const posterBytes = await this.uploadPoster(poster);
      this.stage = 'complete';
      this.setProgress(0);
      // the last beat: the active seconds since the previous one reach the API before the job is done
      await this.beat().catch(() => undefined);
      try {
        await this.call('POST', PATHS.complete(this.id), { poster: { bytes: posterBytes } });
      } catch (e) {
        if (e instanceof ApiRefused) throw fail('upload', true, `complete refused (${e.status}${e.code ? ` ${e.code}` : ''})`);
        throw e;
      }
      this.progress = 1;
      log('info', 'job done', { job: this.id, activeSec: Math.round(this.activeMs() / 1000), renditions: ladder.join(',') });
      return 'done';
    } catch (e) {
      const a = this.aborted ?? (e instanceof JobAbort ? e : null);
      if (a) {
        if (a.report) {
          log('warn', 'job failed', { job: this.id, code: a.report.code, retryable: a.report.retryable, detail: failDetail(a.report.detail, this.dir) });
          toReport(a.report);
          return 'failed';
        }
        log('info', 'job dropped', { job: this.id, why: a.message });
        return 'dropped';
      }
      if (e instanceof LeaseLost) {
        log('info', 'job dropped', { job: this.id, why: 'lease lost' });
        return 'dropped';
      }
      if (e instanceof ProtocolMismatch || e instanceof Unauthorized) {
        this.fatal = e;
        log('error', 'job dropped', { job: this.id, why: e.message });
        return 'dropped';
      }
      const why = e instanceof Error ? e.message : String(e);
      log('error', 'job error', { job: this.id, stage: this.stage, err: failDetail(why, this.dir) });
      toReport({ code: this.stage === 'upload' || this.stage === 'complete' ? 'upload' : this.stage === 'keys' ? 'key_store' : 'encode', retryable: true, detail: why });
      return 'failed';
    } finally {
      this.finished = true;
      this.wakeAll();
      this.child?.kill();
      for (const k of this.keys) k.fill(0);
      this.keys = [];
      await hb.catch(() => undefined);
      await rm(this.dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** The source, resumable; a fresh presigned GET is asked for when the first one is close to its 3 h. */
  private async fetchSource(dest: string): Promise<void> {
    this.stage = 'download';
    this.setProgress(0);
    for (let n = 0; ; n++) {
      await this.gate();
      if (Date.now() - this.srcUrlAt > (LIMITS.srcUrlTtlSec - 20 * 60) * 1000) await this.freshSrcUrl();
      try {
        await download(this.srcUrl, dest, this.d.env, {
          bytes: this.job.src.bytes, gate: () => this.gate(), onProgress: (b) => this.setProgress(b / this.job.src.bytes),
        }, this.d.fetchImpl);
        this.setProgress(1);
        return;
      } catch (e) {
        if (e instanceof JobAbort) throw e;
        if (!(e instanceof TransferError)) throw e;
        if (/not allowed/.test(e.message)) throw fail('upload', false, 'the source URL names a host the worker refuses');
        if (/MD5|larger than expected|size/.test(e.message)) {
          // a corrupt or changed transfer: start over (never resumed onto bad bytes)
          await rm(dest, { force: true });
          if (n >= 2) throw fail('upload', true, `source download: ${e.message}`);
        }
        if (e.expired) await this.freshSrcUrl();
        if (n >= 5) throw fail('upload', true, `source download: ${e.message}`);
        this.d.log('warn', 'source download interrupted; resuming', { job: this.id, why: e.message, retry: n + 1 });
        await this.sleep(Math.min(60_000, 2000 * 2 ** n));
      }
    }
  }

  private async freshSrcUrl(): Promise<void> {
    try {
      await this.beat(true);
    } catch (e) {
      if (e instanceof LeaseLost) throw new JobAbort(null, 'lease lost');
      if (!(e instanceof ApiDown)) throw e;
    }
  }

  private async runFfmpeg(bin: string, args: string[], timeoutMs: number | undefined, what: string, onLine?: (l: string) => void, collect = false) {
    await this.gate();
    const c = runChild(bin, args, { cwd: this.dir, timeoutMs, onStdoutLine: onLine, collectStdout: collect });
    this.child = c;
    if (this.pausedBy) c.stop();
    const res = await c.done;
    this.child = null;
    const strays = await sweepStrays(this.d.cgroupDir);
    if (strays) this.d.log('warn', 'processes a child left behind were killed', { job: this.id, what, count: strays });
    if (this.aborted) throw this.aborted;
    if (res.timedOut) {
      // a rendition past its watchdog costs more than its duration explains (security review #2): never retried
      if (what === 'encode') throw fail('resources', false, 'the encode ran longer than the source\'s duration allows');
      throw fail(what === 'probe' ? 'unsupported' : 'encode', what !== 'probe', `${what} timed out`);
    }
    return { ...res, stdout: c.stdout() };
  }

  /** The poster at 10 % of the duration (at 0 s when that fails: a broken frame there). */
  private async makePoster(src: string, p: ProbeResult, out: string): Promise<void> {
    for (const fromStart of [false, true]) {
      const r = await this.runFfmpeg(this.d.env.ffmpeg, posterArgs(src, p.demuxer, p.durationMs, out, fromStart), POSTER_TIMEOUT_MS, 'poster');
      if (r.code === 0 && (await stat(out).catch(() => null))?.size) return;
    }
    throw fail('encode', true, 'the poster could not be made');
  }

  private async probe(src: string): Promise<ProbeResult> {
    this.stage = 'probe';
    this.setProgress(0);
    const r = await this.runFfmpeg(this.d.env.ffprobe, probeArgs(src), PROBE_TIMEOUT_MS, 'probe', undefined, true);
    if (r.code !== 0) throw fail('not_video', false, `probe: ${r.stderrTail.split('\n').filter(Boolean).pop() ?? `exit ${r.code}`}`);
    const p = parseProbe(r.stdout);
    if (!p.ok) throw fail(p.reject, false, p.detail);
    if (p.probe.durationMs > this.job.limits.maxDurationMs) throw fail('too_long', false, 'longer than allowed');
    this.setProgress(1);
    return p.probe;
  }

  private async sendProbe(p: ProbeResult): Promise<{ ladder: Rendition[]; keyGroups: number }> {
    let a: ProbeAnswer | null;
    try {
      a = await this.call<ProbeAnswer>('POST', PATHS.probe(this.id), {
        durationMs: p.durationMs, width: p.width, height: p.height, fps: p.fps, rotation: p.rotation, vCodec: p.vCodec, aCodec: p.aCodec, hasAudio: p.hasAudio,
      });
    } catch (e) {
      // 422 worker_probe_rejected {details.reject}: the API has already failed the job and the media — only clean up
      const reject = e instanceof ApiRefused ? (e.body as { details?: { reject?: ProbeReject } } | null)?.details?.reject : undefined;
      if (reject) throw new JobAbort(null, `the API rejected the source (${reject})`);
      if (e instanceof ApiRefused) throw fail('encode', true, `probe refused (${e.status}${e.code ? ` ${e.code}` : ''})`);
      throw e;
    }
    if (!a || 'reject' in a) throw fail(a?.reject ?? 'unsupported', false, `refused by the API (${a?.reject ?? 'no answer'})`);
    const ok = Array.isArray(a.ladder) && a.ladder.length > 0 && a.ladder.every((r) => (RENDITIONS as readonly string[]).includes(r))
      && Number.isInteger(a.keyGroups) && a.keyGroups >= 1 && a.keyGroups <= 10_000;
    if (!ok) throw fail('encode', true, 'the probe answer is malformed');
    return { ladder: a.ladder, keyGroups: a.keyGroups };
  }

  /**
   * One rendition's ffmpeg; one retry after an error, one after an OOM kill (a shorter lookahead), then failed. Held to
   * the probed duration (security review #2): `-t` caps the output, the progress's `out_time_us` past the duration +
   * OVERRUN_ABORT_MS kills it (`unsupported`, permanent: the source runs longer than it declares), and the watchdog
   * (renditionLimitMs, running time only) ends a decode that costs more than the duration explains.
   */
  private async encode(r: Rendition, src: string, out: string, p: ProbeResult): Promise<void> {
    let errors = 0;
    let ooms = 0;
    const limitMs = (this.d.renditionLimitMs ?? renditionLimitMs)(p.durationMs, r);
    const overrunUs = (p.durationMs + OVERRUN_ABORT_MS) * 1000;
    for (;;) {
      await rm(out, { recursive: true, force: true });
      await mkdir(out, { recursive: true });
      const before = await oomKills(this.d.cgroupDir);
      const args = encodeArgs({
        src, durationMs: p.durationMs, demuxer: p.demuxer, rendition: r, displayW: p.displayW, displayH: p.displayH, srcFps: p.fps, hasAudio: p.hasAudio,
        outDir: out, threads: this.d.env.threads, lowMemory: ooms > 0,
      });
      let overrun = false;
      const res = await this.runFfmpeg(this.d.env.ffmpeg, args, limitMs, 'encode', (line) => {
        const m = /^out_time_us=(\d+)/.exec(line);
        if (!m) return;
        const us = Number(m[1]);
        if (us > overrunUs && !overrun) {
          overrun = true;
          this.child?.kill();
        }
        this.setProgress(Math.min(1, us / 1000 / p.durationMs));
      });
      if (overrun) throw fail('unsupported', false, `${r}: the source runs past its declared duration`);
      if (res.code === 0) return;
      const oom = res.signal === 'SIGKILL' && (await oomKills(this.d.cgroupDir)) > before;
      const last = res.stderrTail.split('\n').filter(Boolean).pop() ?? `exit ${res.code ?? res.signal}`;
      if (oom) {
        ooms++;
        this.d.log('warn', 'ffmpeg killed by the memory limit', { job: this.id, rendition: r, retry: ooms });
        if (ooms >= 2) throw fail('resources', false, `${r}: out of memory twice`);
        continue;
      }
      errors++;
      this.d.log('warn', 'ffmpeg failed', { job: this.id, rendition: r, code: res.code, signal: res.signal, err: failDetail(last, this.dir) });
      if (errors >= 2) throw fail('encode', false, `${r}: ${last}`);
    }
  }

  private async uploadUrls(paths: string[]): Promise<Map<string, { url: string; headers: Record<string, string> }>> {
    for (const p of paths) if (!UPLOAD_PATH_RE.test(p)) throw new Error('bad upload path');
    const a = await this.call<UploadUrlsAnswer>('POST', PATHS.uploadUrls(this.id), { paths });
    const m = new Map<string, { url: string; headers: Record<string, string> }>();
    for (const u of a?.urls ?? []) m.set(u.path, { url: u.url, headers: u.headers ?? {} });
    for (const p of paths) if (!m.has(p)) throw fail('upload', true, 'the API gave no URL for a path');
    return m;
  }

  /** PUT one object (3 retries with jitter; an expired URL asks for a new one). */
  private async putWithRetry(path: string, body: Buffer, md5: string, urls: Map<string, { url: string; headers: Record<string, string> }>): Promise<void> {
    for (let n = 0; ; n++) {
      await this.gate();
      const u = urls.get(path)!;
      try {
        const etag = await putObject(u.url, u.headers, body, this.d.env, this.d.fetchImpl);
        if (etag && /^[0-9a-f]{32}$/.test(etag) && etag !== md5) throw new TransferError('stored object differs (ETag)');
        return;
      } catch (e) {
        if (!(e instanceof TransferError)) throw e;
        if (/not allowed/.test(e.message)) throw fail('upload', false, 'an upload URL names a host the worker refuses');
        if (e.expired) {
          const fresh = await this.uploadUrls([path]);
          urls.set(path, fresh.get(path)!);
        }
        if (n >= 3) throw fail('upload', true, `${path}: ${e.message}`);
        await this.sleep(putRetryMs(n));
      }
    }
  }

  private async upload(r: Rendition, out: string, p: ProbeResult): Promise<RenditionBody> {
    const pl = parseClearPlaylist(await readFile(join(out, 'clear.m3u8'), 'utf8'));
    const last = pl.segments[pl.segments.length - 1]!.n;
    if (groupOf(last) + 1 > this.keys.length) throw fail('encode', false, `${r}: more segments than key groups`);
    const initPath = `${r}/init.mp4`;
    const items = [{ path: initPath, n: 0, file: join(out, 'init.mp4'), dur: 0 }, ...pl.segments.map((s) => ({ path: `${r}/${s.file}`, n: s.n, file: join(out, s.file), dur: s.dur }))];
    const records = new Map<number, { n: number; dur: number; bytes: number; md5: string }>();
    let initBytes = 0;
    let uploaded = 0;
    for (let i = 0; i < items.length; i += LIMITS.uploadUrlsMax) {
      const batch = items.slice(i, i + LIMITS.uploadUrlsMax);
      const urls = await this.uploadUrls(batch.map((b) => b.path));
      let next = 0;
      const lane = async (): Promise<void> => {
        for (;;) {
          const it = batch[next++];
          if (!it) return;
          await this.gate();
          const clear = await readFile(it.file);
          const body = it.n === 0 ? clear : encryptSegment(clear, this.keys[groupOf(it.n)]!, it.n);
          const md5 = md5hex(body);
          await this.putWithRetry(it.path, body, md5, urls);
          if (it.n === 0) initBytes = body.length;
          else {
            records.set(it.n, { n: it.n, dur: it.dur, bytes: body.length, md5 });
            await rm(it.file, { force: true });
          }
          uploaded++;
          this.setProgress(uploaded / items.length);
        }
      };
      await Promise.all(Array.from({ length: Math.min(this.d.env.putsInFlight, batch.length) }, lane));
    }
    const segments = pl.segments.map((s) => records.get(s.n)!);
    const totalBits = segments.reduce((t, s) => t + s.bytes * 8, 0);
    const totalDur = segments.reduce((t, s) => t + s.dur, 0);
    const peak = Math.max(...segments.map((s) => (s.bytes * 8) / Math.max(s.dur, 0.5)));
    const { w, h } = outputSize(p.displayW, p.displayH, LADDER[r].short);
    return {
      leaseToken: this.job.leaseToken, name: r, bandwidth: Math.ceil(peak), avgBandwidth: Math.ceil(totalBits / totalDur),
      codecs: codecsOf(r, p.hasAudio), resolution: `${w}x${h}`, frameRate: outputFps(p.fps), init: { bytes: initBytes }, segments,
    };
  }

  private async uploadPoster(file: string): Promise<number> {
    const body = await readFile(file);
    const urls = await this.uploadUrls(['poster.jpg']);
    await this.putWithRetry('poster.jpg', body, md5hex(body), urls);
    return body.length;
  }
}
