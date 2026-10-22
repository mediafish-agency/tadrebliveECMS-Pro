/**
 * L-D molecules — OpenChemLib OFF the API's event loop (Phase 9b security review #1): one `worker_threads` Worker
 * (molecule-ocl.ts) does every OpenChemLib call, ONE job at a time, each with a hard time limit:
 *   - a job waits its turn in a short queue (at most `queueMax` waiting: more → `busy`, 503 learn_molecule_busy);
 *   - the clock starts when the job reaches the worker; past `timeoutMs` (2.5 s) the worker is TERMINATED (its
 *     coordinate inventor is never awaited) and the job answers `timeout` — the next job starts a fresh worker;
 *   - the worker's heap is capped (`resourceLimits`): a structure that would exhaust it ends the worker, not the API;
 *   - an idle worker ends after `idleMs` (the API's memory as before when nobody draws structures); the worker is
 *     `unref`'d (it never keeps a process alive).
 * The worker file: dist/…/molecule-ocl.js in the built API; molecule-ocl.ts beside this file when the sources run
 * themselves (the specs: Node's type stripping).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { WORKER_ROLE, type OclJob, type OclResult, type OclWorkerMessage } from './molecule-ocl.js';

export interface MoleculeRunnerOptions {
  /** a job's hard limit inside the worker */
  timeoutMs: number;
  /** jobs waiting behind the running one */
  queueMax: number;
  /** an idle worker ends after this */
  idleMs: number;
  /** the worker must have loaded OpenChemLib by then */
  startMs: number;
  /** the worker's old-generation heap */
  heapMb: number;
}

export const MOLECULE_RUNNER_DEFAULTS: MoleculeRunnerOptions = { timeoutMs: 2500, queueMax: 4, idleMs: 60_000, startMs: 15_000, heapMb: 192 };

/**
 * A job's outcome: OpenChemLib's answer, or why there is none — past its time limit, the worker ended during the job
 * (its heap cap), the queue full, or no worker could start.
 */
export type RunOutcome = { kind: 'done'; result: OclResult } | { kind: 'timeout' } | { kind: 'crashed' } | { kind: 'busy' } | { kind: 'unavailable' };

interface Pending {
  job: OclJob;
  resolve: (o: RunOutcome) => void;
}

function workerUrl(): URL {
  const js = new URL('./molecule-ocl.js', import.meta.url);
  return existsSync(fileURLToPath(js)) ? js : new URL('./molecule-ocl.ts', import.meta.url);
}

export class MoleculeRunner {
  private readonly o: MoleculeRunnerOptions;
  private worker: Worker | null = null;
  private ready: Promise<boolean> | null = null;
  private readonly queue: Pending[] = [];
  private running = false;
  private seq = 0;
  private idle: ReturnType<typeof setTimeout> | null = null;
  /** for the specs: workers started and ended at their time limit */
  readonly stats = { started: 0, timeouts: 0 };

  constructor(o: Partial<MoleculeRunnerOptions> = {}) {
    this.o = { ...MOLECULE_RUNNER_DEFAULTS, ...o };
  }

  /** Run one job (never rejects). */
  run(job: OclJob): Promise<RunOutcome> {
    if (this.running && this.queue.length >= this.o.queueMax) return Promise.resolve({ kind: 'busy' });
    return new Promise<RunOutcome>((resolve) => {
      this.queue.push({ job, resolve });
      void this.pump();
    });
  }

  /** End the worker now (the specs; a shutdown). */
  async stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const w = this.worker;
    this.worker = null;
    this.ready = null;
    if (w) await w.terminate().catch(() => undefined);
  }

  /** Is a worker alive (the specs)? */
  get alive(): boolean {
    return this.worker !== null;
  }

  private start(): Promise<boolean> {
    if (this.ready && this.worker) return this.ready;
    const w = new Worker(workerUrl(), {
      workerData: { role: WORKER_ROLE },
      resourceLimits: { maxOldGenerationSizeMb: this.o.heapMb },
    });
    w.unref();
    this.worker = w;
    this.stats.started++;
    this.ready = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve(false);
      }, this.o.startMs);
      timer.unref?.();
      const onMessage = (m: OclWorkerMessage) => {
        if ('ready' in m) {
          cleanup();
          resolve(m.ready);
        }
      };
      const onEnd = () => {
        cleanup();
        resolve(false);
      };
      const cleanup = () => {
        clearTimeout(timer);
        w.off('message', onMessage);
        w.off('error', onEnd);
        w.off('exit', onEnd);
      };
      w.on('message', onMessage);
      w.on('error', onEnd);
      w.on('exit', onEnd);
    });
    // a worker that dies between jobs is simply forgotten (the next job starts another)
    w.on('error', () => undefined);
    w.on('exit', () => {
      if (this.worker === w) {
        this.worker = null;
        this.ready = null;
      }
    });
    return this.ready;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const next = this.queue.shift();
    if (!next) {
      this.armIdle();
      return;
    }
    this.running = true;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    try {
      next.resolve(await this.exec(next.job));
    } finally {
      this.running = false;
      void this.pump();
    }
  }

  private async exec(job: OclJob): Promise<RunOutcome> {
    if (!(await this.start()) || !this.worker) {
      await this.stop();
      return { kind: 'unavailable' };
    }
    const w = this.worker;
    const id = ++this.seq;
    return new Promise<RunOutcome>((resolve) => {
      const timer = setTimeout(() => {
        cleanup();
        this.stats.timeouts++;
        // the coordinate inventor is never awaited: the worker ends here, the next job starts another
        if (this.worker === w) {
          this.worker = null;
          this.ready = null;
        }
        void w.terminate().catch(() => undefined);
        resolve({ kind: 'timeout' });
      }, this.o.timeoutMs);
      const onMessage = (m: OclWorkerMessage) => {
        if ('id' in m && m.id === id) {
          cleanup();
          resolve({ kind: 'done', result: m.result });
        }
      };
      const onEnd = () => {
        cleanup();
        resolve({ kind: 'crashed' });
      };
      const cleanup = () => {
        clearTimeout(timer);
        w.off('message', onMessage);
        w.off('exit', onEnd);
        w.off('error', onEnd);
      };
      w.on('message', onMessage);
      w.on('exit', onEnd);
      w.on('error', onEnd);
      w.postMessage({ id, job });
    });
  }

  private armIdle(): void {
    if (this.idle || !this.worker) return;
    this.idle = setTimeout(() => {
      this.idle = null;
      if (!this.running && !this.queue.length) void this.stop();
    }, this.o.idleMs);
    this.idle.unref?.();
  }
}

/** The API's runner (one worker for the whole process). */
export const moleculeRunner = new MoleculeRunner();
