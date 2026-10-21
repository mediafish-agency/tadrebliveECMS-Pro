/**
 * The local learning store's "presigned" URLs (L-A3; core/storage/learn-store.ts): `GET|PUT /api/public/learn-files/:token`
 * — only while LEARN_S3_* are unset (development, the R2 pilot); with the learning bucket nothing links here and every
 * token is refused (404). @Public() on center hosts: the TOKEN is the credential (an HMAC over center, key, method,
 * expiry, byte cap, type; constant-time check), exactly like a presigned URL — so the browser's upload carries no bearer
 * and a learner's PDF link opens in a new tab. Refused (404 learn_not_found, the same answer for every case): a bad or
 * expired token, another method, another center's host, a key not of that center — and (O1, p9-fix) a PUT that no
 * upload in progress holds: its file (a single PUT's staging key `up/<key>` stands for `<key>`; a part's key is the
 * file's) must be an `uploading` row of this center, not expired, so a PUT after the completion, the abort or the 24 h
 * is refused, never a rewrite of a checked file. A PUT is streamed to disk and cut at the token's byte cap (the
 * declared size; a part's planned size) (413 learn_upload_too_large); a GET streams the file with the token's type and disposition,
 * `Cache-Control: private, no-store`, nosniff, CORP same-origin. Never a JSON body parse: the bytes are the file.
 * Caddy caps `/api/*` bodies at 12 MB (deploy/caddy/api.caddy): a bigger PDF needs the learning bucket (or L-X's
 * `request_body` widening for this path).
 */
import { Controller, Get, HttpCode, Param, Put, Req, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators.js';
import { learnKeyTenant, learnStore, LocalLearnStore, stagedTarget, verifyLocalToken, type LocalFileToken } from '../../core/storage/learn-store.js';
import { LRN_UPLOAD_LIMITS } from '@ecms/shared';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { learnError } from '../learning-http.js';

const notFound = () => learnError('learn_not_found');

function claims(token: string, method: 'GET' | 'PUT'): { t: LocalFileToken; store: LocalLearnStore } {
  const store = learnStore();
  if (!(store instanceof LocalLearnStore)) throw notFound();
  const t = verifyLocalToken(token);
  if (!t || t.m !== method || t.t !== currentTenant().id || learnKeyTenant(t.k) !== t.t) throw notFound();
  return { t, store };
}

/** O1: is an upload of this center still in progress for the file this PUT token writes (its staging key or a part)? */
async function uploadInProgress(t: LocalFileToken): Promise<boolean> {
  const file = t.u === undefined ? (stagedTarget(t.k) ?? t.k) : t.k;
  const r = await tdb().execute(sql`
    select 1 from lrn_media where src_key = ${file} and status = 'uploading' and deleted_at is null
      and (upload_expires_at is null or upload_expires_at > now()) limit 1`);
  return r.rows.length > 0;
}

@Controller('api/public/learn-files')
export class LearnLocalFilesController {
  @Put(':token')
  @Public()
  @HttpCode(200)
  async put(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const { t, store } = claims(token, 'PUT');
    if (!(await uploadInProgress(t))) throw notFound();
    const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (t.c && type !== t.c) throw learnError('learn_file_invalid');
    const cap = t.b ?? (t.u !== undefined ? LRN_UPLOAD_LIMITS.partBytes : LRN_UPLOAD_LIMITS.singlePutMaxBytes);
    const declared = Number(req.headers['content-length'] ?? NaN);
    if (Number.isFinite(declared) && declared > cap) throw learnError('learn_upload_too_large', { limit: cap });
    const r = await store.writeFromStream(t, req, cap);
    if (r === 'too_large') throw learnError('learn_upload_too_large', { limit: cap });
    if (r === 'no_upload') throw notFound();
    res.setHeader('Cache-Control', 'no-store');
  }

  @Get(':token')
  @Public()
  async get(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const { t, store } = claims(token, 'GET');
    const f = await store.openRead(t.k);
    if (!f) throw notFound();
    res.status(200);
    res.setHeader('Content-Type', t.c ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(f.bytes));
    if (t.d) res.setHeader('Content-Disposition', t.d);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    f.stream.pipe(res);
  }
}
