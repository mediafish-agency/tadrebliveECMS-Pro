/**
 * The push sweep (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9): every MOBILE_LIMITS.push.sweepSec (60 s) the centers the
 * platform setting `apps.mobile` lists (all live centers with `allCenters`; active or suspended, on the latest schema)
 * whose database has work now (hasPushWork: a due row, a lease to recover) get a drain — through runPushCenter (two
 * centers at once, one drain per center). A center whose pool is open is checked every sweep; the others (idle) every
 * PUSH_IDLE_SWEEP_EVERY-th sweep (10 minutes) with a short pool of their own: the wake-ups and the per-center timers
 * (push-wake.ts) cover them in between, the sweep catches what a restart dropped. A center listed while `apps.push` is
 * off still gets its pass: the drain then drops its due rows (push_off). Nothing listed: no query at all. Off under
 * tests (specs drain directly).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { and, inArray } from 'drizzle-orm';
import { MOBILE_LIMITS, appsAnyMobile } from '@ecms/shared';
import { appsSetting } from '../../auth/apps-state.js';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { latestSchemaVersion } from '../../db/migrator.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../billing/monthly-billing.job.js';
import { hasPushWork } from './push-drain.js';
import { runPushCenter, stopPushWake } from './push-wake.js';

export const PUSH_IDLE_SWEEP_EVERY = 10;

@Injectable()
export class PushSweepJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('PushSweep');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private stopped = false;
  private ticks = 0;

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), MOBILE_LIMITS.push.sweepSec * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    stopPushWake();
  }

  /** One sweep (never two at once). Resolves the number of centers drained. */
  tick(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The listed centers (see the module comment); [] while nothing is listed. */
  protected async listedCenters(): Promise<TenantRecord[]> {
    const s = await appsSetting();
    if (!appsAnyMobile(s)) return [];
    const latest = latestSchemaVersion('tenant');
    const where = s.mobile.allCenters
      ? inArray(tenants.status, ['active', 'suspended'])
      : and(inArray(tenants.status, ['active', 'suspended']), inArray(tenants.id, s.mobile.tenantIds));
    const list = await platformDb().select().from(tenants).where(where);
    return list.filter((t) => t.schemaVersion === latest);
  }

  private async sweep(): Promise<number> {
    const all = this.ticks++ % PUSH_IDLE_SWEEP_EVERY === 0;
    let list: TenantRecord[];
    try {
      list = await this.listedCenters();
    } catch (e) {
      this.log.warn(`push sweep: ${e instanceof Error ? loggableError(e).msg : String(e)}`);
      return 0;
    }
    if (!list.length) return 0;
    const pools = tenantPools();
    const isOpen = (t: TenantRecord): boolean => {
      const lease = pools.leaseIfOpen(t.dbName);
      lease?.release();
      return !!lease;
    };
    const due = list.filter((t) => all || isOpen(t));
    const done = await Promise.all(due.map((t) => (this.stopped ? false : runPushCenter(t, { openOwnPool: all, precheck: hasPushWork }).catch((e: unknown) => {
      this.log.warn(`push sweep (${t.slug}): ${e instanceof Error ? loggableError(e).msg : String(e)}`);
      return false;
    }))));
    return done.filter(Boolean).length;
  }
}
