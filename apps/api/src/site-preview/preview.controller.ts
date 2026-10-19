/**
 * Draft preview (docs/SAAS-DESIGN.md §1.4 item 7, §5.3):
 *   POST /api/platform/cms/pages/:id/preview-token   cms:edit   → CmsPreviewTokenResponse (5 minutes, the editor's iframe)
 *   POST /api/platform/cms/pages/:id/share-link      cms:edit   → CmsPreviewTokenResponse (24 hours, «معاينة على الهاتف»)
 *   POST /api/platform/cms/posts/:id/preview-token   cms:edit   → the same for a blog / help post (its Markdown draft)
 *   POST /api/platform/cms/posts/:id/share-link      cms:edit   → (proposed for routes.ts: API.platform.cms.postPreviewToken
 *                                                                  / postShareLink)
 *   GET  /__preview/:token[?lang=en]                 no sign-in → the draft as HTML, rendered ONLY through the site-kit
 *        seam renderPreviewDocument(): `Content-Security-Policy: sandbox allow-scripts allow-popups; frame-ancestors
 *        'self'`, X-Frame-Options SAMEORIGIN, X-Robots-Tag noindex, Cache-Control no-store, Referrer-Policy no-referrer
 *        (the seam's headers, with these protections enforced: previewResponseHeaders). A bad, expired or foreign token
 *        is a small 404 page with the same protections. The token is redacted from the access logs
 *        (core/http/request-log.ts).
 *        Phase 3 (p3-0): a center page's token (scope `t:<tenantId>`) is answered only on a host of THAT center, by
 *        the CENTER_PREVIEW_RENDERER provider (cms/center/contracts.ts; A5) — the same protections; until A5 provides
 *        it, the 404 page.
 */
import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SITE_SCOPE_PLATFORM, previewPath, siteScopeForTenant, type CmsPreviewTokenResponse } from '@ecms/shared';
import { AnyHost, Can, PlatformApi, Public } from '../auth/decorators.js';
import { CENTER_PREVIEW_RENDERER, type CenterPreviewRenderer } from '../cms/center/contracts.js';
import { CMS_ERRORS, cmsError } from '../cms/errors.js';
import { mediaCdnBase } from '../core/storage/object-store.js';
import { ctx, pconn } from '../core/tenancy/tenant-context.js';
import { cmsPages, cmsPosts } from '../db/platform.schema.js';
import { platformAuditLog } from '../platform/audit.js';
import { renderPreviewDocument } from '../site-kit/api.js';
import { previewResponseHeaders } from './preview-headers.js';
import { PreviewService, previewShareUrl } from './preview.service.js';
import { mintPreviewToken, previewKey, verifyPreviewToken, type PreviewTarget, type PreviewTokenKind } from './preview-token.js';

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
@Controller('api/platform/cms')
export class PreviewTokenController {
  @Post('pages/:id/preview-token')
  @Can('cms:edit')
  @HttpCode(200)
  editorToken(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint('page', id, 'editor');
  }

  @Post('pages/:id/share-link')
  @Can('cms:edit')
  @HttpCode(200)
  shareLink(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint('page', id, 'share');
  }

  @Post('posts/:id/preview-token')
  @Can('cms:edit')
  @HttpCode(200)
  postEditorToken(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint('post', id, 'editor');
  }

  @Post('posts/:id/share-link')
  @Can('cms:edit')
  @HttpCode(200)
  postShareLink(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint('post', id, 'share');
  }

  private async mint(target: PreviewTarget, id: number, kind: PreviewTokenKind): Promise<CmsPreviewTokenResponse> {
    const key = previewKey();
    if (!key) throw cmsError('cms_key_missing');
    const table = target === 'page' ? cmsPages : cmsPosts;
    const [row] = await pconn().select({ id: table.id }).from(table).where(eq(table.id, id));
    if (!row) throw cmsError('cms_not_found');
    const { token, expiresAt } = mintPreviewToken({ scope: SITE_SCOPE_PLATFORM, target, id, kind }, new Date(), key);
    // a share link opens the draft to whoever holds it for 24 hours: who made one is recorded (never the token)
    if (kind === 'share') void platformAuditLog(`cms.${target}.share_link`, null, { [`${target}Id`]: id, expiresAt: expiresAt.toISOString() });
    // the editor's frame stays same-origin (the editor only frames `/__preview/<token>`); a share link names the console
    // origin once there is one (Phase 7, previewShareUrl)
    return { token, url: kind === 'share' ? previewShareUrl(token) : previewPath(token), expiresAt: expiresAt.toISOString() };
  }
}

// Phase 7 (§A.4): the preview answers the console's host and the centers' (and the platform host while it is the
// console's too) — never the marketing surface: the one release of @SiteSafe for old share links is over (P7-Q), and
// Caddy's (platform_marketing) answers /__preview/* itself. Share links are built on the console origin
// (preview.service.ts previewShareUrl).
@AnyHost()
@Public()
@Controller('__preview')
export class PreviewController {
  constructor(private readonly preview: PreviewService, private readonly modules: ModuleRef) {}

  @Get(':token')
  async render(@Param('token') token: string, @Query('lang') lang: string | undefined, @Res() res: Response): Promise<void> {
    const key = previewKey();
    if (!key) return notFoundPage(res, 503);
    const claims = verifyPreviewToken(token, new Date(), key);
    if (!claims) return notFoundPage(res);
    const wanted = lang === 'en' ? 'en' : lang === 'ar' ? 'ar' : null;
    // a center page (Phase 3) previews on a host of its own center only: never on the platform or another center
    const c = ctx();
    if (claims.scope !== SITE_SCOPE_PLATFORM) {
      if (c.kind !== 'tenant' || !c.tenant || claims.scope !== siteScopeForTenant(c.tenant.id) || claims.target !== 'page') return notFoundPage(res);
      const renderer = this.centerRenderer();
      const out = renderer ? await renderer.render(claims.id, wanted) : null;
      if (!out) return notFoundPage(res);
      res.status(out.status).set(previewResponseHeaders(out.headers)).send(out.html);
      return;
    }
    // a platform page previews on the platform host only
    if (c.kind !== 'platform') return notFoundPage(res);
    const input = claims.target === 'page' ? await this.preview.input(pconn(), claims.id, wanted) : await this.preview.postInput(pconn(), claims.id, wanted);
    if (!input) return notFoundPage(res);
    // Phase 5: the draft's images through the media CDN while the media live on Spaces (as ecms-site links them)
    const out = renderPreviewDocument({ ...input, mediaBase: mediaCdnBase() });
    res.status(out.status).set(previewResponseHeaders(out.headers)).send(out.html);
  }

  /** A5's provider (cms/center/contracts.ts), when registered; resolved lazily so no module imports the other. */
  private centerRenderer(): CenterPreviewRenderer | null {
    try {
      return this.modules.get<CenterPreviewRenderer>(CENTER_PREVIEW_RENDERER, { strict: false });
    } catch {
      return null;
    }
  }
}
