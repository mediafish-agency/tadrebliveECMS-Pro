/**
 * The seed's media manifest as a media library, without a database (Phase 7, P7-E): every item gets an id (its place in
 * the manifest, from 1), and the publish checks' MediaInfo with the public paths of its files, as cms-sync's media step
 * would create them (core/media/storage.ts mediaRelPath: `/files/p/<aa>/<sha>-<width | og>.<ext>`). The specs build the
 * documents a full sync WITH the media writes (SeedPage.media, the posts' Markdown and share images) and check them.
 */
import type { MediaInfo } from '../../src/cms/publish-check.js';
import { SEED_MEDIA, manifestByKey, seedMediaOf, type SeedMediaContext, type SeedMediaItem } from '../../src/cms/seed/index.js';

const EXT: Record<string, string> = { png: 'png', jpg: 'jpg', webp: 'webp', mp4: 'mp4' };

/** The public paths of an item's stored files. */
export function itemPaths(it: SeedMediaItem): string[] {
  const dir = `/files/p/${it.sha256.slice(0, 2)}/${it.sha256}`;
  return it.files.map((f) => {
    const ext = EXT[f.file.slice(f.file.lastIndexOf('.') + 1)]!;
    if (f.field === 'og') return `${dir}-og.${ext}`;
    const w = /^w(\d+)$/.exec(f.field);
    return `${dir}-${w ? w[1] : it.width}.${ext}`;
  });
}

export interface ManifestLibrary {
  ids: Map<string, number>;
  /** the documents' media context of a run that imported every item */
  ctx: SeedMediaContext;
  /** LinkContext.media of that library */
  infos: Map<number, MediaInfo>;
  /** keys the documents referred to that the manifest does not have */
  unknown: Set<string>;
}

export function manifestLibrary(items: readonly SeedMediaItem[] = SEED_MEDIA): ManifestLibrary {
  const ids = new Map(items.map((it, i) => [it.key, i + 1]));
  const unknown = new Set<string>();
  const byKey = manifestByKey(items);
  const infos = new Map<number, MediaInfo>(items.map((it) => [ids.get(it.key)!, {
    id: ids.get(it.key)!, sha256: it.sha256, alt: it.alt, kind: it.kind, durationMs: it.durationMs ?? null,
    posterMediaId: it.posterKey ? ids.get(it.posterKey) ?? null : null, audio: false, paths: itemPaths(it),
  }]));
  const ctx: SeedMediaContext = {
    media: seedMediaOf(ids, (k) => unknown.add(k)), items: byKey, available: (k) => ids.has(k), onDrop: (k) => unknown.add(k),
  };
  return { ids, ctx, infos, unknown };
}
