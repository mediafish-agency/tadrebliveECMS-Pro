/**
 * The transcoding worker's protocol v1, the API side (L-V1; docs/PHASE9-LMS-PLAN.md §4.6, §5.1, §5.5; @ecms/shared
 * learning/worker-protocol.ts). The worker (apps/transcode) holds no database credential: everything it knows about a
 * job comes from these nine calls, on the CONSOLE host, behind WorkerAuthGuard (the token's sha256, the optional IP
 * allowlist, `X-ECMS-Worker` of protocol 1). Every job call carries the lease token: a stale one is 409 lease_lost and
 * the worker drops the job. Every call is idempotent (a repeat answers what the first did).
 *   1 config      the console's pause, the off-peak window and day duty, the disk floor, the largest source allowed, and
 *                 the API's own health (p95, RSS, MemoryMax, memory PSI) for the worker's guard rails;
 *   2 claim       204 when paused or nothing fits, else the next job — priority, then the center with the fewest active
 *                 encode seconds in the last 24 h, then the oldest — among centers `learning.video` lists, whose
 *                 `src_bytes × 2.2 + 8 GiB` fits the worker's free disk. The media's ATTEMPT (`lrn_media.attempt`, +1 per
 *                 claim) names the output prefix `lrn/v/<32 hex>/a<n>` and binds the keys' AAD: a retry never writes over
 *                 an older attempt. The job's own `attempt` counts retries (the backoff and max_attempts);
 *   3 heartbeat   renews the lease (10 min), records stage / rendition / progress / pause and the ACTIVE seconds (pauses
 *                 excluded: the fairness, the throughput, the ETA); `cancel` when the media was deleted meanwhile (the
 *                 API purges the attempt); a fresh source URL on request;
 *   4 probe       the final ladder (never above the source's displayed height; 1080p only with «جودة 1080p») and the
 *                 key groups (one per 60 s), or a PERMANENT 422 reject (too_long / no_video / unsupported / too_small);
 *                 Phase 10 (B2, D14): the video's storage reservation re-made with ffprobe's duration (F2 item 5:
 *                 min(its renditions' upper bound, the room) while the room holds the calibrated estimate) — a video
 *                 that no longer fits the center's learning storage is rejected there (422 reject `storage_full`, the
 *                 media failed `storage_full` «امتلأت مساحة التعلّم…», its original kept 7 days: the staff free space or
 *                 buy a pack, then «إعادة المحاولة»);
 *   5 keys        one 16-byte key per group, SEALED and stored before any segment exists (content-keys.ts); the same
 *                 set again 204, a different one 409;
 *   6 upload-urls presigned PUTs (1 h; public-read, immutable, the content type signed) for paths of the ladder's
 *                 renditions and the poster only, once the keys are stored;
 *   7 rendition   its segments' list; the API HEADs the init segment and 3 random segments (size, ETag = MD5) and records
 *                 the rendition in the media's manifest;
 *   8 complete    every planned rendition, every key group and the poster present → the manifest written, the media
 *                 `ready`, the job `done`, the stored bytes (source + renditions; the reservation dropped — the real size
 *                 counts: an output larger than the reservation still completes, nothing deleted, the ops alert
 *                 `learning_storage_overshoot`, uploads refused until space frees — F2), the source's deletion date
 *                 (keep_source_days), the older attempts' prefixes and keys purged (again daily: video-jobs.ts upkeep), the
 *                 uploader told «الفيديو جاهز للنشر»;
 *   9 fail        a retryable failure goes back to the queue after 10 min, then 60 min, up to max_attempts (the reservation
 *                 kept); a permanent one (or the last) fails the media — its reservation released — and tells the staff
 *                 «تعذّرت معالجة الفيديو».
 * A lease that expires without a heartbeat is the same as a retryable `timeout` failure (the sweeper, video-jobs.ts).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  cairoToday, LIMIT_DEFAULTS, LRN_LADDER, LRN_RENDITIONS, WORKER_LIMITS, learningVideoFor, lrnVideoEstimateBytes,
  type ClaimedJob, type LearningPlatformSetting, type LrnMediaFailure, type LrnRendition, type LrnVideoManifest, type WorkerClaimRequest,
  type WorkerComplete, type WorkerConfig, type WorkerFail, type WorkerHeartbeat, type WorkerHeartbeatAnswer, type WorkerKeys, type WorkerProbe,
  type WorkerProbeAnswer, type WorkerRendition, type WorkerUploadUrls, type WorkerUploadUrlsAnswer,
} from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { ENTITLEMENT_JOINS, resolveTenantLimit, videoOnSql } from '../../core/limits/limits.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, TenantConn, TenantRecord } from '../../db/types.js';
import { notify } from '../../modules/notifications/bus.js';
import { pgArray } from '../../modules/billing/sql.js';
import { workerError } from '../learning-http.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { FAILED_SRC_DELETE_AFTER_SQL, fitVideoReservation, storageUsed, videoReservation } from '../media/storage-quota.js';
import { learningSetting, LEARNING_SETTING_OFF } from '../learning-state.js';
import { apiHealth } from './api-health.js';
import { centerRecord, onCenter } from './centers.js';
import { KEY_BYTES, loadAttemptKeys, sameKey, sealContentKey, type OpenedKeys } from './content-keys.js';
import { JOB_COLUMNS, type JobRow } from './jobs.js';
import { all, exec, first } from './sql-util.js';
import { VIDEO_PREFIX_RE, videoStore, type VideoStore } from './video-store.js';

/** Codecs the probe accepts (§4.3: H.264 / HEVC / VP9 / AV1; ffprobe's codec_name). */
export const ACCEPTED_VIDEO_CODECS = ['h264', 'hevc', 'vp9', 'av1'] as const;
/** A source below this displayed height (or width) is `too_small`. */
export const MIN_SOURCE_SIDE = 144;
/** Failures that are never retried, whatever the worker says. */
export const PERMANENT_FAILURES: readonly LrnMediaFailure[] = ['not_video', 'no_video', 'unsupported', 'too_small', 'too_long', 'too_large', 'storage_full'];
/** The rendition check HEADs this many random segments (+ the init segment). */
export const SPOT_CHECKS = 3;

/** The tenant row a job works on (the parts the protocol needs). */
export interface VideoMediaRow {
  id: number;
  kind: string;
  status: string;
  title: string;
  srcKey: string | null;
  srcBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  cdnPrefix: string | null;
  manifest: LrnVideoManifest | null;
  keyGroups: number | null;
  attempt: number;
  createdBy: number | null;
  deletedAt: Date | null;
}

const MEDIA_COLUMNS = sql.raw(`id, kind, status, title, src_key as "srcKey", src_bytes::float8 as "srcBytes", duration_ms as "durationMs", width, height,
  cdn_prefix as "cdnPrefix", manifest, key_groups as "keyGroups", attempt, created_by as "createdBy", deleted_at as "deletedAt"`);

export async function loadVideoMedia(conn: TenantConn, mediaId: number): Promise<VideoMediaRow | null> {
  return (await first<VideoMediaRow>(conn, sql`select ${MEDIA_COLUMNS} from lrn_media where id = ${mediaId}`)) ?? null;
}

/** The renditions a center's ladder may hold before the probe (largest first; 1080p only with «جودة 1080p»). */
export const ladderPlanFor = (video1080p: boolean): LrnRendition[] => LRN_RENDITIONS.filter((r) => r !== '1080p' || video1080p);

/** The final ladder of a probed source: no upscaling (360p always), within the plan. */
export function ladderFor(plan: readonly LrnRendition[], displayHeight: number): LrnRendition[] {
  return plan.filter((r) => r === '360p' || displayHeight >= LRN_LADDER[r].minSourceHeight);
}

/** Segments a source of `durationMs` can have (6-s segments, with a margin for the encoder's last one). */
const maxSegmentsOf = (durationMs: number): number => Math.ceil(durationMs / 6000) + 5;

const leaseLost = (): HttpException => workerError('lease_lost');

type WorkerState = 'idle' | 'working' | 'paused';

@Injectable()
export class WorkerService {
  private readonly log = new Logger('LearningWorker');
  /** set by LearningVideoModule: the play side's opened-key cache (a new attempt's keys replace an old attempt's) */
  keys: OpenedKeys | null = null;

  private store(): VideoStore {
    const s = videoStore();
    if (!s) throw apiError(503, 'learn_video_storage', { ar: 'مخزن الفيديو غير مضبوط.', en: 'The video storage is not configured.' });
    return s;
  }

  /** learning_workers: the worker as the API last heard it (the console shows it while idle or after a restart). */
  async seen(workerId: string, version: string, state?: WorkerState, pauseReason?: string | null, capacity?: Record<string, number | string>): Promise<void> {
    await exec(platformDb(), sql`insert into learning_workers (worker_id, version, last_seen_at, state, pause_reason, capacity)
      values (${workerId}, ${version.slice(0, 20)}, now(), ${state ?? 'idle'}, ${pauseReason?.slice(0, 60) ?? null}, ${capacity ? JSON.stringify(capacity) : null}::jsonb)
      on conflict (worker_id) do update set version = excluded.version, last_seen_at = now(),
        state = ${state ? sql`excluded.state` : sql`learning_workers.state`},
        pause_reason = ${state ? sql`excluded.pause_reason` : sql`learning_workers.pause_reason`},
        capacity = coalesce(excluded.capacity, learning_workers.capacity)`);
  }

  private async setting(): Promise<LearningPlatformSetting> {
    try {
      return await learningSetting();
    } catch {
      return LEARNING_SETTING_OFF;
    }
  }

  /* ---------------------------------------------------------------- 1. config */

  async config(): Promise<WorkerConfig> {
    const s = await this.setting();
    const r = await first<{ max: number | null }>(platformDb(), sql`select greatest(
      (select max((limits->>'learningMaxSourceBytes')::float8) from tenants where limits ? 'learningMaxSourceBytes'),
      (select max((limits->>'learningMaxSourceBytes')::float8) from plans where limits ? 'learningMaxSourceBytes')) as max`);
    const h = apiHealth();
    return {
      paused: s.worker.paused,
      offPeak: { from: s.worker.offPeak.from, to: s.worker.offPeak.to, tz: 'Africa/Cairo' },
      dayDuty: s.worker.dayDuty,
      minFreeDiskBytes: WORKER_LIMITS.minFreeDiskBytes,
      maxSourceBytes: Math.max(LIMIT_DEFAULTS.learningMaxSourceBytes, Number(r?.max ?? 0)),
      api: { p95Ms: h.p95Ms, rssBytes: h.rssBytes, memMaxBytes: h.memMaxBytes, psiMemSome10: h.psiMemSome10 },
    };
  }

  /* ---------------------------------------------------------------- 2. claim */

  async claim(workerId: string, version: string, body: WorkerClaimRequest): Promise<ClaimedJob | null> {
    const capacity = { ...body.capacity };
    const s = await this.setting();
    if (s.worker.paused || !body.kinds.includes('transcode') || !videoStore()) {
      await this.seen(workerId, version, 'idle', s.worker.paused ? 'console' : null, capacity);
      return null;
    }
    // Phase 10 (B2): with `byPlan` on, «among centers protected video is on for» is THE rule's SQL twin inside the claim
    // (core/limits videoOnSql over the job's center: its plan, pending plan, grace) — never a loop over the centers
    const byPlan = s.byPlan === true;
    const videoTenants = byPlan ? null : s.video.allCenters ? null : s.video.tenantIds.filter((id) => learningVideoFor(s, id));
    if ((videoTenants && !videoTenants.length) || (byPlan && ((!s.allCenters && !s.tenantIds.length) || (!s.video.allCenters && !s.video.tenantIds.length)))) {
      await this.seen(workerId, version, 'idle', null, capacity);
      return null;
    }
    const today = cairoToday();
    // a few tries: a job whose media vanished meanwhile is cancelled and the next one taken
    for (let i = 0; i < 5; i++) {
      const job = await platformDb().transaction(async (tx) => {
        const conn = tx as unknown as PlatformConn;
        const [j] = await all<JobRow>(conn, sql`
          with fair as (select tenant_id, sum(active_sec)::float8 as s from learning_jobs
            where coalesce(heartbeat_at, finished_at, updated_at) > now() - interval '24 hours' group by tenant_id)
          select ${JOB_COLUMNS} from learning_jobs j left join fair f using (tenant_id)
          where j.status = 'queued' and j.kind = 'transcode' and j.not_before <= now()
            and coalesce(j.src_bytes, 0)::float8 * ${WORKER_LIMITS.diskFactor}::float8 + ${WORKER_LIMITS.minFreeDiskBytes}::float8 <= ${body.capacity.freeDiskBytes}::float8
            ${videoTenants ? sql`and j.tenant_id = any(${pgArray(videoTenants)}::int[])` : sql``}
            ${byPlan ? sql`and exists (select 1 from tenants t ${ENTITLEMENT_JOINS} where t.id = j.tenant_id and ${videoOnSql(s, today)})` : sql``}
          order by j.priority desc, coalesce(f.s, 0) asc, j.created_at asc, j.id asc
          limit 1 for update of j skip locked`);
        if (!j) return null;
        const token = randomUUID();
        await exec(conn, sql`update learning_jobs set status = 'leased', lease_token = ${token}::uuid,
          lease_until = now() + make_interval(secs => ${WORKER_LIMITS.leaseSec}), worker_id = ${workerId}, stage = 'download', progress = 0,
          rendition = null, paused = false, pause_reason = null, heartbeat_at = now(), started_at = coalesce(started_at, now()), updated_at = now()
          where id = ${j.id}`);
        return { ...j, leaseToken: token };
      });
      if (!job) {
        await this.seen(workerId, version, 'idle', null, capacity);
        return null;
      }
      const claimed = await this.startAttempt(job);
      if (claimed) {
        await this.seen(workerId, version, 'working', null, capacity);
        return claimed;
      }
    }
    await this.seen(workerId, version, 'idle', null, capacity);
    return null;
  }

  /** The tenant side of a claim: the media's next attempt (prefix, status `processing`) and the ClaimedJob. null = cancelled. */
  private async startAttempt(job: JobRow): Promise<ClaimedJob | null> {
    const tenant = await centerRecord(job.tenantId);
    const cancel = async (why: string) => {
      await exec(platformDb(), sql`update learning_jobs set status = 'cancelled', last_error = ${why}, finished_at = now(), updated_at = now() where id = ${job.id}`);
      return null;
    };
    if (!tenant || tenant.status !== 'active') return cancel('center_unavailable');
    const store = this.store();
    return onCenter(tenant, async (db) => {
      const m = await loadVideoMedia(db, job.mediaId);
      if (!m || m.kind !== 'video' || m.deletedAt || m.status === 'deleted' || !m.srcKey || !m.srcBytes) return cancel('media_gone');
      const hex = (m.cdnPrefix && VIDEO_PREFIX_RE.exec(m.cdnPrefix)?.[1]) || randomBytes(16).toString('hex');
      const [row] = await all<{ attempt: number; video1080p: boolean }>(db, sql`
        update lrn_media set attempt = attempt + 1, cdn_prefix = ${`lrn/v/${hex}/a`} || (attempt + 1)::text, status = 'processing', failure = null,
          manifest = null, key_groups = null, updated_at = now()
        where id = ${m.id} returning attempt, (select video_1080p from lrn_settings where id = 1) as "video1080p"`);
      const attempt = Number(row!.attempt);
      const maxMinutes = (await resolveTenantLimit(tenant.id, 'learningMaxVideoMinutes')).value;
      return {
        id: job.id, leaseToken: job.leaseToken!, leaseSec: WORKER_LIMITS.leaseSec, kind: 'transcode', attempt,
        src: { url: await store.sourceUrl(m.srcKey, WORKER_LIMITS.srcUrlTtlSec), bytes: Number(m.srcBytes) },
        limits: { maxDurationMs: maxMinutes * 60_000 },
        ladderPlan: ladderPlanFor(row!.video1080p === true),
        segmentSec: 6, gopSec: 2, keyGroupSegments: 10,
        out: { prefix: `lrn/v/${hex}/a${attempt}` },
      } satisfies ClaimedJob;
    });
  }

  /* ---------------------------------------------------------------- the lease */

  /** The job of a call, its lease checked (409 lease_lost); `done` jobs pass only for an idempotent complete. */
  private async leased(id: number, token: string, o: { allowDone?: boolean } = {}): Promise<{ job: JobRow; tenant: TenantRecord }> {
    const job = await first<JobRow>(platformDb(), sql`select ${JOB_COLUMNS} from learning_jobs j where j.id = ${id}`);
    if (!job || job.leaseToken !== token || !(job.status === 'leased' || (o.allowDone && job.status === 'done'))) throw leaseLost();
    const tenant = await centerRecord(job.tenantId);
    if (!tenant) throw leaseLost();
    return { job, tenant };
  }

  /** The media of a leased job, in its current attempt (null = deleted / gone: the job is cancelled). */
  private async media(db: TenantConn, job: JobRow): Promise<VideoMediaRow | null> {
    const m = await loadVideoMedia(db, job.mediaId);
    return m && !m.deletedAt && m.status !== 'deleted' && m.cdnPrefix ? m : null;
  }

  /* ---------------------------------------------------------------- 3. heartbeat */

  /**
   * 3. heartbeat. ACTIVE seconds: the worker's own `activeSec` (since its previous heartbeat) when it sends one — bounded
   * by the wall time since that heartbeat (+ 5 s) — else an estimate from the two beats' `paused` flags: both running →
   * the interval, one of them paused (the day duty's 60-s encode / 60-s stop, a guard rail) → half of it, both paused →
   * nothing; each capped at 2 × the heartbeat period (a missed beat is not a long encode).
   */
  async heartbeat(workerId: string, version: string, id: number, b: WorkerHeartbeat): Promise<WorkerHeartbeatAnswer> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    const m = await onCenter(tenant, (db) => this.media(db, job));
    if (!m) {
      await this.cancelJob(job, tenant, 'media_deleted');
      await this.seen(workerId, version, 'idle');
      return { leaseSec: 0, cancel: true };
    }
    const cap = 2 * WORKER_LIMITS.heartbeatSec;
    const elapsed = sql`greatest(0, extract(epoch from now() - heartbeat_at))`;
    const active = b.activeSec !== undefined
      ? sql`case when heartbeat_at is null then 0 else least(${b.activeSec}::float8, ${elapsed} + 5)::int end`
      : sql`case when heartbeat_at is null or (paused and ${b.paused}::boolean) then 0
          when paused or ${b.paused}::boolean then (least(${cap}, ${elapsed}) / 2)::int
          else least(${cap}, ${elapsed})::int end`;
    const n = await exec(platformDb(), sql`update learning_jobs set
        active_sec = active_sec + ${active},
        heartbeat_at = now(), stage = ${b.stage}, rendition = ${b.rendition ?? null}, progress = ${b.progress},
        paused = ${b.paused}, pause_reason = ${b.paused ? (b.pauseReason ?? null) : null},
        lease_until = now() + make_interval(secs => ${WORKER_LIMITS.leaseSec}), updated_at = now()
      where id = ${id} and status = 'leased' and lease_token = ${b.leaseToken}::uuid`);
    if (!n) throw leaseLost();
    await this.seen(workerId, version, b.paused ? 'paused' : 'working', b.paused ? (b.pauseReason ?? null) : null);
    const out: WorkerHeartbeatAnswer = { leaseSec: WORKER_LIMITS.leaseSec, cancel: false };
    if (b.needSrcUrl && m.srcKey) out.srcUrl = await this.store().sourceUrl(m.srcKey, WORKER_LIMITS.srcUrlTtlSec);
    return out;
  }

  /* ---------------------------------------------------------------- 4. probe */

  async probe(id: number, b: WorkerProbe): Promise<WorkerProbeAnswer> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    const displayHeight = b.rotation === 90 || b.rotation === 270 ? b.width : b.height;
    const displayWidth = b.rotation === 90 || b.rotation === 270 ? b.height : b.width;
    const maxMinutes = (await resolveTenantLimit(tenant.id, 'learningMaxVideoMinutes')).value;
    let reject: 'too_long' | 'no_video' | 'unsupported' | 'too_small' | null = null;
    const codec = b.vCodec.trim().toLowerCase();
    if (!codec || codec === 'none') reject = 'no_video';
    else if (!(ACCEPTED_VIDEO_CODECS as readonly string[]).includes(codec)) reject = 'unsupported';
    else if (Math.min(displayHeight, displayWidth) < MIN_SOURCE_SIDE) reject = 'too_small';
    else if (b.durationMs > maxMinutes * 60_000) reject = 'too_long';
    if (reject) {
      await this.finishFailed(job, tenant, reject, `probe: ${reject}`);
      throw apiError(422, 'worker_probe_rejected', { ar: 'لا يمكن معالجة هذا الفيديو.', en: 'This video cannot be processed.' }, { reject });
    }
    const storageLimit = (await resolveTenantLimit(tenant.id, 'learningStorageBytes', tenant)).value;
    const answer = await onCenter(tenant, async (db) => {
      const m = await this.media(db, job);
      if (!m) throw leaseLost();
      const s1080 = await first<{ v: boolean }>(db, sql`select video_1080p as v from lrn_settings where id = 1`);
      const ladder = ladderFor(ladderPlanFor(s1080?.v === true), displayHeight);
      const keyGroups = Math.max(1, Math.ceil(b.durationMs / 60_000));
      // Phase 10 (D14): the reservation re-made with ffprobe's duration for THIS ladder — F2 item 5: min(the renditions'
      // upper bound, the room) as long as the room holds the calibrated estimate (fitVideoReservation)
      const hd = ladder.includes('1080p');
      const bound = videoReservation(Number(m.srcBytes ?? 0), b.durationMs / 1000, hd);
      const estimate = lrnVideoEstimateBytes({ durationSec: b.durationMs / 1000, hd1080: hd });
      const fits = await db.transaction(async (tx) => (await fitVideoReservation(tx as unknown as TenantConn, m.id, { bound, estimate, limit: storageLimit })).ok);
      if (!fits) {
        // the duration and (Q1) the displayed size kept: a retry reserves for them — its ladder without 1080p below a
        // 1080p source — and is refused at once while there is no room
        await exec(db, sql`update lrn_media set duration_ms = ${b.durationMs}, width = ${displayWidth}, height = ${displayHeight}, updated_at = now() where id = ${m.id}`);
        return null;
      }
      await exec(db, sql`update lrn_media set duration_ms = ${b.durationMs}, width = ${displayWidth}, height = ${displayHeight}, key_groups = ${keyGroups}, updated_at = now() where id = ${m.id}`);
      await exec(platformDb(), sql`update learning_jobs set duration_ms = ${b.durationMs}, ladder = ${pgArray(ladder)}::text[], stage = 'probe', updated_at = now() where id = ${id}`);
      return { ladder, keyGroups };
    });
    if (!answer) {
      // the learning storage cannot hold the renditions: refused like a source the probe rejects (the worker cleans up) —
      // the second review (F2 item 4): its own failure `storage_full` («امتلأت مساحة التعلّم…», not the source's size
      // limit), and its original KEPT the usual 7 days (counted meanwhile, as any failed video's) so a retry works once
      // the center has room (a pack bought, files deleted)
      await this.finishFailed(job, tenant, 'storage_full', 'probe: the learning storage is full (quota)');
      throw apiError(422, 'worker_probe_rejected', { ar: 'لا يمكن معالجة هذا الفيديو.', en: 'This video cannot be processed.' }, { reject: 'storage_full' });
    }
    return answer;
  }

  /* ---------------------------------------------------------------- 5. keys */

  async putKeys(id: number, b: WorkerKeys): Promise<void> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    await onCenter(tenant, async (db) => {
      const m = await this.media(db, job);
      if (!m) throw leaseLost();
      const n = m.keyGroups ?? 0;
      const nos = b.groups.map((g) => g.no).sort((x, y) => x - y);
      const keys = b.groups.map((g) => ({ no: g.no, key: Buffer.from(g.key, 'base64') }));
      if (!n || nos.length !== n || nos.some((no, i) => no !== i) || keys.some((k) => k.key.length !== KEY_BYTES)) {
        throw apiError(422, 'worker_keys_invalid', { ar: 'عدد مفاتيح الحماية أو أرقامها لا يطابق مدة الفيديو.', en: 'The keys do not match the video\'s key groups.' }, { keyGroups: n });
      }
      const existing = await loadAttemptKeys(db, tenant.dbName, m.id, m.attempt);
      if (existing.size) {
        const same = existing.size === keys.length && keys.every((k) => existing.has(k.no) && sameKey(existing.get(k.no)!, k.key));
        if (!same) throw workerError('worker_keys_conflict');
        return;
      }
      let sealed: { no: number; s: string }[];
      try {
        sealed = keys.map((k) => ({ no: k.no, s: sealContentKey(tenant.dbName, m.id, m.attempt, k.no, k.key) }));
      } catch {
        throw apiError(503, 'learn_key_store', { ar: 'تعذّر حفظ مفاتيح الحماية.', en: 'The protection keys could not be stored.' });
      }
      await db.transaction(async (tx) => {
        for (let i = 0; i < sealed.length; i += 500) {
          const chunk = sealed.slice(i, i + 500);
          await exec(tx as unknown as TenantConn, sql`insert into lrn_media_keys (media_id, attempt, group_no, key_sealed)
            values ${sql.join(chunk.map((k) => sql`(${m.id}, ${m.attempt}, ${k.no}, ${k.s})`), sql`, `)}
            on conflict do nothing`);
        }
      });
      this.keys?.forget(tenant.dbName, m.id);
    });
    await exec(platformDb(), sql`update learning_jobs set stage = 'keys', updated_at = now() where id = ${id} and stage in ('download','probe')`);
  }

  /* ---------------------------------------------------------------- 6. upload-urls */

  async uploadUrls(id: number, b: WorkerUploadUrls): Promise<WorkerUploadUrlsAnswer> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    const store = this.store();
    const m = await onCenter(tenant, async (db) => {
      const row = await this.media(db, job);
      if (!row) throw leaseLost();
      const k = await first<{ n: number }>(db, sql`select count(*)::int as n from lrn_media_keys where media_id = ${row.id} and attempt = ${row.attempt}`);
      if (!row.keyGroups || Number(k?.n ?? 0) !== row.keyGroups) {
        throw apiError(409, 'worker_keys_missing', { ar: 'لم تُحفظ مفاتيح الحماية بعد.', en: 'The keys are not stored yet.' });
      }
      return row;
    });
    const ladder = new Set(job.ladder ?? []);
    const maxSeg = maxSegmentsOf(m.durationMs ?? 0);
    for (const p of b.paths) {
      if (p === 'poster.jpg') continue;
      const [rendition, file] = p.split('/') as [string, string];
      const n = file === 'init.mp4' ? 0 : Number(file.slice(0, 5));
      if (!ladder.has(rendition) || n > maxSeg) throw workerError('worker_bad_path', { path: p });
    }
    const urls = [];
    for (const p of b.paths) urls.push({ path: p, ...(await store.uploadUrl(`${m.cdnPrefix}/${p}`, WORKER_LIMITS.uploadUrlTtlSec)) });
    return { urls };
  }

  /* ---------------------------------------------------------------- 7. rendition */

  async rendition(id: number, b: WorkerRendition): Promise<void> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    if (!(job.ladder ?? []).includes(b.name)) throw workerError('worker_bad_path', { rendition: b.name });
    const store = this.store();
    await onCenter(tenant, async (db) => {
      const m = await this.media(db, job);
      if (!m || !m.durationMs || !m.keyGroups) throw leaseLost();
      const segs = [...b.segments].sort((x, y) => x.n - y.n);
      const bad = (why: string, extra: Record<string, unknown> = {}) =>
        apiError(422, 'worker_rendition_invalid', { ar: 'بيانات الجودة المرفوعة غير متسقة.', en: 'The rendition does not match what was uploaded.' }, { why, ...extra });
      if (segs.some((s, i) => s.n !== i + 1)) throw bad('gap');
      if (segs.length > maxSegmentsOf(m.durationMs) || Math.ceil(segs.length / 10) > m.keyGroups) throw bad('too_many');
      const total = segs.reduce((t, s) => t + s.dur, 0);
      if (Math.abs(total - m.durationMs / 1000) > Math.max(12, 0.05 * (m.durationMs / 1000))) throw bad('duration');
      // the spot check: the init segment and 3 random segments exactly as declared (size; ETag = MD5 of a single PUT)
      const picks = new Set<number>();
      while (picks.size < Math.min(SPOT_CHECKS, segs.length)) picks.add(Math.floor(Math.random() * segs.length));
      const checks = [{ key: `${m.cdnPrefix}/${b.name}/init.mp4`, bytes: b.init.bytes, md5: null as string | null },
        ...[...picks].map((i) => ({ key: `${m.cdnPrefix}/${b.name}/${String(segs[i]!.n).padStart(5, '0')}.m4s`, bytes: segs[i]!.bytes, md5: segs[i]!.md5 }))];
      const heads = await store.heads(checks.map((c) => c.key));
      checks.forEach((c, i) => {
        const h = heads[i];
        if (!h || h.bytes !== c.bytes || (c.md5 && h.etag && h.etag !== c.md5)) throw bad('mismatch', { path: c.key.slice(m.cdnPrefix!.length + 1) });
      });
      const entry: LrnVideoManifest['renditions'][number] = {
        name: b.name, bandwidth: b.bandwidth, avgBandwidth: b.avgBandwidth, codecs: b.codecs, resolution: b.resolution, frameRate: b.frameRate,
        segments: segs.length, durations: segs.map((s) => Math.round(s.dur * 1000) / 1000),
      };
      const base: LrnVideoManifest = m.manifest?.prefix === m.cdnPrefix ? m.manifest : { v: 1, segmentSec: 6, keyGroupSegments: 10, prefix: m.cdnPrefix!, renditions: [] };
      const renditions = [...base.renditions.filter((r) => r.name !== b.name), entry].sort((x, y) => LRN_RENDITIONS.indexOf(x.name) - LRN_RENDITIONS.indexOf(y.name));
      await exec(db, sql`update lrn_media set manifest = ${JSON.stringify({ ...base, renditions })}::jsonb, updated_at = now() where id = ${m.id} and attempt = ${m.attempt}`);
    });
    await exec(platformDb(), sql`update learning_jobs set stage = 'upload', updated_at = now() where id = ${id} and status = 'leased'`);
  }

  /* ---------------------------------------------------------------- 8. complete */

  async complete(id: number, b: WorkerComplete): Promise<void> {
    const { job, tenant } = await this.leased(id, b.leaseToken, { allowDone: true });
    if (job.status === 'done') return;
    const store = this.store();
    let overshoot: { mediaId: number; bytes: number; reserved: number } | null = null;
    let overshootFacts: { used: number } | null = null;
    const done = await onCenter(tenant, async (db) => {
      const m = await this.media(db, job);
      if (!m || !m.durationMs || !m.keyGroups || !m.manifest || m.manifest.prefix !== m.cdnPrefix) {
        throw apiError(409, 'worker_incomplete', { ar: 'لم تكتمل بيانات الفيديو بعد.', en: 'The video is not complete yet.' }, { missing: 'manifest' });
      }
      const missing = (job.ladder ?? []).filter((r) => !m.manifest!.renditions.some((x) => x.name === r));
      const k = await first<{ n: number }>(db, sql`select count(*)::int as n from lrn_media_keys where media_id = ${m.id} and attempt = ${m.attempt}`);
      if (missing.length || Number(k?.n ?? 0) !== m.keyGroups) {
        throw apiError(409, 'worker_incomplete', { ar: 'لم تكتمل بيانات الفيديو بعد.', en: 'The video is not complete yet.' }, { missing: missing.length ? missing : 'keys' });
      }
      const poster = await store.head(`${m.cdnPrefix}/poster.jpg`);
      if (!poster || poster.bytes !== b.poster.bytes) {
        throw apiError(409, 'worker_incomplete', { ar: 'لم تكتمل بيانات الفيديو بعد.', en: 'The video is not complete yet.' }, { missing: 'poster' });
      }
      const outBytes = await this.outputBytes(store, m.cdnPrefix!);
      // Phase 10 (D14): the real size counts from now; F2 item 5 (the second review's L2): a larger output than the
      // reservation still completes (nothing is deleted) — ops are alerted below, and uploads wait for space
      const held = await first<{ r: number }>(db, sql`select reserved_bytes::float8 as r from lrn_media where id = ${m.id}`);
      if (held && Number(held.r) > 0 && outBytes > Number(held.r)) {
        this.log.warn(`video ${m.id}: the renditions (${outBytes} B) exceed the reservation (${Number(held.r)} B)`);
        overshoot = { mediaId: m.id, bytes: outBytes, reserved: Number(held.r) };
      }
      const keep = await first<{ d: number }>(db, sql`select keep_source_days as d from lrn_settings where id = 1`);
      await exec(db, sql`update lrn_media set status = 'ready', ready_at = now(), failure = null, poster_path = ${store.cdnUrl(`${m.cdnPrefix}/poster.jpg`)},
          stored_bytes = coalesce(src_bytes, 0) + ${outBytes}, reserved_bytes = 0,
          src_delete_after = now() + make_interval(days => ${Number(keep?.d ?? 30)}), updated_at = now()
        where id = ${m.id} and attempt = ${m.attempt}`);
      await exec(db, sql`delete from lrn_media_keys where media_id = ${m.id} and attempt < ${m.attempt}`);
      await notify({
        kind: 'learning.video_ready', params: { mediaId: m.id, title: m.title }, link: '/learning/media', ref: { mediaId: m.id },
        audience: { userIds: [m.createdBy], perms: ['learning:manage'], excludeActor: false }, actorId: null, dedupeKey: `lrn-video-ready:${m.id}:${m.attempt}`,
      });
      if (overshoot) {
        const u = await storageUsed(db);
        overshootFacts = { used: u.used + u.reserved };
      }
      return m;
    });
    if (overshoot) {
      // (assigned inside the callback: TypeScript's flow analysis does not see it)
      const o = overshoot as { mediaId: number; bytes: number; reserved: number };
      const used = (overshootFacts as { used: number } | null)?.used ?? null;
      const limit = (await resolveTenantLimit(tenant.id, 'learningStorageBytes', tenant)).value;
      await raiseOpsAlert({
        kind: 'learning_storage_overshoot', severity: 'warning', subject: `t:${tenant.id}`,
        details: { mediaId: o.mediaId, bytes: o.bytes, reserved: o.reserved, used, limit },
      });
    }
    await exec(platformDb(), sql`update learning_jobs set status = 'done', stage = 'complete', progress = 1, paused = false, pause_reason = null,
      finished_at = now(), updated_at = now() where id = ${id} and status = 'leased'`);
    await this.addUsage(tenant.id, { transcodeSeconds: Math.round((done.durationMs ?? 0) / 1000) });
    // the older attempts' segments (a retry wrote under a new prefix) — after the answer's facts are stored
    void this.purgeOlderAttempts(store, done.cdnPrefix!).catch((e: unknown) => this.log.warn(`older attempts not purged (media ${done.id}): ${e instanceof Error ? e.message : String(e)}`));
  }

  /** The bytes under an attempt's prefix (the stored size of the transcoded video). */
  private async outputBytes(store: VideoStore, prefix: string): Promise<number> {
    let total = 0;
    for await (const o of store.list(`${prefix}/`)) total += o.bytes;
    return total;
  }

  private async purgeOlderAttempts(store: VideoStore, prefix: string): Promise<void> {
    const m = VIDEO_PREFIX_RE.exec(prefix);
    if (!m) return;
    for (let a = 1; a < Number(m[2]); a++) await store.deletePrefix(`lrn/v/${m[1]}/a${a}/`);
  }

  /* ---------------------------------------------------------------- 9. fail */

  async fail(id: number, b: WorkerFail): Promise<void> {
    const { job, tenant } = await this.leased(id, b.leaseToken);
    const permanent = PERMANENT_FAILURES.includes(b.code);
    if (!permanent && b.retryable && job.attempt + 1 < job.maxAttempts) await this.requeue(job, tenant, b.code, b.detail);
    else await this.finishFailed(job, tenant, b.code, b.detail);
  }

  /** A retryable failure (or an expired lease): back to the queue after the backoff; the failed attempt's files purged. */
  async requeue(job: JobRow, tenant: TenantRecord, code: string, detail: string): Promise<void> {
    const backoff = WORKER_LIMITS.backoffSec[Math.min(job.attempt, WORKER_LIMITS.backoffSec.length - 1)]!;
    const n = await exec(platformDb(), sql`update learning_jobs set status = 'queued', attempt = attempt + 1, not_before = now() + make_interval(secs => ${backoff}),
      lease_token = null, lease_until = null, worker_id = null, stage = null, progress = null, rendition = null, paused = false, pause_reason = null,
      last_error = ${`${code}: ${detail}`.slice(0, 300)}, updated_at = now()
      where id = ${job.id} and status = 'leased' and lease_token = ${job.leaseToken}::uuid`);
    if (!n) return;
    const prefix = await onCenter(tenant, async (db) => {
      const m = await loadVideoMedia(db, job.mediaId);
      if (!m) return null;
      await exec(db, sql`update lrn_media set status = 'queued', failure = null, manifest = null, updated_at = now() where id = ${m.id} and status not in ('deleted','ready')`);
      await exec(db, sql`delete from lrn_media_keys where media_id = ${m.id} and attempt = ${m.attempt}`);
      return m.cdnPrefix;
    });
    if (prefix) void this.purgePrefix(`${prefix}/`);
  }

  /** The last failure (or a permanent one): the job failed, the media failed with its code, the staff told. */
  async finishFailed(job: JobRow, tenant: TenantRecord, code: LrnMediaFailure, detail: string): Promise<void> {
    await exec(platformDb(), sql`update learning_jobs set status = 'failed', last_error = ${`${code}: ${detail}`.slice(0, 300)}, finished_at = now(),
      paused = false, pause_reason = null, updated_at = now() where id = ${job.id} and status = 'leased'`);
    const prefix = await onCenter(tenant, async (db) => {
      const m = await loadVideoMedia(db, job.mediaId);
      if (!m || m.status === 'deleted') return null;
      // Phase 10 (D14): a failed video's reservation is released; review #2: its original counts while it is kept —
      // LRN_FAILED_SOURCE_KEEP_DAYS for a retry (the retention sweep then deletes it); a quota failure too since F2
      await exec(db, sql`update lrn_media set status = 'failed', failure = ${code}, manifest = null, reserved_bytes = 0,
        src_delete_after = ${FAILED_SRC_DELETE_AFTER_SQL}, updated_at = now() where id = ${m.id}`);
      await exec(db, sql`delete from lrn_media_keys where media_id = ${m.id}`);
      await notify({
        kind: 'learning.video_failed', params: { mediaId: m.id, title: m.title }, link: '/learning/media', ref: { mediaId: m.id, failure: code },
        audience: { userIds: [m.createdBy], perms: ['learning:manage'], excludeActor: false }, actorId: null, dedupeKey: `lrn-video-failed:${m.id}:${m.attempt}`,
      });
      return m.cdnPrefix;
    });
    if (prefix) void this.purgePrefix(`${prefix}/`);
  }

  /** The job cancelled (the media deleted, or the console): its attempt's files purged. */
  async cancelJob(job: JobRow, tenant: TenantRecord | null, why: string): Promise<void> {
    await exec(platformDb(), sql`update learning_jobs set status = 'cancelled', last_error = ${why.slice(0, 300)}, finished_at = now(),
      paused = false, pause_reason = null, updated_at = now() where id = ${job.id} and status in ('queued','leased')`);
    if (!tenant) return;
    const prefix = await onCenter(tenant, async (db) => {
      const m = await loadVideoMedia(db, job.mediaId);
      if (!m) return null;
      await exec(db, sql`delete from lrn_media_keys where media_id = ${m.id} and attempt = ${m.attempt}`);
      return m.status === 'ready' ? null : m.cdnPrefix;
    });
    if (prefix) void this.purgePrefix(`${prefix}/`);
  }

  private async purgePrefix(prefix: string): Promise<void> {
    const store = videoStore();
    if (!store) return;
    await store.deletePrefix(prefix).catch((e: unknown) => this.log.warn(`video prefix not purged: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** learning_usage_daily: this Cairo day's row of the center (insert or add). */
  async addUsage(tenantId: number, d: { transcodeSeconds?: number; egressBytes?: number; playSeconds?: number; sessions?: number; uploadedBytes?: number }): Promise<void> {
    await addUsage(platformDb(), tenantId, d);
  }
}

/** learning_usage_daily: add to this Cairo day's row of a center. */
export async function addUsage(conn: PlatformConn, tenantId: number, d: { transcodeSeconds?: number; egressBytes?: number; playSeconds?: number; sessions?: number; uploadedBytes?: number }, now = new Date()): Promise<void> {
  const v = { t: Math.round(d.transcodeSeconds ?? 0), e: Math.round(d.egressBytes ?? 0), p: Math.round(d.playSeconds ?? 0), s: Math.round(d.sessions ?? 0), u: Math.round(d.uploadedBytes ?? 0) };
  if (!v.t && !v.e && !v.p && !v.s && !v.u) return;
  await exec(conn, sql`insert into learning_usage_daily (tenant_id, day, transcode_seconds, egress_bytes, play_seconds, sessions, uploaded_bytes)
    values (${tenantId}, ${cairoToday(now)}::date, ${v.t}, ${v.e}, ${v.p}, ${v.s}, ${v.u})
    on conflict (tenant_id, day) do update set transcode_seconds = learning_usage_daily.transcode_seconds + excluded.transcode_seconds,
      egress_bytes = learning_usage_daily.egress_bytes + excluded.egress_bytes, play_seconds = learning_usage_daily.play_seconds + excluded.play_seconds,
      sessions = learning_usage_daily.sessions + excluded.sessions, uploaded_bytes = learning_usage_daily.uploaded_bytes + excluded.uploaded_bytes`);
}
