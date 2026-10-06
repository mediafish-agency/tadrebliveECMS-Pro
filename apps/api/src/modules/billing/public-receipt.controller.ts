/**
 * GET /api/public/receipts/:token — the receipt behind the QR on a printed receipt (the web route /r/:token). No
 * sign-in, but a center host (the token is looked up in that center's database). A token that is not 22 base64url
 * characters is refused before any query; an unknown one answers the same 404. The answer is never cached or indexed
 * and never sends a Referer on.
 */
import { Controller, Get, Param, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { RECEIPT_ERRORS, RECEIPT_TOKEN_RE, type PublicReceiptData } from '@ecms/shared';
import { Public } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { publicReceiptData } from './account.js';

/** Per host + client ip: enough for a family opening a few receipts, far too few to guess 128-bit tokens. */
export const PUBLIC_RECEIPT_LIMIT = { default: { limit: 60, ttl: 60_000 } };

/** Headers of every answer (the 404 too). */
export const PUBLIC_RECEIPT_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
} as const;

@Controller('api/public/receipts')
export class PublicReceiptController {
  @Public()
  @Throttle(PUBLIC_RECEIPT_LIMIT)
  @Get(':token')
  async receipt(@Param('token') token: string, @Res({ passthrough: true }) res: Response): Promise<PublicReceiptData> {
    for (const [k, v] of Object.entries(PUBLIC_RECEIPT_HEADERS)) res.setHeader(k, v);
    if (!RECEIPT_TOKEN_RE.test(token)) throw tableError(RECEIPT_ERRORS, 'receipt_link_invalid');
    const data = await publicReceiptData(tdb(), token, ctx().lang, currentTenant());
    if (!data) throw tableError(RECEIPT_ERRORS, 'receipt_link_invalid');
    return data;
  }
}
