/**
 * Where media bytes live (Phase 5, docs/PHASE5-PLAN.md §C; wa-0's seam — S1 builds SpacesStore and rewires the callers).
 *
 * Two accessors, each an ObjectStore chosen by MEDIA_STORAGE (`local`, the default = today's behaviour, or `spaces`):
 *   publicMedia()   uploaded site / CMS media, served publicly. Keys are the paths below FILES_DIR that `/files/` serves
 *                   (`p/<aa>/<sha>-<w>.<ext>`, `t<id>/<aa>/…`): local → FILES_DIR/<key> (Caddy's file_server, exactly
 *                   as core/media/storage.ts writes today); spaces → bucket key `[<MEDIA_S3_PREFIX>/]files/<key>`,
 *                   public-read, immutable caching, linked through MEDIA_CDN_BASE (`<base>/files/<key>` = cms.ts mediaHref
 *                   of `/files/<key>`; the base carries the prefix's path).
 *   privateMedia()  the WhatsApp inbox's files (C1 / M1). Keys `t<tenantId>/wa/<…>`: local → PRIVATE_MEDIA_DIR (default
 *                   DATA_DIR/private-media; config/env.ts refuses it under FILES_DIR — never served by Caddy), files
 *                   0600 in 0700 directories; spaces → bucket key `[<prefix>/]private/<key>`, private ACL (the CDN refuses it), read
 *                   back only through the API's authenticated proxy.
 *
 * LocalStore keeps the bytes-on-disk contract of core/media/storage.ts byte for byte (S1 rewires writeMediaFile /
 * removeMediaFiles and cms/center/storage.ts onto publicMedia() with NO change of behaviour): directories created
 * recursively (0755), a temp file `<path>.<12 hex>.tmp` written with flag `wx` (0644) then renamed into place (a reader
 * never sees half a file), the temp removed on failure, deletion best effort (a missing file is fine; a failure is a
 * warning line, never an error). Keys are checked here too (no `..`, no absolute path, no leaving the root): callers keep
 * their own stricter patterns (REL_RE, the center's directory).
 *
 * A center's wipe (platform/wipe/storage-purge.ts, center-wipe.ts) lists and deletes a whole PREFIX: `list(prefix)` and
 * `deletePrefix(prefix)` take a prefix that ends with `/` (assertObjectPrefix: `t5/` never matches `t50/`), relative, no
 * `..`; LocalStore walks / removes that directory, SpacesStore pages ListObjectsV2 and DeleteObjects below it.
 */
import { createReadStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { env } from '../../config/env.js';
import { createSpacesStore } from './spaces-store.js';

export type MediaStorageKind = 'local' | 'spaces';
export type MediaVisibility = 'public' | 'private';

export interface PutOptions {
  contentType: string;
  /** spaces only (local files get Caddy's headers): public media `public, max-age=31536000, immutable` by default */
  cacheControl?: string;
  /** base64 MD5 of the bytes (spaces: Content-MD5, the bucket refuses a corrupted upload; the ETag is the hex MD5) */
  contentMd5?: string;
}

export interface ObjectHead {
  bytes: number;
  /** the hex MD5 (spaces' ETag without quotes); null for local files */
  etag: string | null;
  contentType: string | null;
}

export interface ObjectBody {
  body: Readable;
  bytes: number | null;
  contentType: string | null;
}

export interface ObjectStore {
  readonly kind: MediaStorageKind;
  readonly visibility: MediaVisibility;
  /** Write (idempotent for content-addressed keys). Throws on failure (spaces: the caller answers 503 media_storage_unavailable). */
  put(key: string, bytes: Buffer, opts: PutOptions): Promise<void>;
  /** The bytes, or null when there is no such object. */
  get(key: string): Promise<Buffer | null>;
  /** A stream of the bytes (the private media proxy), or null. */
  open(key: string): Promise<ObjectBody | null>;
  /** Size / ETag / type, or null. */
  head(key: string): Promise<ObjectHead | null>;
  /** Remove (best effort: a missing object is fine; a failure is logged as a warning, never thrown). */
  delete(keys: readonly string[]): Promise<void>;
  /** Every object below `prefix` (it ends with `/`; assertObjectPrefix), keys relative to the store. */
  list(prefix: string): AsyncIterable<{ key: string }>;
  /** Delete every object below `prefix` (best effort, like delete: list again to be sure); how many there were. */
  deletePrefix(prefix: string): Promise<number>;
}

/** Public media are immutable (content-addressed): a year at the CDN and in browsers. */
export const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,511}$/;

/** A key safe for every store: relative, no `..` segment, no `//`, no backslash. */
export function assertObjectKey(key: string): void {
  if (!KEY_RE.test(key) || key.split('/').some((s) => s === '..' || s === '.' || s === '') || key.includes('\\')) {
    throw new Error('object store: bad key');
  }
}

/** A prefix a whole-folder operation may name: a key's shape ending with `/` (so `t5/` never matches `t50/…`). */
export function assertObjectPrefix(prefix: string): void {
  if (!prefix.endsWith('/') || prefix.length < 2) throw new Error('object store: a prefix ends with /');
  assertObjectKey(prefix.slice(0, -1));
}

/** Every file below `dir` (absolute paths, depth first; a missing directory is empty). */
export async function* walkFiles(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') return;
    throw e;
  }
  for (const d of entries) {
    const abs = join(dir, d.name);
    if (d.isDirectory()) yield* walkFiles(abs);
    else yield abs;
  }
}

/* ------------------------------------------------------------------ local */

let publicRootOverride: string | null = null;
let privateRootOverride: string | null = null;

/** FILES_DIR (absolute): the public root (core/media/storage.ts filesRoot() is the same directory). */
export function localPublicRoot(): string {
  return resolve(publicRootOverride ?? env().FILES_DIR);
}
/** PRIVATE_MEDIA_DIR, else DATA_DIR/private-media (absolute). */
export function localPrivateRoot(): string {
  const e = env();
  return resolve(privateRootOverride ?? e.PRIVATE_MEDIA_DIR ?? join(e.DATA_DIR, 'private-media'));
}
/** Tests only: the local roots (null = the env's again). */
export function setLocalMediaRootsForTests(roots: { public?: string | null; private?: string | null }): void {
  if (roots.public !== undefined) publicRootOverride = roots.public;
  if (roots.private !== undefined) privateRootOverride = roots.private;
}

/** Files on disk below a root (public: Caddy serves it as /files/; private: nobody serves it). */
export class LocalStore implements ObjectStore {
  readonly kind = 'local' as const;
  private readonly dirMode: number;
  private readonly fileMode: number;

  constructor(readonly visibility: MediaVisibility, private readonly root: () => string) {
    this.dirMode = visibility === 'public' ? 0o755 : 0o700;
    this.fileMode = visibility === 'public' ? 0o644 : 0o600;
  }

  /** The absolute path of a key (never outside the root). */
  path(key: string): string {
    assertObjectKey(key);
    const root = this.root();
    const abs = resolve(join(root, key));
    if (!abs.startsWith(root + sep)) throw new Error('object store: outside the root');
    return abs;
  }

  async put(key: string, bytes: Buffer, _opts: PutOptions): Promise<void> {
    const abs = this.path(key);
    await mkdir(dirname(abs), { recursive: true, mode: this.dirMode });
    const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, bytes, { mode: this.fileMode, flag: 'wx' });
      await rename(tmp, abs);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  async open(key: string): Promise<ObjectBody | null> {
    const h = await this.head(key);
    return h ? { body: createReadStream(this.path(key)), bytes: h.bytes, contentType: null } : null;
  }

  async head(key: string): Promise<ObjectHead | null> {
    try {
      const s = await stat(this.path(key));
      return s.isFile() ? { bytes: s.size, etag: null, contentType: null } : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await rm(this.path(key), { force: true });
      } catch (e) {
        console.warn(JSON.stringify({ level: 'warn', msg: 'object not removed', store: `local:${this.visibility}`, key, err: e instanceof Error ? e.message : String(e) }));
      }
    }
  }

  async *list(prefix: string): AsyncGenerator<{ key: string }> {
    assertObjectPrefix(prefix);
    const root = this.root();
    for await (const abs of walkFiles(this.path(prefix.slice(0, -1)))) yield { key: relative(root, abs).split(sep).join('/') };
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertObjectPrefix(prefix);
    const dir = this.path(prefix.slice(0, -1));
    let n = 0;
    for await (const _file of walkFiles(dir)) n++;
    await rm(dir, { recursive: true, force: true });
    return n;
  }
}

/* ------------------------------------------------------------------ the accessors */

const stores = new Map<MediaVisibility, ObjectStore>();
let kindOverride: MediaStorageKind | null = null;

/** MEDIA_STORAGE (tests may override it). */
export const mediaStorageKind = (): MediaStorageKind => kindOverride ?? env().MEDIA_STORAGE;
/** Tests only: the storage kind (null = MEDIA_STORAGE again); the stores are rebuilt. */
export function setMediaStorageForTests(kind: MediaStorageKind | null): void {
  kindOverride = kind;
  stores.clear();
}

function store(visibility: MediaVisibility): ObjectStore {
  let s = stores.get(visibility);
  if (!s) {
    if (mediaStorageKind() === 'spaces') {
      s = createSpacesStore(visibility);
    } else {
      s = new LocalStore(visibility, visibility === 'public' ? localPublicRoot : localPrivateRoot);
    }
    stores.set(visibility, s);
  }
  return s;
}

/** The public media store (site / CMS uploads; keys = paths below `/files/`). */
export const publicMedia = (): ObjectStore => store('public');
/** The private media store (the inbox's files; keys `t<tenantId>/wa/…`). */
export const privateMedia = (): ObjectStore => store('private');

/** The private key prefix of a center's WhatsApp files. */
export const privateWaPrefix = (tenantId: number): string => `t${tenantId}/wa/`;

/**
 * The media CDN base public paths are linked through (BootResponse.mediaBase, the renderer's mediaHref base): the
 * trimmed MEDIA_CDN_BASE while MEDIA_STORAGE=spaces — the CDN's origin, plus `/<MEDIA_S3_PREFIX>` when one is set
 * (config/env.ts checks that) —, else null (paths stay same-origin: today's output). A CSP takes its origin only.
 */
export function mediaCdnBase(): string | null {
  if (mediaStorageKind() !== 'spaces') return null;
  const base = env().MEDIA_CDN_BASE?.replace(/\/+$/, '');
  return base || null;
}
