/**
 * How the seed refers to its media (docs/PHASE7-PLAN.md §C.5), resolved by cli/cms-sync's media step and by the
 * fresh-DB seed:
 *  - a page document built by a function gets `m.ref(key, alt?)` = `{ mediaId }` of the manifest item `key` in the
 *    library (null when it is not there: the block keeps its mock screen or leaves the picture out);
 *  - Markdown (posts, help, any text of a page document) writes `![alt](media:<key> "caption")` (a `"browser: …"` /
 *    `"phone: …"` caption puts it in that frame, @ecms/shared parseFigureTitle); it resolves WITHOUT the database to the
 *    item's deterministic file `/files/p/<aa>/<sha>-<w>.webp` (core/media/storage.ts): the widest WebP variant ≤ 1280
 *    for a desk shot, the 640 one for a phone shot (else the original). A reference to an unknown key, a video, or an
 *    item that is not available (its files missing) drops the LINE it is on.
 * Pure (the CLI and the seed pass in what is available).
 */
import type { L, SiteMediaRef, SitePageDoc } from '@ecms/shared';
import type { SeedMedia, SeedMediaItem } from './types.js';

/** The media of a run that has none (no manifest item imported): every reference resolves to nothing. */
export const NO_SEED_MEDIA: SeedMedia = { ref: () => null, optional: () => null };

/**
 * A seed page whose document uses the library (Phase 7, P7-C decision recorded in docs/CONTRACTS.md): `doc` is the
 * document without any media (what the tests and a run without the media see), `media` builds it with them.
 *   export const page: SeedPage = { slug, kind, …, ...withMedia((m) => ({ sections: [...], seo })) };
 */
export const withMedia = (build: (m: SeedMedia) => SitePageDoc): { doc: SitePageDoc; media: (m: SeedMedia) => SitePageDoc } => ({ doc: build(NO_SEED_MEDIA), media: build });

/** A `SeedMedia` over the library ids of the manifest's keys; `onUnknown` hears every key it does not know. */
export function seedMediaOf(ids: ReadonlyMap<string, number>, onUnknown: (key: string) => void = () => undefined): SeedMedia {
  const refOf = (id: number, alt?: L): SiteMediaRef => (alt && (alt.ar.trim() || alt.en.trim()) ? { mediaId: id, alt } : { mediaId: id });
  return {
    ref(key: string, alt?: L): SiteMediaRef | null {
      const id = ids.get(key);
      if (id === undefined) {
        onUnknown(key);
        return null;
      }
      return refOf(id, alt);
    },
    optional(key: string, alt?: L): SiteMediaRef | null {
      const id = ids.get(key);
      return id === undefined ? null : refOf(id, alt);
    },
  };
}

const variantWidth = (field: string): number | null => (/^w(\d{3,4})$/.exec(field) ? Number(field.slice(1)) : null);

/**
 * The public path a Markdown image of `item` uses (never a database lookup: the item's address names its files):
 * a desk shot's widest WebP variant ≤ 1280 px, a phone shot's 640 one, else the original. null for a video.
 */
export function seedMediaSrc(item: SeedMediaItem): string | null {
  if (item.kind !== 'image') return null;
  const dir = `/files/p/${item.sha256.slice(0, 2)}/${item.sha256}`;
  const widths = item.files.map((f) => variantWidth(f.field)).filter((w): w is number => w !== null).sort((a, b) => a - b);
  const phone = item.capture.view.endsWith('-phone');
  const pick = phone ? widths.find((w) => w === 640) : widths.filter((w) => w <= 1280).at(-1);
  if (pick) return `${dir}-${pick}.webp`;
  const original = item.files.find((f) => f.field === 'original');
  const ext = original ? original.file.slice(original.file.lastIndexOf('.') + 1) : null;
  return ext && ['png', 'jpg', 'webp'].includes(ext) ? `${dir}-${item.width}.${ext}` : null;
}

/** `![alt](media:<key> "title")` (the title optional). */
const MEDIA_REF = /!\[([^\]\n]*)\]\(media:([a-z0-9][a-z0-9.-]{2,80})((?:\s+"[^"\n]*")?)\)/g;

/** The keys a Markdown text refers to. */
export function seedMediaKeysIn(md: string): string[] {
  return [...md.matchAll(MEDIA_REF)].map((m) => m[2]!);
}

/**
 * Markdown with its `media:<key>` images resolved to their files (seedMediaSrc). A line that refers to a key that is not
 * in `items`, is not an image, or is not `available`, is dropped, and `onDrop` hears the key.
 */
export function resolveSeedMarkdown(
  md: string, items: ReadonlyMap<string, SeedMediaItem>, available: (key: string) => boolean = () => true, onDrop: (key: string) => void = () => undefined,
): string {
  if (!md.includes('](media:')) return md;
  const out: string[] = [];
  for (const line of md.split('\n')) {
    let dropped = false;
    const next = line.replace(MEDIA_REF, (whole, alt: string, key: string, title: string) => {
      const item = items.get(key);
      const src = item && available(key) ? seedMediaSrc(item) : null;
      if (!src) {
        dropped = true;
        onDrop(key);
        return whole;
      }
      return `![${alt}](${src}${title})`;
    });
    if (!dropped) out.push(next);
  }
  return out.join('\n');
}

/** Every string of a JSON value (a page document, a global) with its Markdown references resolved. */
export function resolveSeedMarkdownIn<T>(value: T, items: ReadonlyMap<string, SeedMediaItem>, available?: (key: string) => boolean, onDrop?: (key: string) => void): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return resolveSeedMarkdown(v, items, available, onDrop);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** The manifest by key. */
export const manifestByKey = (items: readonly SeedMediaItem[]): Map<string, SeedMediaItem> => new Map(items.map((i) => [i.key, i]));
