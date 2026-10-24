/**
 * L-C2 — the console's «معالجة الفيديو» and «استهلاك التعلّم» (docs/PHASE9-LMS-PLAN.md §4.7, §9.4, §5.10, §12.4;
 * @ecms/shared LEARNING_PLATFORM_PATHS jobs / jobAction / usage / usageCsv, LearningJobsResponse, LearningUsageResponse):
 *   jobs   the workers as the API last heard them (offline after 3 × the config period without a call), the jobs in hand
 *          (stage, rendition, progress, paused and why, active seconds), the queue in the worker's order with each ETA,
 *          the last 50 finished (with the reason of a failure), the throughput (source hours encoded a day over 7 days),
 *          the queue's wait (> 24 h → «قائمة المعالجة طويلة»: time for a droplet), the API's p95 and memory;
 *   actions retry (a failed / cancelled job back to the queue, its attempts reset, the media `queued` with its storage
 *          reservation re-made — 409 learn_quota_exceeded when it does not fit: F2), cancel (a queued or leased job: the
 *          worker's next call is 409 lease_lost and it cleans up; the media `failed`, its reservation dropped), prioritize
 *          (first in the queue) — audited (`learning.job.*`);
 *   usage  per center and Cairo month: storage (the month's last daily snapshot), the ESTIMATED egress, play hours,
 *          sessions, uploads, transcode minutes (source minutes processed) — each against the center's limit (its own,
 *          its plan's, the default); a CSV of the same rows (UTF-8 with a BOM: Excel opens Arabic names).
 * Platform reads only, plus the center's media row for the actions (the center's pool, as the worker's calls do).
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  cairoToday, WORKER_LIMITS, type LearningJobRow, type LearningJobsResponse, type LearningUsageResponse, type LearningUsageRow, type LearningWorkerState,
  type LrnRendition,
} from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { resolveTenantLimit, resolveTenantLimits } from '../../core/limits/limits.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, TenantConn } from '../../db/types.js';
import { consoleAudit } from '../admin-actions/console-audit.js';
import { apiHealth } from '../../learning/video/api-health.js';
import { centerRecord, onCenter } from '../../learning/video/centers.js';
import { JOB_COLUMNS, queueView, type JobRow } from '../../learning/video/jobs.js';
import { all, exec, first } from '../../learning/video/sql-util.js';
import { FAILED_SRC_DELETE_AFTER_SQL, learnQuotaExceeded, retryVideoReservation } from '../../learning/media/storage-quota.js';
import { WorkerService } from '../../learning/video/worker.service.js';

const notFound = () => apiError(404, 'not_found', { ar: 'هذه المهمة غير موجودة.', en: 'This job does not exist.' });
const conflict = () => apiError(409, 'learning_job_state', { ar: 'لا يمكن تنفيذ هذا الإجراء على المهمة في حالتها الحالية.', en: 'This action is not possible in the job\'s current state.' });

export type JobAction = 'retry' | 'cancel' | 'prioritize';

type TenantJob = JobRow & { slug: string; name: string };

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

function toRow(j: TenantJob, eta: number | null): LearningJobRow {
  return {
    id: Number(j.id), tenant: { id: Number(j.tenantId), slug: j.slug, name: j.name }, mediaId: Number(j.mediaId), kind: j.kind, status: j.status,
    priority: Number(j.priority), attempt: Number(j.attempt), stage: j.stage, rendition: (j.rendition as LrnRendition | null) ?? null,
    progress: j.progress === null ? null : Number(j.progress), paused: j.paused, pauseReason: j.pauseReason, srcBytes: j.srcBytes === null ? null : Number(j.srcBytes),
    durationMs: j.durationMs === null ? null : Number(j.durationMs), activeSec: Number(j.activeSec), etaSec: eta, lastError: j.lastError,
    createdAt: iso(j.createdAt)!, startedAt: iso(j.startedAt), finishedAt: iso(j.finishedAt),
  };
}

/** A month 'YYYY-MM' → its first and next first days. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${month}-01`, to: `${next}-01` };
}

/** A CSV cell (quotes doubled; a formula-looking text is prefixed with ' so a spreadsheet never runs it). */
export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

@Injectable()
export class LearningConsoleService {
  constructor(private readonly worker: WorkerService) {}

  async jobs(q: { status?: string; tenantId?: number }): Promise<LearningJobsResponse> {
    const conn = platformDb();
    const workers = await all<{ workerId: string; version: string; lastSeenAt: string; state: 'idle' | 'working' | 'paused'; pauseReason: string | null; capacity: Record<string, number | string> | null }>(conn, sql`
      select worker_id as "workerId", version, last_seen_at as "lastSeenAt", state, pause_reason as "pauseReason", capacity from learning_workers order by worker_id`);
    const offlineMs = 3 * WORKER_LIMITS.configEverySec * 1000;
    const ws: LearningWorkerState[] = workers.map((w) => ({
      workerId: w.workerId, version: w.version, lastSeenAt: iso(w.lastSeenAt)!, state: Date.now() - new Date(w.lastSeenAt).getTime() > offlineMs ? 'offline' : w.state,
      pauseReason: w.pauseReason,
      capacity: w.capacity ? { freeDiskBytes: Number(w.capacity['freeDiskBytes'] ?? 0), memAvailBytes: Number(w.capacity['memAvailBytes'] ?? 0), load1: Number(w.capacity['load1'] ?? 0), ffmpeg: String(w.capacity['ffmpeg'] ?? '') } : null,
    }));
    const filter = sql`${q.tenantId ? sql`and j.tenant_id = ${q.tenantId}` : sql``}`;
    const live = await all<TenantJob>(conn, sql`select ${JOB_COLUMNS}, t.slug, t.name_ar as name from learning_jobs j join tenants t on t.id = j.tenant_id
      where j.status in ('queued','leased') ${filter} order by j.id`);
    const finished = await all<TenantJob>(conn, sql`select ${JOB_COLUMNS}, t.slug, t.name_ar as name from learning_jobs j join tenants t on t.id = j.tenant_id
      where j.status in ('done','failed','cancelled') ${filter} ${q.status && ['done', 'failed', 'cancelled'].includes(q.status) ? sql`and j.status = ${q.status}` : sql``}
      order by coalesce(j.finished_at, j.updated_at) desc, j.id desc limit 50`);
    const view = await queueView(conn);
    const queue = live.filter((j) => j.status === 'queued').sort((a, b) => (view.byId.get(Number(a.id))?.position ?? 1e9) - (view.byId.get(Number(b.id))?.position ?? 1e9));
    const tp = await first<{ s: number }>(conn, sql`select coalesce(sum(duration_ms), 0)::float8 / 1000 as s from learning_jobs where status = 'done' and finished_at > now() - interval '7 days'`);
    const h = apiHealth();
    return {
      workers: ws,
      current: live.filter((j) => j.status === 'leased').map((j) => toRow(j, view.byId.get(Number(j.id))?.etaSec ?? null)),
      queue: q.status && q.status !== 'queued' ? [] : queue.map((j) => toRow(j, view.byId.get(Number(j.id))?.etaSec ?? null)),
      finished: finished.map((j) => toRow(j, null)),
      throughput: { lectureHoursPerDay: Number(tp?.s ?? 0) > 0 ? Math.round((Number(tp!.s) / 3600 / 7) * 100) / 100 : null, days: 7 },
      queueWaitSec: view.waitSec,
      api: { p95Ms: h.p95Ms, rssBytes: h.rssBytes, memMaxBytes: h.memMaxBytes },
    };
  }

  async action(id: number, action: JobAction): Promise<LearningJobRow> {
    const job = await first<JobRow>(platformDb(), sql`select ${JOB_COLUMNS} from learning_jobs j where j.id = ${id}`);
    if (!job) throw notFound();
    const tenant = await centerRecord(job.tenantId);
    if (action === 'prioritize') {
      if (job.status !== 'queued') throw conflict();
      await runInPlatformTx(async (tx) => {
        await exec(tx, sql`update learning_jobs set priority = 1, updated_at = now() where id = ${id}`);
        await consoleAudit(tx, 'learning.job.prioritize', { jobId: id, mediaId: job.mediaId }, job.tenantId);
      });
    } else if (action === 'cancel') {
      if (job.status !== 'queued' && job.status !== 'leased') throw conflict();
      await this.worker.cancelJob(job, tenant, 'console');
      if (tenant) {
        // F2 item 4: every path to `failed` drops the reservation (a retry re-makes it under the quota lock)
        await onCenter(tenant, (db) => exec(db, sql`update lrn_media set status = 'failed', failure = 'encode', reserved_bytes = 0,
            src_delete_after = ${FAILED_SRC_DELETE_AFTER_SQL}, updated_at = now()
          where id = ${job.mediaId} and status in ('uploaded','queued','processing')`));
      }
      await runInPlatformTx((tx) => consoleAudit(tx, 'learning.job.cancel', { jobId: id, mediaId: job.mediaId }, job.tenantId));
    } else {
      if (job.status !== 'failed' && job.status !== 'cancelled') throw conflict();
      if (!tenant) throw conflict();
      // F2 item 4: the media back to `queued` with its reservation re-made under the quota lock (the start's rule) — 409
      // learn_quota_exceeded (with the center's upsell) when its renditions do not fit; nothing changes then
      const limit = (await resolveTenantLimit(tenant.id, 'learningStorageBytes', tenant)).value;
      const ok = await onCenter(tenant, (db) => db.transaction(async (raw) => {
        const tx = raw as unknown as TenantConn;
        const m = await first<{ status: string; srcKey: string | null }>(tx, sql`select status, src_key as "srcKey" from lrn_media where id = ${job.mediaId} and deleted_at is null for update`);
        if (!m || !m.srcKey || !['failed', 'uploaded', 'queued'].includes(m.status)) return false;
        const hd = await first<{ v: boolean }>(tx, sql`select video_1080p as v from lrn_settings where id = 1`);
        await exec(tx, sql`update lrn_media set status = 'queued', failure = null, src_delete_after = null, updated_at = now() where id = ${job.mediaId}`);
        const fit = await retryVideoReservation(tx, job.mediaId, { limit, hd1080: hd?.v === true });
        if (!fit.ok) throw await learnQuotaExceeded(tx, fit, { tenantId: tenant.id });
        return true;
      }));
      if (!ok) throw conflict();
      await runInPlatformTx(async (tx: PlatformConn) => {
        const n = await exec(tx, sql`update learning_jobs set status = 'queued', attempt = 0, not_before = now(), lease_token = null, lease_until = null, worker_id = null,
            stage = null, progress = null, rendition = null, paused = false, pause_reason = null, last_error = null, finished_at = null, updated_at = now()
          where id = ${id} and status in ('failed','cancelled')
            and not exists (select 1 from learning_jobs x where x.tenant_id = ${job.tenantId} and x.media_id = ${job.mediaId} and x.kind = 'transcode' and x.status in ('queued','leased'))`);
        if (!n) throw conflict();
        await consoleAudit(tx, 'learning.job.retry', { jobId: id, mediaId: job.mediaId }, job.tenantId);
      });
    }
    const after = await first<TenantJob>(platformDb(), sql`select ${JOB_COLUMNS}, t.slug, t.name_ar as name from learning_jobs j join tenants t on t.id = j.tenant_id where j.id = ${id}`);
    return toRow(after!, null);
  }

  async usage(month: string): Promise<LearningUsageResponse> {
    const { from, to } = monthRange(month);
    const list = await all<{ id: number; slug: string; name: string; storage: number; egress: number; play: number; sessions: number; uploaded: number; transcode: number }>(platformDb(), sql`
      select t.id, t.slug, t.name_ar as name,
        coalesce((select storage_bytes from learning_usage_daily x where x.tenant_id = t.id and x.day >= ${from}::date and x.day < ${to}::date order by x.day desc limit 1), 0)::float8 as storage,
        coalesce(sum(u.egress_bytes), 0)::float8 as egress, coalesce(sum(u.play_seconds), 0)::float8 as play, coalesce(sum(u.sessions), 0)::int as sessions,
        coalesce(sum(u.uploaded_bytes), 0)::float8 as uploaded, coalesce(sum(u.transcode_seconds), 0)::float8 as transcode
      from tenants t join learning_usage_daily u on u.tenant_id = t.id and u.day >= ${from}::date and u.day < ${to}::date
      group by t.id order by egress desc, t.id`);
    const rows: LearningUsageRow[] = [];
    for (const r of list) {
      const lim = await resolveTenantLimits(Number(r.id));
      rows.push({
        tenant: { id: Number(r.id), slug: r.slug, name: r.name }, storageBytes: Number(r.storage), storageLimit: lim.learningStorageBytes.value,
        egressBytes: Number(r.egress), bandwidthLimit: lim.learningBandwidthBytes.value, playSeconds: Number(r.play), sessions: Number(r.sessions),
        uploadedBytes: Number(r.uploaded), transcodeSeconds: Number(r.transcode), transcodeLimitMinutes: lim.learningTranscodeMinutes.value,
      });
    }
    return { month, rows, estimated: true };
  }

  async usageCsv(month: string): Promise<string> {
    const u = await this.usage(month);
    const head = ['center', 'slug', 'storage_bytes', 'storage_limit', 'egress_bytes_estimated', 'bandwidth_limit', 'play_hours', 'sessions', 'uploaded_bytes', 'transcode_minutes', 'transcode_limit_minutes'];
    const lines = u.rows.map((r) => [r.tenant.name, r.tenant.slug, r.storageBytes, r.storageLimit, r.egressBytes, r.bandwidthLimit, Math.round((r.playSeconds / 3600) * 100) / 100,
      r.sessions, r.uploadedBytes, Math.ceil(r.transcodeSeconds / 60), r.transcodeLimitMinutes].map(csvCell).join(','));
    return `﻿${[head.join(','), ...lines].join('\r\n')}\r\n`;
  }

  /** The current Cairo month 'YYYY-MM'. */
  static thisMonth(): string {
    return cairoToday().slice(0, 7);
  }
}
