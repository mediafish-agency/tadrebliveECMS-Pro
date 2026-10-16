/**
 * Moves the public media between FILES_DIR and the Spaces bucket (Phase 5, docs/OPS.md §12.4 — the flip runbook):
 *
 *   node --env-file=/etc/ecms/api.env dist/cli/media-migrate.js <mode>   (as `ecms`, from the release's api/ directory)
 *
 *   --dry-run                       what --copy would send: counts and bytes; nothing written
 *   --copy                          every stored media file of FILES_DIR to the bucket key `[<prefix>/]files/<rel>` (public-read,
 *                                   immutable): HEAD first (a copy whose ETag is the file's MD5 is kept), then PUT with
 *                                   Content-MD5, the answer's ETag checked; idempotent, run it again after a failure
 *   --verify                        every file is in the bucket with its MD5 and size (exit 1 otherwise)
 *   --prune-local [--min-age-days N]  removes a local file only when MEDIA_STORAGE=spaces (the API serves from the bucket)
 *                                   and the bucket has held the very same bytes (ETag = MD5, same size) for N days
 *                                   (default 14, from the object's Last-Modified): «14 quiet days» after --copy; a file
 *                                   the bucket lacks is kept and counted, one with other bytes there is an error
 *   --pull                          the way back (MEDIA_STORAGE=local again): every `[<prefix>/]files/<rel>` object missing or
 *                                   different on disk is downloaded, its MD5 checked, and written as the API writes (a
 *                                   temp file renamed into place, 0644 / 0755); nothing in the bucket is touched
 *   --bump-epoch                    bumps the platform site's epoch (site_state `platform`): ecms-site drops every
 *                                   cached page within its 15 s poll and renders them again with the CDN links
 *
 * Only stored media names move (`p/<aa>/<sha256>-<w|og>.<ext>`, `t<id>/<aa>/<sha256>-<w|og|logo>.<ext>`, the API's
 * patterns): anything else in FILES_DIR or the bucket is counted and left alone. 4 transfers at a time, at a lower CPU
 * priority (the API shares the box). Prints counts, names and the first errors — never a key or the secret. Works
 * whatever MEDIA_STORAGE says (the copy runs before the flip, the pull after the way back), with MEDIA_S3_* set. With
 * MEDIA_S3_PREFIX (`<prefix>/` above; the media in a folder of a shared bucket) every HEAD, PUT, GET and listing stays
 * below `<prefix>/files/` (core/storage/spaces-store.ts refuses any other key): the bucket's other objects — the
 * backups' encrypted ones — are never listed, read, written or deleted.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { mediaMimeOfRel } from '../core/media/storage.js';
import { LocalStore, localPublicRoot, mediaStorageKind, PUBLIC_CACHE_CONTROL, type MediaStorageKind } from '../core/storage/object-store.js';
import { mapLimit, PUT_CONCURRENCY, SpacesStore, spacesConfigFromEnv } from '../core/storage/spaces-store.js';
import { platformDb } from '../db/platform-db.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'media-migrate.js --dry-run | --copy | --verify | --prune-local [--min-age-days 14] | --pull | --bump-epoch';

/** The names the API stores (core/media/storage.ts REL_RE, cms/center/storage.ts relRe; Caddy's @mediaMiss). */
export const STORED_MEDIA_RE = /^(?:p|t[1-9][0-9]{0,9})\/[0-9a-f]{2}\/[0-9a-f]{64}-(?:[1-9][0-9]{0,4}|og|logo)\.(?:webp|jpg|png)$/;
/** How many errors a run prints (the rest are counted). */
const SHOWN_ERRORS = 20;

export interface MigrateDeps {
  /** the bucket's public store (default: MEDIA_S3_* from the env) */
  bucket?: SpacesStore;
  /** FILES_DIR (default: object-store.ts localPublicRoot()) */
  root?: string;
  /** MEDIA_STORAGE (default: the env's) */
  kind?: MediaStorageKind;
  now?: () => number;
  log?: (line: string) => void;
}

interface LocalFile {
  rel: string;
  abs: string;
  bytes: number;
}

/** Every regular file under `root` (symbolic links are not followed), split into stored media names and the rest. */
async function localFiles(root: string): Promise<{ media: LocalFile[]; other: number }> {
  const media: LocalFile[] = [];
  let other = 0;
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw e;
    }
    for (const d of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = join(dir, d.name);
      if (d.isDirectory()) await walk(abs);
      else if (d.isFile()) {
        const rel = relative(root, abs).split(sep).join('/');
        if (STORED_MEDIA_RE.test(rel)) media.push({ rel, abs, bytes: (await stat(abs)).size });
        else other++;
      } else other++;
    }
  };
  await walk(root);
  return { media, other };
}

const md5hex = (b: Buffer) => createHash('md5').update(b).digest('hex');
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** One mode of the CLI; returns the exit code. */
export async function mediaMigrate(argv: string[], deps: MigrateDeps = {}): Promise<number> {
  const { values } = parseArgs({
    args: argv, strict: true, allowPositionals: false,
    options: {
      'dry-run': { type: 'boolean' }, copy: { type: 'boolean' }, verify: { type: 'boolean' }, 'prune-local': { type: 'boolean' }, pull: { type: 'boolean' },
      'bump-epoch': { type: 'boolean' }, 'min-age-days': { type: 'string' },
    },
  });
  const modes = (['dry-run', 'copy', 'verify', 'prune-local', 'pull', 'bump-epoch'] as const).filter((m) => values[m]);
  if (modes.length !== 1) throw new UsageError('give exactly one mode');
  const mode = modes[0]!;
  if (values['min-age-days'] !== undefined && mode !== 'prune-local') throw new UsageError('--min-age-days goes with --prune-local');
  const log = deps.log ?? ((line: string) => console.log(line));
  const now = deps.now ?? (() => Date.now());

  if (mode === 'bump-epoch') {
    const r = await platformDb().execute(sql`
      insert into site_state (scope_key, epoch, published_at) values ('platform', 1, now())
      on conflict (scope_key) do update set epoch = site_state.epoch + 1, published_at = now()
      returning epoch`);
    log(`site epoch (platform): ${Number((r.rows[0] as { epoch: number | string }).epoch)} — ecms-site renders every page again within 15 s`);
    return 0;
  }

  try {
    setPriority(10); // `nice`: the API and ecms-site share the box
  } catch {
    /* not allowed: run as is */
  }
  const bucket = deps.bucket ?? new SpacesStore('public', spacesConfigFromEnv());
  const root = deps.root ?? localPublicRoot();
  const errors: string[] = [];
  const fail = (what: string, e: unknown) => {
    if (errors.length < SHOWN_ERRORS) errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    else errors.push('');
  };
  const report = (): number => {
    const shown = errors.filter(Boolean);
    for (const e of shown) log(`  ✗ ${e}`);
    if (errors.length > shown.length) log(`  … and ${errors.length - shown.length} more`);
    return errors.length ? 1 : 0;
  };
  log(`media ${mode}: ${root} ⇄ bucket ${bucket.bucket} (${bucket.prefix}…)`);

  if (mode === 'pull') {
    const local = new LocalStore('public', () => root);
    const listed: { key: string; etag: string; bytes: number }[] = [];
    let other = 0;
    for await (const o of bucket.list()) {
      if (STORED_MEDIA_RE.test(o.key)) listed.push(o);
      else other++;
    }
    let pulled = 0;
    let same = 0;
    let bytes = 0;
    await mapLimit(listed, PUT_CONCURRENCY, async (o) => {
      try {
        const have = await readFile(join(root, o.key)).catch(() => null);
        if (have && md5hex(have) === o.etag) return void same++;
        const body = await bucket.get(o.key);
        if (!body) throw new Error('gone from the bucket');
        if (md5hex(body) !== o.etag) throw new Error('the downloaded bytes do not match the ETag');
        await local.put(o.key, body, { contentType: mediaMimeOfRel(o.key) });
        pulled++;
        bytes += body.length;
      } catch (e) {
        fail(o.key, e);
      }
    });
    log(`pulled ${pulled} (${mb(bytes)}), already on disk ${same}, failed ${errors.length}; other objects left alone: ${other}`);
    return report();
  }

  const { media, other } = await localFiles(root);
  const total = media.reduce((n, f) => n + f.bytes, 0);
  log(`local: ${media.length} stored media files (${mb(total)}); other files left alone: ${other}`);

  if (mode === 'dry-run' || mode === 'copy' || mode === 'verify') {
    let same = 0;
    let missing = 0;
    let different = 0;
    let copied = 0;
    let sent = 0;
    await mapLimit(media, PUT_CONCURRENCY, async (f) => {
      try {
        const bytes = await readFile(f.abs);
        const hex = md5hex(bytes);
        const h = await bucket.headFresh(f.rel);
        if (h && h.etag === hex && h.bytes === bytes.length) return void same++;
        if (h) different++;
        else missing++;
        if (mode === 'verify') throw new Error(h ? 'the bucket holds other bytes' : 'not in the bucket');
        if (mode === 'copy') {
          await bucket.put(f.rel, bytes, { contentType: mediaMimeOfRel(f.rel), cacheControl: PUBLIC_CACHE_CONTROL, contentMd5: Buffer.from(hex, 'hex').toString('base64') });
          copied++;
          sent += bytes.length;
        }
      } catch (e) {
        fail(f.rel, e);
      }
    });
    if (mode === 'dry-run') log(`would copy ${missing + different} (${missing} missing, ${different} different); already in the bucket ${same}`);
    else if (mode === 'copy') log(`copied ${copied} (${mb(sent)}), already in the bucket ${same}, failed ${errors.length}`);
    else log(`verified ${same} of ${media.length}: ${missing} missing, ${different} different`);
    return report();
  }

  // --prune-local
  const daysText = values['min-age-days'] ?? '14';
  if (!/^[1-9][0-9]{0,3}$/.test(daysText)) throw new UsageError('--min-age-days: a whole number of days, at least 1');
  const days = Number(daysText);
  const kind = deps.kind ?? mediaStorageKind();
  if (kind !== 'spaces') {
    log('REFUSED: MEDIA_STORAGE is not spaces — the API still serves these files from disk; nothing removed');
    return 1;
  }
  const before = now() - days * 86_400_000;
  let removed = 0;
  let young = 0;
  let unsafe = 0;
  let absent = 0;
  let freed = 0;
  await mapLimit(media, PUT_CONCURRENCY, async (f) => {
    try {
      const bytes = await readFile(f.abs);
      const h = await bucket.headFresh(f.rel);
      // not in the bucket: deleted since the flip (its row is gone), or never copied — kept either way, and counted
      if (!h) return void absent++;
      if (h.etag !== md5hex(bytes) || h.bytes !== bytes.length) {
        unsafe++;
        throw new Error('the bucket holds other bytes: kept');
      }
      if (!h.lastModified || h.lastModified.getTime() > before) return void young++;
      await rm(f.abs, { force: true });
      removed++;
      freed += bytes.length;
    } catch (e) {
      fail(f.rel, e);
    }
  });
  log(`removed ${removed} (${mb(freed)}); kept: ${young} in the bucket for less than ${days} days, ${unsafe} with other bytes in the bucket, ${absent} not in the bucket`);
  if (absent) log('  (not in the bucket: deleted in the library since the flip, or never copied — `--verify` lists them; remove them by hand once checked)');
  return report();
}

// run as a script (node dist/cli/media-migrate.js …), never when a spec imports it
if (process.argv[1] && /media-migrate\.[jt]s$/.test(process.argv[1])) runCli(USAGE, () => mediaMigrate(process.argv.slice(2)));
