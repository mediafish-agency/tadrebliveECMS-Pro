/**
 * OWNER: M1. Media in / out primitives (docs/PHASE5-PLAN.md §B «Media»; C1 calls them):
 *   in   downloadWaMedia(): GET /{media-id} (the URL, the declared type and size) → the bytes from Meta's lookaside URL
 *        WITH the token (graph.ts refuses any other host: no SSRF, no token leak), at most WA_LIMITS.mediaInMaxBytes
 *        (16 MB: streamed and cut, never buffered beyond) → the type SNIFFED from the bytes against the allow-list (a
 *        declared type is never trusted) → PRIVATE storage (privateMedia(), key `t<id>/wa/in/<yyyy>/<mm>/<random>.<ext>`).
 *        Statuses: stored | too_large | blocked (not on the allow-list) | pending (retried: 1 min, 5 min, 30 min, 2 h,
 *        then every 6 h) | failed (after Meta's 30 days). The worker drains the pending ones (downloadPendingWaMedia).
 *   out  uploadWaMedia(): ≤ WA_LIMITS.mediaOutMaxBytes (10 MB, 413 wa_media_too_large), sniffed (415 wa_media_type),
 *        stored privately, then POST /{phone}/media → Meta's media id on the wa_media row (direction out).
 */
import { createHash, randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { MEDIA_STORAGE_ERRORS, WA_LIMITS } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { privateMedia, privateWaPrefix } from '../../core/storage/object-store.js';
import type { TenantConn } from '../../db/types.js';
import type { WaCredentials } from '../contracts.js';
import { waError } from '../wa-http.js';
import { waGraph } from './graph.js';
import { centerCredentials } from './wa-creds.js';
import { emitWaCoreEvents } from './wa-listeners.js';
import { pauseWa } from './wa-pause.js';
import { all, first } from './wa-sql.js';

const log = new Logger('WaMedia');

export interface SniffedType {
  mime: string;
  ext: string;
}

const OOXML: Record<string, SniffedType> = {
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' },
};
const OLE: Record<string, SniffedType> = {
  doc: { mime: 'application/msword', ext: 'doc' },
  xls: { mime: 'application/vnd.ms-excel', ext: 'xls' },
  ppt: { mime: 'application/vnd.ms-powerpoint', ext: 'ppt' },
};

/** Which office document a declared type / file name means (the container is sniffed; the flavour is declared). */
function officeOf(table: Record<string, SniffedType>, declared: string | null, filename: string | null): SniffedType | null {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(filename ?? '')?.[1]?.toLowerCase();
  for (const [k, v] of Object.entries(table)) if (declared === v.mime || ext === k) return v;
  return null;
}

/** The part folder each OOXML flavour keeps its document in. */
const OOXML_DIR: Record<string, string> = { docx: 'word/', xlsx: 'xl/', pptx: 'ppt/' };

/**
 * A ZIP that really is that OOXML document (O6): its entry names (stored uncompressed in the local headers and the
 * central directory) include `[Content_Types].xml` and the flavour's folder — any other ZIP (an archive, an APK, a JAR)
 * renamed `.docx` is refused.
 */
function isOoxml(bytes: Buffer, t: SniffedType): boolean {
  return bytes.includes('[Content_Types].xml', 0, 'latin1') && bytes.includes(OOXML_DIR[t.ext] ?? '\u0000', 0, 'latin1');
}

/** ISO-BMFF brands of still images (HEIF / HEIC / AVIF): never stored as a video — refused (not on the allow-list). */
const IMAGE_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'avif', 'avis']);

const starts = (b: Buffer, sig: number[], at = 0): boolean => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (b: Buffer, s: string, at = 0): boolean => b.length >= at + s.length && b.toString('latin1', at, at + s.length) === s;

/**
 * The type of `bytes` from their magic numbers, when it is on the allow-list (images jpeg / png / webp, pdf, office
 * documents, plain text, audio ogg / mp3 / aac / amr / m4a, video mp4 / 3gpp); null otherwise. The declared type and
 * the file name only choose among what the bytes allow (an office flavour, plain text). A ZIP is an OOXML document only
 * with `[Content_Types].xml` and the flavour's folder; an ISO-BMFF file with a still-image brand (HEIC / AVIF) is no
 * video (O6).
 */
export function sniffMedia(bytes: Buffer, declared?: string | null, filename?: string | null): SniffedType | null {
  const d = (declared ?? '').split(';')[0]!.trim().toLowerCase() || null;
  if (starts(bytes, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: 'jpg' };
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', ext: 'png' };
  if (ascii(bytes, 'RIFF') && ascii(bytes, 'WEBP', 8)) return { mime: 'image/webp', ext: 'webp' };
  if (ascii(bytes, '%PDF-')) return { mime: 'application/pdf', ext: 'pdf' };
  if (ascii(bytes, 'OggS')) return { mime: 'audio/ogg', ext: 'ogg' };
  if (ascii(bytes, '#!AMR')) return { mime: 'audio/amr', ext: 'amr' };
  if (ascii(bytes, 'ID3') || (bytes.length > 2 && bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2)) return { mime: 'audio/mpeg', ext: 'mp3' };
  if (bytes.length > 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) return { mime: 'audio/aac', ext: 'aac' };
  if (ascii(bytes, 'ftyp', 4)) {
    const brand = bytes.toString('latin1', 8, 12);
    // a HEIF / AVIF photo (an iPhone's .heic sent as a document) is not a video (O6)
    if (IMAGE_BRANDS.has(brand.toLowerCase())) return null;
    if (brand.startsWith('3gp')) return { mime: 'video/3gpp', ext: '3gp' };
    if (brand === 'M4A ') return { mime: 'audio/mp4', ext: 'm4a' };
    return { mime: 'video/mp4', ext: 'mp4' };
  }
  if (starts(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const t = officeOf(OOXML, d, filename ?? null);
    return t && isOoxml(bytes, t) ? t : null;
  }
  if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return officeOf(OLE, d, filename ?? null);
  if (d === 'text/plain' || /\.txt$/i.test(filename ?? '')) {
    const head = bytes.subarray(0, 8192);
    if (head.includes(0)) return null;
    try {
      // a valid UTF-8 head (a sequence cut at the end is fine: `stream`)
      new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
      return { mime: 'text/plain', ext: 'txt' };
    } catch {
      return null;
    }
  }
  return null;
}

/** The private storage key of a new object. */
export function waMediaKey(tenantId: number, dir: 'in' | 'out', ext: string, now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${privateWaPrefix(tenantId)}${dir}/${y}/${m}/${randomBytes(16).toString('hex')}.${ext}`;
}

/** The next try of a failed download (null: give up — Meta keeps it 30 days). */
export function mediaRetryDelaySec(attempts: number, createdAt: Date, now = Date.now()): number | null {
  const steps = [60, 300, 1800, 7200];
  const delay = steps[attempts - 1] ?? 6 * 3600;
  return now + delay * 1000 > createdAt.getTime() + WA_LIMITS.mediaRetryDays * 86_400_000 ? null : delay;
}

export type WaMediaOutcome = 'stored' | 'too_large' | 'blocked' | 'retry' | 'failed' | 'skipped' | 'paused';

interface MediaRow {
  id: number;
  conversation_id: number;
  meta_media_id: string | null;
  mime: string | null;
  filename: string | null;
  status: string;
  attempts: number;
  created_at: Date;
}

/**
 * Download one inbound media row into private storage (see the file comment). `creds` defaults to the center's own.
 * Never throws for Meta / the network / the store: the row records the outcome.
 */
export async function downloadWaMedia(db: TenantConn, tenant: { id: number; dbName: string }, mediaId: number, creds?: WaCredentials): Promise<WaMediaOutcome> {
  const row = await first<MediaRow>(db, sql`select id, conversation_id, meta_media_id, mime, filename, status, attempts, created_at from wa_media
    where id = ${mediaId} and direction = 'in'`);
  if (!row || row.status !== 'pending' || !row.meta_media_id) return 'skipped';
  if (!/^\d{1,40}$/.test(row.meta_media_id)) {
    // Meta's media ids are digits: anything else is never used as a Graph path
    await db.execute(sql`update wa_media set status = 'blocked', error = 'bad_media_id', next_attempt_at = null where id = ${row.id}`);
    return 'blocked';
  }
  let c = creds;
  if (!c) {
    const r = await centerCredentials(db, tenant);
    if (!r.ok) return 'skipped';
    c = r.creds;
  }
  /** The outcome on the row; false = the row is gone (its conversation was deleted meanwhile): nothing emitted. */
  const done = async (status: 'stored' | 'too_large' | 'blocked' | 'failed', set: SQL = sql``, error: string | null = null): Promise<boolean> => {
    const r = await db.execute(sql`update wa_media set status = ${status}, attempts = attempts + 1, next_attempt_at = null, error = ${error} ${set} where id = ${row.id}`);
    if (!r.rowCount) return false;
    emitWaCoreEvents([{ type: 'media', tenantId: tenant.id, conversationId: row.conversation_id, mediaId: row.id, status }]);
    return true;
  };
  const retry = async (error: string): Promise<WaMediaOutcome> => {
    const delay = mediaRetryDelaySec(row.attempts + 1, new Date(row.created_at));
    if (delay === null) {
      await done('failed', sql``, error);
      return 'failed';
    }
    await db.execute(sql`update wa_media set attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => ${delay}), error = ${error} where id = ${row.id}`);
    return 'retry';
  };

  const g = waGraph();
  const info = await g.call<{ url?: string; mime_type?: string; file_size?: number | string; sha256?: string }>('GET', row.meta_media_id, { auth: { token: c.token } });
  if (!info.ok) {
    if (info.error.pause) {
      await pauseWa(db, tenant.id, info.error.pause);
      return 'paused';
    }
    // an unknown / expired media id is final; anything else is tried again
    if (info.error.kind === 'graph' && info.error.httpStatus === 404) {
      await done('failed', sql``, `graph_${info.error.code ?? 404}`);
      return 'failed';
    }
    return retry(info.error.kind === 'graph' ? `graph_${info.error.code}` : `transport_${info.error.transport}`);
  }
  const declaredSize = Number(info.data.file_size ?? NaN);
  if (Number.isFinite(declaredSize) && declaredSize > WA_LIMITS.mediaInMaxBytes) {
    await done('too_large', sql`, bytes = ${declaredSize}`);
    return 'too_large';
  }
  if (!info.data.url) return retry('no_url');
  const dl = await g.download(info.data.url, c.token, WA_LIMITS.mediaInMaxBytes);
  if (!dl.ok) {
    if (dl.tooLarge) {
      await done('too_large');
      return 'too_large';
    }
    if (dl.error.message === 'media_url_refused') {
      log.warn({ msg: 'media url refused (not a Meta host)', tenant: tenant.id, media: row.id });
      await done('blocked', sql``, 'url_refused');
      return 'blocked';
    }
    if (dl.error.pause) {
      await pauseWa(db, tenant.id, dl.error.pause);
      return 'paused';
    }
    return retry(`download_${dl.error.transport ?? dl.error.httpStatus}`);
  }
  const bytes = dl.bytes;
  const sha = createHash('sha256').update(bytes).digest('hex');
  const metaSha = typeof info.data.sha256 === 'string' ? info.data.sha256.toLowerCase() : '';
  if (/^[0-9a-f]{64}$/.test(metaSha) && metaSha !== sha) return retry('sha256_mismatch');
  const type = sniffMedia(bytes, info.data.mime_type ?? row.mime, row.filename);
  if (!type) {
    await done('blocked', sql`, bytes = ${bytes.length}, sha256 = ${sha}`, 'type_not_allowed');
    return 'blocked';
  }
  const key = waMediaKey(tenant.id, 'in', type.ext);
  try {
    await privateMedia().put(key, bytes, { contentType: type.mime });
  } catch (e) {
    log.warn({ msg: 'media not stored', tenant: tenant.id, media: row.id, err: e instanceof Error ? e.message : String(e) });
    return retry('storage');
  }
  let saved: boolean;
  try {
    saved = await done('stored', sql`, storage_key = ${key}, mime = ${type.mime}, bytes = ${bytes.length}, sha256 = ${sha}`);
  } catch (e) {
    // the row could not record it (a database error): the copy goes again — never an object without its row (O4);
    // the row stays pending and the next pass downloads it again
    await privateMedia().delete([key]).catch(() => undefined);
    throw e;
  }
  if (!saved) {
    // the conversation was deleted while this downloaded (a «حذف المحادثة», retention): its rows are gone, so is the
    // copy just stored — no object is ever left without a row (nothing would delete it)
    await privateMedia().delete([key]);
    return 'skipped';
  }
  return 'stored';
}

/** The worker's pass: due pending downloads of the center, at most `max`. Resolves how many were tried. */
export async function downloadPendingWaMedia(db: TenantConn, tenant: { id: number; dbName: string }, creds: WaCredentials, max = 5): Promise<number> {
  const due = await all<{ id: number }>(db, sql`select id from wa_media where status = 'pending' and direction = 'in'
    and (next_attempt_at is null or next_attempt_at <= now()) order by next_attempt_at nulls first, id limit ${max}`);
  let n = 0;
  for (const m of due) {
    const r = await downloadWaMedia(db, tenant, m.id, creds);
    n++;
    if (r === 'paused') break;
  }
  return n;
}

export interface WaUploadInput {
  conversationId: number;
  bytes: Buffer;
  filename?: string | null;
  declaredMime?: string | null;
}

export interface WaUploadResult {
  /** the wa_media row (direction out, stored) */
  mediaId: number;
  /** Meta's media id (POST /{phone}/messages `image.id` / `document.id` …) */
  metaMediaId: string;
  mime: string;
  bytes: number;
  storageKey: string;
}

/**
 * Upload an outbound file (see the file comment): 413 wa_media_too_large, 415 wa_media_type, 409 wa_not_configured /
 * wa_paused, 503 media_storage_unavailable (the private store refused the write), 503 wa_graph_unavailable (the stored
 * copy is removed again). The caller then sends a message with
 * `{type, <type>: {id: metaMediaId, caption?, filename?}}` through the outbox.
 */
export async function uploadWaMedia(db: TenantConn, tenant: { id: number; dbName: string }, input: WaUploadInput): Promise<WaUploadResult> {
  if (input.bytes.length > WA_LIMITS.mediaOutMaxBytes) throw waError('wa_media_too_large', { max: WA_LIMITS.mediaOutMaxBytes });
  const type = sniffMedia(input.bytes, input.declaredMime, input.filename);
  if (!type || type.mime === 'image/webp') throw waError('wa_media_type');
  const c = await centerCredentials(db, tenant);
  if (!c.ok) throw waError(c.why === 'key_missing' ? 'wa_server_key_missing' : 'wa_not_configured');
  if (c.settings.pausedReason) throw waError('wa_paused');
  const key = waMediaKey(tenant.id, 'out', type.ext);
  try {
    await privateMedia().put(key, input.bytes, { contentType: type.mime });
  } catch (e) {
    // the bucket (or the disk) refused the write: nothing stored, nothing sent to Meta — like every other upload (Q5-M1)
    log.warn({ msg: 'outbound media not stored', tenant: tenant.id, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
    throw tableError(MEDIA_STORAGE_ERRORS, 'media_storage_unavailable');
  }
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', type.mime);
  form.set('file', new Blob([new Uint8Array(input.bytes)], { type: type.mime }), (input.filename ?? `file.${type.ext}`).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120));
  const r = await waGraph().call<{ id?: string }>('POST', `${c.creds.phoneNumberId}/media`, { auth: { token: c.creds.token }, form, timeoutMs: 60_000 });
  if (!r.ok || !r.data.id) {
    await privateMedia().delete([key]);
    if (!r.ok && r.error.pause) {
      await pauseWa(db, tenant.id, r.error.pause);
      throw waError('wa_paused');
    }
    if (!r.ok && r.error.kind === 'graph' && (r.error.httpStatus ?? 500) < 500) throw waError('wa_media_type', { metaCode: r.error.code });
    throw waError('wa_graph_unavailable');
  }
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  let row: { id: number } | undefined;
  try {
    row = await first<{ id: number }>(db, sql`insert into wa_media (conversation_id, direction, meta_media_id, storage_key, mime, bytes, sha256, filename, status, attempts)
      values (${input.conversationId}, 'out', ${r.data.id}, ${key}, ${type.mime}, ${input.bytes.length}, ${sha}, ${input.filename ?? null}, 'stored', 1) returning id`);
  } catch (e) {
    // the conversation was deleted meanwhile (the row's foreign key): the stored copy goes too
    await privateMedia().delete([key]);
    throw e;
  }
  return { mediaId: row!.id, metaMediaId: r.data.id, mime: type.mime, bytes: input.bytes.length, storageKey: key };
}
