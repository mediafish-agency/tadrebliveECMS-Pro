/**
 * The worker protocol v1 as the worker speaks it (docs/PHASE9-LMS-PLAN.md §4.6). The worker has zero runtime
 * dependencies, so it keeps its own copy of the shapes; `packages/shared/src/learning/worker-protocol.ts` (zod) is the
 * API's side and the contract's truth — `test/protocol.spec.ts` checks this copy against it.
 */

export const WORKER_VERSION = '1.0.0';
/** The semver major of WORKER_VERSION: the API answers 426 `worker_protocol` to another one. */
export const PROTOCOL = 1;
export const WORKER_HEADER = 'X-ECMS-Worker';
export const WORKER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const PATHS = {
  config: '/api/worker/v1/config',
  claim: '/api/worker/v1/claim',
  heartbeat: (id: number) => `/api/worker/v1/jobs/${id}/heartbeat`,
  probe: (id: number) => `/api/worker/v1/jobs/${id}/probe`,
  keys: (id: number) => `/api/worker/v1/jobs/${id}/keys`,
  uploadUrls: (id: number) => `/api/worker/v1/jobs/${id}/upload-urls`,
  rendition: (id: number) => `/api/worker/v1/jobs/${id}/rendition`,
  complete: (id: number) => `/api/worker/v1/jobs/${id}/complete`,
  fail: (id: number) => `/api/worker/v1/jobs/${id}/fail`,
} as const;

export const RENDITIONS = ['1080p', '720p', '480p', '360p'] as const;
export type Rendition = (typeof RENDITIONS)[number];

/** lrn_media failure codes (shared `LRN_MEDIA_FAILURES`). */
export const FAILURES = [
  'not_video', 'no_video', 'unsupported', 'too_small', 'too_long', 'too_large', 'encode', 'resources', 'disk', 'upload', 'timeout', 'key_store',
  // the API's own (the probe's quota refusal, `reject: 'storage_full'`); the worker never sends it
  'storage_full',
] as const;
export type FailureCode = (typeof FAILURES)[number];

export const STAGES = ['download', 'probe', 'keys', 'encode', 'upload', 'poster', 'complete'] as const;
export type Stage = (typeof STAGES)[number];

export const LIMITS = {
  heartbeatSec: 30,
  configEverySec: 60,
  srcUrlTtlSec: 3 * 3600,
  uploadUrlsMax: 200,
  failDetailMax: 300,
  segmentSec: 6,
  gopSec: 2,
  keyGroupSegments: 10,
} as const;

/** The paths a job may upload (relative to its `out.prefix`). */
export const UPLOAD_PATH_RE = /^(?:(?:1080p|720p|480p|360p)\/(?:init\.mp4|[0-9]{5}\.m4s)|poster\.jpg)$/;
export const OUT_PREFIX_RE = /^lrn\/v\/[0-9a-f]{32}\/a\d{1,3}$/;

/** 1. GET config */
export interface WorkerConfig {
  paused: boolean;
  offPeak: { from: string; to: string; tz: string };
  dayDuty: number;
  minFreeDiskBytes: number;
  maxSourceBytes: number;
  api: { p95Ms: number; rssBytes: number; memMaxBytes: number; psiMemSome10: number };
}

/** 2. POST claim */
export interface ClaimRequest {
  capacity: { freeDiskBytes: number; memAvailBytes: number; load1: number; ffmpeg: string };
  kinds: ['transcode'];
}
export interface ClaimedJob {
  id: number;
  leaseToken: string;
  leaseSec: number;
  kind: 'transcode' | 'repackage_drm' | 'purge';
  attempt: number;
  src: { url: string; bytes: number };
  limits: { maxDurationMs: number };
  ladderPlan: Rendition[];
  segmentSec: 6;
  gopSec: 2;
  keyGroupSegments: 10;
  out: { prefix: string };
}

/** 3. heartbeat */
export interface Heartbeat {
  leaseToken: string;
  stage: Stage;
  rendition?: Rendition;
  progress: number;
  paused: boolean;
  pauseReason?: string;
  needSrcUrl?: boolean;
  /** the seconds the job ran (pauses excluded) since this worker's previous heartbeat: a delta, never cumulative (0–600) */
  activeSec?: number;
}
export interface HeartbeatAnswer { leaseSec: number; cancel: boolean; srcUrl?: string }

/** 4. probe */
export interface ProbeBody {
  leaseToken: string;
  durationMs: number;
  /** the CODED size, as ffprobe reports it; the display size swaps them when rotation is 90 / 270 */
  width: number;
  height: number;
  fps: number;
  rotation: 0 | 90 | 180 | 270;
  vCodec: string;
  aCodec: string | null;
  hasAudio: boolean;
}
export type ProbeReject = 'too_long' | 'no_video' | 'unsupported' | 'too_small';
export type ProbeAnswer = { ladder: Rendition[]; keyGroups: number } | { reject: ProbeReject };

/** 5. keys */
export interface KeysBody { leaseToken: string; groups: { no: number; key: string }[] }
/** 6. upload-urls */
export interface UploadUrlsAnswer { urls: { path: string; url: string; headers: Record<string, string> }[] }
/** 7. rendition */
export interface RenditionBody {
  leaseToken: string;
  name: Rendition;
  bandwidth: number;
  avgBandwidth: number;
  codecs: string;
  resolution: string;
  frameRate: number;
  init: { bytes: number };
  segments: { n: number; dur: number; bytes: number; md5: string }[];
}
/** 9. fail */
export interface FailBody { leaseToken: string; code: FailureCode; retryable: boolean; detail: string }

/** The API's error answer (`{code, message, details?}`). */
export interface ApiErrorBody { code?: string; details?: Record<string, unknown>; reject?: ProbeReject }

const num = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min;
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** A config answer the worker can act on (anything else is ignored and logged: the last good one stays). */
export function isWorkerConfig(v: unknown): v is WorkerConfig {
  const c = v as WorkerConfig;
  return !!c && typeof c.paused === 'boolean' && !!c.offPeak && HHMM.test(c.offPeak.from) && HHMM.test(c.offPeak.to) && typeof c.offPeak.tz === 'string'
    && num(c.dayDuty) && c.dayDuty <= 1 && num(c.minFreeDiskBytes, 1) && num(c.maxSourceBytes, 1)
    && !!c.api && num(c.api.p95Ms) && num(c.api.rssBytes) && num(c.api.memMaxBytes) && num(c.api.psiMemSome10);
}

/** A claimed job the worker can run (a malformed one is never started). */
export function isClaimedJob(v: unknown): v is ClaimedJob {
  const j = v as ClaimedJob;
  return !!j && Number.isInteger(j.id) && j.id > 0 && typeof j.leaseToken === 'string' && /^[0-9a-f-]{36}$/i.test(j.leaseToken)
    && Number.isInteger(j.attempt) && !!j.src && typeof j.src.url === 'string' && Number.isInteger(j.src.bytes) && j.src.bytes > 0
    && !!j.limits && num(j.limits.maxDurationMs, 1) && Array.isArray(j.ladderPlan) && j.ladderPlan.length > 0
    && j.ladderPlan.every((r) => (RENDITIONS as readonly string[]).includes(r))
    && j.segmentSec === 6 && j.gopSec === 2 && j.keyGroupSegments === 10 && !!j.out && OUT_PREFIX_RE.test(j.out.prefix);
}
