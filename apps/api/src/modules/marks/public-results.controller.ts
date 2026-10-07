/**
 * GET /api/public/results/:token — a student's results page (the web route /s/:token, the link in the marks WhatsApp
 * messages). No sign-in, but a center host (the token is looked up in that center's database). A token that is not 22
 * base64url characters is refused before any query; an unknown one, or an archived student, answers the same 404. The
 * answer is never cached or indexed and never sends a Referer on. Same pattern as the public receipt.
 */
import { Controller, Get, Param, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { RESULTS_ERRORS, RESULTS_TOKEN_RE, type PublicResultsData } from '@ecms/shared';
import { Public } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ctx, tdb } from '../../core/tenancy/tenant-context.js';
import { PUBLIC_RECEIPT_HEADERS, PUBLIC_RECEIPT_LIMIT } from '../billing/public-receipt.controller.js';
import { publicResultsData } from './results.js';

/** Per host + client ip: enough for a family opening the page now and then, far too few to guess 128-bit tokens. */
export const PUBLIC_RESULTS_LIMIT = PUBLIC_RECEIPT_LIMIT;
/** Headers of every answer (the 404 too): no-store, noindex, no-referrer. */
export const PUBLIC_RESULTS_HEADERS = PUBLIC_RECEIPT_HEADERS;

@Controller('api/public/results')
export class PublicResultsController {
  @Public()
  @Throttle(PUBLIC_RESULTS_LIMIT)
  @Get(':token')
  async results(@Param('token') token: string, @Res({ passthrough: true }) res: Response): Promise<PublicResultsData> {
    for (const [k, v] of Object.entries(PUBLIC_RESULTS_HEADERS)) res.setHeader(k, v);
    if (!RESULTS_TOKEN_RE.test(token)) throw tableError(RESULTS_ERRORS, 'results_link_invalid');
    const data = await publicResultsData(tdb(), token, ctx().lang);
    if (!data) throw tableError(RESULTS_ERRORS, 'results_link_invalid');
    return data;
  }
}
