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
 *             is needed: a video's ORIGINAL upload is free while `uploaded` / `queued` / `processing` and for 30 days
 *             after it is `ready` (review #3: kept longer, it counts); a `failed` video's original counts while it is
 *             stored (review #2: the sweep deletes it 7 days later — the row stays `failed` —, a quota failure at once);
 *   reserved  Σ reserved_bytes of the LIVE reservations: an upload still `uploading` past its expiry (24 h) and a `failed`
 *             file hold none.
 * A video reserves its renditions' UPPER BOUND (lrnVideoReserveBytes: the ladder's maxrate + audio × the duration the
 * browser read, else the source's size) at the start; its settle KEEPS the reservation (`settleKeep`: the stored bytes
 * are the source, not counted); the worker's probe re-reserves with ffprobe's duration (`rereserve`, a re-check — a video
 * that no longer fits fails there); the completion stores source + renditions and drops the reservation — so a
 * completed transcode never passes the limit (the Phase 9b overshoot). Over the limit nothing is deleted: playback goes
 * on, new files are refused (409 learn_quota_exceeded {used, reserved, limit, upsell, owner} — learnQuotaExceeded).
 */
import { Inject, Injectable, Optional, type HttpException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  LRN_FAILED_SOURCE_KEEP_DAYS, LRN_SOURCE_UNCOUNTED_DAYS, cairoToday, lrnVideoDurationFloorSec, lrnVideoReserveBytes, resolveLimitValue,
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
 * SQL: the bytes a live row counts besides its reservation (@ecms/shared lrnCountedBytes): a video's original excluded
 * while it waits for / is in its transcode, and for LRN_SOURCE_UNCOUNTED_DAYS after it is ready (ready_at; a row
 * without it: its creation); a failed video's original counts.
 */
export const COUNTED_STORED_SQL = sql.raw(
  `greatest(0, stored_bytes - case when kind = 'video' and src_key is not null and (status in ('uploaded', 'queued', 'processing')
    or (status = 'ready' and coalesce(ready_at, created_at) > now() - interval '${LRN_SOURCE_UNCOUNTED_DAYS} days')) then coalesce(src_bytes, 0) else 0 end)`,
);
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

/**
 * The 409 learn_quota_exceeded of the current center (Phase 10: + `upsell` and `owner`, LearnQuotaExceededDetails): what
 * the page offers — a pack (the Learning plan), the upgrade (a trial, a plan without «التعلّم»), or «تواصل معنا» (founding,
 * the packs at their maximum) — and whether the requester is the owner (who alone can buy). Never throws itself: a
 * failed read offers `contact`.
 */
export async function learnQuotaExceeded(d: { used: number; reserved: number; limit: number }): Promise<HttpException> {
  let upsell: LearnQuotaUpsell = 'contact';
  const tenant = maybeCtx()?.tenant;
  if (tenant) {
    try {
      upsell = learnQuotaUpsell(await storedLimits(tenant.id), cairoToday());
    } catch {
      upsell = 'contact';
    }
  }
  const details: LearnQuotaExceededDetails = { used: d.used, reserved: d.reserved, limit: d.limit, upsell, owner: maybeCtx()?.user?.isOwner === true };
  return learnError('learn_quota_exceeded', details as unknown as Record<string, unknown>);
}

/** A video's reservation (its renditions' upper bound; the source's size without a duration). */
export function videoReservation(srcBytes: number, durationSec: number | null | undefined, hd1080: boolean): number {
  return lrnVideoReserveBytes({ srcBytes, durationSec: durationSec ?? null, hd1080 });
}

/**
 * The reservation a video upload STARTS with (review #2): the duration the browser read, never below the file's size
 * read at a high source bitrate (lrnVideoDurationFloorSec) — the probe's duration replaces it (`rereserveVideo`).
 */
export function videoStartReservation(srcBytes: number, durationSec: number | null | undefined, hd1080: boolean): number {
  return videoReservation(srcBytes, durationSec ? Math.max(durationSec, lrnVideoDurationFloorSec(srcBytes)) : null, hd1080);
}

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

  /** Phase 10: a video's reservation re-made with a better bound (rereserveVideo). */
  rereserve(conn: TenantConn, mediaId: number, bytes: number, limit: number): Promise<{ ok: boolean; used: number; reserved: number; limit: number }> {
    return rereserveVideo(conn, mediaId, bytes, limit);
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
 * Phase 10: a video's reservation set to `bytes` (the worker's probe: the bound with ffprobe's duration) — always when it
 * does not grow, else only while everything else + the row's counted bytes + `bytes` fits `limit` (the center's
 * learningStorageBytes, resolved by the caller: the worker runs outside a request). Under the quota lock: `conn` must be
 * a transaction of the center.
 */
export async function rereserveVideo(conn: TenantConn, mediaId: number, bytes: number, limit: number): Promise<{ ok: boolean; used: number; reserved: number; limit: number }> {
  await lockQuota(conn);
  const cur = await conn.execute(sql`select reserved_bytes::float8 as r, ${COUNTED_STORED_SQL}::float8 as c from lrn_media where id = ${mediaId}`);
  const row = cur.rows[0] as { r: number; c: number } | undefined;
  const others = await storageUsed(conn, mediaId);
  const want = Math.max(0, Math.ceil(bytes));
  const counted = Number(row?.c ?? 0);
  if (want > Number(row?.r ?? 0) && others.used + others.reserved + counted + want > limit) return { ok: false, used: others.used + counted, reserved: others.reserved, limit };
  await conn.execute(sql`update lrn_media set reserved_bytes = ${want}, updated_at = now() where id = ${mediaId}`);
  return { ok: true, used: others.used + counted, reserved: others.reserved + want, limit };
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
