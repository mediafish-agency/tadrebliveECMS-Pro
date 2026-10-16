/**
 * OWNER: M1. The WhatsApp sweep: every WA_LIMITS.sweepSec (30 s) the centers with an ACTIVE route (platform wa_routes;
 * the center active or suspended, on the latest schema) whose database has work now (hasWaWork: a pending webhook
 * event, a due outbox row, an in-doubt row to settle, a due media download, a paused connection to probe) get a drain —
 * through runWaCenter (≤ 2 centers at once, serial per center). A center whose pool is open is checked every sweep; the
 * others (idle) every 10th sweep (5 minutes) with a short pool of their own: the wake-ups and the per-center timers
 * (wa-wake.ts) cover them in between, the sweep catches what a restart dropped. Off under tests (specs drain directly).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { WA_LIMITS } from '@ecms/shared';
import { latestSchemaVersion } from '../../db/migrator.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants, waRoutes } from '../../db/platform.schema.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../../modules/billing/monthly-billing.job.js';
import { hasWaWork } from './wa-drain.js';
import { runWaCenter, stopWaWake } from './wa-wake.js';

export const WA_IDLE_SWEEP_EVERY = 10;

@Injectable()
export class WaSweepJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('WaSweep');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private stopped = false;
  private ticks = 0;

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), WA_LIMITS.sweepSec * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    stopWaWake();
  }

  /** One sweep (never two at once). Resolves the number of centers drained. */
  tick(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The centers with an active route (see the file comment). */
  protected async routedCenters(): Promise<TenantRecord[]> {
    const latest = latestSchemaVersion('tenant');
    const list = await platformDb().select({ t: tenants }).from(waRoutes).innerJoin(tenants, eq(tenants.id, waRoutes.tenantId))
      .where(and(eq(waRoutes.status, 'active'), inArray(tenants.status, ['active', 'suspended'])));
    return list.map((r) => r.t).filter((t) => t.schemaVersion === latest);
  }

  private async sweep(): Promise<number> {
    const all = this.ticks++ % WA_IDLE_SWEEP_EVERY === 0;
    let list: TenantRecord[];
    try {
      list = await this.routedCenters();
    } catch (e) {
      this.log.warn(`whatsapp sweep: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
    const pools = tenantPools();
    const isOpen = (t: TenantRecord): boolean => {
      const lease = pools.leaseIfOpen(t.dbName);
      lease?.release();
      return !!lease;
    };
    const due = list.filter((t) => all || isOpen(t));
    const done = await Promise.all(due.map((t) => (this.stopped ? false : runWaCenter(t, { openOwnPool: all, precheck: hasWaWork }).catch((e: unknown) => {
      this.log.warn(`whatsapp sweep (${t.slug}): ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }))));
    return done.filter(Boolean).length;
  }
}
