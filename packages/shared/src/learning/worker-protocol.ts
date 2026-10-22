/**
 * The transcoding worker's protocol v1 — P2 (docs/PHASE9-LMS-PLAN.md §4.6, §5; D13–D15). Defined at step 0 so P2 does
 * not reopen the contract; INERT in P1 (no worker route exists; `@WorkerApi()` and the worker guard refuse every call).
 * The worker (`apps/transcode`, zero runtime dependencies) keeps its own copy of these shapes; this zod file is the
 * API's side and the contract suite's truth.
 *
 * Transport: the console host only (`@PlatformApi()`), `Authorization: Bearer <worker token>` (32 random bytes,
 * base64url; the API keeps sha256s in LEARN_WORKER_TOKEN_SHA256, comma-separated for rotation), `X-ECMS-Worker:
 * <workerId>/<semver>`, optional LEARN_WORKER_ALLOWED_IPS. A protocol mismatch answers 426 `worker_protocol`; a stale
 * lease 409 `lease_lost`. Every call is idempotent.
 */
import { z } from 'zod';
import type { L } from '../i18n.js';
import { LRN_MEDIA_FAILURES } from './media.js';
import { LRN_RENDITIONS } from './playback.js';

export const WORKER_PROTOCOL = 1 as const;
/** `X-ECMS-Worker: <workerId>/<semver>` */
export const WORKER_HEADER = 'x-ecms-worker';
export const WORKER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const WORKER_HEADER_RE = /^([a-z0-9][a-z0-9-]{0,31})\/(\d+)\.(\d+)\.(\d+)$/;

/** platform `learning_jobs.kind` / `.status` */
export const LEARNING_JOB_KINDS = ['transcode', 'repackage_drm', 'purge'] as const;
export type LearningJobKind = (typeof LEARNING_JOB_KINDS)[number];
export const LEARNING_JOB_STATUSES = ['queued', 'leased', 'done', 'failed', 'cancelled'] as const;
export type LearningJobStatus = (typeof LEARNING_JOB_STATUSES)[number];

export const WORKER_LIMITS = {
  leaseSec: 600,
  heartbeatSec: 30,
  configEverySec: 60,
  minFreeDiskBytes: 8 * 1024 ** 3,
  /** the API refuses a job whose src_bytes × diskFactor + minFreeDiskBytes exceeds the worker's free disk */
  diskFactor: 2.2,
  srcUrlTtlSec: 3 * 3600,
  uploadUrlTtlSec: 3600,
  uploadUrlsMax: 200,
  failDetailMax: 300,
  /** backoff of a retryable failure, then max_attempts */
  backoffSec: [600, 3600],
  maxAttempts: 3,
} as const;

/** The upload paths a worker may ask for (relative to the job's `out.prefix`). */
export const WORKER_UPLOAD_PATH_RE = /^(?:(?:1080p|720p|480p|360p)\/(?:init\.mp4|[0-9]{5}\.m4s)|poster\.jpg)$/;

export const WORKER_ERRORS = {
  worker_unauthorized: { status: 401, message: { ar: 'رمز العامل غير صالح.', en: 'The worker token is not valid.' } },
  worker_protocol: { status: 426, message: { ar: 'إصدار بروتوكول العامل غير مدعوم.', en: 'The worker protocol version is not supported.' } },
  lease_lost: { status: 409, message: { ar: 'انتهت مهلة المهمة لدى هذا العامل.', en: 'This worker no longer holds the job.' } },
  worker_bad_path: { status: 422, message: { ar: 'مسار الرفع غير مسموح به.', en: 'The upload path is not allowed.' } },
  worker_keys_conflict: { status: 409, message: { ar: 'تختلف المفاتيح عن المفاتيح المحفوظة لهذه المحاولة.', en: 'The keys differ from those stored for this attempt.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type WorkerErrorCode = keyof typeof WORKER_ERRORS;

const leaseToken = z.uuid();
const rendition = z.enum(LRN_RENDITIONS);
const HHMM = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

/** 1. GET WORKER_PATHS.config (every 60 s) */
export const WorkerConfigSchema = z.strictObject({
  paused: z.boolean(),
  offPeak: z.strictObject({ from: HHMM, to: HHMM, tz: z.literal('Africa/Cairo') }),
  dayDuty: z.number().min(0).max(1),
  minFreeDiskBytes: z.number().int().positive(),
  maxSourceBytes: z.number().int().positive(),
  api: z.strictObject({ p95Ms: z.number().nonnegative(), rssBytes: z.number().int().nonnegative(), memMaxBytes: z.number().int().nonnegative(), psiMemSome10: z.number().nonnegative() }),
});
export type WorkerConfig = z.infer<typeof WorkerConfigSchema>;

/** 2. POST WORKER_PATHS.claim → 204 (nothing) or 200 ClaimedJob */
export const WorkerClaimRequestSchema = z.strictObject({
  capacity: z.strictObject({ freeDiskBytes: z.number().int().nonnegative(), memAvailBytes: z.number().int().nonnegative(), load1: z.number().nonnegative(), ffmpeg: z.string().max(40) }),
  kinds: z.array(z.enum(LEARNING_JOB_KINDS)).min(1),
});
export type WorkerClaimRequest = z.infer<typeof WorkerClaimRequestSchema>;
export const ClaimedJobSchema = z.strictObject({
  id: z.number().int().positive(),
  leaseToken,
  leaseSec: z.number().int().positive(),
  kind: z.enum(LEARNING_JOB_KINDS),
  attempt: z.number().int().nonnegative(),
  src: z.strictObject({ url: z.url(), bytes: z.number().int().positive() }),
  limits: z.strictObject({ maxDurationMs: z.number().int().positive() }),
  /** the renditions the API allows before the probe (the probe answer narrows it) */
  ladderPlan: z.array(rendition).min(1),
  segmentSec: z.literal(6),
  gopSec: z.literal(2),
  keyGroupSegments: z.literal(10),
  out: z.strictObject({ prefix: z.string().regex(/^lrn\/v\/[0-9a-f]{32}\/a\d{1,3}$/) }),
});
export type ClaimedJob = z.infer<typeof ClaimedJobSchema>;

/** 3. POST WORKER_PATHS.heartbeat(id) (every 30 s, also while paused) */
export const WorkerHeartbeatSchema = z.strictObject({
  leaseToken,
  stage: z.enum(['download', 'probe', 'keys', 'encode', 'upload', 'poster', 'complete']),
  rendition: rendition.optional(),
  progress: z.number().min(0).max(1),
  paused: z.boolean(),
  pauseReason: z.string().max(60).optional(),
  needSrcUrl: z.boolean().optional(),
  /** Phase 9b: the seconds the job was ACTIVELY encoding since this worker's previous heartbeat (day-duty / guard-rail
   * pauses excluded) — a per-interval delta, never cumulative; the API adds it to learning_jobs.active_sec, bounded by
   * the wall time since that beat (the ETA, the 24-h fairness). A retried heartbeat may count its chunk twice. */
  activeSec: z.number().min(0).max(600).optional(),
});
export type WorkerHeartbeat = z.infer<typeof WorkerHeartbeatSchema>;
export interface WorkerHeartbeatAnswer { leaseSec: number; cancel: boolean; srcUrl?: string }

/** 4. POST WORKER_PATHS.probe(id) → {ladder, keyGroups} or 422 {reject} */
export const WorkerProbeSchema = z.strictObject({
  leaseToken,
  durationMs: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive().max(240),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  vCodec: z.string().max(40),
  aCodec: z.string().max(40).nullable(),
  hasAudio: z.boolean(),
});
export type WorkerProbe = z.infer<typeof WorkerProbeSchema>;
export type WorkerProbeAnswer = { ladder: (typeof LRN_RENDITIONS)[number][]; keyGroups: number } | { reject: 'too_long' | 'no_video' | 'unsupported' | 'too_small' };

/** 5. PUT WORKER_PATHS.keys(id) → 204 (the same set again → 204; a different set for the same attempt → 409) */
export const WorkerKeysSchema = z.strictObject({
  leaseToken,
  groups: z.array(z.strictObject({ no: z.number().int().nonnegative(), key: z.base64().length(24) })).min(1).max(10_000),
});
export type WorkerKeys = z.infer<typeof WorkerKeysSchema>;

/** 6. POST WORKER_PATHS.uploadUrls(id) */
export const WorkerUploadUrlsSchema = z.strictObject({ leaseToken, paths: z.array(z.string().regex(WORKER_UPLOAD_PATH_RE)).min(1).max(WORKER_LIMITS.uploadUrlsMax) });
export type WorkerUploadUrls = z.infer<typeof WorkerUploadUrlsSchema>;
export interface WorkerUploadUrlsAnswer { urls: { path: string; url: string; headers: Record<string, string> }[] }

/** 7. POST WORKER_PATHS.rendition(id) → 204 (the API HEADs 3 random segments: size and ETag = MD5) */
export const WorkerRenditionSchema = z.strictObject({
  leaseToken,
  name: rendition,
  bandwidth: z.number().int().positive(),
  avgBandwidth: z.number().int().positive(),
  codecs: z.string().max(60),
  resolution: z.string().regex(/^\d{2,5}x\d{2,5}$/),
  frameRate: z.number().positive().max(240),
  init: z.strictObject({ bytes: z.number().int().positive() }),
  segments: z.array(z.strictObject({ n: z.number().int().positive(), dur: z.number().positive().max(12), bytes: z.number().int().positive(), md5: z.string().regex(/^[0-9a-f]{32}$/) })).min(1),
});
export type WorkerRendition = z.infer<typeof WorkerRenditionSchema>;

/** 8. POST WORKER_PATHS.complete(id) → 204 */
export const WorkerCompleteSchema = z.strictObject({ leaseToken, poster: z.strictObject({ bytes: z.number().int().positive() }) });
export type WorkerComplete = z.infer<typeof WorkerCompleteSchema>;

/** 9. POST WORKER_PATHS.fail(id) → 204 (detail: no paths, no URLs) */
export const WorkerFailSchema = z.strictObject({
  leaseToken,
  code: z.enum(LRN_MEDIA_FAILURES),
  retryable: z.boolean(),
  detail: z.string().max(WORKER_LIMITS.failDetailMax).refine((s) => !/https?:\/\/|\/var\/|\/tmp\//i.test(s), { message: 'no_paths' }),
});
export type WorkerFail = z.infer<typeof WorkerFailSchema>;

/** `lrn_media.manifest` (§5.4), written at completion; the API builds per-session playlists from it. */
export interface LrnVideoManifest {
  v: 1;
  segmentSec: number;
  keyGroupSegments: number;
  prefix: string;
  renditions: { name: (typeof LRN_RENDITIONS)[number]; bandwidth: number; avgBandwidth: number; codecs: string; resolution: string; frameRate: number; segments: number; durations: number[] }[];
}
