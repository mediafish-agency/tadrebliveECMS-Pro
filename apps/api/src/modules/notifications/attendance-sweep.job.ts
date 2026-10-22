/**
 * Session digests sweep («attendance not taken», absences summary): every 5 minutes, for ACTIVE centers only — a live
 * notification stream, or a request in the last 30 minutes (tenant-activity.ts) — on the pool the center already has
 * open (TenantPools.leaseIfOpen: never opens one, never changes the LRU). Two centers at a time; centers on another
 * schema version are skipped. Per center: today's sessions are generated once a day (ensureSessionsForDate), then one
 * statement per digest kind for the sessions that ended 15 minutes ago (digests.ts deliverSessionDigest: one row per
 * session, one summary per user when several). Idle centers are covered by the daily pass's catch-up. Off under tests
 * (they call tick()). A center whose access is `billing_only` (locked / ended, «اشتراك المركز» §4.3) is skipped.
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import { recentTenants } from '../../core/tenancy/tenant-activity.js';
import { latestSchemaVersion } from '../../db/migrator.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../billing/monthly-billing.job.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { portalPushAbsences } from '../push/hooks.js';
import { publish } from './bus.js';
import { deliverSessionDigests } from './digests.js';
import { notificationHub } from './hub.js';

export const SWEEP_EVERY_MS = 5 * 60_000;
export const ACTIVE_WITHIN_MS = 30 * 60_000;
const CONCURRENCY = 2;

export interface SweepRun {
  centers: number;
  /** active centers without an open pool right now (skipped) */
  skipped: number;
  delivered: number;
  failed: number;
}

@Injectable()
export class AttendanceSweepJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AttendanceSweep');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<SweepRun> | null = null;
  private stopped = false;
  /** center → the Cairo date its sessions were last generated for */
  private readonly ensured = new Map<number, string>();

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One sweep (never two at once). */
  tick(): Promise<SweepRun> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Centers in use now: a stream open, or a request in the last 30 minutes. */
  protected activeCenters(): TenantRecord[] {
    const by = new Map<number, TenantRecord>();
    for (const t of recentTenants(ACTIVE_WITHIN_MS)) by.set(t.id, t);
    for (const t of notificationHub().tenantsWithStreams()) if (!by.has(t.id)) by.set(t.id, t);
    return [...by.values()];
  }

  protected lease(t: TenantRecord): { db: TenantConn; release: () => void } | null {
    const l = tenantPools().leaseIfOpen(t.dbName);
    return l ? { db: l.db as unknown as TenantConn, release: l.release } : null;
  }

  /** Today's sessions of the center are generated (once per center and Cairo day). */
  protected async ensureToday(db: TenantConn, t: TenantRecord, today: string): Promise<void> {
    if (this.ensured.get(t.id) === today) return;
    await ensureSessionsForDate(db, today);
    this.ensured.set(t.id, today);
  }

  /** Limit the digests to these sessions (null = all; tests on a shared database). */
  protected onlySessions(): readonly number[] | null {
    return null;
  }

  /** One center: today's sessions once a day, then the session digests now due. */
  async sweepCenter(db: TenantConn, t: TenantRecord, today = cairoToday()): Promise<number> {
    await this.ensureToday(db, t, today);
    const only = this.onlySessions();
    const d = await deliverSessionDigests(db, { recent: true }, only ? { sessionIds: only } : {});
    publish(t.id, d);
    // Phase 8 (P8-A3): the portal's `attendance.absent` of the sessions now over (a no-op unless the app's push is on)
    await portalPushAbsences(db, t);
    return d.length;
  }

  private async run(): Promise<SweepRun> {
    const latest = latestSchemaVersion('tenant');
    const list = this.activeCenters().filter((t) => t.status === 'active' && t.schemaVersion === latest && !skipsCenterJobs(t));
    const out: SweepRun = { centers: 0, skipped: 0, delivered: 0, failed: 0 };
    let next = 0;
    const worker = async () => {
      while (next < list.length && !this.stopped) {
        const t = list[next++]!;
        const lease = this.lease(t);
        if (!lease) {
          out.skipped++;
          continue;
        }
        out.centers++;
        try {
          out.delivered += await this.sweepCenter(lease.db, t);
        } catch (e) {
          out.failed++;
          this.log.warn(`attendance sweep (${t.slug}): ${e instanceof Error ? e.message : String(e)}`);
        } finally {
          lease.release();
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(CONCURRENCY, list.length)) }, worker));
    return out;
  }
}
