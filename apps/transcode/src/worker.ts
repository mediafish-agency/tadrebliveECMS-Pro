/**
 * The worker's loop (docs/PHASE9-LMS-PLAN.md §5.6): config → guard rails → claim → run → report. Every second it reads
 * the pause / drain flags and the pause units (a deploy pauses it within 2 s); every 5 s everything else; GET config
 * every 60 s; a claim every 30 s while idle and allowed. One job at a time. It holds no DB credential, opens no port,
 * signals nothing but its own children's process group, and writes only its work and runtime directories.
 */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Api, ApiDown, ApiRefused, ProtocolMismatch, Unauthorized, apiBackoffMs, type FetchFn } from './api.js';
import type { WorkerEnv } from './config.js';
import { evaluateGuards, initialGuardState, type ApiHealth, type Decision, type EffectiveConfig, type GuardState } from './guards.js';
import { JobAbort, JobRun, type JobDeps } from './job.js';
import type { Logger } from './log.js';
import { PATHS, WORKER_VERSION, isClaimedJob, isWorkerConfig, type ClaimedJob, type WorkerConfig } from './protocol.js';
import { readFlags, readReadings, type Readings, type ReadingSources } from './readings.js';
import { StateFile } from './state.js';

export interface WorkerDeps {
  env: WorkerEnv;
  log: Logger;
  ffmpegVersion: string;
  cgroupDir: string | null;
  fetchImpl?: FetchFn;
  api?: Api;
  /** tests: fake readings */
  readings?: (childPids: number[], full: boolean, now: number) => Promise<Partial<Readings>>;
  tickMs?: number;
  fullEveryMs?: number;
  claimEveryMs?: number;
  configEveryMs?: number;
  heartbeatMs?: number;
  /** tests: the per-rendition watchdog (default ladder.ts renditionLimitMs) */
  renditionLimitMs?: JobDeps['renditionLimitMs'];
}

const DEFAULT_MAX_SOURCE = 4 * 1024 ** 3;

export class Worker {
  readonly api: Api;
  private cfg: WorkerConfig | null = null;
  private cfgAt = 0;
  /** the API's p95 of the last two config answers */
  private p95s: number[] = [];
  private guard: GuardState = initialGuardState();
  decision: Decision | null = null;
  private last: Readings | null = null;
  job: JobRun | null = null;
  private jobDone: Promise<void> | null = null;
  private stopping = false;
  private nextConfigAt = 0;
  private nextFullAt = 0;
  private nextClaimAt = 0;
  private claimFailures = 0;
  private configFailures = 0;
  private idleUntil = 0;
  private configBusy = false;
  private lastReasons = '';
  private staleLogged = false;
  private readonly state: StateFile;
  private readonly since = new Date().toISOString();
  private wake: (() => void) | null = null;
  /** jobs this process ran, by outcome (tests, logs) */
  readonly outcomes: { id: number; outcome: string }[] = [];

  constructor(private readonly d: WorkerDeps) {
    this.api = d.api ?? new Api(d.env, d.fetchImpl);
    this.state = new StateFile(d.env.runDir);
  }

  private get sources(): ReadingSources {
    const e = this.d.env;
    return { procRoot: e.procRoot, cgroupRoot: e.cgroupRoot, workDir: e.workDir, flagDir: e.flagDir, pauseUnits: e.pauseUnits, quotaCores: e.quotaCores };
  }

  /** The console's settings as the guards use them (env defaults until GET config answers). */
  effective(): EffectiveConfig & { maxSourceBytes: number } {
    const e = this.d.env;
    const c = this.cfg;
    return {
      paused: c?.paused ?? false,
      offPeak: c ? { from: c.offPeak.from, to: c.offPeak.to, tz: c.offPeak.tz } : e.offPeak,
      dayDuty: c?.dayDuty ?? e.dayDutyMax,
      minFreeDiskBytes: Math.max(c?.minFreeDiskBytes ?? 0, e.minFreeDiskBytes),
      maxSourceBytes: c?.maxSourceBytes ?? DEFAULT_MAX_SOURCE,
    };
  }

  private apiHealth(now: number): ApiHealth | null {
    // numbers older than 5 minutes say nothing about the API now
    if (!this.cfg || now - this.cfgAt >= 5 * 60_000) return null;
    // the p95 as SUSTAINED over two readings a minute apart (the lower of the last two): a single slow request — the
    // worker's own POST rendition / complete on a quiet night, when it is most of the 60-s window — never pauses alone
    return { ...this.cfg.api, p95Ms: Math.min(...this.p95s) };
  }

  /** Cleans the work directory (what a crash left), then loops until stop(). */
  async run(): Promise<void> {
    const { log, env } = this.d;
    for (const f of await readdir(env.workDir).catch(() => [] as string[])) await rm(join(env.workDir, f), { recursive: true, force: true });
    log('info', 'worker started', { version: WORKER_VERSION, worker: env.workerId, ffmpeg: this.d.ffmpegVersion, threads: env.threads, dayDutyMax: env.dayDutyMax });
    while (!this.stopping) {
      try {
        await this.tick();
      } catch (e) {
        log('error', 'tick failed', { err: e instanceof Error ? e.message : String(e) });
      }
      if (this.stopping) break;
      await new Promise<void>((ok) => {
        const t = setTimeout(ok, this.d.tickMs ?? 1000);
        this.wake = () => {
          clearTimeout(t);
          ok();
        };
      });
      this.wake = null;
    }
    await this.jobDone;
    await this.state.write(this.snapshot('stopped'), true);
    log('info', 'worker stopped');
  }

  /** Stop: the current job is dropped (its lease expires and the API requeues it) and cleaned up. */
  async stop(why = 'stopping'): Promise<void> {
    this.stopping = true;
    this.job?.abort(new JobAbort(null, `worker ${why}`));
    this.wake?.();
    await this.jobDone;
  }

  private snapshot(override?: 'stopped'): Parameters<StateFile['write']>[0] {
    const d = this.decision;
    const j = this.job;
    const blocking = d ? (j ? d.pause : d.reasons.some((r) => r !== 'day_duty')) : false;
    const state = override ?? (blocking ? 'paused' : j ? 'working' : 'idle');
    return {
      v: 1, pid: process.pid, version: WORKER_VERSION, state, job: j?.id ?? null, stage: j?.stage ?? null, rendition: j?.rendition ?? null,
      progress: j ? Math.round(j.progress * 1000) / 1000 : null, pauseReason: blocking ? d?.reason ?? null : null, reasons: d?.reasons ?? [],
      draining: d?.draining ?? false, since: this.since,
    };
  }

  async tick(now = Date.now()): Promise<void> {
    const { env, log } = this.d;
    if (now >= this.nextConfigAt && !this.configBusy) void this.refreshConfig(now);
    const pids = this.job?.childPids() ?? [];
    const full = !this.last || now >= this.nextFullAt;
    let r: Readings;
    if (this.d.readings) {
      r = { ...(this.last ?? blankReadings(now)), ...(await this.d.readings(pids, full, now)), at: now };
    } else if (full) {
      r = await readReadings(this.sources, pids, now);
    } else {
      r = { ...this.last!, ...(await readFlags(this.sources, now)), at: now };
    }
    if (full) this.nextFullAt = now + (this.d.fullEveryMs ?? 5000);
    this.last = r;
    // the decision and the claim use the same config (one arriving meanwhile waits for the next tick)
    const known = this.cfg;
    const cfg = this.effective();
    const { state, decision } = evaluateGuards(this.guard, {
      now, r, cfg, api: this.apiHealth(now), apiDown: this.job?.apiDown ?? false, job: !!this.job,
    }, env.guards, env.dayDutyMax);
    this.guard = state;
    this.decision = decision;
    const key = decision.reasons.join(',');
    if (key !== this.lastReasons) {
      log('info', decision.reasons.length ? 'guards: paused' : 'guards: clear', {
        reasons: decision.reasons, load1: r.load1, othersLoad: Math.round(decision.othersLoad * 100) / 100, cpuPsi: r.cpuSome10,
        memAvailMb: Math.round(r.memAvailBytes / 1024 ** 2), memPsi: r.memSome10, freeDiskGb: Math.round(r.freeDiskBytes / 1024 ** 3 * 10) / 10,
        apiP95: this.cfg?.api.p95Ms ?? null, job: this.job?.id ?? null,
      });
      this.lastReasons = key;
    }
    if (decision.staleFlag && !this.staleLogged) {
      log('warn', 'a pause flag older than its maximum age is ignored (a deploy or backup that did not clean up?)', { file: join(env.flagDir, 'pause') });
      this.staleLogged = true;
    } else if (!decision.staleFlag) this.staleLogged = false;
    if (this.job) {
      this.job.setPause(decision.pause ? decision.reason : null);
      if (decision.abort) this.job.abort(new JobAbort({ code: decision.abort.code, retryable: true, detail: decision.abort.detail }, decision.abort.detail));
    }
    await this.state.write(this.snapshot());
    if (!this.job && !this.stopping && known && decision.mayClaim && now >= this.nextClaimAt && now >= this.idleUntil) await this.claim(now, r);
  }

  private async refreshConfig(now: number): Promise<void> {
    this.configBusy = true;
    const { log } = this.d;
    try {
      const a = await this.api.call<WorkerConfig>('GET', PATHS.config);
      if (isWorkerConfig(a.body)) {
        const first = !this.cfg;
        this.cfg = a.body;
        this.cfgAt = Date.now();
        this.p95s = [...this.p95s, a.body.api.p95Ms].slice(-2);
        this.configFailures = 0;
        if (first) log('info', 'config received', { paused: a.body.paused, offPeak: `${a.body.offPeak.from}-${a.body.offPeak.to}`, dayDuty: a.body.dayDuty });
      } else log('warn', 'config answer malformed; the last good one stays');
      this.nextConfigAt = now + (this.d.configEveryMs ?? 60_000);
    } catch (e) {
      this.configFailures++;
      this.nextConfigAt = now + Math.min(this.d.configEveryMs ?? 60_000, apiBackoffMs(this.configFailures - 1));
      this.handleApiError(e, 'config', now);
    } finally {
      this.configBusy = false;
    }
  }

  private handleApiError(e: unknown, what: string, now: number): void {
    const { log } = this.d;
    if (e instanceof ProtocolMismatch) {
      if (now >= this.idleUntil) log('error', 'the API speaks another worker protocol: idle (deploy a matching release)', { what });
      this.idleUntil = now + 10 * 60_000;
    } else if (e instanceof Unauthorized) {
      if (now >= this.idleUntil) log('error', 'the API refuses the worker token (or this address): idle', { what });
      this.idleUntil = now + 5 * 60_000;
    } else if (e instanceof ApiDown) {
      log('warn', 'api unreachable', { what, why: e.why });
    } else {
      log('warn', 'api refused a call', { what, err: e instanceof Error ? e.message : String(e) });
    }
  }

  private async claim(now: number, r: Readings): Promise<void> {
    const { log } = this.d;
    let a;
    try {
      a = await this.api.call<ClaimedJob>('POST', PATHS.claim, {
        capacity: { freeDiskBytes: r.freeDiskBytes, memAvailBytes: r.memAvailBytes, load1: r.load1, ffmpeg: this.d.ffmpegVersion.slice(0, 40) }, kinds: ['transcode'],
      });
    } catch (e) {
      this.claimFailures++;
      this.nextClaimAt = now + (e instanceof ApiRefused ? 60_000 : apiBackoffMs(this.claimFailures - 1));
      this.handleApiError(e, 'claim', now);
      return;
    }
    this.claimFailures = 0;
    if (a.status === 204 || !a.body) {
      this.nextClaimAt = now + (this.d.claimEveryMs ?? 30_000);
      return;
    }
    if (!isClaimedJob(a.body)) {
      log('error', 'claimed job malformed: not started', { status: a.status });
      this.nextClaimAt = now + 60_000;
      return;
    }
    const job = new JobRun(a.body, {
      env: this.d.env, api: this.api, log, fetchImpl: this.d.fetchImpl, cgroupDir: this.d.cgroupDir, heartbeatMs: this.d.heartbeatMs,
      limits: () => this.effective(), renditionLimitMs: this.d.renditionLimitMs,
    });
    this.job = job;
    if (this.decision?.pause) job.setPause(this.decision.reason);
    this.jobDone = job.run().then((outcome) => {
      this.outcomes.push({ id: job.id, outcome });
      if (job.fatal) this.handleApiError(job.fatal, 'job', Date.now());
      this.job = null;
      this.jobDone = null;
      this.nextClaimAt = Date.now() + 5000;
    });
  }
}

export const blankReadings = (now: number): Readings => ({
  at: now, load1: 0, ownRunnable: 0, cpuSome10: 0, memSome10: 0, memAvailBytes: 4 * 1024 ** 3, freeDiskBytes: 100 * 1024 ** 3,
  pauseFlagAgeMs: null, drainFlagAgeMs: null, unitsActive: [],
});
