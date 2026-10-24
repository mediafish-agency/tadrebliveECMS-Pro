/**
 * «ملفات التعلّم»: videos, PDFs and images (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §4.3, §5, D8–D10). The statuses,
 * the failure codes, the upload limits and the upload DTOs. P1 uploads PDFs (and images through the center-media
 * pipeline); VIDEO uploads and their transcoding are P2 (the API answers 409 learn_video_off while the platform setting
 * `learning.video` does not list the center, which is every center in P1). Plain TS, any chunk.
 *
 * Storage (the dedicated learning bucket, LEARN_S3_*; locally MEDIA_STORAGE=local keeps it on disk):
 *   src/t<tenantId>/<mediaId>/<uuid>            private   the uploaded video source (P2)
 *   doc/t<tenantId>/<mediaId>/<uuid>.pdf        private   PDFs (5-minute presigned GETs)
 *   up/{src,doc}/t<tenantId>/…                  private   a single PUT's staging key (the browser's URL): copied to the
 *                                                         file's own key at completion, then deleted (O1; the bucket's
 *                                                         lifecycle expires `up/` after a day)
 *   lrn/v/<32 hex>/a<attempt>/<rendition>/…     public    encrypted segments (P2)
 *   t<id>/lrn/<aa>/<sha>-<w>.webp               public    images, in the MEDIA bucket through publicMedia() (§5.2)
 */
import type { L } from '../i18n.js';

export const LRN_MEDIA_KINDS = ['video', 'pdf', 'image'] as const;
export type LrnMediaKind = (typeof LRN_MEDIA_KINDS)[number];

/**
 * `lrn_media.status`: uploading → uploaded → (video) queued → processing → ready | failed; PDFs go uploaded → ready;
 * images are ready at once. `deleted` = soft-deleted (files purged within 7 days, R44).
 */
export const LRN_MEDIA_STATUSES = ['uploading', 'uploaded', 'queued', 'processing', 'ready', 'failed', 'deleted'] as const;
export type LrnMediaStatus = (typeof LRN_MEDIA_STATUSES)[number];

/**
 * `lrn_media.failure` (§5.5; the worker's probe rejects too_long / no_video / unsupported / too_small permanently).
 * `storage_full` (the second Phase 10 review, F2; tenant migration 0020): the center's learning storage cannot hold the
 * renditions at the probe — its original is kept 7 days for a retry once there is room (`too_large` is the source's size).
 */
export const LRN_MEDIA_FAILURES = [
  'not_video', 'no_video', 'unsupported', 'too_small', 'too_long', 'too_large', 'encode', 'resources', 'disk', 'upload', 'timeout', 'key_store',
  'storage_full',
] as const;
export type LrnMediaFailure = (typeof LRN_MEDIA_FAILURES)[number];

/** What the staff see for a failure (the lesson editor, «ملفات التعلّم»). */
export const LRN_MEDIA_FAILURE_LABELS: Readonly<Record<LrnMediaFailure, L>> = {
  not_video: { ar: 'الملف ليس فيديو صالحًا', en: 'The file is not a valid video' },
  no_video: { ar: 'لا يحتوي الملف على فيديو', en: 'The file has no video track' },
  unsupported: { ar: 'صيغة الفيديو غير مدعومة', en: 'The video format is not supported' },
  too_small: { ar: 'دقة الفيديو أقل من المسموح بها', en: 'The video resolution is too low' },
  too_long: { ar: 'مدة الفيديو أطول من الحد المسموح به', en: 'The video is longer than allowed' },
  too_large: { ar: 'حجم الملف أكبر من الحد المسموح به', en: 'The file is larger than allowed' },
  encode: { ar: 'تعذّرت معالجة الفيديو', en: 'The video could not be processed' },
  resources: { ar: 'الفيديو أكبر من قدرة المعالجة الحالية', en: 'The video exceeds the current processing capacity' },
  disk: { ar: 'تعذّرت المعالجة لعدم توفر مساحة كافية، وستُعاد المحاولة', en: 'Processing paused for lack of disk space; it will be retried' },
  upload: { ar: 'تعذّر حفظ الفيديو بعد المعالجة، وستُعاد المحاولة', en: 'The processed video could not be saved; it will be retried' },
  timeout: { ar: 'استغرقت المعالجة وقتًا أطول من المتوقع، وستُعاد المحاولة', en: 'Processing took too long; it will be retried' },
  key_store: { ar: 'تعذّر حفظ مفاتيح الحماية، وستُعاد المحاولة', en: 'The protection keys could not be stored; it will be retried' },
  storage_full: {
    ar: 'امتلأت مساحة التعلّم، فلم تكتمل معالجة الفيديو. زِد المساحة أو احذف ملفات غير مستخدمة، ثم أعد المحاولة خلال 7 أيام',
    en: 'Learning storage is full, so the video was not processed. Add storage or delete unused files, then retry within 7 days',
  },
};

/** Upload limits (§4.3, §11.4). Byte sizes are binary (MiB). */
export const LRN_UPLOAD_LIMITS = {
  /** at most this: one presigned PUT; above: multipart */
  singlePutMaxBytes: 64 * 1024 * 1024,
  partBytes: 16 * 1024 * 1024,
  /** part URLs in the start answer; more with POST …/parts (count ≤ morePartsMax) */
  firstPartUrls: 20,
  morePartsMax: 50,
  /** a multipart upload's part URLs live this long (a part URL is dead once the upload completes: S3's NoSuchUpload) */
  urlTtlSec: 3600,
  /**
   * a single PUT's URL lives this long (O1, p9-fix): the browser PUTs at once after the start, and S3 (and the local
   * route) checks the expiry when the request starts — 15 minutes cover a slow start and the clocks' skew, not an hour
   */
  singlePutTtlSec: 900,
  /** at most this many parts in flight in the browser */
  parallelParts: 3,
  /** open uploads (status uploading) per center */
  openPerCenter: 3,
  /** upload starts per user per hour */
  startsPerUserHour: 30,
  /** an upload not completed within this is aborted (the daily pass; the bucket lifecycle aborts multipart after 2 days) */
  expiresHours: 24,
  /** the ranged sniff of the first bytes at completion */
  sniffBytes: 64 * 1024,
  pdfMaxBytes: 50 * 1000 * 1000,
  /** a learner's / staff member's PDF link */
  pdfUrlTtlSec: 300,
  /** images: the center-media pipeline (image-prepare.ts: WebP 640 / 1280, each ≤ 2 MB) */
  imageMaxBytes: 2 * 1000 * 1000,
  imageWidths: [640, 1280],
} as const;

/** Accepted sources (§4.3): the API's sniff refuses obvious non-video; the worker's ffprobe decides (P2). */
export const LRN_VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'mkv', 'webm'] as const;
export const LRN_VIDEO_MIMES = ['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/x-matroska', 'video/webm'] as const;
export const LRN_PDF_MIME = 'application/pdf';

/* ------------------------------------------------------------------ DTOs (LEARNING_PATHS.uploads*, media*) */

/** POST LEARNING_PATHS.uploads (learning:teach). `bytes` is reserved against learningStorageBytes before any URL is issued. */
export interface LrnUploadStart {
  kind: 'video' | 'pdf';
  /** the file's name (≤ 200 characters; becomes the media title) */
  name: string;
  bytes: number;
  mime: string;
  /**
   * Phase 10 (B2): a video's duration as the browser read it (seconds; optional) — its storage reservation is the
   * renditions' upper bound for it (saas-plans.ts lrnVideoReserveBytes); without it the source's size, re-reserved at the
   * worker's probe with ffprobe's duration
   */
  durationSec?: number | null;
}

/** The start answer: one presigned PUT (≤ 64 MiB) or a multipart upload in 16 MiB parts. `headers` must be sent as given. */
export type LrnUploadStartResponse =
  | { mediaId: number; mode: 'single'; url: string; headers: Record<string, string> }
  | { mediaId: number; mode: 'multipart'; partSize: number; partCount: number; parts: LrnUploadPartUrl[] };

export interface LrnUploadPartUrl {
  /** 1-based part number */
  n: number;
  url: string;
}

/** POST LEARNING_PATHS.uploadParts(mediaId): more part URLs (each valid 1 h) */
export interface LrnUploadPartsRequest {
  from: number;
  count: number;
}
export interface LrnUploadPartsResponse {
  parts: LrnUploadPartUrl[];
}

/**
 * POST LEARNING_PATHS.uploadComplete(mediaId): the parts the browser sent (single mode: `parts` = [] ). The API checks
 * with ListParts / HEAD (count, sizes = declared, no gap), completes, sniffs the first 64 KiB, then answers the media.
 */
export interface LrnUploadCompleteRequest {
  parts: { n: number; bytes: number }[];
}

/** A file of «ملفات التعلّم» (never a storage key, a source URL or a content key). */
export interface LrnMediaDto {
  id: number;
  kind: LrnMediaKind;
  status: LrnMediaStatus;
  title: string;
  mime: string | null;
  /** the source's bytes (video / PDF) or the stored variants' (image) */
  bytes: number;
  /**
   * what counts against learningStorageBytes now (Phase 10, saas-plans.ts lrnCountedBytes: the file, a video's renditions
   * or its live reservation — never a video's original upload)
   */
  quotaBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  /** video (P2): the worker's progress 0–1, the stage, the queue position and the ETA */
  progress: number | null;
  stage: string | null;
  queuePosition: number | null;
  etaSec: number | null;
  failure: LrnMediaFailure | null;
  /** the poster (video, P2) or the 640 variant (image): a public path; null otherwise */
  thumbUrl: string | null;
  /** images: the public variants (`/files/t<id>/lrn/<aa>/<sha>-<w>.webp`) */
  variants: { w: number; path: string }[] | null;
  /** how many lessons use it (a used file cannot be deleted) */
  usedBy: number;
  ownerTeacher: { id: number; name: string } | null;
  createdAt: string;
  readyAt: string | null;
}

/** GET LEARNING_PATHS.media ?kind&status&q&before (cursor = the last id) */
export interface LrnMediaListResponse {
  items: LrnMediaDto[];
  next: number | null;
}

/** PATCH LEARNING_PATHS.mediaItem(id) */
export interface LrnMediaPatch {
  title?: string;
}

/**
 * POST LEARNING_PATHS.images (learning:teach): the center-media pipeline — the browser prepares the WebP variants
 * (image-prepare.ts), the API checks each (`checkMediaImage`) and stores them content-addressed under
 * `t<id>/lrn/<aa>/<sha>-<w>.webp`, counted in learningStorageBytes. Multipart form: `meta` (this JSON) + one file per
 * variant (`v640`, `v1280`).
 */
export interface LrnImageUploadMeta {
  /** the original's sha256 (hex): the same image twice is one row (unique sha256 among live images) */
  sha256: string;
  width: number;
  height: number;
  name: string;
}

/** GET LEARNING_PATHS.mediaFile(id) (PDF, staff) and the learner's PDF link: a short-lived presigned GET. */
export interface LrnFileLink {
  url: string;
  expiresAt: string;
  /** `attachment` only when the lesson allows downloading */
  disposition: 'inline' | 'attachment';
}
