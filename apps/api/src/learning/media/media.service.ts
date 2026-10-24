/**
 * «ملفات التعلّم» (L-A3; docs/PHASE9-LMS-PLAN.md §4.3, §5.1–§5.2, §5.5, §11.4; @ecms/shared learning/media.ts):
 * uploads of PDFs (P1) and video sources (P2's content; their transcoding jobs are L-V1's), learning images, and the
 * staff's list of files.
 *
 * UPLOADS go straight from the browser to the learning store (core/storage/learn-store.ts: the learning bucket, or the
 * disk + the API's HMAC'd local route) with presigned URLs — the API never holds the bytes (F8) and never trusts the
 * browser (D9):
 *   start     kind / type / size checked (PDF ≤ 50 MB `application/pdf`; video only while the platform setting
 *             `learning.video` lists the center — else 409 learn_video_off — up to `learningMaxSourceBytes`; 413
 *             learn_upload_too_large {limit}); ≤ 30 starts per user an hour (429 learn_upload_rate); then, under the
 *             center's quota lock, ≤ 3 open uploads (429 learn_uploads_busy) and the DECLARED size RESERVED
 *             (STORAGE_QUOTA: 409 learn_quota_exceeded {used, reserved, limit}) before any URL exists; ≤ 64 MiB → one
 *             presigned PUT to the file's STAGING key `up/<key>` (O1, below) for LRN_UPLOAD_LIMITS.singlePutTtlSec
 *             (15 min), else a multipart upload in 16 MiB parts (the first 20 part URLs; more with …/parts; each part URL
 *             1 h). Every URL's size is signed (the declared size; a part's planned size): the bucket takes no other
 *             length, the disk cuts at it. An upload not completed within 24 h stops holding its reservation, and R44
 *             removes it after 2 days (media/retention.ts; the bucket's lifecycle aborts multipart uploads after 2 days);
 *   complete  ListParts is the truth (count, every part's size = the plan, no gap; the browser's list must agree) →
 *             422 learn_upload_incomplete {missing, wrongSize} (the browser resumes); CompleteMultipartUpload — or, for a
 *             single PUT, the staged object PROMOTED to the file's key (learn-store.ts promote: a copy + delete on the
 *             bucket, a rename on disk), so every check below reads an object no URL names; HEAD = the
 *             declared size (a BIGGER object is deleted and the file failed: 413); a ranged sniff of the first 64 KiB
 *             (`%PDF-` in the first 1 KiB; video: `ftyp` at 4 or EBML) → else the object is deleted, the file failed
 *             (unsupported / not_video) and 422 learn_file_invalid; then the reservation is SETTLED as stored bytes and
 *             the file is `ready` (PDF) or `uploaded` (video: L-V1 queues it in P2);
 *   abort     the multipart upload aborted / the object deleted, the reservation released, the row deleted.
 * IMAGES (POST LEARNING_PATHS.images): the center-media pipeline — the browser prepares WebP variants (`v640`, and
 * `v1280` for an image wider than 640 px), each ≤ 2 MB, sniffed and stripped by checkMediaImage (core/media/image.ts);
 * the item's address is the sha256 of its LARGEST stored variant computed HERE (the client's `sha256` is never trusted:
 * a lying client cannot write under another image's name); stored in the PUBLIC media store (publicMedia(): FILES_DIR or
 * the media bucket) as `t<id>/lrn/<aa>/<sha>-<w>.webp`, content-addressed (the same image twice is one row), counted in
 * learningStorageBytes (reserved and settled in one transaction under the quota lock).
 * LIST / PATCH / DELETE: a teacher-limited user sees and changes only files they own (owner_teacher_id); a file in
 * use (a lesson's video / PDF, a course cover, an image in any document) is never deleted (409 learn_media_in_use);
 * DELETE soft-deletes (status `deleted`: its bytes stop counting at once; the files are purged by L-A1's retention).
 * GET …/file: a PDF's 5-minute presigned GET (inline). The DTO never carries a key, a source URL or an upload id.
 *
 * Phase 10 (B2; docs/PHASE10-PLANS-PLAN.md §3.4, D14; CONTRACTS «Phase 10 — step 0» Rules 6): the storage accounting of
 * storage-quota.ts — a VIDEO's start reserves its renditions' upper bound (lrnVideoReserveBytes with the start body's
 * optional `durationSec`, the duration the browser read, and «جودة 1080p»; without a duration, the source's size), its
 * completion KEEPS that reservation (the stored source never counts); the DTO's `quotaBytes` is what the file counts
 * (lrnCountedBytes); every 409 learn_quota_exceeded carries `upsell` and `owner` (learnQuotaExceeded).
 *
 * O1 (p9-fix, the security review's open item): a presigned URL cannot be revoked, so a single PUT's URL outlived the
 * completion and could replace the checked object (or, its size unsigned, park a bigger one, uncounted). Now its size
 * and type are signed, it lives 15 minutes, and it names the STAGING key only: a late PUT rewrites `up/<key>` — never
 * the file — with exactly the declared size, and that stray object is deleted once the URL is dead (sweepStaged,
 * in this process; the bucket's lifecycle expires `up/` after a day for a restart in between). On the disk the local
 * route refuses the late PUT itself (local-files.controller.ts: no upload in progress holds the key). A part URL after
 * the completion is S3's NoSuchUpload.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional, type OnModuleDestroy } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  LRN_PDF_MIME, LRN_UPLOAD_LIMITS, LRN_VIDEO_EXTENSIONS, LRN_VIDEO_MIMES, MEDIA_STORAGE_ERRORS, lrnCountedBytes, resolveLimitValue,
  type LrnFileLink, type LrnMediaDto, type LrnMediaFailure, type LrnMediaKind, type LrnMediaListResponse, type LrnMediaStatus,
  type LrnUploadPartsResponse, type LrnUploadStartResponse,
} from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { checkMediaImage } from '../../core/media/image.js';
import type { UploadedParts } from '../../core/media/media.service.js';
import { putPublicMediaFile } from '../../core/media/storage.js';
import { learnStore, stagingKeyOf, type LearnObjectStore } from '../../core/storage/learn-store.js';
import { publicMedia } from '../../core/storage/object-store.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnMedia } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { LIMITS_RESOLVER, type LearningStore, type LimitsResolver } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { authorScope, type AuthorScope } from '../authoring/scope.js';
import { shareContentWith } from './doc-media.js';
import { learnQuotaExceeded, LearningStorageQuota, lockQuota, retryVideoReservation, storageUsed, videoStartEstimate, videoStartReservation } from './storage-quota.js';
// Phase 9b (L-V1's hunk): protected video — a completed source is queued for the worker (it waits `uploaded` without
// the bucket + CDN: video-store.ts), a deleted video's job / keys / segments go, and the DTO carries the queue's stage,
// progress, place and ETA
import { videoJobInfo } from '../video/jobs.js';
import { enqueueVideo, videoDeleted, videoWaitReason } from '../video/video-jobs.js';
import { addUsage } from '../video/worker.service.js';
import { platformDb } from '../../db/platform-db.js';

type MediaRow = typeof lrnMedia.$inferSelect;
type Variant = NonNullable<MediaRow['variants']>[number];

const U = LRN_UPLOAD_LIMITS;
const IMAGE_FIELDS = { v640: 640, v1280: 1280 } as const;
/** Multipart field names of POST LEARNING_PATHS.images. */
export const LRN_IMAGE_FIELDS = ['v640', 'v1280'] as const;
export const LRN_IMAGE_META_FIELD = 'meta';

/* ------------------------------------------------------------------ request schemas */

export const UploadStartSchema = z.strictObject({
  kind: z.enum(['video', 'pdf']),
  name: z.string().trim().min(1).max(200),
  bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  mime: z.string().trim().toLowerCase().max(100),
  /** Phase 10 (B2): a video's duration as the browser read it (seconds; optional) — its reservation's bound */
  durationSec: z.number().positive().max(7 * 24 * 3600).nullable().optional(),
});
export const UploadPartsSchema = z.strictObject({ from: z.number().int().min(1).max(10_000), count: z.number().int().min(1).max(U.morePartsMax) });
export const UploadCompleteSchema = z.strictObject({
  parts: z.array(z.strictObject({ n: z.number().int().min(1).max(10_000), bytes: z.number().int().min(0) })).max(10_000),
});
export const MediaListQuerySchema = z.object({
  kind: z.enum(['video', 'pdf', 'image']).optional(),
  status: z.enum(['uploading', 'uploaded', 'queued', 'processing', 'ready', 'failed']).optional(),
  q: z.string().trim().max(80).optional(),
  before: z.coerce.number().int().positive().optional(),
});
export const MediaPatchSchema = z.strictObject({ title: z.string().trim().min(1).max(200).optional() });
const ImageMetaSchema = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive().max(20_000),
  height: z.number().int().positive().max(20_000),
  name: z.string().trim().max(200).default(''),
});

export type UploadStartBody = z.infer<typeof UploadStartSchema>;
export type UploadPartsBody = z.infer<typeof UploadPartsSchema>;
export type UploadCompleteBody = z.infer<typeof UploadCompleteSchema>;
export type MediaListQuery = z.infer<typeof MediaListQuerySchema>;
export type MediaPatchBody = z.infer<typeof MediaPatchSchema>;

/* ------------------------------------------------------------------ helpers */

const PAGE = 60;
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const partCountOf = (bytes: number): number => Math.max(1, Math.ceil(bytes / U.partBytes));
const partSizeOf = (bytes: number, n: number, count: number): number => (n < count ? U.partBytes : bytes - (count - 1) * U.partBytes);
const extOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const storageUnavailable = () => tableError(MEDIA_STORAGE_ERRORS, 'media_storage_unavailable');

/**
 * O1: when a promoted single PUT's staging key is swept again — its URL's life (from the start) twice over: a PUT that
 * started just before the URL died may still be writing (S3 and the local route check the expiry at the request's start).
 */
export const STAGED_SWEEP_AFTER_MS = 2 * U.singlePutTtlSec * 1000;

/** A file name for Content-Disposition (RFC 5987, Arabic kept in filename*). */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const base = (name.trim() || 'file').replace(/[\r\n"\\/]/g, ' ').slice(0, 150);
  const fileName = /\.pdf$/i.test(base) ? base : `${base}.pdf`;
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** Does the sniff look like the kind? PDF: `%PDF-` in the first KiB; video: an ISO-BMFF `ftyp` box or EBML (MKV / WebM). */
export function sniffKind(kind: 'pdf' | 'video', head: Buffer): boolean {
  if (kind === 'pdf') return head.subarray(0, 1024).includes(Buffer.from('%PDF-'));
  if (head.length >= 8 && head.subarray(4, 8).toString('latin1') === 'ftyp') return true;
  return head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
}

interface ListedRow extends MediaRow {
  ownerName: string | null;
}

/** How many uses each file has: lessons (video / PDF), course covers, image ids in any document. */
export async function mediaUsage(conn: TenantConn, ids: readonly number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const r = await conn.execute(sql`
    with docs as (
      select body as doc from lrn_lessons where body is not null
      union all select description from lrn_courses where description is not null
      union all select jsonb_build_array(stem, choices, explanation) from lrn_question_versions
      union all select instructions from lrn_quizzes where instructions is not null
      -- Phase 9b (depth, L-D): a diagram version's background picture (its spec's background.mediaId)
      union all select spec from lrn_diagram_versions
    ), refs as (
      select (x #>> '{}') as mid from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.mediaId') x
      union all select media_id::text from lrn_lessons where media_id = any(${pgArray(ids)}::int[])
      union all select cover_media_id::text from lrn_courses where cover_media_id = any(${pgArray(ids)}::int[])
      -- Phase 9b (depth, L-D): a diagram version's SVG and raster copy
      union all select svg_media_id::text from lrn_diagram_versions where svg_media_id = any(${pgArray(ids)}::int[])
      union all select png_media_id::text from lrn_diagram_versions where png_media_id = any(${pgArray(ids)}::int[])
    )
    select mid::int as id, count(*)::int as n from refs where mid ~ '^[0-9]{1,9}$' and mid::int = any(${pgArray(ids)}::int[]) group by 1`);
  return new Map((r.rows as { id: number; n: number }[]).map((x) => [Number(x.id), Number(x.n)]));
}

/** Does a row's reservation still hold (storage-quota.ts LIVE_RESERVATION_SQL)? */
const reservationLive = (row: Pick<MediaRow, 'status' | 'uploadExpiresAt'>, now = Date.now()): boolean =>
  row.status !== 'failed' && (row.status !== 'uploading' || !row.uploadExpiresAt || new Date(row.uploadExpiresAt).getTime() > now);

/** What a file counts against learningStorageBytes now (THE accounting rule, @ecms/shared lrnCountedBytes). */
export const countedBytesOf = (row: Pick<MediaRow, 'kind' | 'status' | 'storedBytes' | 'reservedBytes' | 'srcBytes' | 'srcKey' | 'uploadExpiresAt'> & Partial<Pick<MediaRow, 'readyAt' | 'createdAt' | 'srcDeleteAfter'>>): number => lrnCountedBytes({
  kind: row.kind, status: row.status, storedBytes: Number(row.storedBytes ?? 0), reservedBytes: Number(row.reservedBytes ?? 0),
  srcBytes: row.srcBytes === null || row.srcBytes === undefined ? null : Number(row.srcBytes), srcKept: !!row.srcKey, reservationLive: reservationLive(row),
  readyAt: row.readyAt ?? row.createdAt ?? null, createdAt: row.createdAt ?? null, srcDeleteAfter: row.srcDeleteAfter ?? null,
});

/** The DTO of a file (never a key, a source URL or an upload id). */
export function toLrnMediaDto(row: MediaRow, usedBy: number, owner: { id: number; name: string } | null): LrnMediaDto {
  const variants = row.kind === 'image' ? [...(row.variants ?? [])].sort((a, b) => a.w - b.w).map((v) => ({ w: v.w, path: v.path })) : null;
  return {
    id: row.id, kind: row.kind, status: row.status, title: row.title, mime: row.mime ?? null,
    bytes: row.kind === 'image' ? row.storedBytes : (row.srcBytes ?? 0),
    quotaBytes: countedBytesOf(row),
    durationSec: row.durationMs === null || row.durationMs === undefined ? null : Math.round(row.durationMs / 1000),
    width: row.width ?? null, height: row.height ?? null,
    progress: null, stage: null, queuePosition: null, etaSec: null,
    failure: row.failure ?? null,
    thumbUrl: variants?.[0]?.path ?? row.posterPath ?? null,
    variants,
    usedBy,
    ownerTeacher: owner,
    createdAt: row.createdAt.toISOString(),
    readyAt: row.readyAt ? row.readyAt.toISOString() : null,
  };
}

/** One file of this center with its owner's name (null when missing or deleted). */
async function loadRow(conn: TenantConn, id: number): Promise<ListedRow | null> {
  const [row] = await conn.select().from(lrnMedia).where(and(eq(lrnMedia.id, id), sql`${lrnMedia.deletedAt} is null`)).limit(1);
  if (!row) return null;
  const owner = row.ownerTeacherId ? await one<{ name: string }>(conn, sql`select name_ar as name from teachers where id = ${row.ownerTeacherId}`) : undefined;
  return { ...row, ownerName: owner?.name ?? null };
}

const ownerOf = (r: ListedRow): { id: number; name: string } | null => (r.ownerTeacherId ? { id: r.ownerTeacherId, name: r.ownerName ?? '' } : null);

/** A teacher-limited user's files only (404 otherwise: the same answer as a missing file). */
function assertOwnFile(s: AuthorScope, row: ListedRow | null): asserts row is ListedRow {
  if (!row || (s.limited && row.ownerTeacherId !== s.teacherId)) throw learnError('learn_item_not_found');
}

/* ------------------------------------------------------------------ the service */

@Injectable()
export class LearningMediaService implements OnModuleDestroy {
  private readonly log = new Logger('LearningMedia');
  /** upload starts per `<tenant>:<user>` in the last hour (≤ LRN_UPLOAD_LIMITS.startsPerUserHour) */
  private readonly starts = new Map<string, number[]>();
  /** O1: the staging keys to delete again once their PUT URL is dead (bucket only), by timer */
  private readonly sweeps = new Map<ReturnType<typeof setTimeout>, () => Promise<void>>();

  constructor(
    private readonly quota: LearningStorageQuota,
    // L-A1's LimitsModule (always injected in the app since p9-int); the fallback below is for a graph without it
    @Optional() @Inject(LIMITS_RESOLVER) private readonly limits?: LimitsResolver,
  ) {}

  /** «جودة 1080p» of the center (the request's lrn_settings row when the gate read it). */
  private async video1080p(): Promise<boolean> {
    const row = ctx().learning?.settings;
    if (row) return row.video1080p === true;
    return (await one<{ v: boolean }>(tdb(), sql`select video_1080p as v from lrn_settings where id = 1`))?.v === true;
  }

  private async maxSourceBytes(): Promise<number> {
    const t = currentTenant();
    return this.limits ? (await this.limits.resolve(t.id, 'learningMaxSourceBytes')).value : resolveLimitValue('learningMaxSourceBytes', t.limits, null).value;
  }

  /** ≤ startsPerUserHour starts per user an hour (in this process: the API is one process, F18). */
  private rate(tenantId: number, userId: number, now = Date.now()): void {
    const key = `${tenantId}:${userId}`;
    const list = (this.starts.get(key) ?? []).filter((t) => now - t < 3600_000);
    if (list.length >= U.startsPerUserHour) {
      this.starts.set(key, list);
      throw learnError('learn_upload_rate');
    }
    list.push(now);
    this.starts.set(key, list);
    if (this.starts.size > 5000) for (const k of [...this.starts.keys()].slice(0, 2500)) this.starts.delete(k);
  }

  /** Tests: forget the start counts. */
  resetRateForTests(): void {
    this.starts.clear();
  }

  /**
   * O1: delete `staged` again at `at` (its PUT URL dead): a late PUT with the URL may have written it after the
   * promotion. Best effort, in this process (a timer, unref'd); the bucket's lifecycle expires `up/` after a day
   * should the process restart in between. The bucket only — the disk's route refuses a late PUT.
   */
  private sweepStaged(store: LearnObjectStore, staged: string, at: number): void {
    if (store.kind !== 'spaces') return;
    const run = async () => {
      await store.delete(staged).catch((e: unknown) => this.log.warn(`learning staging object not removed: ${e instanceof Error ? e.message : String(e)}`));
    };
    const timer = setTimeout(() => {
      this.sweeps.delete(timer);
      void run();
    }, Math.max(0, at - Date.now()));
    timer.unref?.();
    this.sweeps.set(timer, run);
  }

  /** Tests: run the pending sweeps now (their URLs taken as dead). */
  async runStagedSweepsForTests(): Promise<number> {
    const list = [...this.sweeps];
    this.sweeps.clear();
    for (const [timer, run] of list) {
      clearTimeout(timer);
      await run();
    }
    return list.length;
  }

  onModuleDestroy(): void {
    for (const timer of this.sweeps.keys()) clearTimeout(timer);
    this.sweeps.clear();
  }

  /**
   * The second review (F2 item 4): a FAILED video back to `uploaded` (the staff's «إعادة المحاولة»; video-staff.controller
   * checks the record rule and enqueues it after) — its original kept again and its reservation RE-MADE under the quota
   * lock by the start's rule (retryVideoReservation): 409 learn_quota_exceeded (with the upsell) when its renditions do not
   * fit, and then nothing changes (the row stays failed, its original's deletion day too). Phase 9b let a retry revive a
   * stale reservation, or none, unchecked (the second review's P2 / R-E). Q1: no stricter than the upload — its original
   * free as once the worker takes it, 1080p only when the probed height has it (retryVideoReservation).
   */
  async retryFailedVideo(id: number, userId: number): Promise<void> {
    const hd1080 = await this.video1080p();
    const { value: limit } = await this.quota.limit();
    await runInTx(async (tx) => {
      await lockQuota(tx);
      const r = await tx.execute(sql`update lrn_media set status = 'uploaded', failure = null, src_delete_after = null, updated_at = now(), updated_by = ${userId}
        where id = ${id} and kind = 'video' and status = 'failed' and src_key is not null and deleted_at is null`);
      if (!r.rowCount) throw learnError('learn_file_invalid');
      const fit = await retryVideoReservation(tx, id, { limit, hd1080 });
      if (!fit.ok) throw await learnQuotaExceeded(tx, fit);
    });
  }

  /** POST LEARNING_PATHS.uploads */
  async start(b: UploadStartBody): Promise<LrnUploadStartResponse> {
    const s = authorScope();
    const t = currentTenant();
    if (b.kind === 'video') {
      if (!ctx().learning?.video) throw learnError('learn_video_off');
      if (!(LRN_VIDEO_MIMES as readonly string[]).includes(b.mime) && !(LRN_VIDEO_EXTENSIONS as readonly string[]).includes(extOf(b.name))) throw learnError('learn_file_invalid');
      const limit = await this.maxSourceBytes();
      if (b.bytes > limit) throw learnError('learn_upload_too_large', { limit });
    } else {
      if (b.mime !== LRN_PDF_MIME) throw learnError('learn_file_invalid');
      if (b.bytes > U.pdfMaxBytes) throw learnError('learn_upload_too_large', { limit: U.pdfMaxBytes });
    }
    this.rate(t.id, s.userId);
    const mime = b.kind === 'pdf' ? LRN_PDF_MIME : b.mime;
    const owner = s.limited ? s.teacherId : null;
    // Phase 10 (D14): a video reserves its renditions' space (review #2: the duration never below the file's floor until the
    // probe knows it; F2 item 5: min(the bound, the room) when the room holds the calibrated estimate), a PDF its size
    const hd1080 = b.kind === 'video' ? await this.video1080p() : false;

    const { mediaId, key } = await runInTx(async (tx) => {
      await lockQuota(tx);
      const open = await one<{ n: number }>(tx, sql`
        select count(*)::int as n from lrn_media where status = 'uploading' and deleted_at is null and upload_expires_at > now()`);
      if ((open?.n ?? 0) >= U.openPerCenter) throw learnError('learn_uploads_busy');
      const [row] = await tx.insert(lrnMedia).values({
        kind: b.kind, status: 'uploading', title: b.name, mime, ownerTeacherId: owner && owner > 0 ? owner : null, srcBytes: b.bytes,
        uploadExpiresAt: sql`now() + make_interval(hours => ${U.expiresHours})` as unknown as Date, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnMedia.id });
      const id = row!.id;
      const k = b.kind === 'pdf' ? `doc/t${t.id}/${id}/${randomUUID()}.pdf` : `src/t${t.id}/${id}/${randomUUID()}`;
      await tx.update(lrnMedia).set({ srcKey: k }).where(eq(lrnMedia.id, id));
      const r = b.kind === 'video'
        ? await this.quota.reserveVideo(tx, id, videoStartReservation(b.bytes, b.durationSec, hd1080), videoStartEstimate(b.bytes, b.durationSec, hd1080))
        : await this.quota.reserve(tx, id, b.bytes);
      if (!r.ok) throw await learnQuotaExceeded(tx, r);
      return { mediaId: id, key: k };
    });

    const store = learnStore();
    try {
      if (b.bytes <= U.singlePutMaxBytes) {
        // O1: the staging key, the size and the type signed, 15 minutes — the completion promotes it to `key`
        const put = await store.presignPut(stagingKeyOf(key), U.singlePutTtlSec, { contentType: mime, bytes: b.bytes });
        return { mediaId, mode: 'single', url: put.url, headers: put.headers };
      }
      const uploadId = await store.createMultipart(key, mime);
      await tdb().update(lrnMedia).set({ uploadId }).where(eq(lrnMedia.id, mediaId));
      const partCount = partCountOf(b.bytes);
      const parts = [];
      for (let n = 1; n <= Math.min(U.firstPartUrls, partCount); n++) {
        parts.push({ n, url: await store.presignPart(key, uploadId, n, U.urlTtlSec, partSizeOf(b.bytes, n, partCount)) });
      }
      return { mediaId, mode: 'multipart', partSize: U.partBytes, partCount, parts };
    } catch (e) {
      if ((e as { getStatus?: unknown }).getStatus) throw e;
      this.log.error(`learning upload not started (media ${mediaId}): ${e instanceof Error ? e.message : String(e)}`);
      await tdb().delete(lrnMedia).where(eq(lrnMedia.id, mediaId));
      throw storageUnavailable();
    }
  }

  /**
   * The upload row of this user's scope, still uploading and not expired (404 otherwise). Past its expiry (24 h) an
   * upload no longer holds its reservation (storage-quota.ts), so it can never complete either (p9-int, the security
   * review: completing it then would settle bytes nobody reserved); R44 removes it.
   */
  private async uploading(id: number): Promise<{ s: AuthorScope; row: ListedRow }> {
    const s = authorScope();
    const row = await loadRow(tdb(), id);
    assertOwnFile(s, row);
    if (row.status !== 'uploading' || !row.srcKey) throw learnError('learn_item_not_found');
    if (row.uploadExpiresAt && new Date(row.uploadExpiresAt).getTime() <= Date.now()) throw learnError('learn_item_not_found');
    return { s, row };
  }

  /** POST LEARNING_PATHS.uploadParts(id): more part URLs (multipart only). */
  async parts(id: number, b: UploadPartsBody): Promise<LrnUploadPartsResponse> {
    const { row } = await this.uploading(id);
    if (!row.uploadId || !row.srcBytes) throw learnError('learn_item_not_found');
    const count = partCountOf(row.srcBytes);
    const store = learnStore();
    const parts = [];
    for (let n = b.from; n < b.from + b.count && n <= count; n++) {
      parts.push({ n, url: await store.presignPart(row.srcKey!, row.uploadId, n, U.urlTtlSec, partSizeOf(row.srcBytes, n, count)) });
    }
    return { parts };
  }

  /** Mark a file failed (its object — and a staged one — gone, its reservation released). */
  private async fail(row: MediaRow, failure: LrnMediaFailure): Promise<void> {
    for (const k of [row.srcKey!, stagingKeyOf(row.srcKey!)]) await learnStore().delete(k).catch(() => undefined);
    await runInTx(async (tx) => {
      await this.quota.release(tx, row.id);
      await tx.update(lrnMedia).set({ status: 'failed', failure, uploadId: null, uploadExpiresAt: null, updatedAt: sql`now()` as unknown as Date }).where(eq(lrnMedia.id, row.id));
    });
  }

  /** POST LEARNING_PATHS.uploadComplete(id) */
  async complete(id: number, b: UploadCompleteBody): Promise<LrnMediaDto> {
    const { s, row } = await this.uploading(id);
    const store = learnStore();
    const key = row.srcKey!;
    const declared = row.srcBytes ?? 0;
    if (row.uploadId) {
      const count = partCountOf(declared);
      const listed = await store.listParts(key, row.uploadId);
      if (!listed) throw learnError('learn_upload_incomplete', { missing: Array.from({ length: count }, (_, i) => i + 1), wrongSize: [] });
      const byN = new Map(listed.map((p) => [p.n, p]));
      const missing: number[] = [];
      const wrongSize: number[] = [];
      for (let n = 1; n <= count; n++) {
        const p = byN.get(n);
        if (!p) missing.push(n);
        else if (p.bytes !== partSizeOf(declared, n, count)) wrongSize.push(n);
      }
      for (const p of listed) if (p.n > count) wrongSize.push(p.n);
      // the browser's own list must agree with the plan too (it resumes from what it believes it sent)
      const told = new Map(b.parts.map((p) => [p.n, p.bytes]));
      for (let n = 1; n <= count; n++) if (byN.has(n) && told.has(n) && told.get(n) !== partSizeOf(declared, n, count) && !wrongSize.includes(n)) wrongSize.push(n);
      if (missing.length || wrongSize.length) throw learnError('learn_upload_incomplete', { missing, wrongSize: wrongSize.sort((x, y) => x - y) });
      try {
        await store.completeMultipart(key, row.uploadId, listed.filter((p) => p.n <= count));
      } catch (e) {
        this.log.warn(`learning upload not completed (media ${id}): ${e instanceof Error ? e.message : String(e)}`);
        throw learnError('learn_upload_incomplete', { missing: [], wrongSize: [] });
      }
      await tdb().update(lrnMedia).set({ uploadId: null }).where(eq(lrnMedia.id, id));
    } else {
      // O1: the browser's PUT went to the staging key; from here on every check reads the file's own key, which no URL
      // names (a complete called again finds nothing staged and checks what was promoted before)
      const staged = stagingKeyOf(key);
      let promoted: boolean;
      try {
        promoted = await store.promote(staged, key);
      } catch (e) {
        this.log.warn(`learning upload not promoted (media ${id}): ${e instanceof Error ? e.message : String(e)}`);
        throw storageUnavailable();
      }
      if (promoted) this.sweepStaged(store, staged, new Date(row.createdAt).getTime() + STAGED_SWEEP_AFTER_MS);
    }
    const head = await store.head(key);
    if (!head) throw learnError('learn_upload_incomplete', { missing: [1], wrongSize: [] });
    if (head.bytes > declared) {
      await this.fail(row, 'too_large');
      throw learnError('learn_upload_too_large', { limit: declared });
    }
    if (head.bytes < declared) throw learnError('learn_upload_incomplete', { missing: [], wrongSize: row.uploadId ? [] : [1] });
    const sniff = await store.getRange(key, 0, U.sniffBytes);
    const kind = row.kind as 'pdf' | 'video';
    if (!sniff || !sniffKind(kind, sniff)) {
      await this.fail(row, kind === 'pdf' ? 'unsupported' : 'not_video');
      throw learnError('learn_file_invalid');
    }
    await runInTx(async (tx) => {
      // Phase 10 (D14): a video's reservation (its renditions' bound) is KEPT until the transcode completes
      if (kind === 'video') await this.quota.settleKeep(tx, id, declared);
      else await this.quota.settle(tx, id, declared);
      await tx.update(lrnMedia).set({
        status: kind === 'pdf' ? 'ready' : 'uploaded', uploadId: null, uploadExpiresAt: null, failure: null,
        readyAt: kind === 'pdf' ? (sql`now()` as unknown as Date) : null, updatedAt: sql`now()` as unknown as Date, updatedBy: s.userId,
      }).where(eq(lrnMedia.id, id));
    });
    // Phase 9b (L-V1): a video source goes to the worker's queue (or waits `uploaded`: budget / queue cap; the sweep);
    // the day's uploaded bytes (the console's «استهلاك التعلّم»)
    if (kind === 'video') await enqueueVideo(tdb(), currentTenant(), id).catch((e: unknown) => this.log.warn(`video not queued (media ${id}): ${e instanceof Error ? e.message : String(e)}`));
    await addUsage(platformDb(), currentTenant().id, { uploadedBytes: declared }).catch(() => undefined);
    return this.get(id);
  }

  /** DELETE LEARNING_PATHS.upload(id): abort; the reservation goes with the row. */
  async abort(id: number): Promise<void> {
    const { row } = await this.uploading(id);
    await this.dropUpload(row);
  }

  private async dropUpload(row: MediaRow): Promise<void> {
    const store = learnStore();
    try {
      if (row.uploadId) await store.abortMultipart(row.srcKey!, row.uploadId);
      if (row.srcKey) await store.delete(row.srcKey);
      if (row.srcKey) await store.delete(stagingKeyOf(row.srcKey));
    } catch (e) {
      this.log.warn(`learning upload not aborted in the store (media ${row.id}): ${e instanceof Error ? e.message : String(e)}`);
    }
    await tdb().delete(lrnMedia).where(and(eq(lrnMedia.id, row.id), eq(lrnMedia.status, 'uploading')));
  }

  /* ---------------------------------------------------------------- images */

  /** POST LEARNING_PATHS.images (multipart: `meta` + `v640` [+ `v1280`]). */
  async uploadImage(parts: UploadedParts, metaRaw: unknown): Promise<LrnMediaDto> {
    const s = authorScope();
    const t = currentTenant();
    let metaJson: unknown;
    try {
      metaJson = typeof metaRaw === 'string' ? JSON.parse(metaRaw) : metaRaw;
    } catch {
      throw learnError('learn_file_invalid');
    }
    const meta = ImageMetaSchema.safeParse(metaJson);
    if (!meta.success) throw learnError('learn_file_invalid');
    const checked: { w: number; h: number; bytes: Buffer }[] = [];
    for (const field of LRN_IMAGE_FIELDS) {
      const list = parts[field];
      if (!list?.length) continue;
      if (list.length > 1) throw learnError('learn_file_invalid');
      const raw = list[0]!.buffer;
      if (raw.length > U.imageMaxBytes) throw learnError('learn_upload_too_large', { limit: U.imageMaxBytes });
      const v = checkMediaImage(raw);
      if (!v.ok || v.image.mime !== 'image/webp' || v.image.width > IMAGE_FIELDS[field]) throw learnError('learn_file_invalid');
      checked.push({ w: v.image.width, h: v.image.height, bytes: v.bytes });
    }
    const small = checked[0];
    if (!small || !parts.v640?.length) throw learnError('learn_file_invalid');
    const large = checked[1];
    if (large) {
      // a 1280 variant only for an image wider than 640, whose 640 variant is exactly 640 wide, same aspect
      if (small.w !== 640 || large.w <= 640 || Math.abs(small.h - Math.round((640 * large.h) / large.w)) > 2) throw learnError('learn_file_invalid');
    }
    const top = large ?? small;
    const sha = sha256(top.bytes);
    const rel = (w: number) => `t${t.id}/lrn/${sha.slice(0, 2)}/${sha}-${w}.webp`;
    const files = checked.map((c) => ({ rel: rel(c.w), bytes: c.bytes, w: c.w, h: c.h }));
    const variants: Variant[] = files.map((f) => ({ w: f.w, h: f.h, path: `/files/${f.rel}`, bytes: f.bytes.length, sha256: sha256(f.bytes) }));
    const total = files.reduce((n, f) => n + f.bytes.length, 0);

    const live = async (conn: TenantConn) => (await conn.select({ id: lrnMedia.id }).from(lrnMedia)
      .where(sql`${lrnMedia.kind} = 'image' and ${lrnMedia.sha256} = ${sha} and ${lrnMedia.deletedAt} is null`).limit(1))[0];
    // the same image already here (any teacher's: images are shared content, content-addressed) is that row — and when
    // another teacher held it, it becomes the center's so that both may use it (security review #10)
    const existing = await live(tdb());
    if (existing) {
      await shareContentWith(tdb(), existing.id, s);
      return this.dto(existing.id);
    }
    const { value: limit } = await this.quota.limit();
    const before = await storageUsed(tdb());
    if (before.used + before.reserved + total > limit) throw await learnQuotaExceeded(tdb(), { ...before, limit });
    for (const f of files) await putPublicMediaFile(f.rel, f.bytes);

    const save = () => runInTx(async (tx) => {
      await lockQuota(tx);
      const again = await live(tx);
      if (again) {
        await shareContentWith(tx, again.id, s);
        return again.id;
      }
      const q = await storageUsed(tx);
      if (q.used + q.reserved + total > limit) throw await learnQuotaExceeded(tx, { ...q, limit });
      const [row] = await tx.insert(lrnMedia).values({
        kind: 'image', status: 'ready', title: meta.data.name || sha.slice(0, 12), mime: 'image/webp', ownerTeacherId: s.limited && s.teacherId! > 0 ? s.teacherId : null,
        sha256: sha, variants, width: top.w, height: top.h, storedBytes: total, readyAt: sql`now()` as unknown as Date, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnMedia.id });
      return row!.id;
    });
    let id: number;
    try {
      try {
        id = await save();
      } catch (e) {
        if (pgError(e)?.code !== '23505') throw e;
        id = await save(); // the same image uploaded at the same moment: the other upload's row
      }
    } catch (e) {
      // the files were written for nothing: remove them unless a live row holds this content
      if (!(await live(tdb()))) await publicMedia().delete(files.map((f) => f.rel));
      throw e;
    }
    return this.dto(id);
  }

  /** A file's DTO without the record rule (the image just stored, or the same image someone else stored). */
  private async dto(id: number): Promise<LrnMediaDto> {
    const conn = tdb();
    const row = await loadRow(conn, id);
    if (!row) throw learnError('learn_item_not_found');
    return toLrnMediaDto(row, (await mediaUsage(conn, [id])).get(id) ?? 0, ownerOf(row));
  }

  /* ---------------------------------------------------------------- the list */

  /** GET LEARNING_PATHS.media ?kind&status&q&before (newest first, 60 a page). */
  async list(q: MediaListQuery): Promise<LrnMediaListResponse> {
    const s = authorScope();
    const conn = tdb();
    const like = q.q ? `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const list = await rows<ListedRow & Record<string, unknown>>(conn, sql`
      select m.*, t.name_ar as "ownerName" from lrn_media m left join teachers t on t.id = m.owner_teacher_id
      where m.deleted_at is null
        ${q.kind ? sql`and m.kind = ${q.kind}` : sql``}
        ${q.status ? sql`and m.status = ${q.status}` : sql``}
        ${like ? sql`and m.title ilike ${like}` : sql``}
        ${q.before ? sql`and m.id < ${q.before}` : sql``}
        ${s.limited ? sql`and m.owner_teacher_id = ${s.teacherId}` : sql``}
      order by m.id desc limit ${PAGE + 1}`);
    const page = list.slice(0, PAGE).map(camelRow);
    const usage = await mediaUsage(conn, page.map((r) => r.id));
    return {
      items: await withVideoQueue(page.map((r) => toLrnMediaDto(r, usage.get(r.id) ?? 0, ownerOf(r)))),
      next: list.length > PAGE ? page[page.length - 1]!.id : null,
    };
  }

  /** GET LEARNING_PATHS.mediaItem(id) */
  async get(id: number): Promise<LrnMediaDto> {
    const s = authorScope();
    const conn = tdb();
    const row = await loadRow(conn, id);
    assertOwnFile(s, row);
    const usage = await mediaUsage(conn, [id]);
    return (await withVideoQueue([toLrnMediaDto(row, usage.get(id) ?? 0, ownerOf(row))]))[0]!;
  }

  /** PATCH LEARNING_PATHS.mediaItem(id): the title. */
  async patch(id: number, b: MediaPatchBody): Promise<LrnMediaDto> {
    const s = authorScope();
    const row = await loadRow(tdb(), id);
    assertOwnFile(s, row);
    if (b.title !== undefined) await tdb().update(lrnMedia).set({ title: b.title, updatedAt: sql`now()` as unknown as Date, updatedBy: s.userId }).where(eq(lrnMedia.id, id));
    return this.get(id);
  }

  /** DELETE LEARNING_PATHS.mediaItem(id): never while used (409); an upload in progress is aborted. */
  async remove(id: number): Promise<void> {
    const s = authorScope();
    const row = await loadRow(tdb(), id);
    assertOwnFile(s, row);
    if (row.status === 'uploading') return this.dropUpload(row);
    await runInTx(async (tx) => {
      await tx.execute(sql`select id from lrn_media where id = ${id} for update`);
      const used = (await mediaUsage(tx, [id])).get(id) ?? 0;
      if (used > 0) throw learnError('learn_media_in_use', { lessons: used });
      await tx.update(lrnMedia).set({
        status: 'deleted', deletedAt: sql`now()` as unknown as Date, reservedBytes: 0, updatedAt: sql`now()` as unknown as Date, updatedBy: s.userId,
      }).where(eq(lrnMedia.id, id));
    });
    // Phase 9b (L-V1): a video's live job, keys and segments (R44's video step again daily)
    if (row.kind === 'video') await videoDeleted(tdb(), currentTenant(), id).catch(() => undefined);
  }

  /** GET LEARNING_PATHS.mediaFile(id): a PDF's short-lived link (inline). */
  async fileLink(id: number): Promise<LrnFileLink> {
    const s = authorScope();
    const row = await loadRow(tdb(), id);
    assertOwnFile(s, row);
    if (row.kind !== 'pdf' || row.status !== 'ready' || !row.srcKey) throw learnError('learn_item_not_found');
    return pdfLink(row.srcKey, row.title, 'inline');
  }
}

/**
 * A PDF's short-lived link (5 minutes): the staff's file link here, the learner's lesson link (L-A4's learnPdf, with the
 * lesson's disposition and the injected LEARNING_STORE — one builder since p9-int).
 */
export async function pdfLink(key: string, title: string, disposition: 'inline' | 'attachment', store: LearningStore = learnStore()): Promise<LrnFileLink> {
  const url = await store.presignGet(key, U.pdfUrlTtlSec, { disposition: contentDisposition(disposition, title), contentType: LRN_PDF_MIME });
  return { url, expiresAt: new Date(Date.now() + U.pdfUrlTtlSec * 1000).toISOString(), disposition };
}

/**
 * Phase 9b (L-V1): the videos' queue state on their DTOs — a queued / processing one's stage, progress, place and ETA
 * (the platform's learning_jobs); an `uploaded` one waiting for the month's processing budget or the queue cap says
 * so in `stage` (`budget` | `full` | `off`). Best effort: the platform unreachable leaves the DTOs as they are.
 */
async function withVideoQueue(items: LrnMediaDto[]): Promise<LrnMediaDto[]> {
  const live = items.filter((d) => d.kind === 'video' && (d.status === 'queued' || d.status === 'processing'));
  const waiting = items.filter((d) => d.kind === 'video' && d.status === 'uploaded');
  if (!live.length && !waiting.length) return items;
  try {
    const t = currentTenant();
    const info = await videoJobInfo(t.id, live.map((d) => d.id));
    for (const d of live) {
      const j = info.get(d.id);
      if (j) Object.assign(d, { stage: j.stage, progress: j.progress, queuePosition: j.queuePosition, etaSec: j.etaSec });
    }
    if (waiting.length) {
      const why = await videoWaitReason(t.id);
      for (const d of waiting) d.stage = why ?? 'queued';
    }
  } catch {
    // the queue's view is an extra: the files list answers without it
  }
  return items;
}

/** A raw `select m.*` row (snake_case) as the drizzle row shape. */
function camelRow(r: Record<string, unknown>): ListedRow {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) out[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = v;
  for (const k of ['srcBytes', 'reservedBytes', 'storedBytes']) if (out[k] !== null && out[k] !== undefined) out[k] = Number(out[k]);
  for (const k of ['createdAt', 'updatedAt', 'readyAt', 'deletedAt', 'uploadExpiresAt', 'srcDeleteAfter']) if (out[k] && !(out[k] instanceof Date)) out[k] = new Date(out[k] as string);
  return out as unknown as ListedRow;
}

export type { LrnMediaKind, LrnMediaStatus };
