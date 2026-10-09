/**
 * Draft preview (docs/SAAS-DESIGN.md §1.4 item 7):
 *   POST /api/platform/cms/pages/:id/preview-token   cms:edit   → CmsPreviewTokenResponse (5 minutes, the editor's iframe)
 *   POST /api/platform/cms/pages/:id/share-link      cms:edit   → CmsPreviewTokenResponse (24 hours, «معاينة على الهاتف»)
 *   GET  /__preview/:token[?lang=en]                 no sign-in → the draft as HTML, rendered ONLY through the site-kit
 *        seam renderPreviewDocument(): `Content-Security-Policy: sandbox allow-scripts allow-popups; frame-ancestors
 *        'self'`, X-Frame-Options SAMEORIGIN, X-Robots-Tag noindex, Cache-Control no-store, Referrer-Policy no-referrer
 *        (the seam's headers, with these protections enforced: previewResponseHeaders). A bad, expired or foreign token
 *        is a small 404 page with the same protections. The token is redacted from the access logs
 *        (core/http/request-log.ts).
 */
import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SITE_SCOPE_PLATFORM, previewPath, type CmsPreviewTokenResponse } from '@ecms/shared';
import { AnyHost, Can, PlatformApi, Public } from '../auth/decorators.js';
import { CMS_ERRORS, cmsError } from '../cms/errors.js';
import { ctx, pconn } from '../core/tenancy/tenant-context.js';
import { cmsPages } from '../db/platform.schema.js';
import { platformAuditLog } from '../platform/audit.js';
import { renderPreviewDocument } from '../site-kit/api.js';
import { previewResponseHeaders } from './preview-headers.js';
import { PreviewService } from './preview.service.js';
import { mintPreviewToken, previewKey, verifyPreviewToken, type PreviewTokenKind } from './preview-token.js';

/** Headers of every preview answer, the 404 page included (the seam sets the same on a rendered draft). */
const GUARD_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Robots-Tag': 'noindex',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Type': 'text/html; charset=utf-8',
};

function notFoundPage(res: Response, status = 404): void {
  const msg = status === 503 ? CMS_ERRORS.cms_key_missing.message : CMS_ERRORS.cms_preview_invalid.message;
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>ECMS Pro</title></head>'
    + `<body style="font-family:system-ui,sans-serif;padding:2rem;color:#2b2b2b"><p>${msg.ar}</p><p dir="ltr" lang="en">${msg.en}</p></body></html>`;
  res.status(status).set(GUARD_HEADERS).send(html);
}

@PlatformApi()
@Controller('api/platform/cms/pages')
export class PreviewTokenController {
  @Post(':id/preview-token')
  @Can('cms:edit')
  @HttpCode(200)
  editorToken(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint(id, 'editor');
  }

  @Post(':id/share-link')
  @Can('cms:edit')
  @HttpCode(200)
  shareLink(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint(id, 'share');
  }

  private async mint(pageId: number, kind: PreviewTokenKind): Promise<CmsPreviewTokenResponse> {
    const key = previewKey();
    if (!key) throw cmsError('cms_key_missing');
    const [page] = await pconn().select({ id: cmsPages.id }).from(cmsPages).where(eq(cmsPages.id, pageId));
    if (!page) throw cmsError('cms_not_found');
    const { token, expiresAt } = mintPreviewToken({ scope: SITE_SCOPE_PLATFORM, pageId, kind }, new Date(), key);
    // a share link opens the draft to whoever holds it for 24 hours: who made one is recorded (never the token)
    if (kind === 'share') void platformAuditLog('cms.page.share_link', null, { pageId, expiresAt: expiresAt.toISOString() });
    return { token, url: previewPath(token), expiresAt: expiresAt.toISOString() };
  }
}

@AnyHost()
@Public()
@Controller('__preview')
export class PreviewController {
  constructor(private readonly preview: PreviewService) {}

  @Get(':token')
  async render(@Param('token') token: string, @Query('lang') lang: string | undefined, @Res() res: Response): Promise<void> {
    const key = previewKey();
    if (!key) return notFoundPage(res, 503);
    const claims = verifyPreviewToken(token, new Date(), key);
    // a platform page previews on the platform host only (center pages, Phase 3: on their own center's hosts)
    if (!claims || claims.scope !== SITE_SCOPE_PLATFORM || ctx().kind !== 'platform') return notFoundPage(res);
    const input = await this.preview.input(pconn(), claims.pageId, lang === 'en' ? 'en' : lang === 'ar' ? 'ar' : null);
    if (!input) return notFoundPage(res);
    const out = renderPreviewDocument(input);
    res.status(out.status).set(previewResponseHeaders(out.headers)).send(out.html);
  }
}
