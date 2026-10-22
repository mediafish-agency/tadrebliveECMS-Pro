/**
 * The center logo (tenant hosts):
 *   PUT    /api/settings/center/logo   multipart `file` (settings:center): PNG / JPEG / WebP by its bytes, LOGO_LIMITS
 *   DELETE /api/settings/center/logo   (settings:center)
 *   GET    /api/public/center-logo     no sign-in: the bytes with their stored type; ETag / If-None-Match → 304;
 *                                      `?v=<current etag>` → cached for a year (the URL changes with the logo)
 * The image is never sniffed as anything else by the browser (nosniff) and can run nothing (CSP sandbox). Phase 8: its
 * answers carry `Cross-Origin-Resource-Policy: cross-origin` (the app's WebView shows it from another origin).
 */
import {
  type ArgumentsHost, Catch, Controller, Delete, type ExceptionFilter, Get, Headers, PayloadTooLargeException, Put, Query, Res, UploadedFile,
  UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { LOGO_LIMITS, RECEIPT_ERRORS, type CenterSettings } from '@ecms/shared';
import { Can, Public } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import { checkLogo } from './logo-image.js';
import { SettingsService } from './settings.service.js';

/** Multer's LIMIT_FILE_SIZE surfaces as 413: answer it with the logo's bilingual message. */
@Catch(PayloadTooLargeException)
class LogoTooLargeFilter implements ExceptionFilter {
  catch(_e: PayloadTooLargeException, host: ArgumentsHost): void {
    const err = tableError(RECEIPT_ERRORS, 'logo_too_large');
    host.switchToHttp().getResponse<Response>().status(err.getStatus()).json(err.getResponse());
  }
}

interface UploadedLogo {
  buffer: Buffer;
  size: number;
}

/** `If-None-Match: "a", W/"b"` / `*` holds the ETag? */
function matches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').map((s) => s.trim().replace(/^W\//, '')).some((s) => s === '*' || s === `"${etag}"`);
}

@Controller()
export class CenterLogoController {
  constructor(private readonly settings: SettingsService) {}

  @Put('api/settings/center/logo')
  @Can('settings:center')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseFilters(LogoTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', { storage: multer.memoryStorage(), limits: { fileSize: LOGO_LIMITS.maxBytes, files: 1, fields: 5 } }))
  async upload(@UploadedFile() file: UploadedLogo | undefined): Promise<CenterSettings> {
    assertCan('settings:center');
    if (!file?.buffer?.length) throw tableError(RECEIPT_ERRORS, 'logo_required');
    const checked = checkLogo(file.buffer);
    if (!checked.ok) throw tableError(RECEIPT_ERRORS, checked.code);
    return this.settings.setLogo(file.buffer, checked.image);
  }

  @Delete('api/settings/center/logo')
  @Can('settings:center')
  remove(): Promise<CenterSettings> {
    assertCan('settings:center');
    return this.settings.removeLogo();
  }

  @Public()
  @Get('api/public/center-logo')
  async logo(@Query('v') v: string | undefined, @Headers('if-none-match') ifNoneMatch: string | undefined, @Res() res: Response): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // Phase 8 (P8-A4, docs/PHASE8-APPS-PLAN.md §2.6): a public image any page may show — the «ECMS Pro» app's WebView
    // (capacitor://localhost, https://localhost) included, whose <img> helmet's `same-origin` default would block
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // a revalidation needs only the etag: the bytes (up to 300 KB) are read just for a 200
    const meta = await this.settings.getLogoMeta();
    if (meta && matches(ifNoneMatch, meta.etag)) {
      res.setHeader('ETag', `"${meta.etag}"`);
      res.setHeader('Cache-Control', v === meta.etag ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.status(304).end();
      return;
    }
    const row = meta && (await this.settings.getLogo());
    if (!row) {
      res.setHeader('Cache-Control', 'no-cache');
      throw tableError(RECEIPT_ERRORS, 'logo_not_found');
    }
    res.setHeader('ETag', `"${row.etag}"`);
    res.setHeader('Cache-Control', v === row.etag ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.status(200).type(row.mime).setHeader('Content-Length', String(row.data.length));
    res.end(row.data);
  }
}
