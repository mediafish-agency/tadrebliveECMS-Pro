/**
 * The commerce jobs (docs/SAAS-DESIGN.md §1.2 "jobs"), one timer each, deferred after boot, never overlapping
 * themselves, off under tests (the specs call the services directly):
 *  - lifecycle tick         every 15 min (LifecycleService): timers, and with billing ON the renewals (T-7 / T-14),
 *                           the voids a pending payment held back (hourly) and the reminders (§4.5); the post-commit
 *                           kicks (lifecycle/kicks.ts) are awaited at shutdown
 *  - signup sweep           every 15 min (SignupService.sweep: provisioning follow-up, expiry, abandoned leads)
 *  - Web Vitals flush       every 5 min, and at shutdown (RumService)
 *  - metrics rollup         every hour (MetricsService)
 *  - tenant activity        every hour: each active center's counts and first dates (platform/activity/center-activity.ts;
 *                           sales.ts — a center that cannot be read is logged and the others go on)
 *  - retention purge        once per Cairo day, checked hourly (RetentionService)
 * A failed run is logged and retried at the next interval. Each run is reported to /admin/health (platform/job-status.ts).
 */
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { loggableError } from '../core/http/all-exceptions.filter.js';
import { refreshAllActivity } from '../platform/activity/center-activity.js';
import { declareJob, recordJobRun } from '../platform/job-status.js';
import { RumService } from './analytics/rum.js';
import { LifecycleKicks } from './lifecycle/kicks.js';
import { LifecycleService } from './lifecycle/lifecycle.service.js';
import { MetricsService } from './metrics/metrics.service.js';
import { RetentionService } from './retention/retention.service.js';
import { SignupService } from './signup/signup.service.js';

export const commerceJobsEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

const MIN = 60_000;
const START_DELAY_MS = 30_000;

@Injectable()
export class CommerceJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('CommerceJobs');
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<string>();
  private retentionDay: string | null = null;

  constructor(
    private readonly lifecycle: LifecycleService,
    private readonly signups: SignupService,
    private readonly rum: RumService,
    private readonly metrics: MetricsService,
    private readonly retention: RetentionService,
    private readonly kicks: LifecycleKicks,
  ) {}

  onApplicationBootstrap(): void {
    if (!commerceJobsEnabled()) return;
    this.every('lifecycle', 15 * MIN, () => this.lifecycle.tick());
    this.every('signup-sweep', 15 * MIN, () => this.signups.sweep());
    this.every('web-vitals', 5 * MIN, () => this.rum.flush());
    this.every('metrics', 60 * MIN, () => this.metrics.rollup());
    this.every('tenant-activity', 60 * MIN, async () => {
      const r = await refreshAllActivity();
      if (r.failed) throw new Error(`activity not read for ${r.failed} of ${r.checked} centers`);
    });
    this.every('retention', 60 * MIN, async () => {
      const today = cairoToday();
      if (this.retentionDay === today) return;
      const r = await this.retention.run();
      this.retentionDay = today;
      this.log.log({ msg: 'retention purge', ...r });
    });
  }

  async onModuleDestroy(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
    if (commerceJobsEnabled()) await this.rum.flush().catch(() => undefined);
    await this.kicks.idle();
  }

  private every(name: string, ms: number, fn: () => Promise<unknown>): void {
    declareJob(name);
    const run = () => {
      if (this.running.has(name)) return;
      this.running.add(name);
      void fn()
        .then(() => recordJobRun(name))
        .catch((e: unknown) => {
          // never a query's bound parameters (a DrizzleQueryError carries them in its message), here or in /admin/health
          const err = e instanceof Error ? loggableError(e).msg : String(e);
          recordJobRun(name, err);
          this.log.warn({ msg: 'commerce job failed', job: name, err });
        })
        .finally(() => this.running.delete(name));
    };
    const first = setTimeout(run, START_DELAY_MS);
    first.unref();
    const t = setInterval(run, ms);
    t.unref();
    this.timers.push(first, t);
  }
}
