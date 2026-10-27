/**
 * The wipe engine's background side (center-wipe.ts; /admin/health lists it as `wipe-upkeep`):
 *  - at boot (after START_DELAY_MS) the runner is kicked: a job left queued or running by a stopped process goes on from
 *    its saved step (every step is safe to re-run);
 *  - every hour: the expired safety dumps and stray files pruned (safety-dump.ts), the done jobs whose `recheck_at` came
 *    purged again (late uploads through presigned URLs), and the deleted centers' unfinished billing ops watched
 *    (wipe-billing.ts, when wired: the alert `center_delete_billing_pending` raised, or closed once none is left).
 * In-process, never overlapping itself, off under tests (they call upkeep() and the service directly).
 */
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { declareJob, recordJobRun } from '../job-status.js';
import { pruneSafetyDumps } from './safety-dump.js';
import { WipeService } from './wipe.service.js';

export const wipeJobsEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

const JOB_NAME = 'wipe-upkeep';
const START_DELAY_MS = 20_000;
const EVERY_MS = 60 * 60_000;

/** The hourly watch of the deleted centers' billing ops (wipe-billing.ts registers it). */
export type WipeBillingWatch = () => Promise<unknown>;

@Injectable()
export class WipeJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('WipeJobs');
  private readonly timers: NodeJS.Timeout[] = [];
  private running: Promise<unknown> | null = null;
  billingWatch: WipeBillingWatch | null = null;

  constructor(private readonly wipes: WipeService) {}

  onApplicationBootstrap(): void {
    if (!wipeJobsEnabled()) return;
    declareJob(JOB_NAME);
    const first = setTimeout(() => {
      this.wipes.kick();
      this.scheduled();
    }, START_DELAY_MS);
    first.unref();
    const t = setInterval(() => this.scheduled(), EVERY_MS);
    t.unref();
    this.timers.push(first, t);
  }

  async onModuleDestroy(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
    this.timers.length = 0;
    await this.running?.catch(() => undefined);
  }

  private scheduled(): void {
    if (this.running) return;
    this.running = this.upkeep()
      .then(() => recordJobRun(JOB_NAME), (e: unknown) => {
        const err = e instanceof Error ? loggableError(e).msg : String(e);
        recordJobRun(JOB_NAME, err);
        this.log.warn({ msg: 'wipe upkeep failed', err });
      })
      .finally(() => {
        this.running = null;
      });
  }

  /** One pass: prune, re-check, watch the billing ops. */
  async upkeep(now: Date = new Date()): Promise<{ pruned: number; strays: number; lateFiles: number }> {
    const p = await pruneSafetyDumps(now);
    const lateFiles = await this.wipes.recheckStorage(now);
    if (this.billingWatch) await this.billingWatch();
    return { pruned: p.expired, strays: p.stray, lateFiles };
  }
}
