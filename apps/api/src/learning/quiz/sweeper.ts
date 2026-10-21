/**
 * The attempts' sweeper (L-Q1; docs/PHASE9-LMS-PLAN.md §8.4 step 6, F18): every QUIZ_LIMITS.sweeperSec (60 s), in this
 * process, the centers active in the last 30 minutes (a request, or a live notification stream: a quiz in progress means
 * requests) on the latest schema whose tenant pool is OPEN (TenantPools.leaseIfOpen: never opens or warms a pool) get
 * their attempts past deadline + grace finalized with what was saved (`auto_submitted`; attempts.service.ts
 * finalizeExpired: one short transaction per attempt, nothing held during a network call). Idle centers: the daily
 * center pass runs the same, and every read of an attempt (the learner's, the staff's list) finalizes it lazily — so a
 * late sweep never changes a score, only when it shows. Off under tests (they call finalizeExpired).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { QUIZ_LIMITS } from '@ecms/shared';
import { recentTenants } from '../../core/tenancy/tenant-activity.js';
import { latestSchemaVersion } from '../../db/migrator.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled, registerDailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { notificationHub } from '../../modules/notifications/hub.js';
import { LearningAttemptsService } from './attempts.service.js';

const ACTIVE_WITHIN_MS = 30 * 60_000;

let dailyAttempts: LearningAttemptsService | null = null;
/** The daily center pass (registered once per process): expired attempts of idle centers. */
async function finalizeExpiredDaily(db: TenantDb, _t: TenantRecord): Promise<void> {
  await dailyAttempts?.finalizeExpired(db as unknown as TenantConn, { limit: 2000 });
}

@Injectable()
export class LearningAttemptSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LearningSweeper');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;

  constructor(private readonly attempts: LearningAttemptsService) {}

  onModuleInit(): void {
    dailyAttempts = this.attempts;
    registerDailyCenterHook(finalizeExpiredDaily);
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick(), QUIZ_LIMITS.sweeperSec * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One sweep (never two at once): the number of attempts finalized. */
  tick(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async sweep(): Promise<number> {
    const latest = latestSchemaVersion('tenant');
    const by = new Map<number, TenantRecord>();
    for (const t of recentTenants(ACTIVE_WITHIN_MS)) by.set(t.id, t);
    for (const t of notificationHub().tenantsWithStreams()) if (!by.has(t.id)) by.set(t.id, t);
    let n = 0;
    for (const t of by.values()) {
      if (t.status !== 'active' || t.schemaVersion !== latest) continue;
      const lease = tenantPools().leaseIfOpen(t.dbName);
      if (!lease) continue;
      try {
        n += await this.attempts.finalizeExpired(lease.db as unknown as TenantConn);
      } catch (e) {
        this.log.warn(`attempt sweep (${t.slug}): ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        lease.release();
      }
    }
    return n;
  }
}
