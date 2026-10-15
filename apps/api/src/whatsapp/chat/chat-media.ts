/**
 * OWNER: C1. GET /api/chat/media/:id — the bytes of a stored media object, streamed from PRIVATE storage
 * (privateMedia(): the center's own `t<tenantId>/wa/…` keys; never a public URL, never a token in a URL: the SPA fetches
 * it with its Bearer header and shows a blob).
 *
 * Only a row of THIS center's database (another center's id is simply not there: 404 chat_media_not_found, the same as
 * a missing / pending / failed / blocked one), `stored`, whose key is under this center's prefix (defense in depth).
 * Headers:
 *   Content-Type             the type SNIFFED when the object was stored (wa-media.ts sniffMedia; a declared type is never
 *                            trusted) — anything off the allow-list goes as application/octet-stream;
 *   X-Content-Type-Options   nosniff;
 *   Content-Security-Policy  default-src 'none'; sandbox — opened directly, nothing in it runs or loads;
 *   Content-Disposition      inline for images, audio and video; attachment for documents (pdf, office, text), the file
 *                            name sanitized (no path, no control / quote characters, ≤ 120) with the extension of the
 *                            SNIFFED type (`report.html` holding a PDF downloads as `report.pdf`), RFC 5987 for Arabic;
 *   Cache-Control            private, max-age=300 + Vary: Authorization (a browser never hands one user's cached copy to
 *                            another sign-in);
 *   Cross-Origin-Resource-Policy same-origin; Content-Length.
 */
import { pipeline } from 'node:stream/promises';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { privateMedia, privateWaPrefix } from '../../core/storage/object-store.js';
import type { TenantConn } from '../../db/types.js';
import { one } from '../../modules/billing/sql.js';
import { waError } from '../wa-http.js';

/** The types the inbox stores (wa-media.ts sniffMedia's allow-list) → their extension. */
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'text/plain': 'txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'audio/ogg': 'ogg', 'audio/amr': 'amr', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/mp4': 'm4a',
  'video/mp4': 'mp4', 'video/3gpp': '3gp',
};

/** Shown in the page (an <img>, <audio>, <video> of a blob); everything else is a download. */
export const isInlineType = (mime: string): boolean => /^(image\/(jpeg|png|webp)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)$/.test(mime) && mime in EXT;

/**
 * A file name safe for Content-Disposition: the last path segment, no control / quote / reserved characters, ≤ 120,
 * ending with the sniffed type's extension; `media-<id>.<ext>` when nothing is left.
 */
export function safeFilename(raw: string | null | undefined, id: number, mime: string): string {
  const ext = EXT[mime] ?? 'bin';
  let base = String(raw ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  base = base.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f"';<>:*?|\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\.+/, '').replace(/\.[A-Za-z0-9]{1,8}$/, '').trim();
  base = base.slice(0, 120 - ext.length - 1).trim();
  return `${base || `media-${id}`}.${ext}`;
}

/** `attachment; filename="<ascii>"; filename*=UTF-8''<utf-8>` (or inline). */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

interface MediaRow {
  id: number;
  storageKey: string | null;
  mime: string | null;
  bytes: number | null;
  filename: string | null;
  status: string;
}

/** Stream one stored object (see the file comment). */
export async function sendChatMedia(conn: TenantConn, tenantId: number, id: number, res: Response): Promise<void> {
  const row = await one<MediaRow>(conn, sql`select id, storage_key as "storageKey", mime, bytes, filename, status from wa_media where id = ${id}`);
  if (!row || row.status !== 'stored' || !row.storageKey || !row.storageKey.startsWith(privateWaPrefix(tenantId))) throw waError('chat_media_not_found');
  const obj = await privateMedia().open(row.storageKey);
  if (!obj) throw waError('chat_media_not_found');
  const mime = row.mime && row.mime in EXT ? row.mime : 'application/octet-stream';
  const inline = isInlineType(mime);
  res.status(200);
  res.setHeader('Content-Type', mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', safeFilename(row.filename, row.id, mime)));
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Vary', 'Authorization');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const bytes = obj.bytes ?? row.bytes;
  if (bytes !== null && bytes !== undefined) res.setHeader('Content-Length', String(bytes));
  try {
    await pipeline(obj.body, res);
  } catch {
    // the client went away, or the store failed mid-stream: the response cannot be repaired
    if (!res.writableEnded) res.destroy();
  }
}
