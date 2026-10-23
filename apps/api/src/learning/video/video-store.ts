/**
 * The learning bucket's VIDEO side (L-V1; docs/PHASE9-LMS-PLAN.md §5.2, §11.5): what protected video needs from the
 * dedicated learning bucket beyond L-A3's upload path (core/storage/learn-store.ts):
 *   - the worker's presigned GET of a source `src/t<id>/<media>/<uuid>` (3 h, absolute: the worker fetches only URLs on
 *     LEARN_S3_ENDPOINT's host — §11.5's SSRF rule);
 *   - the worker's presigned PUTs under the attempt's prefix `lrn/v/<32 hex>/a<n>/…` — `x-amz-acl: public-read`,
 *     `Cache-Control: public, max-age=31536000, immutable` and the content type SIGNED (spaces-store `signAll`): the
 *     worker cannot upload private, mutable or mistyped objects, nor anything outside the paths the API signs;
 *   - HEAD (size + ETag = MD5 of a single PUT) of the segments the API spot-checks; the purge of a prefix (ListObjectsV2
 *     + DeleteObjects: an old attempt, a cancelled job, a deleted video);
 *   - the CDN base the playlists name segments with (LEARN_CDN_BASE): `<cdn>/lrn/v/<hex>/a<n>/<rendition>/<nnnnn>.m4s`.
 * Protected video needs the bucket AND its CDN: without LEARN_S3_* + LEARN_CDN_BASE `videoStore()` is null — a video
 * upload answers 409 learn_video_off (media.service.ts, V1's hunk) and no job is ever created. The disk store
 * (MEDIA_STORAGE=local) keeps serving PDFs only. Nothing here ever logs a URL (a presigned URL is a credential).
 */
import { env } from '../../config/env.js';
import { learnBucketConfig, SpacesLearnStore } from '../../core/storage/learn-store.js';
import { PUBLIC_CACHE_CONTROL } from '../../core/storage/object-store.js';
import { mapLimit, SpacesStore, type SpacesConfig } from '../../core/storage/spaces-store.js';

/** `lrn/v/<32 hex>/a<attempt>` — the CDN prefix of one transcoding attempt (lrn_media.cdn_prefix). */
export const VIDEO_PREFIX_RE = /^lrn\/v\/([0-9a-f]{32})\/a(\d{1,3})$/;

/** The content type a worker upload path is signed with. */
export const uploadContentType = (path: string): string => (path.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4');

export interface VideoStoreConfig {
  bucket: SpacesConfig;
  /** the learning CDN's origin (LEARN_CDN_BASE), no trailing slash */
  cdnBase: string;
}

export class VideoStore {
  /** presign / HEAD / delete of single keys (L-A3's bucket store: keys checked by assertLearnKey) */
  readonly learn: SpacesLearnStore;
  /** listing + batch deletes of a prefix */
  private readonly raw: SpacesStore;
  readonly cdnBase: string;

  constructor(cfg: VideoStoreConfig) {
    this.learn = new SpacesLearnStore(cfg.bucket);
    this.raw = new SpacesStore('private', { ...cfg.bucket, prefix: '', storePrefix: '' });
    this.cdnBase = cfg.cdnBase.replace(/\/+$/, '');
  }

  /** The public URL of an object of the bucket (through the learning CDN). */
  cdnUrl(key: string): string {
    return `${this.cdnBase}/${key}`;
  }

  /** The worker's download of a source (absolute, on LEARN_S3_ENDPOINT). */
  sourceUrl(srcKey: string, ttlSec: number): Promise<string> {
    return this.learn.presignGet(srcKey, ttlSec);
  }

  /** A worker upload of `<prefix>/<path>`: public-read, immutable, its content type signed. */
  uploadUrl(key: string, ttlSec: number): Promise<{ url: string; headers: Record<string, string> }> {
    return this.learn.presignPut(key, ttlSec, { contentType: uploadContentType(key), acl: 'public-read', cacheControl: PUBLIC_CACHE_CONTROL });
  }

  /** HEAD (never cached): size and ETag (hex MD5 for a single PUT). */
  head(key: string): Promise<{ bytes: number; etag: string | null } | null> {
    return this.learn.head(key);
  }

  delete(key: string): Promise<void> {
    return this.learn.delete(key);
  }

  /** The objects below a video prefix (ListObjectsV2, in key order). */
  list(prefix: string): AsyncGenerator<{ key: string; bytes: number }> {
    if (!/^lrn\/v\/[0-9a-f]{32}\/(?:a\d{1,3}\/)?$/.test(prefix)) throw new Error('video store: not a video prefix');
    return this.raw.list(prefix);
  }

  /** Every object below `prefix` (`lrn/v/<hex>/` or `lrn/v/<hex>/a<n>/`) deleted; how many there were. */
  async deletePrefix(prefix: string): Promise<number> {
    const keys: string[] = [];
    for await (const o of this.list(prefix)) keys.push(o.key);
    for (let i = 0; i < keys.length; i += 1000) await this.raw.delete(keys.slice(i, i + 1000));
    return keys.length;
  }

  /** HEAD several keys, 4 at a time. */
  heads(keys: readonly string[]): Promise<({ bytes: number; etag: string | null } | null)[]> {
    return mapLimit(keys, 4, (k) => this.head(k));
  }
}

let current: VideoStore | null | undefined;
let override: VideoStore | null | undefined;

/** The video store of this process — null when the learning bucket or its CDN is not configured (video is off). */
export function videoStore(): VideoStore | null {
  if (override !== undefined) return override;
  if (current === undefined) {
    const bucket = learnBucketConfig();
    const cdn = env().LEARN_CDN_BASE;
    current = bucket && cdn ? new VideoStore({ bucket, cdnBase: cdn }) : null;
  }
  return current;
}

/** Tests only: a store of their own (`null` = video off; `undefined` = the env's again). */
export function setVideoStoreForTests(cfg: VideoStoreConfig | null | undefined): void {
  override = cfg === undefined ? undefined : cfg === null ? null : new VideoStore(cfg);
  current = undefined;
}
