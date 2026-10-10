/**
 * The billing timers (docs/SAAS-DESIGN.md §3.5–3.6; SAAS_BILLING_LIMITS), one each, never overlapping themselves,
 * reported to /admin/health (platform/job-status.ts); off under tests (the specs call the services directly):
 *  - at boot      the ODOO_ENV switch (env-switch.ts) — before anything else is sent — and the readiness hook of the
 *                 settings PUT (platform/settings/billing-rule.ts);
 *  - every 10 s   the worker tick (it is also woken after every commit that queued an op);
 *  - every hour   a ping (billingReady() needs a successful one within 24 h; also lifts a pause when healthy);
 *  - every 60 s   pulls of the invoices being paid (clicked in the last 2 h; pending references every 5 min);
 *  - every 5 min  list_events polling; the nightly reconciliation when due (03:00 Cairo, once a day);
 *  - once a day   retention of the billing tables (billing-retention.ts).
 * A failed run is logged and retried at the next interval.
 */
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SAAS_BILLING_LIMITS, cairoToday } from '@ecms/shared';
import { env } from '../../config/env.js';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { declareJob, recordJobRun } from '../../platform/job-status.js';
import { registerBillingEnableCheck } from '../../platform/settings/billing-rule.js';
import { commerceJobsEnabled } from '../jobs.js';
import { OdooService } from '../odoo/odoo.service.js';
import { BillingWorker } from './billing-worker.js';
import { purgeBillingTables } from './billing-retention.js';
import { EnvSwitch } from './env-switch.js';
import { BillingPoller } from './poll.js';
import { BillingReadinessService } from './readiness.js';
import { BillingReconciler } from './reconcile.js';

const SEC = 1000;

/** An error as a log line without a query's bound parameters (core/http/all-exceptions.filter.ts loggableError). */
const errText = (e: unknown): string => (e instanceof Error ? loggableError(e).msg : String(e));
const START_DELAY_MS = 20_000;

@Injectable()
export class BillingJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('BillingJobs');
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<string>();
  private retentionDay: string | null = null;

  constructor(
    private readonly worker: BillingWorker,
    private readonly poller: BillingPoller,
    private readonly reconciler: BillingReconciler,
    private readonly envSwitch: EnvSwitch,
    private readonly readiness: BillingReadinessService,
    private readonly odoo: OdooService,
  ) {}

  onModuleInit(): void {
    registerBillingEnableCheck(async () => {
      const r = await this.readiness.check();
      return { ready: r.ready, failed: r.items.filter((i) => i.required && !i.ok).map((i) => i.key) };
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!commerceJobsEnabled() || !env().ODOO_API_URL) return;
    // the switch runs before any op of the new environment is sent; a failure (the database not reachable at boot) is
    // retried by every tick until it went through
    await this.switchEnvironment();
    this.every('billing-worker', SAAS_BILLING_LIMITS.tickSec * SEC, async () => {
      if (!this.switched && !(await this.switchEnvironment())) return;
      await this.worker.drain();
    });
    // billingReady() / RESTRICT_OK and the checkout need a successful ping within 24 h: one every hour keeps it fresh
    this.every('billing-ping', 3600 * SEC, () => this.odoo.ping());
    this.every('billing-pay-pulls', SAAS_BILLING_LIMITS.payClickPullSec * SEC, () => this.poller.pullWatched());
    this.every('billing-poll', SAAS_BILLING_LIMITS.pollEventsSec * SEC, async () => {
      await this.poller.pollEvents();
      await this.reconciler.runIfDue();
    });
    this.every('billing-retention', 3600 * SEC, async () => {
      const today = cairoToday();
      if (this.retentionDay === today) return;
      const r = await purgeBillingTables();
      this.retentionDay = today;
      this.log.log({ msg: 'billing retention', ...r });
    });
  }

  private switched = false;

  /** The ODOO_ENV switch (env-switch.ts); true once it ran in this process. */
  private async switchEnvironment(): Promise<boolean> {
    try {
      await this.envSwitch.run();
      this.switched = true;
    } catch (e) {
      this.log.warn({ msg: 'billing env switch failed', err: errText(e) });
    }
    return this.switched;
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
    registerBillingEnableCheck(null);
  }

  private every(name: string, ms: number, fn: () => Promise<unknown>): void {
    declareJob(name);
    const run = () => {
      if (this.running.has(name)) return;
      this.running.add(name);
      void fn()
        .then(() => recordJobRun(name))
        .catch((e: unknown) => {
          // never a query's bound parameters (a DrizzleQueryError carries them in its message: a pay / PDF link's
          // token, a phone): neither in the log nor in /admin/health
          const err = errText(e);
          recordJobRun(name, err);
          this.log.warn({ msg: 'billing job failed', job: name, err });
        })
        .finally(() => this.running.delete(name));
    };
    const first = setTimeout(run, Math.min(START_DELAY_MS, ms));
    first.unref();
    const t = setInterval(run, ms);
    t.unref();
    this.timers.push(first, t);
  }
}
