/**
 * STORAGE_QUOTA (L-A3 → L-V1; learning/contracts.ts StorageQuota; docs/PHASE9-LMS-PLAN.md D10, §11.4): a center's
 * «التعلّم» files count against `learningStorageBytes` (LIMITS_RESOLVER, L-A1: the center's override, else its plan's,
 * else LIMIT_DEFAULTS — 5 GiB; Phase 10: + 5 GiB per storage pack in force). Usage over the live rows
 * (`deleted_at is null`):
 *   reserve   at an upload's START, before any URL is issued: under the center's advisory lock
 *             (`lrn_media:quota`, transaction-scoped), `used + reserved + bytes ≤ limit` or nothing is reserved — two
 *             uploads racing for one slot: exactly one wins (the spec «reservation race»);
 *   settle    at completion: the reservation becomes stored bytes (what the bucket holds);
 *   release   an abandoned / aborted / failed upload gives its reservation back.
 * Images are stored at once (reserve + settle in one transaction). `reserve` MUST run inside the caller's transaction
 * (runInTx): the lock lives until its commit, so the row it reserves on and the check commit together.
 * LIMITS_RESOLVER is L-A1's LimitsModule's (LearningAuthoringModule imports it): since the integration it is always
 * injected in the app (test/learning/integration-seams.int.spec.ts: a plan's value decides). The @Optional fallback — the
 * center's own `tenants.limits` value, else the default, without the plan's — is kept for a module graph without
 * LimitsModule (none in AppModule; the plan does not remove it).
 *
 * Phase 10 (B2; docs/PHASE10-PLANS-PLAN.md §3.4, D14; CONTRACTS «Phase 10 — step 0» Rules 6) — THE accounting rule
 * (@ecms/shared lrnCountedBytes), in SQL here and used by every figure (the upload checks, «ملفات التعلّم»'s quotaBytes,
 * the staff overview, the daily snapshot → the console's «استهلاك التعلّم», the diagram SVGs' check, the owner's
 * planState):
 *   used      Σ max(0, stored − (a video whose original is still kept and free ? src_bytes : 0)) — `stored_bytes` keeps
 *             its Phase 9 meaning (what the bucket holds), so rows of every release count right and no tenant migration
 *             is needed: a video's ORIGINAL upload is free while `processing`, while `uploaded` / `queued` up to 7 days
 *             after its upload (the second review, F2 L1: never probed then, it counts in full), and for 30 days after it
 *             is `ready` — or while its deletion is scheduled inside that window and not 2 days overdue (F2 item 3: the
 *             daily pass deletes it after Cairo midnight); kept longer (keep_source_days > 30), it counts from the 31st
 *             day (review #3); a `failed` video's original counts while it is stored (review #2: the sweep deletes it
 *             7 days later — the row stays `failed`; a quota failure at the probe too since F2, so a retry works);
 *   reserved  Σ reserved_bytes of the LIVE reservations: an upload still `uploading` past its expiry (24 h) and a `failed`
 *             file hold none (every path to `failed` also sets it to 0: F2 item 4).
 * A video holds a reservation for its renditions from the upload's start until the transcode completes — F2 item 5:
 * min(the renditions' upper bound lrnVideoReserveBytes, the room left), refused only when the room is below the
 * calibrated estimate lrnVideoEstimateBytes (fitVideoReservation; the start, a retry — retryVideoReservation — and the
 * probe with ffprobe's duration, a video that no longer fits failing there `storage_full`); its settle KEEPS the
 * reservation (`settleKeep`: the stored bytes are the source, not counted); the completion stores source + renditions
 * and drops the reservation — the real size counts: an overshoot completes, nothing is deleted, the ops alert
 * `learning_storage_overshoot` is raised and uploads are refused until space frees. Over the limit nothing is deleted:
 * playback goes on, new files are refused (409 learn_quota_exceeded {used, reserved, limit, upsell, owner, videoReserved}).
 * Q1 (the second review's LOWs): a retry fits as the upload does — its original counted as it will be once the worker
 * takes it (free: `processing`), however old the upload, and its estimate for the ladder its probe found (no 1080p
 * rendition below a 1080p source); a refusal says how much of the reservations videos being uploaded or processed hold
 * (`videoReserved`: one admitted video may hold all the room left until its conversion completes — the page explains it).
 */
import { Inject, Injectable, Optional, type HttpException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  LRN_FAILED_SOURCE_KEEP_DAYS, LRN_SOURCE_DELETE_OVERDUE_DAYS, LRN_SOURCE_SCHEDULED_WINDOW_DAYS, LRN_SOURCE_UNCOUNTED_DAYS, LRN_SOURCE_WAIT_FREE_DAYS,
  LRN_LADDER, cairoToday, lrnVideoDurationFloorSec, lrnVideoEstimateBytes, lrnVideoFit, lrnVideoReserveBytes, resolveLimitValue,
  type LearnQuotaExceededDetails, type LearnQuotaUpsell, type ResolvedLimit,
} from '@ecms/shared';
import { learnQuotaUpsell, resolveStoredLimit, storedLimits } from '../../core/limits/limits.js';
import { currentTenant, maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { LIMITS_RESOLVER, type LimitsResolver, type StorageQuota } from '../contracts.js';
import { learnError } from '../learning-http.js';

export interface StorageUsage {
  used: number;
  reserved: number;
  limit: number;
  source: ResolvedLimit['source'];
  /** Phase 10: present when storage packs add to the base (source `addon`) */
  base?: ResolvedLimit['base'];
  addon?: number;
}

/**
 * SQL: the bytes a live row counts besides its reservation (@ecms/shared lrnCountedBytes, row for row): a video's original
 * excluded while `processing`, while `uploaded` / `queued` up to LRN_SOURCE_WAIT_FREE_DAYS after its upload (F2 L1), and
 * while `ready` for LRN_SOURCE_UNCOUNTED_DAYS after ready_at (a row without it: its creation) or while its deletion is
 * scheduled inside the free window and not overdue (F2 item 3); a failed video's original counts. Days are written as
 * hours (24-hour days, as the TypeScript rule: the same answer in any session time zone — L7).
 */
const H = (days: number) => `interval '${days * 24} hours'`;
export const COUNTED_STORED_SQL = sql.raw(
  `greatest(0, stored_bytes - case when kind = 'video' and src_key is not null and (status = 'processing'
    or (status in ('uploaded', 'queued') and created_at > now() - ${H(LRN_SOURCE_WAIT_FREE_DAYS)})
    or (status = 'ready' and (coalesce(ready_at, created_at) > now() - ${H(LRN_SOURCE_UNCOUNTED_DAYS)}
      or (src_delete_after <= coalesce(ready_at, created_at) + ${H(LRN_SOURCE_SCHEDULED_WINDOW_DAYS)} and src_delete_after > now() - ${H(LRN_SOURCE_DELETE_OVERDUE_DAYS)}))))
    then coalesce(src_bytes, 0) else 0 end)`,
);
/**
 * SQL (Q1): the bytes a row will count once a worker takes it (`processing`: a video's kept original free) — a retry's
 * fit counts its own row so, whatever the age of the upload (COUNTED_STORED_SQL counts an original still waiting 7 days
 * after its upload, though it is free again as soon as the worker starts).
 */
const PROCESSING_COUNTED_SQL = sql.raw(`greatest(0, stored_bytes - case when kind = 'video' and src_key is not null then coalesce(src_bytes, 0) else 0 end)`);
/** SQL (Q1): a live reservation of a video being uploaded or processed (`videoReserved` of a refusal). */
const VIDEO_IN_PROGRESS_SQL = sql.raw(`kind = 'video' and status in ('uploading', 'uploaded', 'queued', 'processing')`);
/** SQL: when a video that just FAILED loses its kept original (the retention sweep; null without one). */
export const FAILED_SRC_DELETE_AFTER_SQL = sql.raw(`case when src_key is not null then now() + interval '${LRN_FAILED_SOURCE_KEEP_DAYS} days' else null end`);
/** SQL: does a row's reservation still hold (not an expired upload, not a failed file)? */
export const LIVE_RESERVATION_SQL = sql.raw(`status <> 'failed' and (status <> 'uploading' or upload_expires_at is null or upload_expires_at > now())`);

/**
 * Σ counted stored bytes / Σ live reservations of the center's live files (THE accounting rule, see the module comment).
 * `exceptId`: leave that row out (the probe's re-check of its own reservation).
 */
export async function storageUsed(conn: TenantConn, exceptId?: number): Promise<{ used: number; reserved: number }> {
  const r = await conn.execute(sql`
    select coalesce(sum(${COUNTED_STORED_SQL}), 0)::bigint as used,
      coalesce(sum(reserved_bytes) filter (where ${LIVE_RESERVATION_SQL}), 0)::bigint as reserved
    from lrn_media where deleted_at is null ${exceptId !== undefined ? sql`and id <> ${exceptId}` : sql``}`);
  const row = r.rows[0] as { used: string | number; reserved: string | number };
  return { used: Number(row.used), reserved: Number(row.reserved) };
}

/** The center's quota lock (held until the transaction ends). */
export async function lockQuota(tx: TenantConn): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('lrn_media:quota'))`);
}

/** Q1: Σ the live reservations of the center's videos being uploaded or processed (the `reserved` part they hold). */
export async function videoReservedBytes(conn: TenantConn): Promise<number> {
  const r = await conn.execute(sql`select coalesce(sum(reserved_bytes), 0)::bigint as v from lrn_media
    where deleted_at is null and ${VIDEO_IN_PROGRESS_SQL} and ${LIVE_RESERVATION_SQL}`);
  return Number((r.rows[0] as { v: string | number }).v);
}

/**
 * The 409 learn_quota_exceeded of a center (Phase 10: + `upsell` and `owner`, LearnQuotaExceededDetails): what the page
 * offers — a pack (the Learning plan), the upgrade (a trial, a plan without «التعلّم», a center out of standing), or
 * «تواصل معنا» (founding, the packs at their maximum) — and whether the requester is the owner (who alone can buy);
 * Q1: `videoReserved`, what videos being uploaded or processed hold of `reserved` (read on `conn`, the center's — the
 * caller's transaction, before it rolls back). The current request's center, or `o.tenantId` (the console's retry: a
 * platform request, never the owner). Never throws itself: a failed read offers `contact` (and videoReserved 0).
 */
export async function learnQuotaExceeded(conn: TenantConn, d: { used: number; reserved: number; limit: number }, o: { tenantId?: number } = {}): Promise<HttpException> {
  let upsell: LearnQuotaUpsell = 'contact';
  const tenantId = o.tenantId ?? maybeCtx()?.tenant?.id;
  if (tenantId) {
    try {
      upsell = learnQuotaUpsell(await storedLimits(tenantId), cairoToday());
    } catch {
      upsell = 'contact';
    }
  }
  const owner = o.tenantId === undefined && maybeCtx()?.user?.isOwner === true;
  let videoReserved = 0;
  try {
    videoReserved = Math.min(Math.max(0, d.reserved), await videoReservedBytes(conn));
  } catch {
    videoReserved = 0;
  }
  const details: LearnQuotaExceededDetails = { used: d.used, reserved: d.reserved, limit: d.limit, upsell, owner, videoReserved };
  return learnError('learn_quota_exceeded', details as unknown as Record<string, unknown>);
}

/** A video's renditions' upper bound (the source's size without a duration). */
export function videoReservation(srcBytes: number, durationSec: number | null | undefined, hd1080: boolean): number {
  return lrnVideoReserveBytes({ srcBytes, durationSec: durationSec ?? null, hd1080 });
}

/** The duration a video's reservation assumes before its probe (review #2): the browser's, never below the file's floor. */
const startDuration = (srcBytes: number, durationSec: number | null | undefined): number | null =>
  (durationSec ? Math.max(durationSec, lrnVideoDurationFloorSec(srcBytes)) : null);

/**
 * The bound a video upload STARTS with (review #2): the duration the browser read, never below the file's size read at a
 * high source bitrate (lrnVideoDurationFloorSec) — the probe's duration replaces it.
 */
export function videoStartReservation(srcBytes: number, durationSec: number | null | undefined, hd1080: boolean): number {
  return videoReservation(srcBytes, startDuration(srcBytes, durationSec), hd1080);
}

/** The calibrated size a video upload starts with (F2 item 5: lrnVideoEstimateBytes; without a duration, the file's floor). */
export function videoStartEstimate(srcBytes: number, durationSec: number | null | undefined, hd1080: boolean): number {
  return lrnVideoEstimateBytes({ durationSec: startDuration(srcBytes, durationSec) ?? lrnVideoDurationFloorSec(srcBytes), hd1080 });
}

export interface VideoFit {
  ok: boolean;
  /** the center's counted bytes and live reservations (the row's reservation excluded) — the 409's details */
  used: number;
  reserved: number;
  limit: number;
  /** what the row now holds (unchanged when refused) */
  bytes: number;
}

/**
 * F2 item 5 — THE reservation of a video (the upload's start, a retry, the worker's probe), under the quota lock, in the
 * caller's transaction of the center: a bound no larger than what it holds is simply set (it shrinks); else the row
 * holds lrnVideoFit({bound, estimate, room}) — min(bound, room) when the room holds the calibrated estimate — where the
 * room is the limit less everything else counted and reserved and the row's own counted bytes, never below what the row
 * already holds. Refused (ok false): nothing changes. `asProcessing` (Q1, a retry): the row's own bytes counted as once a
 * worker takes it (its original free).
 */
export async function fitVideoReservation(
  conn: TenantConn, mediaId: number, o: { bound: number; estimate: number; limit: number; asProcessing?: boolean },
): Promise<VideoFit> {
  await lockQuota(conn);
  const own = o.asProcessing ? PROCESSING_COUNTED_SQL : COUNTED_STORED_SQL;
  const cur = await conn.execute(sql`select reserved_bytes::float8 as r, ${own}::float8 as c from lrn_media where id = ${mediaId}`);
  const row = cur.rows[0] as { r: number; c: number } | undefined;
  const held = Number(row?.r ?? 0);
  const others = await storageUsed(conn, mediaId);
  const used = others.used + Number(row?.c ?? 0);
  const bound = Math.max(0, Math.ceil(o.bound));
  const bytes = bound <= held ? bound : lrnVideoFit({ bound, estimate: o.estimate, room: Math.max(held, o.limit - used - others.reserved) });
  if (bytes === null) return { ok: false, used, reserved: others.reserved, limit: o.limit, bytes: held };
  if (bytes !== held) await conn.execute(sql`update lrn_media set reserved_bytes = ${bytes}, updated_at = now() where id = ${mediaId}`);
  return { ok: true, used, reserved: others.reserved + bytes, limit: o.limit, bytes };
}

/**
 * F2 item 4 — a FAILED video sent back to the queue (the staff's «إعادة المحاولة», the console's retry), in the caller's
 * transaction of the center, after the caller set its new status: the reservation re-made from nothing — the start's
 * bound and estimate of its source and the duration a probe measured, if any — by fitVideoReservation. Q1: as strict as
 * the upload, no more — its original counted as once the worker takes it (free, `asProcessing`: an upload older than
 * LRN_SOURCE_WAIT_FREE_DAYS no longer needs room for its original AND its renditions), and «جودة 1080p» (`hd1080`)
 * adds 1080p only when the probed displayed height reaches it (retryHd1080; no height measured yet: the setting).
 * Refused (ok false): the caller rolls back and answers 409 learn_quota_exceeded.
 */
export async function retryVideoReservation(tx: TenantConn, mediaId: number, o: { limit: number; hd1080: boolean }): Promise<VideoFit> {
  await lockQuota(tx);
  const r = await tx.execute(sql`select src_bytes::float8 as s, duration_ms as d, height as h from lrn_media where id = ${mediaId}`);
  const m = r.rows[0] as { s: number | null; d: number | null; h: number | null } | undefined;
  const src = Number(m?.s ?? 0);
  const dur = m?.d ? Number(m.d) / 1000 : null;
  const hd = retryHd1080(o.hd1080, m?.h ?? null);
  await tx.execute(sql`update lrn_media set reserved_bytes = 0 where id = ${mediaId}`);
  return fitVideoReservation(tx, mediaId, {
    bound: videoStartReservation(src, dur, hd), estimate: videoStartEstimate(src, dur, hd), limit: o.limit, asProcessing: true,
  });
}

/**
 * Q1: whether a retried video's ladder holds 1080p — «جودة 1080p» on AND its probed displayed height reaching 1080p's
 * (the worker's ladderFor: no upscaling); before any probe (`height` null) the setting alone, as at the upload.
 */
export const retryHd1080 = (setting: boolean, height: number | null): boolean =>
  setting && (height === null || height >= LRN_LADDER['1080p'].minSourceHeight);

@Injectable()
export class LearningStorageQuota implements StorageQuota {
  constructor(@Optional() @Inject(LIMITS_RESOLVER) private readonly limits?: LimitsResolver) {}

  /** learningStorageBytes of the current center (and where it comes from; with packs, the base and their part). */
  async limit(): Promise<ResolvedLimit> {
    const t = currentTenant();
    if (this.limits) return this.limits.resolve(t.id, 'learningStorageBytes') as Promise<ResolvedLimit>;
    return resolveLimitValue('learningStorageBytes', t.limits, null);
  }

  /** What the center uses now against its limit (the uploads' 409 details, «ملفات التعلّم»). */
  async usage(conn: TenantConn): Promise<StorageUsage> {
    const [lim, u] = await Promise.all([this.limit(), storageUsed(conn)]);
    return { ...u, limit: lim.value, source: lim.source, ...(lim.base ? { base: lim.base, addon: lim.addon ?? 0 } : {}) };
  }

  async reserve(conn: TenantConn, mediaId: number, bytes: number): Promise<{ ok: boolean; used: number; reserved: number; limit: number }> {
    const { value: limit } = await this.limit();
    await lockQuota(conn);
    const { used, reserved } = await storageUsed(conn);
    if (used + reserved + bytes > limit) return { ok: false, used, reserved, limit };
    await conn.execute(sql`update lrn_media set reserved_bytes = reserved_bytes + ${bytes}, updated_at = now() where id = ${mediaId}`);
    return { ok: true, used, reserved: reserved + bytes, limit };
  }

  /** F2 item 5: a video upload's start — its reservation by THE rule (fitVideoReservation). */
  async reserveVideo(conn: TenantConn, mediaId: number, bound: number, estimate: number): Promise<VideoFit> {
    const { value: limit } = await this.limit();
    return fitVideoReservation(conn, mediaId, { bound, estimate, limit });
  }

  async settle(conn: TenantConn, mediaId: number, storedBytes: number): Promise<void> {
    await conn.execute(sql`update lrn_media set stored_bytes = ${Math.max(0, Math.floor(storedBytes))}, reserved_bytes = 0, updated_at = now() where id = ${mediaId}`);
  }

  /** Phase 10: a video upload's completion — the stored bytes are the source (never counted), the reservation KEPT. */
  async settleKeep(conn: TenantConn, mediaId: number, storedBytes: number): Promise<void> {
    await conn.execute(sql`update lrn_media set stored_bytes = ${Math.max(0, Math.floor(storedBytes))}, updated_at = now() where id = ${mediaId}`);
  }

  async release(conn: TenantConn, mediaId: number): Promise<void> {
    await conn.execute(sql`update lrn_media set reserved_bytes = 0, updated_at = now() where id = ${mediaId}`);
  }
}

/**
 * The learning storage of a center as the owner's subscription page shows it (SaasCenterPlanState.learningStorage, B1's
 * centerView): counted bytes incl. live reservations against the effective limit, the base and the packs' part. `conn`
 * is the center's connection (the request's), `tenantId` its id.
 */
export async function learningStorageFigures(conn: TenantConn, tenantId: number): Promise<{ usedBytes: number; limitBytes: number; baseBytes: number; addonBytes: number }> {
  const [u, stored] = await Promise.all([storageUsed(conn), storedLimits(tenantId)]);
  const lim = resolveStoredLimit(stored, 'learningStorageBytes', maybeCtx()?.tenant?.id === tenantId ? maybeCtx()!.tenant!.limits : stored.tenant);
  return { usedBytes: u.used + u.reserved, limitBytes: lim.value, baseBytes: lim.base?.value ?? lim.value, addonBytes: lim.addon ?? 0 };
}
