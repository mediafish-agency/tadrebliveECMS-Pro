/**
 * The seed's media files on disk (docs/PHASE7-PLAN.md §C.5): read a manifest item's files from the media directory
 * (`--media-dir` / CMS_SEED_MEDIA_DIR; production /var/lib/ecms/seed-media), check each one against the manifest (it
 * exists, its size, its sha256), then run THE SERVER'S OWN checks on them — the console upload's (media.service.ts
 * prepareUpload: sniffed, sized, metadata stripped, the variants' widths) for an image, checkMediaVideo for a video — and
 * confirm the result is the item the manifest names (its address, size, duration). What comes out is ready for
 * MediaService.importPrepared(); nothing is written here.
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { imageItem, prepareUpload, prepareVideo, videoItem, type PreparedItem, type UploadedParts } from '../../../core/media/media.service.js';
import { SEED_MEDIA_FILE_RE, type SeedMediaItem } from './types.js';

/** The default media directory of a server (scripts/media-ship.sh's target). */
export const DEFAULT_SEED_MEDIA_DIR = '/var/lib/ecms/seed-media';

export type SeedMediaLoad = { ok: true; prepared: PreparedItem } | { ok: false; problem: string };

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** The code / reason of a server check's refusal (cmsError), for the plan's line. */
function refusal(e: unknown): string {
  const r = (e as { getResponse?: () => unknown }).getResponse?.() as { code?: string; details?: Record<string, unknown> } | undefined;
  if (r?.code) return `${r.code}${r.details ? ` ${JSON.stringify(r.details)}` : ''}`;
  return e instanceof Error ? e.message : String(e);
}

/** Read and check one item's files, then prepare it as the console would. Never throws. */
export async function loadSeedMedia(item: SeedMediaItem, dir: string): Promise<SeedMediaLoad> {
  const parts: UploadedParts = {};
  let video: Buffer | null = null;
  for (const f of item.files) {
    if (!SEED_MEDIA_FILE_RE.test(f.file)) return { ok: false, problem: `bad file name ${f.file}` };
    const path = join(dir, f.file);
    let bytes: Buffer;
    try {
      const st = await stat(path);
      if (!st.isFile()) return { ok: false, problem: `${f.file} is not a file in ${dir}` };
      if (st.size !== f.bytes) return { ok: false, problem: `${f.file}: ${st.size} bytes, the manifest says ${f.bytes}` };
      bytes = await readFile(path);
    } catch {
      return { ok: false, problem: `${f.file} (${f.field}) is not in ${dir}` };
    }
    if (sha256(bytes) !== f.sha256) return { ok: false, problem: `${f.file}: sha256 differs from the manifest` };
    if (f.field === 'video') video = bytes;
    else parts[f.field] = [{ buffer: bytes, size: bytes.length }];
  }
  let prepared: PreparedItem;
  try {
    if (item.kind === 'video') {
      if (!video) return { ok: false, problem: 'no video file' };
      prepared = videoItem(prepareVideo(video));
    } else {
      prepared = imageItem(prepareUpload(parts));
    }
  } catch (e) {
    return { ok: false, problem: `the server's check refused it: ${refusal(e)}` };
  }
  if (prepared.sha256 !== item.sha256) return { ok: false, problem: `its address is ${prepared.sha256.slice(0, 12)}…, the manifest says ${item.sha256.slice(0, 12)}… (a stale manifest)` };
  if (prepared.width !== item.width || prepared.height !== item.height) return { ok: false, problem: `${prepared.width}×${prepared.height}, the manifest says ${item.width}×${item.height}` };
  if (item.kind === 'video' && prepared.durationMs !== item.durationMs) return { ok: false, problem: `${prepared.durationMs} ms, the manifest says ${item.durationMs}` };
  return { ok: true, prepared };
}
