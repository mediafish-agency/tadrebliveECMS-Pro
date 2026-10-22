/**
 * «التعلّم»'s files from the DISK to the learning BUCKET (Phase 9b, video-core; docs/CONTRACTS.md «Phase 9b — step 0»,
 * the production checklist's step 4; docs/PHASE9-LMS-PLAN.md §5.2). For an install whose centers uploaded PDFs (or video
 * sources) while LEARN_S3_* were unset — the files then live under the private media root's `learning/` folder
 * (core/storage/learn-store.ts LocalLearnStore: `<PRIVATE_MEDIA_DIR | DATA_DIR/private-media>/learning/<key>`) — BEFORE the
 * bucket's keys go into api.env (the run gets them for itself, e.g. `LEARN_S3_ENDPOINT=… node --env-file=… …`):
 *
 *   node --env-file=/etc/ecms/api.env dist/cli/learning-files.js <mode> [--center <slug>]   (as `ecms`, from api/)
 *
 *   --dry-run   every center's files (`lrn_media.src_key` of the rows not deleted: PDFs `doc/t<id>/…`, video sources
 *               `src/t<id>/…`) found on the disk, with their bucket key — the SAME key (`src_key` never changes) — and
 *               whether the bucket holds them already; nothing written
 *   --copy      each missing one PUT to the bucket at its key (PRIVATE; ≤ 64 MiB in one PUT with Content-MD5, larger in
 *               16 MiB multipart parts — never more than one part in memory), then checked: the disk file's size is the
 *               row's `src_bytes` (and its sha256 the row's `src_sha256` when one is stored), the bucket's HEAD has that
 *               size (and the MD5 as ETag for a single PUT); one already there with the same size (and MD5) is skipped —
 *               run it again after a failure
 *   --verify    HEAD every key: present with the row's size (exit 1 otherwise)
 *   --pull      the way back (the keys removed from api.env): every file the bucket holds and the disk lacks downloaded to
 *               its disk path (a temp file renamed into place, its size checked); nothing in the bucket is touched
 * The DISK COPY IS NEVER DELETED (it stays until the next night's backup ran with the keys in place: ecms-backup.sh then
 * reports `learning: none`). Staged single PUTs (`up/…`) and multipart parts in progress (`.mpu/`) are never copied (they
 * expire by design). Prints counts, keys and the first errors — never a URL, a signature or the secret. 4 centers' files
 * at a time, at a lower CPU priority (the API shares the box). Images are NOT here: they live in the media store.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { learnBucketConfig, LocalLearnStore } from '../core/storage/learn-store.js';
import { SpacesStore } from '../core/storage/spaces-store.js';
import { platformDb } from '../db/platform-db.js';
import { tenantPools } from '../db/tenant-pools.js';
import type { TenantConn } from '../db/types.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'learning-files.js --dry-run | --copy | --verify | --pull [--center <slug>]';
const SINGLE_MAX = 64 * 1024 * 1024;
const PART = 16 * 1024 * 1024;
const SHOWN_ERRORS = 20;
const KEY_RE = /^(?:doc|src)\/t[1-9][0-9]{0,9}\/[0-9]{1,10}\/[A-Za-z0-9_.-]{1,200}$/;

export interface CenterRef {
  id: number;
  slug: string;
  dbName: string;
}

export interface LearningFilesDeps {
  /** the bucket (default: LEARN_S3_* of the env) */
  bucket?: SpacesStore;
  /** the disk store (default: the private media root's `learning/`) */
  disk?: LocalLearnStore;
  /** the centers (default: every active center of the platform) */
  centers?: CenterRef[];
  /** a center's connection (default: the shared pools) */
  conn?: (c: CenterRef) => TenantConn;
  log?: (line: string) => void;
}

interface FileRow {
  id: number;
  key: string;
  kind: string;
  bytes: number | null;
  sha256: string | null;
}

const mb = (b: number): string => `${(b / 1024 / 1024).toFixed(1)} MiB`;

async function hashFile(path: string): Promise<{ md5: string; sha256: string; bytes: number }> {
  const md5 = createHash('md5');
  const sha = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    md5.update(chunk);
    sha.update(chunk);
    bytes += chunk.length;
  }
  return { md5: md5.digest('hex'), sha256: sha.digest('hex'), bytes };
}

async function readSlice(path: string, start: number, length: number): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Copy one disk file to the bucket (private), single PUT or multipart; the caller checks it afterwards. */
async function upload(bucket: SpacesStore, key: string, path: string, bytes: number, contentType: string): Promise<void> {
  if (bytes <= SINGLE_MAX) {
    const body = await readSlice(path, 0, bytes);
    if (body.length !== bytes) throw new Error('the disk file changed size');
    await bucket.put(key, body, { contentType });
    return;
  }
  const uploadId = await bucket.createMultipart(key, { contentType, acl: 'private' });
  try {
    const count = Math.ceil(bytes / PART);
    for (let n = 1; n <= count; n++) {
      const part = await readSlice(path, (n - 1) * PART, Math.min(PART, bytes - (n - 1) * PART));
      const url = await bucket.presignPart(key, uploadId, n, 3600, part.length);
      const res = await fetch(url, { method: 'PUT', body: new Uint8Array(part) });
      if (!res.ok) throw new Error(`part ${n}: HTTP ${res.status}`);
      await res.body?.cancel().catch(() => undefined);
    }
    const parts = await bucket.listParts(key, uploadId);
    if (!parts || parts.length !== count) throw new Error('the bucket lists other parts');
    await bucket.completeMultipart(key, uploadId, parts);
  } catch (e) {
    await bucket.abortMultipart(key, uploadId).catch(() => undefined);
    throw e;
  }
}

export async function learningFiles(argv: string[], deps: LearningFilesDeps = {}): Promise<number> {
  const { values } = parseArgs({
    args: argv, strict: true, allowPositionals: false,
    options: { 'dry-run': { type: 'boolean' }, copy: { type: 'boolean' }, verify: { type: 'boolean' }, pull: { type: 'boolean' }, center: { type: 'string' } },
  });
  const modes = (['dry-run', 'copy', 'verify', 'pull'] as const).filter((m) => values[m]);
  if (modes.length !== 1) throw new UsageError('give exactly one mode');
  const mode = modes[0]!;
  const log = deps.log ?? ((line: string) => console.log(line));
  try {
    setPriority(10);
  } catch {
    /* run as is */
  }
  let bucket = deps.bucket;
  if (!bucket) {
    const cfg = learnBucketConfig();
    if (!cfg) throw new UsageError('the learning bucket is needed: LEARN_S3_ENDPOINT, _REGION, _BUCKET, _KEY and _SECRET for this run');
    bucket = new SpacesStore('private', { ...cfg, prefix: '', storePrefix: '' });
  }
  const disk = deps.disk ?? new LocalLearnStore();
  const centers = deps.centers ?? (await platformDb().execute(sql`select id, slug, db_name as "dbName" from tenants where status = 'active' order by id`)).rows as unknown as CenterRef[];
  const chosen = values.center ? centers.filter((c) => c.slug === values.center) : centers;
  if (values.center && !chosen.length) throw new UsageError(`no active center ${values.center}`);
  const errors: string[] = [];
  const fail = (what: string, e: unknown) => {
    errors.push(errors.length < SHOWN_ERRORS ? `${what}: ${e instanceof Error ? e.message : String(e)}` : '');
  };
  log(`learning files ${mode}: ${disk.root()} ⇄ bucket ${bucket.bucket} (${chosen.length} center(s)); the disk copy is never deleted`);
  const total = { files: 0, bytes: 0, done: 0, already: 0, missing: 0 };

  for (const c of chosen) {
    const lease = deps.conn ? null : tenantPools().lease(c.dbName);
    const conn = deps.conn ? deps.conn(c) : (lease!.db as unknown as TenantConn);
    try {
      const rows = (await conn.execute(sql`select id, src_key as key, kind, src_bytes::float8 as bytes, src_sha256 as sha256 from lrn_media
        where src_key is not null and deleted_at is null and kind in ('pdf','video') and status <> 'uploading' order by id`)).rows as unknown as FileRow[];
      const counts = { files: 0, bytes: 0, done: 0, already: 0, missing: 0 };
      for (const r of rows) {
        if (!KEY_RE.test(r.key) || !r.key.includes(`/t${c.id}/`)) {
          fail(`t${c.id} media ${r.id}`, new Error('not a key of this center'));
          continue;
        }
        const path = disk.path(r.key);
        const onDisk = await stat(path).then((s) => (s.isFile() ? s.size : null)).catch(() => null);
        const head = await bucket.headFresh(r.key).catch((e: unknown) => {
          fail(r.key, e);
          return undefined;
        });
        if (head === undefined) continue;
        const want = r.bytes === null ? onDisk : Number(r.bytes);
        const inBucket = !!head && want !== null && head.bytes === want;
        if (mode === 'verify') {
          counts.files++;
          if (inBucket) counts.done++;
          else {
            counts.missing++;
            fail(r.key, new Error(head ? `the bucket holds ${head.bytes} bytes, the row says ${want}` : 'not in the bucket'));
          }
          continue;
        }
        if (mode === 'pull') {
          if (onDisk !== null) {
            counts.already++;
            continue;
          }
          if (!head) {
            counts.missing++;
            continue;
          }
          try {
            const tmp = `${path}.${process.pid}.pull`;
            await mkdir(dirname(path), { recursive: true, mode: 0o700 });
            const obj = await bucket.open(r.key);
            if (!obj) throw new Error('gone from the bucket');
            const fh = await open(tmp, 'w', 0o600);
            try {
              await pipeline(obj.body, fh.createWriteStream());
            } finally {
              await fh.close().catch(() => undefined);
            }
            const got = (await stat(tmp)).size;
            if (want !== null && got !== want) {
              await rm(tmp, { force: true });
              throw new Error(`downloaded ${got} bytes, the row says ${want}`);
            }
            await rename(tmp, path);
            counts.done++;
            counts.bytes += got;
          } catch (e) {
            fail(r.key, e);
          }
          continue;
        }
        // dry run / copy: the disk is the source
        if (onDisk === null) {
          if (!inBucket) {
            counts.missing++;
            log(`  t${c.id} ${r.key}: not on the disk${head ? '' : ' nor in the bucket'}`);
          } else counts.already++;
          continue;
        }
        counts.files++;
        counts.bytes += onDisk;
        if (want !== null && onDisk !== want) {
          fail(r.key, new Error(`the disk file has ${onDisk} bytes, the row says ${want}`));
          continue;
        }
        if (mode === 'dry-run') {
          log(`  t${c.id} ${r.key} (${mb(onDisk)}) → bucket ${r.key}${inBucket ? ' (already there)' : ''}`);
          if (inBucket) counts.already++;
          continue;
        }
        try {
          const h = await hashFile(path);
          if (r.sha256 && h.sha256 !== r.sha256) throw new Error('the disk file is not the bytes the upload stored (sha256)');
          if (inBucket && (!head!.etag || head!.etag.includes('-') || head!.etag === h.md5)) {
            counts.already++;
            continue;
          }
          await upload(bucket, r.key, path, onDisk, r.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream');
          const after = await bucket.headFresh(r.key);
          if (!after || after.bytes !== onDisk) throw new Error('the bucket does not hold the size sent');
          if (onDisk <= SINGLE_MAX && after.etag && after.etag !== h.md5) throw new Error('the bucket\'s ETag is not the MD5 sent');
          counts.done++;
        } catch (e) {
          fail(r.key, e);
        }
      }
      log(`t${c.id} ${c.slug}: ${mode === 'verify' ? `${counts.done} / ${counts.files} in the bucket` : mode === 'pull'
        ? `pulled ${counts.done} (${mb(counts.bytes)}), on disk already ${counts.already}, not in the bucket ${counts.missing}`
        : `${counts.files} on disk (${mb(counts.bytes)}), ${mode === 'copy' ? `copied ${counts.done}, ` : ''}already in the bucket ${counts.already}, missing ${counts.missing}`}`);
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += counts[k];
    } catch (e) {
      fail(`t${c.id} ${c.slug}`, e);
    } finally {
      lease?.release();
    }
  }
  const shown = errors.filter(Boolean);
  for (const e of shown) log(`  ✗ ${e}`);
  if (errors.length > shown.length) log(`  … and ${errors.length - shown.length} more`);
  log(`total: ${total.files} file(s) (${mb(total.bytes)}), ${mode === 'dry-run' ? 'to copy' : mode === 'verify' ? 'checked' : 'done'} ${mode === 'dry-run' ? total.files - total.already : total.done}, already ${total.already}, missing ${total.missing}, errors ${errors.length}`);
  return errors.length ? 1 : 0;
}

if (process.argv[1] && /learning-files\.[jt]s$/.test(process.argv[1])) runCli(USAGE, () => learningFiles(process.argv.slice(2)));
