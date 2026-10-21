/**
 * A center website's media library «مكتبة الوسائط» (tenant `site_media`; API.website.media*): the platform library's
 * pipeline (core/media: the browser prepares the variants, the server trusts none of it — every file is sniffed by its
 * bytes, sized, capped at 2 MB and stripped of its metadata; prepareUpload / checkMediaImage) stored under the center's
 * own directory (storage.ts: `/files/t<tenantId>/…`), content-addressed: the same picture uploaded twice is one item.
 *
 * Quota: the limits `siteMediaBytes` / `siteMediaCount` through the limits resolver (core/limits: the center's own
 * `tenants.limits` ?? its plan's `plans.limits` ?? LIMIT_DEFAULTS = CENTER_SITE_LIMITS.mediaQuotaBytes / mediaQuotaCount),
 * counted as SUM(total_bytes) / COUNT of the live items — every stored file of an item counts — under
 * an advisory lock, so two uploads at once cannot both pass; 409 site_media_quota past it.
 *
 * Deletion is refused while anything uses the item (page drafts and live versions, the SEO defaults, teacher photos,
 * course covers, Markdown `/files/t<id>/` images); a deleted item's files are removed after the commit. A change of an
 * item's alt text marks the published site for the data refresher (the snapshot's `media` carries the alt text).
 * YouTube posters: fetched ONCE (core/media/youtube.ts: i.ytimg.com only, no redirect, size cap) into this library,
 * source `youtube_poster`; a failed id is not retried for 10 minutes.
 */
import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type CenterMediaDto, type CenterMediaQuota, type CmsMediaUploadMeta, type CmsMediaVariant, type L } from '@ecms/shared';
import { resolveTenantLimit } from '../../core/limits/limits.js';
import { checkMediaImage } from '../../core/media/image.js';
import { mediaPatchSchema, parseUploadMeta, prepareUpload, toMediaDto, type UploadedParts } from '../../core/media/media.service.js';
import { relFromPublicPath } from '../../core/media/storage.js';
import { posterFetch, youtubePosterUrl } from '../../core/media/youtube.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { siteMedia } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { cmsError } from '../errors.js';
import { siteAudit, uid } from './common.js';
import { markSiteDirtyAfterCommit } from './dirty.js';
import { siteError } from './errors.js';
import { centerMediaPublicPath, centerRelFromPublicPath, removeCenterMediaFiles, writeCenterMediaFiles } from './storage.js';

type MediaRow = typeof siteMedia.$inferSelect;
type Prepared = ReturnType<typeof prepareUpload>;

const POSTER_RETRY_MS = 10 * 60_000;
const POSTER_CACHE_MAX = 500;
const sha256Of = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const emptyL = (): L => ({ ar: '', en: '' });

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > POSTER_CACHE_MAX) for (const k of [...map.keys()].slice(0, POSTER_CACHE_MAX / 2)) map.delete(k);
}

/**
 * The quota of a center (Phase 9 L-A1: through the limits resolver — the center's own limits, else its plan's, else the
 * defaults, which are CENTER_SITE_LIMITS'). The tenant part is the record in hand (the request's cached TenantRecord).
 */
export async function quotaLimits(t: Pick<TenantRecord, 'id' | 'limits'>): Promise<{ maxBytes: number; maxCount: number }> {
  const [bytes, count] = await Promise.all([resolveTenantLimit(t.id, 'siteMediaBytes', t), resolveTenantLimit(t.id, 'siteMediaCount', t)]);
  return { maxBytes: bytes.value, maxCount: count.value };
}

/** What the live items use now. */
export async function mediaQuota(conn: TenantConn, t: Pick<TenantRecord, 'id' | 'limits'>): Promise<CenterMediaQuota> {
  const r = await conn.execute(sql`select coalesce(sum(total_bytes), 0)::bigint as bytes, count(*)::int as n from site_media where deleted_at is null`);
  const row = r.rows[0] as { bytes: string | number; n: number };
  const { maxBytes, maxCount } = await quotaLimits(t);
  return { usedBytes: Number(row.bytes), maxBytes, usedCount: Number(row.n), maxCount };
}

/** The prepared upload laid out under the center's directory (`p/…` → `t<id>/…`). */
function forCenter(tenantId: number, p: Prepared): Prepared {
  const move = (rel: string) => rel.replace(/^p\//, `t${tenantId}/`);
  const variant = (v: CmsMediaVariant): CmsMediaVariant => ({ ...v, path: centerMediaPublicPath(move(relFromPublicPath(v.path) ?? '')) });
  return { ...p, files: p.files.map((f) => ({ rel: move(f.rel), bytes: f.bytes })), variants: p.variants.map(variant), og: p.og ? variant(p.og) : null };
}

/** The stored file paths of an item (below FILES_DIR). */
const relsOf = (tenantId: number, row: Pick<MediaRow, 'variants' | 'ogVariant'>): string[] =>
  [...row.variants, ...(row.ogVariant ? [row.ogVariant] : [])].map((v) => centerRelFromPublicPath(tenantId, v.path)).filter((r): r is string => !!r);

/**
 * How many uses each media item has: page drafts and live versions, the SEO defaults, teacher photos, course covers,
 * and `/files/t<id>/<aa>/<sha256>-…` paths in any page text (Markdown images).
 */
export async function centerMediaUsage(conn: TenantConn, ids?: readonly number[]): Promise<Map<number, number>> {
  const filter = ids ? sql`where u.id = any(${`{${ids.join(',')}}`}::int[])` : sql``;
  const r = await conn.execute(sql`
    with docs as (
      select p.draft as doc from site_pages p where p.status <> 'archived'
      union all select v.doc from site_pages p join site_page_versions v on v.id = p.published_version_id where p.status <> 'archived'
      union all select jsonb_build_object('seo', s.seo_defaults, 'header', s.header, 'footer', s.footer) from site_settings s
    ), refs as (
      select x #>> '{}' as mid from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.mediaId') x
      union all select x #>> '{}' from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.ogImageMediaId') x
      union all select photo_media_id::text from teacher_profiles where photo_media_id is not null
      union all select cover_media_id::text from group_public where cover_media_id is not null
      union all select m.id::text from docs d
        cross join lateral regexp_matches(d.doc::text, '/files/t[0-9]+/[0-9a-f]{2}/([0-9a-f]{64})-', 'g') as f(hit)
        join site_media m on m.sha256 = f.hit[1]
    ), used as (
      select mid::int as id, count(*)::int as n from refs where mid ~ '^[0-9]{1,9}$' group by 1
    )
    select u.id, u.n from used u ${filter}`);
  return new Map((r.rows as { id: number; n: number }[]).map((x) => [Number(x.id), Number(x.n)]));
}

const quotaError = (q: CenterMediaQuota) => siteError('site_media_quota', { ...q });

@Injectable()
export class CenterMediaService {
  private readonly log = new Logger('CenterMedia');
  /** `<tenantId>:<youtubeId>` → media id (captured once per process; the sha256 dedupes across restarts) */
  private readonly posters = new Map<string, number>();
  private readonly posterFailures = new Map<string, number>();

  /** GET API.website.media?q=&before= : newest first, 60 at a time, with usage counts. */
  async list(q?: string, before?: number): Promise<CenterMediaDto[]> {
    const conn = tdb();
    const term = q?.trim().slice(0, 80);
    const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await conn.select().from(siteMedia)
      .where(and(
        isNull(siteMedia.deletedAt),
        before ? lt(siteMedia.id, before) : undefined,
        like ? or(sql`${siteMedia.alt} ->> 'ar' ilike ${like}`, sql`${siteMedia.alt} ->> 'en' ilike ${like}`) : undefined,
      ))
      .orderBy(desc(siteMedia.id)).limit(60);
    const usage = rows.length ? await centerMediaUsage(conn, rows.map((r) => r.id)) : new Map<number, number>();
    return rows.map((r) => toMediaDto(r as never, usage.get(r.id) ?? 0));
  }

  /** The quota for GET API.website.status. */
  quota(conn: TenantConn = tdb()): Promise<CenterMediaQuota> {
    return mediaQuota(conn, currentTenant());
  }

  /** POST API.website.media (multipart CMS_MEDIA_UPLOAD_FIELDS). */
  async upload(parts: UploadedParts, metaRaw: unknown): Promise<CenterMediaDto> {
    const t = currentTenant();
    const prepared = forCenter(t.id, prepareUpload(parts));
    const meta = parseUploadMeta(metaRaw);
    return this.store(t, prepared, meta, 'upload');
  }

  /**
   * Write the files, then the row (a deleted item with the same content is revived). An item already in the library is
   * returned as it is and nothing is written (its files are named after its address: rewriting them would change what
   * a live page shows without a publish).
   */
  private async store(t: TenantRecord, p: Prepared, meta: CmsMediaUploadMeta, source: 'upload' | 'youtube_poster'): Promise<CenterMediaDto> {
    const conn = tdb();
    const [live] = await conn.select().from(siteMedia).where(and(eq(siteMedia.sha256, p.sha256), isNull(siteMedia.deletedAt)));
    if (live) return toMediaDto(live as never);
    const totalBytes = p.files.reduce((n, f) => n + f.bytes.length, 0);
    const { maxBytes, maxCount } = await quotaLimits(t);
    const fits = (q: CenterMediaQuota) => q.usedBytes + totalBytes <= maxBytes && q.usedCount + 1 <= maxCount;
    const before = await mediaQuota(conn, t);
    if (!fits(before)) throw quotaError(before);
    await writeCenterMediaFiles(t.id, p.files);

    const save = () => runInTx(async (tx) => {
      // one upload at a time per center: the quota check and the insert see the same library
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('site_media:quota'))`);
      const [existing] = await tx.select().from(siteMedia).where(eq(siteMedia.sha256, p.sha256)).for('update');
      if (existing && !existing.deletedAt) return { row: existing, created: false, revived: false };
      const q = await mediaQuota(tx, t);
      if (!fits(q)) throw quotaError(q);
      const values = {
        mime: p.image.mime, width: p.image.width, height: p.image.height, bytes: p.bytes, totalBytes, variants: p.variants, ogVariant: p.og,
        alt: meta.alt, focal: meta.focal ?? null, source, createdBy: uid(),
      };
      let row: MediaRow;
      if (existing) {
        [row] = (await tx.update(siteMedia).set({ ...values, deletedAt: null, createdAt: sql`now()` }).where(eq(siteMedia.id, existing.id)).returning()) as [MediaRow];
      } else {
        [row] = (await tx.insert(siteMedia).values({ sha256: p.sha256, ...values }).returning()) as [MediaRow];
      }
      await siteAudit(tx, 'site-media', row.id, 'create', { mime: [null, row.mime], source: [null, source], bytes: [null, totalBytes] });
      return { row, created: true, revived: !!existing };
    });
    let out: { row: MediaRow; created: boolean; revived: boolean };
    try {
      try {
        out = await save();
      } catch (e) {
        if (pgError(e)?.code !== '23505') throw e;
        out = await save(); // the same picture uploaded at the same moment: the other upload's row
      }
    } catch (e) {
      // the files were written for nothing: remove them unless a live item has this content (another upload won)
      const [still] = await tdb().select({ id: siteMedia.id }).from(siteMedia).where(and(eq(siteMedia.sha256, p.sha256), isNull(siteMedia.deletedAt)));
      if (!still) await removeCenterMediaFiles(t.id, p.files.map((f) => f.rel));
      throw e;
    }
    // a delete of this content that committed just before may have removed the files after we wrote them
    if (out.revived) await writeCenterMediaFiles(t.id, p.files);
    return toMediaDto(out.row as never, out.created ? 0 : undefined);
  }

  /** PATCH API.website.mediaItem: alt text / focal point (the live site shows them: the refresher picks it up). */
  async update(id: number, patch: z.infer<typeof mediaPatchSchema>): Promise<CenterMediaDto> {
    const t = currentTenant();
    return runInTx(async (tx) => {
      const [old] = await tx.select().from(siteMedia).where(and(eq(siteMedia.id, id), isNull(siteMedia.deletedAt))).for('update');
      if (!old) throw cmsError('cms_not_found');
      const [row] = await tx.update(siteMedia)
        .set({ ...(patch.alt ? { alt: patch.alt } : {}), ...(patch.focal !== undefined ? { focal: patch.focal } : {}) })
        .where(eq(siteMedia.id, id)).returning();
      const usage = (await centerMediaUsage(tx, [id])).get(id) ?? 0;
      await siteAudit(tx, 'site-media', id, 'update', {
        ...(patch.alt ? { alt: [old.alt, patch.alt] as [unknown, unknown] } : {}),
        ...(patch.focal !== undefined ? { focal: [old.focal, patch.focal] as [unknown, unknown] } : {}),
      });
      if (usage > 0) markSiteDirtyAfterCommit(t.id, 'media');
      return toMediaDto(row! as never, usage);
    });
  }

  /** DELETE API.website.mediaItem: only an unused item (409 cms_media_in_use); its files go after the commit. */
  async remove(id: number): Promise<void> {
    const t = currentTenant();
    const row = await runInTx(async (tx) => {
      const [r] = await tx.select().from(siteMedia).where(and(eq(siteMedia.id, id), isNull(siteMedia.deletedAt))).for('update');
      if (!r) throw cmsError('cms_not_found');
      const usage = (await centerMediaUsage(tx, [id])).get(id) ?? 0;
      if (usage > 0) throw cmsError('cms_media_in_use', { usage });
      await tx.update(siteMedia).set({ deletedAt: sql`now()` }).where(eq(siteMedia.id, id));
      await siteAudit(tx, 'site-media', id, 'delete', null);
      return r;
    });
    // the files go once the delete committed, under the row's lock (an upload reviving the item waits for it)
    await runInTx(async (tx) => {
      const [now] = await tx.select({ deletedAt: siteMedia.deletedAt }).from(siteMedia).where(eq(siteMedia.id, id)).for('update');
      if (now?.deletedAt) await removeCenterMediaFiles(t.id, relsOf(t.id, row));
    });
  }

  /**
   * POST API.website.youtubePoster (and a video section saved without a poster): the video's thumbnail, fetched once
   * into this library; 502 cms_poster_unavailable when YouTube has no JPEG thumbnail (not retried for 10 minutes).
   */
  async capturePoster(youtubeId: string): Promise<CenterMediaDto> {
    const t = currentTenant();
    const url = youtubePosterUrl(youtubeId);
    if (!url) throw cmsError('cms_media_invalid', { field: 'youtubeId', reason: 'invalid' });
    const key = `${t.id}:${youtubeId}`;
    const known = this.posters.get(key);
    if (known) {
      const [row] = await tdb().select().from(siteMedia).where(and(eq(siteMedia.id, known), isNull(siteMedia.deletedAt)));
      if (row) return toMediaDto(row as never);
      this.posters.delete(key);
    }
    if ((this.posterFailures.get(key) ?? 0) > Date.now()) throw cmsError('cms_poster_unavailable');
    const failed = (why: string) => {
      this.log.warn(`youtube poster not fetched (${youtubeId}): ${why}`);
      remember(this.posterFailures, key, Date.now() + POSTER_RETRY_MS);
      return cmsError('cms_poster_unavailable');
    };
    let bytes: Buffer;
    try {
      bytes = await posterFetch()(url);
    } catch (e) {
      throw failed(e instanceof Error ? e.message : String(e));
    }
    const v = checkMediaImage(bytes);
    if (!v.ok || v.image.mime !== 'image/jpeg' || v.image.width > 1280 || v.image.height > 720) throw failed('not a JPEG thumbnail');
    this.posterFailures.delete(key);
    const sha = sha256Of(v.bytes);
    const p = forCenter(t.id, {
      sha256: sha, image: v.image, bytes: v.bytes.length, og: null,
      variants: [{ w: v.image.width, h: v.image.height, sha256: sha, bytes: v.bytes.length, path: `/files/p/${sha.slice(0, 2)}/${sha}-${v.image.width}.jpg`, mime: 'image/jpeg' }],
      files: [{ rel: `p/${sha.slice(0, 2)}/${sha}-${v.image.width}.jpg`, bytes: v.bytes }],
    });
    const dto = await this.store(t, p, { alt: emptyL(), focal: null }, 'youtube_poster');
    remember(this.posters, key, dto.id);
    return dto;
  }

  /** capturePoster for a draft save: the media id, or null when it cannot be had (the save goes on without it). */
  async posterFor(youtubeId: string): Promise<number | null> {
    try {
      return (await this.capturePoster(youtubeId)).id;
    } catch {
      return null;
    }
  }
}
