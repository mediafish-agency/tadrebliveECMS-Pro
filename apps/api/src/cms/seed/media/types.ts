/**
 * The seed's media (docs/PHASE7-PLAN.md §C.5): real screenshots and short product clips that ship with the CMS seed.
 * Binaries stay OUT of git (each generation is 150–250 MB); the committed, reviewable artifact is the MANIFEST
 * (`manifest.ts`, written by the showcase pipeline scripts/showcase/prepare.ts, P7-D), which lists every item with the
 * sha256 of each of its files. The files themselves live in a media directory (`--media-dir` / CMS_SEED_MEDIA_DIR; on
 * production /var/lib/ecms/seed-media, filled by scripts/media-ship.sh) named `<fileSha>.<ext>`, and cli/cms-sync's
 * media step imports them into the media library (`cms_media`, source `cms_sync`) through the same server checks as a
 * console upload (core/media/image.ts checkMediaImage, video.ts checkMediaVideo).
 *
 * An item's ADDRESS (`sha256`) is the sha256 of its stripped original (an image's original after checkMediaImage, a
 * video after checkMediaVideo) — the library's own key, so the public paths of its files are known without a database:
 * `/files/p/<aa>/<sha256>-<w>.<ext>` (core/media/storage.ts). Seed pages reference items by KEY (`m.ref(key)`, a
 * Markdown `![alt](media:<key> "caption")`); the sync resolves the keys (cms/seed/media/resolve.ts).
 *
 * Videos are of two kinds: the product CLIPS (`clip.<name>.<device>.<lang>`, silent loops ≤
 * MEDIA_LIMITS.video.loopMaxDurationMs) and, since Phase 11, the product TOUR (`tour.ar` / `tour.en`, `playback:
 * 'click'`: up to MEDIA_LIMITS.video.maxDurationMs with its one AAC music track; posters `tour.<lang>.poster`).
 */
import { MEDIA_LIMITS, type L, type SiteMediaRef, type SitePageDoc } from '@ecms/shared';

/** An item's key: lowercase words joined by dots / dashes, e.g. `feat.attendance.sheet.desk.ar`. */
export const SEED_MEDIA_KEY_RE = /^[a-z0-9][a-z0-9.-]{2,80}$/;
/** A file of the media directory: the sha256 of its own bytes and its type's extension. */
export const SEED_MEDIA_FILE_RE = /^[0-9a-f]{64}\.(?:png|jpg|webp|mp4)$/;
const SHA_RE = /^[0-9a-f]{64}$/;

/**
 * The files of an item, as the console's upload sends them (CMS_MEDIA_UPLOAD_FIELDS): an image's `original`, its WebP
 * variants `w640` / `w1280` / `w1920` (each only when narrower than the original) and the 1200×630 JPEG `og` crop; a
 * video's one `video` file (its poster is another item, `posterKey`).
 */
export const SEED_MEDIA_FILE_FIELDS = ['original', 'w640', 'w1280', 'w1920', 'og', 'video'] as const;
export type SeedMediaFileField = (typeof SEED_MEDIA_FILE_FIELDS)[number];

/** Where a shot was taken: the language and the device of the showcase project (e2e/showcase/showcase.config.ts). */
export const SEED_MEDIA_VIEWS = ['ar-desk', 'en-desk', 'ar-phone', 'en-phone'] as const;
export type SeedMediaView = (typeof SEED_MEDIA_VIEWS)[number];

export interface SeedMediaFile {
  field: SeedMediaFileField;
  /** `<fileSha>.<ext>` in the media directory (SEED_MEDIA_FILE_RE) */
  file: string;
  /** sha256 of the file's bytes as shipped (= `<fileSha>`): checked before anything is imported */
  sha256: string;
  bytes: number;
}

export interface SeedMediaItem {
  /** SEED_MEDIA_KEY_RE, unique in the manifest, e.g. 'feat.attendance.sheet.desk.ar' */
  key: string;
  kind: 'image' | 'video';
  /** item address = sha256 of the STRIPPED original (checkMediaImage / checkMediaVideo) */
  sha256: string;
  /** the original's pixel size (a video: its coded size) */
  width: number;
  height: number;
  /** a video's duration (checkMediaVideo's, rounded to the millisecond) */
  durationMs?: number;
  /** a video's poster: the key of an IMAGE item of the same manifest */
  posterKey?: string;
  /**
   * Phase 11: how a video is meant to play — absent: a loop (a clip: ≤ MEDIA_LIMITS.video.loopMaxDurationMs, no audio
   * track); `click`: click-to-play (the tour: ≤ MEDIA_LIMITS.video.maxDurationMs, its sound plays once pressed)
   */
  playback?: 'click';
  /** Phase 11: the video has its one audio track (checkMediaVideo's `mp4a`): a click video only; absent = silent */
  audio?: true;
  /** the library's alt text (a video: what it shows), both languages, never empty */
  alt: { ar: string; en: string };
  files: SeedMediaFile[];
  /** provenance: the shot of e2e/showcase/shots.ts, its view, the commit it was captured at, the data's anchor date */
  capture: { shot: string; view: SeedMediaView; commit: string; anchor: string };
}

/**
 * What a seed page's document function receives (`SeedPage.doc` may be `(m: SeedMedia) => SitePageDoc`): the library
 * id of a manifest item, resolved by cms-sync once the media step has run.
 */
export interface SeedMedia {
  /**
   * `{ mediaId }` of the item `key` (with `alt` overriding the library's alt text for this use), or null when it is not
   * in the library: an unknown key, or a dry run that has not imported it yet (the block then keeps its mock screen or
   * leaves the picture out). An unknown key is a warning in a dry run and an error under --apply unless
   * --allow-missing-media.
   */
  ref(key: string, alt?: L): SiteMediaRef | null;
  /**
   * Like `ref`, for an OPTIONAL item (the site's default share image `og.default`): null when the manifest does not have
   * it, never reported as an unknown key.
   */
  optional(key: string, alt?: L): SiteMediaRef | null;
}

/** A seed page's document: as it is, or built with the media library's ids. */
export type SeedPageDoc = SitePageDoc | ((m: SeedMedia) => SitePageDoc);

/** Everything wrong with a manifest (empty = fine): keys, files, kinds, posters, alt texts. Pure. */
export function seedManifestProblems(items: readonly SeedMediaItem[]): string[] {
  const out: string[] = [];
  const keys = new Map<string, SeedMediaItem>();
  const shas = new Map<string, string>();
  for (const it of items) {
    const at = `media '${it.key}'`;
    if (!SEED_MEDIA_KEY_RE.test(it.key)) out.push(`${at}: bad key`);
    if (keys.has(it.key)) out.push(`${at}: duplicate key`);
    keys.set(it.key, it);
    if (!SHA_RE.test(it.sha256)) out.push(`${at}: bad sha256`);
    else if (shas.has(it.sha256)) out.push(`${at}: the same picture as '${shas.get(it.sha256)}'`);
    else shas.set(it.sha256, it.key);
    if (!Number.isInteger(it.width) || !Number.isInteger(it.height) || it.width < 1 || it.height < 1) out.push(`${at}: bad size`);
    if (!it.alt?.ar?.trim() || !it.alt?.en?.trim()) out.push(`${at}: alt text missing`);
    const fields = it.files.map((f) => f.field);
    if (new Set(fields).size !== fields.length) out.push(`${at}: a file field twice`);
    for (const f of it.files) {
      if (!SEED_MEDIA_FILE_RE.test(f.file) || !SHA_RE.test(f.sha256) || f.file.slice(0, 64) !== f.sha256) out.push(`${at}: bad file ${f.field}`);
      if (!Number.isInteger(f.bytes) || f.bytes < 1) out.push(`${at}: bad size of ${f.field}`);
    }
    if (it.kind === 'image') {
      if (!fields.includes('original') || fields.includes('video')) out.push(`${at}: an image has an original and no video file`);
      if (it.durationMs !== undefined || it.posterKey !== undefined) out.push(`${at}: an image has no duration or poster`);
      if (it.playback !== undefined || it.audio !== undefined) out.push(`${at}: an image has no playback or audio`);
    } else if (it.kind === 'video') {
      if (fields.length !== 1 || fields[0] !== 'video') out.push(`${at}: a video has exactly one video file`);
      if (!Number.isInteger(it.durationMs) || (it.durationMs ?? 0) < 1) out.push(`${at}: a video has a duration`);
      if (!it.posterKey) out.push(`${at}: a video has a poster`);
      if (it.playback !== undefined && it.playback !== 'click') out.push(`${at}: bad playback`);
      if (it.audio !== undefined && it.audio !== true) out.push(`${at}: bad audio`);
      // the API's limits (core/media/video.ts) and, for a loop clip, the publish checks' (silent, short)
      const click = it.playback === 'click';
      if ((it.durationMs ?? 0) > (click ? MEDIA_LIMITS.video.maxDurationMs : MEDIA_LIMITS.video.loopMaxDurationMs)) {
        out.push(`${at}: ${click ? 'a video' : 'a loop clip'} runs ${(click ? MEDIA_LIMITS.video.maxDurationMs : MEDIA_LIMITS.video.loopMaxDurationMs) / 1000} s at most`);
      }
      if (it.audio && !click) out.push(`${at}: a loop clip has no audio track`);
      if (it.files.some((f) => f.field === 'video' && f.bytes > MEDIA_LIMITS.video.maxBytes)) out.push(`${at}: a video file is ${MEDIA_LIMITS.video.maxBytes / 1048576} MiB at most`);
    } else out.push(`${at}: bad kind`);
  }
  for (const it of items) {
    if (it.kind !== 'video' || !it.posterKey) continue;
    const poster = keys.get(it.posterKey);
    if (!poster || poster.kind !== 'image') out.push(`media '${it.key}': poster '${it.posterKey}' is not an image of the manifest`);
  }
  return out;
}
