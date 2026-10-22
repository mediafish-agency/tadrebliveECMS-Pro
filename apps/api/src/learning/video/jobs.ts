/**
 * The transcoding queue (L-V1; docs/PHASE9-LMS-PLAN.md §2.3, §5.1, §5.5, §5.10; platform `learning_jobs`, 0015 + 0017):
 *   - ENQUEUE (a video upload's completion, media.service.ts V1's hunk; the sweep; a staff retry): the center's month of
 *     source minutes (Σ the probed durations of its jobs created this Cairo month) must be under learningTranscodeMinutes
 *     and its live jobs under `learning.worker.maxQueuedPerCenter` — otherwise the file waits `uploaded` (the sweep
 *     enqueues it when room appears; «تجاوز المركز حد معالجة الفيديو لهذا الشهر» is the DTO's `failure`-less state).
 *     The job is written first (one live job per center + media + kind: the partial unique index), then the tenant row
 *     becomes `queued`; the 10-minute sweep repairs a half-done pair (§5.5).
 *   - The staff's view of a video in the queue: stage, progress, queue position and ETA (`videoJobInfo`).
 *   - ETA (§5.10) = the work ahead (source seconds, estimated from the size when not probed yet) × the measured cost
 *     (active encode seconds per source second over the last 7 days; S4's 2.07 h per lecture-hour until measured) ×
 *     the duty factor of the day / night split, + what is left of the current job.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, WORKER_LIMITS, type LearningJobKind } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { all as rows } from './sql-util.js';

/** Active encode seconds per source second before any job was measured (S4: 7,439 CPU-s for a 3,600-s lecture). */
export const DEFAULT_ENCODE_COST = 7439 / 3600;
/** Wall time per active second (the night at full speed, the day at the 50 % duty, the guard rails' pauses). */
export const DUTY_FACTOR = 1.5;
/** A source's seconds estimated from its size before the probe (a phone recording ≈ 7.2 Mbit/s, S4). */
export const SOURCE_BYTES_PER_SEC = 900_000;

export interface JobRow {
  id: number;
  tenantId: number;
  mediaId: number;
  kind: LearningJobKind;
  status: 'queued' | 'leased' | 'done' | 'failed' | 'cancelled';
  priority: number;
  attempt: number;
  maxAttempts: number;
  notBefore: Date;
  leaseToken: string | null;
  leaseUntil: Date | null;
  workerId: string | null;
  stage: string | null;
  progress: number | null;
  srcBytes: number | null;
  durationMs: number | null;
  ladder: string[] | null;
  lastError: string | null;
  rendition: string | null;
  paused: boolean;
  pauseReason: string | null;
  heartbeatAt: Date | null;
  activeSec: number;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** The columns of a job as JobRow (camelCase, numbers) — the table aliased `j`. */
export const JOB_COLUMNS = sql.raw(`j.id::int as "id", j.tenant_id as "tenantId", j.media_id as "mediaId", j.kind, j.status, j.priority, j.attempt, j.max_attempts as "maxAttempts", j.not_before as "notBefore", j.lease_token as "leaseToken", j.lease_until as "leaseUntil", j.worker_id as "workerId", j.stage, j.progress::float8 as progress, j.src_bytes::float8 as "srcBytes", j.duration_ms as "durationMs", j.ladder, j.last_error as "lastError", j.rendition, j.paused, j.pause_reason as "pauseReason", j.heartbeat_at as "heartbeatAt", j.active_sec as "activeSec", j.created_at as "createdAt", j.updated_at as "updatedAt", j.started_at as "startedAt", j.finished_at as "finishedAt"`);

/** The first day of this Cairo month ('YYYY-MM-01'). */
export const cairoMonthStart = (now = new Date()): string => `${cairoToday(now).slice(0, 7)}-01`;

/** Source seconds of a job (probed, else estimated from the size). */
export const sourceSecOf = (j: Pick<JobRow, 'durationMs' | 'srcBytes'>): number =>
  j.durationMs ? j.durationMs / 1000 : Math.max(60, (j.srcBytes ?? 0) / SOURCE_BYTES_PER_SEC);

/** The center's source minutes this Cairo month (the probed durations of its transcode jobs, cancelled ones excluded). */
export async function monthSourceMinutes(conn: PlatformConn, tenantId: number, now = new Date()): Promise<number> {
  const r = await conn.execute(sql`select coalesce(sum(duration_ms), 0)::float8 as ms from learning_jobs
    where tenant_id = ${tenantId} and kind = 'transcode' and status <> 'cancelled' and created_at >= (${cairoMonthStart(now)}::date::timestamp at time zone 'Africa/Cairo')`);
  return Number((r.rows[0] as { ms: number }).ms) / 60_000;
}

/** Live (queued or leased) transcode jobs of a center. */
export async function liveJobs(conn: PlatformConn, tenantId: number): Promise<number> {
  const r = await conn.execute(sql`select count(*)::int as n from learning_jobs where tenant_id = ${tenantId} and status in ('queued','leased')`);
  return Number((r.rows[0] as { n: number }).n);
}

/**
 * Insert the transcode job of a media (or find its live one). 'exists' = a live job is already there. The caller
 * checked the budget and the queue cap.
 */
export async function insertJob(conn: PlatformConn, tenantId: number, mediaId: number, srcBytes: number): Promise<{ id: number; created: boolean }> {
  const r = await conn.execute(sql`insert into learning_jobs (tenant_id, media_id, kind, src_bytes, max_attempts)
    values (${tenantId}, ${mediaId}, 'transcode', ${srcBytes}, ${WORKER_LIMITS.maxAttempts})
    on conflict (tenant_id, media_id, kind) where status in ('queued','leased') do nothing returning id::int as id`);
  const made = r.rows[0] as { id: number } | undefined;
  if (made) return { id: Number(made.id), created: true };
  const [live] = await rows<{ id: number }>(conn, sql`select id::int as id from learning_jobs where tenant_id = ${tenantId} and media_id = ${mediaId}
    and kind = 'transcode' and status in ('queued','leased') limit 1`);
  return { id: Number(live!.id), created: false };
}

/** The measured encode cost (active seconds per source second) over the last 7 days, or the default. */
export async function encodeCost(conn: PlatformConn = platformDb()): Promise<number> {
  const r = await conn.execute(sql`select coalesce(sum(active_sec), 0)::float8 as a, coalesce(sum(duration_ms), 0)::float8 as ms from learning_jobs
    where status = 'done' and finished_at > now() - interval '7 days' and duration_ms > 0 and active_sec > 0`);
  const x = r.rows[0] as { a: number; ms: number };
  return x.ms > 600_000 && x.a > 0 ? Number(x.a) / (Number(x.ms) / 1000) : DEFAULT_ENCODE_COST;
}

export interface QueueView {
  /** per job id: 1-based place in the queue (null when leased) and the ETA (seconds) of its end */
  byId: Map<number, { position: number | null; etaSec: number }>;
  /** the wait (s) for the last queued job */
  waitSec: number | null;
}

/**
 * The queue as the worker will take it (priority, then the same 24-hour fairness as the claim, then age) and every
 * live job's ETA. One platform read; good enough for the staff's «الوقت المتوقع» and the console.
 */
export async function queueView(conn: PlatformConn = platformDb()): Promise<QueueView> {
  const live = await rows<JobRow & { fair: number }>(conn, sql`
    with fair as (select tenant_id, sum(active_sec)::float8 as s from learning_jobs where coalesce(heartbeat_at, finished_at, updated_at) > now() - interval '24 hours' group by tenant_id)
    select ${JOB_COLUMNS}, coalesce(f.s, 0)::float8 as fair from learning_jobs j left join fair f using (tenant_id)
    where j.status in ('queued','leased') and j.kind = 'transcode'
    order by (j.status = 'leased') desc, j.priority desc, coalesce(f.s, 0) asc, j.created_at asc, j.id asc`);
  const cost = await encodeCost(conn);
  const byId = new Map<number, { position: number | null; etaSec: number }>();
  let t = 0;
  let pos = 0;
  for (const j of live) {
    const total = sourceSecOf(j) * cost * DUTY_FACTOR;
    const left = j.status === 'leased' ? total * (1 - Math.min(1, Number(j.progress ?? 0))) : total;
    t += left;
    byId.set(Number(j.id), { position: j.status === 'leased' ? null : ++pos, etaSec: Math.round(t) });
  }
  return { byId, waitSec: pos ? Math.round(t) : null };
}

/** The staff's view of their videos in the queue (stage, progress, position, ETA) — by media id. */
export async function videoJobInfo(tenantId: number, mediaIds: readonly number[]): Promise<Map<number, { stage: string | null; progress: number | null; queuePosition: number | null; etaSec: number | null }>> {
  const out = new Map<number, { stage: string | null; progress: number | null; queuePosition: number | null; etaSec: number | null }>();
  if (!mediaIds.length) return out;
  const conn = platformDb();
  const live = await rows<{ id: number; mediaId: number; stage: string | null; progress: number | null; status: string }>(conn, sql`
    select id::int as id, media_id as "mediaId", stage, progress::float8 as progress, status from learning_jobs
    where tenant_id = ${tenantId} and kind = 'transcode' and status in ('queued','leased') and media_id = any(${pgArray(mediaIds.map(Number))}::int[])`);
  if (!live.length) return out;
  const q = await queueView(conn);
  for (const j of live) {
    const v = q.byId.get(Number(j.id));
    out.set(Number(j.mediaId), {
      stage: j.status === 'leased' ? (j.stage ?? 'download') : 'queued', progress: j.status === 'leased' ? Number(j.progress ?? 0) : null,
      queuePosition: v?.position ?? null, etaSec: v?.etaSec ?? null,
    });
  }
  return out;
}
