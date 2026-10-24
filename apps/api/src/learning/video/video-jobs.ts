/**
 * The queue's upkeep (L-V1; docs/PHASE9-LMS-PLAN.md §5.1 step 3, §5.5, §10.3 R44):
 *   - ENQUEUE (`enqueueVideo`, a center's context): an `uploaded` video gets its transcode job when protected video is on
 *     for the center (the platform's `learning.video` + the bucket and its CDN), its month of source minutes is under
 *     learningTranscodeMinutes and its live jobs under `learning.worker.maxQueuedPerCenter`; else it waits `uploaded`
 *     (`videoWaitReason` tells the staff why). The job first, then the tenant row `queued`.
 *   - THE LEASE SWEEP (every minute): a job whose lease expired without a heartbeat (a crashed worker) is a retryable
 *     `timeout` failure — back to the queue after the backoff, or failed at max_attempts.
 *   - THE REPAIR SWEEP (every 10 minutes, per center listed for video): an `uploaded` video without a job is enqueued; a
 *     `queued` / `processing` one whose job ended is set from that job (failed → failed, otherwise enqueued again); a
 *     live job whose media was deleted is cancelled. The tenant row is the truth for deletions, the job for progress.
 *   - R44's video step (registerLearningRetentionStep, the daily center pass): a ready video's SOURCE goes
 *     `keep_source_days` after ready (lrn_media.src_delete_after; its bytes leave the quota), a deleted video's segments
 *     go (the whole `lrn/v/<hex>/` prefix) and its keys — L-A3's step deletes the row 7 days after the deletion; the
 *     daily upkeep (LRN_VIDEO_UPKEEP_STEP, the second review F2): a source never probed 7 days after its upload alerts ops
 *     (it counts in full from then), a ready video's older attempts are purged again.
 * The timers run in the API process only (never under the test runner: specs call the ticks).
 * Phase 10 (B2): «protected video is on for the center» is THE availability rule (learning-state.ts availabilityOf; with
 * the setting's `byPlan` on, the center's entitlements), and the repair sweep's list of centers is its SQL twin
 * (core/limits videoOnSql — one statement, never a loop over every center); the daily storage snapshot counts what the
 * quota counts (media/storage-quota.ts storageUsed: a video's original upload excluded, live reservations included).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LRN_FAILED_SOURCE_KEEP_DAYS, LRN_MEDIA_FAILURES, LRN_SOURCE_WAIT_FREE_DAYS, cairoToday, learningVideoFor, type LearningPlatformSetting } from '@ecms/shared';
import { ENTITLEMENT_JOINS, resolveTenantLimit, videoOnSql } from '../../core/limits/limits.js';
import { platformDb } from '../../db/platform-db.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../../modules/billing/monthly-billing.job.js';
import { pgArray } from '../../modules/billing/sql.js';
import { availabilityOf, learningSetting } from '../learning-state.js';
import { FAILED_SRC_DELETE_AFTER_SQL, storageUsed } from '../media/storage-quota.js';
import { registerLearningRetentionStep, type LearningRetentionStep } from '../retention/retention.js';
import { centerRecord, onCenter } from './centers.js';
import { insertJob, JOB_COLUMNS, liveJobs, monthSourceMinutes, type JobRow } from './jobs.js';
import { all, exec, first } from './sql-util.js';
import { VIDEO_PREFIX_RE, videoStore } from './video-store.js';
import { WorkerService } from './worker.service.js';

export type EnqueueResult = 'queued' | 'budget' | 'full' | 'off';

/** Why an `uploaded` video is not queued (null = it can be). */
export async function videoWaitReason(tenantId: number, s?: LearningPlatformSetting): Promise<Exclude<EnqueueResult, 'queued'> | null> {
  const setting = s ?? (await learningSetting().catch(() => null));
  if (!setting || !(await availabilityOf(setting, tenantId)).video || !videoStore()) return 'off';
  const limit = (await resolveTenantLimit(tenantId, 'learningTranscodeMinutes')).value;
  if ((await monthSourceMinutes(platformDb(), tenantId)) >= limit) return 'budget';
  if ((await liveJobs(platformDb(), tenantId)) >= setting.worker.maxQueuedPerCenter) return 'full';
  return null;
}

/** Give an `uploaded` video its job (see the module comment). Runs on the center's connection. */
export async function enqueueVideo(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, mediaId: number): Promise<EnqueueResult> {
  const m = await first<{ status: string; kind: string; srcBytes: number | null }>(conn, sql`
    select status, kind, src_bytes::float8 as "srcBytes" from lrn_media where id = ${mediaId} and deleted_at is null`);
  if (!m || m.kind !== 'video' || m.status !== 'uploaded') return 'off';
  const wait = await videoWaitReason(tenant.id);
  if (wait) return wait;
  await insertJob(platformDb(), tenant.id, mediaId, Number(m.srcBytes ?? 0));
  await exec(conn, sql`update lrn_media set status = 'queued', failure = null, updated_at = now() where id = ${mediaId} and status = 'uploaded'`);
  return 'queued';
}

/** A video deleted by the staff: its live job cancelled, its keys and segments purged (best effort; R44 again daily). */
export async function videoDeleted(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, mediaId: number, worker?: WorkerService): Promise<void> {
  await exec(platformDb(), sql`update learning_jobs set status = 'cancelled', last_error = 'media_deleted', finished_at = now(), updated_at = now()
    where tenant_id = ${tenant.id} and media_id = ${mediaId} and status = 'queued'`);
  await exec(conn, sql`delete from lrn_media_keys where media_id = ${mediaId}`);
  worker?.keys?.forget((tenant as TenantRecord).dbName ?? '', mediaId);
  const m = await first<{ cdnPrefix: string | null }>(conn, sql`select cdn_prefix as "cdnPrefix" from lrn_media where id = ${mediaId}`);
  const hex = m?.cdnPrefix ? VIDEO_PREFIX_RE.exec(m.cdnPrefix)?.[1] : null;
  const store = videoStore();
  // a leased job learns of it at its next heartbeat (cancel) and the API purges then; here: what is already there
  if (hex && store) {
    void store.deletePrefix(`lrn/v/${hex}/`).then(() => exec(conn, sql`update lrn_media set cdn_prefix = null, manifest = null where id = ${mediaId} and status = 'deleted'`))
      .catch(() => undefined);
  }
}

/**
 * The center's storage of the day (the daily center pass): learning_usage_daily.storage_bytes = what its learning files
 * count (Phase 10, D14: storageUsed — renditions, documents and images, a video's original upload excluded, + the live
 * reservations) — the console's «استهلاك التعلّم» shows the month's last snapshot. Written only for a center with files
 * (or with a row today already).
 */
export async function storageSnapshot(conn: TenantConn, tenantId: number, now = new Date()): Promise<number> {
  const u = await storageUsed(conn);
  const bytes = Math.round(u.used + u.reserved);
  const day = cairoToday(now);
  if (bytes > 0) {
    await exec(platformDb(), sql`insert into learning_usage_daily (tenant_id, day, storage_bytes) values (${tenantId}, ${day}::date, ${bytes})
      on conflict (tenant_id, day) do update set storage_bytes = excluded.storage_bytes`);
  } else {
    await exec(platformDb(), sql`update learning_usage_daily set storage_bytes = 0 where tenant_id = ${tenantId} and day = ${day}::date`);
  }
  return bytes;
}

export const LRN_VIDEO_RETENTION = { batchSize: 50 } as const;

/**
 * R44, video: sources past keep_source_days, the originals of FAILED videos past LRN_FAILED_SOURCE_KEEP_DAYS (review #2:
 * src_delete_after, set when the video failed — a row of an earlier release without it: 7 days after its last change;
 * the row stays `failed`, a retry is refused then) and deleted videos' segments (one store call per row).
 */
export const LRN_VIDEO_RETENTION_STEP: LearningRetentionStep = {
  name: 'lrnVideo',
  batchSize: LRN_VIDEO_RETENTION.batchSize,
  async batch(conn, _tenant, now, batchSize) {
    const store = videoStore();
    if (!store) return 0;
    const at = sql`${now.toISOString()}::timestamptz`;
    const list = await all<{ id: number; status: string; srcKey: string | null; cdnPrefix: string | null }>(conn, sql`
      select id, status, src_key as "srcKey", cdn_prefix as "cdnPrefix" from lrn_media
      where kind = 'video' and ((status = 'ready' and src_key is not null and src_delete_after <= ${at})
        or (status = 'failed' and src_key is not null and coalesce(src_delete_after, updated_at + make_interval(days => ${LRN_FAILED_SOURCE_KEEP_DAYS})) <= ${at})
        or (status = 'deleted' and cdn_prefix is not null))
      order by id limit ${batchSize}`);
    let done = 0;
    for (const r of list) {
      try {
        if ((r.status === 'ready' || r.status === 'failed') && r.srcKey) {
          await store.delete(r.srcKey);
          await exec(conn, sql`update lrn_media set stored_bytes = greatest(0, stored_bytes - coalesce(src_bytes, 0)), src_key = null, src_delete_after = null, updated_at = now()
            where id = ${r.id} and src_key = ${r.srcKey}`);
        } else if (r.cdnPrefix) {
          const hex = VIDEO_PREFIX_RE.exec(r.cdnPrefix)?.[1];
          if (hex) await store.deletePrefix(`lrn/v/${hex}/`);
          await exec(conn, sql`delete from lrn_media_keys where media_id = ${r.id}`);
          await exec(conn, sql`update lrn_media set cdn_prefix = null, manifest = null where id = ${r.id}`);
        }
        done++;
      } catch {
        // the store failed: the row waits for the next day
      }
    }
    return done;
  },
};

/** How long the daily upkeep keeps purging a ready video's older attempts (days after it was ready). */
export const LRN_VIDEO_UPKEEP = { olderAttemptsDays: 14, batchSize: 50 } as const;

/**
 * The daily upkeep of a center's videos (the second review, F2 item 7), with R44's steps (the daily center pass; deletes
 * nothing of the center's files, returns 0):
 *   L1  a video still `uploaded` / `queued` LRN_SOURCE_WAIT_FREE_DAYS (7) after its upload — never probed (the worker
 *       off or paused, the month's transcode budget spent) — counts its original in full from then (storage-quota.ts);
 *       ops are told: `learning_video_stuck` (subject `t:<id>`, {total, since, newest}) — only while protected video is
 *       on for the center, and only when the stuck videos grew since the last alert (acknowledged or not);
 *   L3  the older attempts' segments of a video ready in the last LRN_VIDEO_UPKEEP.olderAttemptsDays (a retry writes
 *       under a new prefix; the completion's purge is best effort — a failed one left them in the bucket for good):
 *       purged again (the counted bytes never included them).
 */
export const LRN_VIDEO_UPKEEP_STEP: LearningRetentionStep = {
  name: 'lrnVideoUpkeep',
  batchSize: LRN_VIDEO_UPKEEP.batchSize,
  async batch(conn, tenant, now, batchSize) {
    const at = sql`${now.toISOString()}::timestamptz`;
    // re-review #5: only where protected video is on for the center (else its videos wait by design — `off`), and only
    // when the stuck videos GREW since the last alert (more of them, or a newer one): the same rows never reopen it
    const setting = await learningSetting().catch(() => null);
    const videoOn = !!setting && !!videoStore() && (await availabilityOf(setting, tenant.id).catch(() => ({ video: false }))).video;
    const stuck = videoOn ? await first<{ n: number; since: string | null; newest: string | null }>(conn, sql`
      select count(*)::int as n, min(created_at)::text as since, to_json(max(created_at)) #>> '{}' as newest from lrn_media
       where kind = 'video' and deleted_at is null and status in ('uploaded', 'queued') and src_key is not null
         and created_at <= ${at} - make_interval(hours => ${LRN_SOURCE_WAIT_FREE_DAYS * 24})`) : null;
    const n = Number(stuck?.n ?? 0);
    if (n > 0) {
      const subject = `t:${tenant.id}`;
      const last = await first<{ details: { total?: unknown; newest?: unknown } | null }>(platformDb(), sql`
        select details from ops_alerts where kind = 'learning_video_stuck' and subject = ${subject} order by last_at desc limit 1`);
      const before = last?.details ?? null;
      const newest = Date.parse(stuck!.newest ?? '');
      const grew = !before || n > Number(before.total ?? 0) || (Number.isFinite(newest) && newest > Date.parse(String(before.newest ?? '')));
      if (grew || Number.isNaN(Date.parse(String(before?.newest ?? '')))) {
        await raiseOpsAlert({ kind: 'learning_video_stuck', severity: 'warning', subject, details: { total: n, since: stuck!.since, newest: stuck!.newest } });
      }
    }
    const store = videoStore();
    if (store) {
      const ready = await all<{ cdnPrefix: string }>(conn, sql`
        select cdn_prefix as "cdnPrefix" from lrn_media
         where kind = 'video' and status = 'ready' and attempt > 1 and cdn_prefix is not null
           and ready_at > ${at} - make_interval(days => ${LRN_VIDEO_UPKEEP.olderAttemptsDays})
         order by id limit ${batchSize}`);
      for (const r of ready) {
        const m = VIDEO_PREFIX_RE.exec(r.cdnPrefix);
        if (!m) continue;
        for (let a = 1; a < Number(m[2]); a++) await store.deletePrefix(`lrn/v/${m[1]}/a${a}/`).catch(() => undefined);
      }
    }
    return 0;
  },
};

@Injectable()
export class VideoJobs implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LearningVideoJobs');
  private leaseTimer: NodeJS.Timeout | null = null;
  private repairTimer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly worker: WorkerService) {}

  onModuleInit(): void {
    registerLearningRetentionStep(LRN_VIDEO_RETENTION_STEP);
    registerLearningRetentionStep(LRN_VIDEO_UPKEEP_STEP);
    if (!monthlyBillingJobEnabled()) return;
    this.leaseTimer = setInterval(() => void this.leaseSweep().catch((e: unknown) => this.log.warn(`lease sweep: ${String(e)}`)), 60_000);
    this.leaseTimer.unref();
    this.repairTimer = setInterval(() => void this.repairSweep().catch((e: unknown) => this.log.warn(`repair sweep: ${String(e)}`)), 10 * 60_000);
    this.repairTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    if (this.repairTimer) clearInterval(this.repairTimer);
  }

  /** Expired leases → a retryable `timeout` (or failed at max_attempts). How many. */
  async leaseSweep(): Promise<number> {
    const expired = await all<JobRow>(platformDb(), sql`select ${JOB_COLUMNS} from learning_jobs j where j.status = 'leased' and j.lease_until < now() order by j.id limit 50`);
    for (const j of expired) {
      const tenant = await centerRecord(j.tenantId);
      if (!tenant) {
        await this.worker.cancelJob(j, null, 'center_gone');
        continue;
      }
      if (j.attempt + 1 < j.maxAttempts) await this.worker.requeue(j, tenant, 'timeout', 'lease expired');
      else await this.worker.finishFailed(j, tenant, 'timeout', 'lease expired');
    }
    return expired.length;
  }

  /** The 10-minute repair of tenant rows and jobs (see the module comment). */
  async repairSweep(): Promise<{ centers: number; enqueued: number; repaired: number; cancelled: number }> {
    const out = { centers: 0, enqueued: 0, repaired: 0, cancelled: 0 };
    if (this.running) return out;
    this.running = true;
    try {
      const s = await learningSetting();
      // Phase 10: with `byPlan` on, the centers protected video is on for by THE rule's SQL twin (one statement)
      const ids = new Set<number>(s.byPlan
        ? (await all<{ id: number }>(platformDb(), sql`select t.id from tenants t ${ENTITLEMENT_JOINS} where t.status = 'active' and ${videoOnSql(s, cairoToday())}`)).map((r) => Number(r.id))
        : s.video.allCenters
          ? (await all<{ id: number }>(platformDb(), sql`select id from tenants where status = 'active'`)).map((r) => Number(r.id)).filter((id) => learningVideoFor(s, id))
          : s.video.tenantIds.filter((id) => learningVideoFor(s, id)));
      for (const r of await all<{ id: number }>(platformDb(), sql`select distinct tenant_id as id from learning_jobs where status in ('queued','leased')`)) ids.add(Number(r.id));
      for (const id of ids) {
        const tenant = await centerRecord(id);
        if (!tenant || tenant.status !== 'active') continue;
        out.centers++;
        try {
          const r = await onCenter(tenant, (db) => this.repairCenter(db, tenant));
          out.enqueued += r.enqueued;
          out.repaired += r.repaired;
          out.cancelled += r.cancelled;
        } catch (e) {
          this.log.warn(`repair sweep, center ${tenant.slug}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      this.running = false;
    }
    return out;
  }

  private async repairCenter(db: TenantConn, tenant: TenantRecord): Promise<{ enqueued: number; repaired: number; cancelled: number }> {
    const r = { enqueued: 0, repaired: 0, cancelled: 0 };
    const jobs = await all<JobRow>(platformDb(), sql`select distinct on (j.media_id) ${JOB_COLUMNS} from learning_jobs j
      where j.tenant_id = ${tenant.id} and j.kind = 'transcode' order by j.media_id, j.id desc`);
    const byMedia = new Map(jobs.map((j) => [Number(j.mediaId), j]));
    const media = await all<{ id: number; status: string }>(db, sql`select id, status from lrn_media where kind = 'video'
      and (status in ('uploaded','queued','processing') or (status = 'deleted' and id = any(${pgArray(jobs.filter((j) => j.status === 'queued' || j.status === 'leased').map((j) => Number(j.mediaId)))}::int[])))`);
    for (const m of media) {
      const j = byMedia.get(Number(m.id));
      const live = j && (j.status === 'queued' || j.status === 'leased');
      if (m.status === 'deleted') {
        if (j && j.status === 'queued') {
          await this.worker.cancelJob(j, tenant, 'media_deleted');
          r.cancelled++;
        }
        continue;
      }
      if (live) {
        if (m.status === 'uploaded') {
          await exec(db, sql`update lrn_media set status = 'queued', updated_at = now() where id = ${m.id} and status = 'uploaded'`);
          r.repaired++;
        }
        continue;
      }
      if (m.status !== 'uploaded' && j?.status === 'failed') {
        const code = (j.lastError ?? '').split(':')[0] || 'encode';
        // F2 item 4: every path to `failed` drops the reservation (a retry re-makes it under the quota lock)
        await exec(db, sql`update lrn_media set status = 'failed', failure = ${code}, reserved_bytes = 0, src_delete_after = ${FAILED_SRC_DELETE_AFTER_SQL}, updated_at = now()
          where id = ${m.id} and status in ('queued','processing') and ${code} = any(${pgArray([...LRN_MEDIA_FAILURES])}::text[])`);
        r.repaired++;
        continue;
      }
      if (m.status !== 'uploaded') {
        await exec(db, sql`update lrn_media set status = 'uploaded', updated_at = now() where id = ${m.id} and status in ('queued','processing')`);
        r.repaired++;
      }
      if ((await enqueueVideo(db, tenant, Number(m.id))) === 'queued') r.enqueued++;
    }
    return r;
  }
}
