/**
 * The LMS sweep: every LMS_SWEEP_MS (30 s), the ACTIVE centers (a request in the last 30 minutes or a live
 * notification stream) on the latest schema with the integration enabled (cached 10 min) and an open pool
 * (leaseIfOpen: never opens or warms a shared pool) get a drain when they have work (a due queue pair or a due row).
 * Idle centers are reached by the after-commit wake-ups (lms-wake.ts, own short pool) and the daily pass (lms-daily.ts,
 * from the monthly-billing job). Off under tests (they call drainCenter). On shutdown, claiming stops and the calls in
 * flight are aborted: their rows stay in doubt and are resent with the same key later.
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recentTenants } from '../../core/tenancy/tenant-activity.js';
import { latestSchemaVersion } from '../../db/migrator.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled, registerDailyCenterHook } from '../billing/monthly-billing.job.js';
import { notificationHub } from '../notifications/hub.js';
import { lmsDaily } from './lms-daily.js';
import { REVOCATION_SQL, cachedEnabled, lmsShutdown, lmsTiming } from './lms-runtime.js';
import { runCenter, stopLmsWake } from './lms-wake.js';
import './lms-worker.js'; // registers the drain with lms-wake

export const ACTIVE_WITHIN_MS = 30 * 60_000;

/**
 * Is there LMS work in this center right now? (one cheap statement) Rows of a frozen scope never count; while the
 * integration is disabled only the money-relevant rows of its scope do (REVOCATION_SQL).
 */
export async function hasLmsWork(db: TenantConn): Promise<boolean> {
  const r = await db.execute(sql`select
      exists (select 1 from lms_queue q, lms_settings s where s.id = 1 and s.enabled and q.due_at <= now())
      or exists (select 1 from lms_subscriptions r join lms_settings s on s.id = 1 and r.environment = s.environment and r.instance_id = s.instance_id
        where r.next_attempt_at <= now() and (r.locked_until is null or r.locked_until < now()) and (s.enabled or ${REVOCATION_SQL})) as work`);
  return !!(r.rows[0] as { work?: boolean } | undefined)?.work;
}

/** The daily hook (registered with the billing job): best-effort. */
export async function lmsDailyHook(db: Parameters<typeof lmsDaily>[0], t: TenantRecord, asOf: string): Promise<void> {
  await lmsDaily(db, t, asOf);
}

@Injectable()
export class LmsSyncJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LmsSync');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private stopped = false;

  onModuleInit(): void {
    registerDailyCenterHook(lmsDailyHook);
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), lmsTiming().sweepMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    stopLmsWake();
    lmsShutdown();
  }

  /** One sweep (never two at once). Resolves the number of centers drained. */
  tick(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Centers in use now: a request in the last 30 minutes or a stream open. */
  protected activeCenters(): TenantRecord[] {
    const by = new Map<number, TenantRecord>();
    for (const t of recentTenants(ACTIVE_WITHIN_MS)) by.set(t.id, t);
    for (const t of notificationHub().tenantsWithStreams()) if (!by.has(t.id)) by.set(t.id, t);
    return [...by.values()];
  }

  private async sweep(): Promise<number> {
    const latest = latestSchemaVersion('tenant');
    const list = this.activeCenters().filter((t) => t.status === 'active' && t.schemaVersion === latest && cachedEnabled(t.id) !== false);
    const done = await Promise.all(list.map((t) => (this.stopped ? false : runCenter(t, { openOwnPool: false, precheck: hasLmsWork }).catch((e: unknown) => {
      this.log.warn(`lms sweep (${t.slug}): ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }))));
    return done.filter(Boolean).length;
  }
}
