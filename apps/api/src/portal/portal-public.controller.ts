/**
 * The portal's two public reads (p4-0, the lead's; complete): what the SPA needs before anyone signs in. Both are
 * @PortalPublic(): 404 `portal_disabled` while the portal is closed (the SPA shows «البوابة غير مفعّلة لهذا المركز»).
 *   GET API.portal.auth.config   → PortalAuthConfig (portal-config.ts: name, logo, the website's theme tokens, how to sign
 *                                  in; BootResponse.portalConfig carries the same on `/api/boot?portal=1`)
 *   GET API.portal.auth.manifest → PortalWebManifest (application/manifest+json): «إضافة إلى الشاشة الرئيسية»
 */
import { Controller, Get, Res } from '@nestjs/common';
import type { PortalAuthConfig, PortalWebManifest } from '@ecms/shared';
import type { Response } from 'express';
import { PortalPublic } from '../auth/decorators.js';
import { OtpService } from '../commerce/otp/otp.service.js';
import { ctx, currentTenant, tdb } from '../core/tenancy/tenant-context.js';
import { portalAuthConfig, portalCenter, portalTheme } from './portal-config.js';
import { portalError } from './portal-http.js';
import { loadPortalSettings } from './portal-state.js';

const PORTAL_TITLE = { ar: 'بوابة الطلاب وأولياء الأمور', en: 'Student and guardian portal' } as const;

@Controller('api/portal/auth')
export class PortalPublicController {
  constructor(private readonly otp: OtpService) {}

  @PortalPublic()
  @Get('config')
  async config(): Promise<PortalAuthConfig> {
    const settings = await loadPortalSettings(tdb());
    if (!settings) throw portalError('portal_disabled');
    return portalAuthConfig(tdb(), ctx().tenant, settings, await this.otp.deliveryAvailableFor(currentTenant().id));
  }

  @PortalPublic()
  @Get('manifest')
  async manifest(@Res({ passthrough: true }) res: Response): Promise<PortalWebManifest> {
    const [center, theme] = await Promise.all([portalCenter(tdb(), ctx().tenant), portalTheme(tdb())]);
    const lang = ctx().lang;
    const name = lang === 'en' ? center.nameEn || center.nameAr : center.nameAr;
    res.type('application/manifest+json');
    return {
      name: `${name} — ${PORTAL_TITLE[lang]}`,
      short_name: name.length <= 30 ? name : `${name.slice(0, 29)}…`,
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      start_url: '/portal',
      scope: '/portal',
      display: 'standalone',
      theme_color: theme.primary,
      background_color: theme.surface,
      icons: [
        ...(center.logoUrl ? [{ src: center.logoUrl, sizes: 'any', purpose: 'any', ...logoType(center.logoUrl) }] : []),
        { src: '/brand/mark-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/brand/mark-512.png', sizes: '512x512', type: 'image/png' },
      ],
    };
  }
}

/** The manifest icon type of the center's logo path (a stored logo is PNG, JPEG or WebP; SVG never). */
function logoType(url: string): { type?: string } {
  const path = url.split('?')[0]!.toLowerCase();
  if (path.endsWith('.png')) return { type: 'image/png' };
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return { type: 'image/jpeg' };
  if (path.endsWith('.webp')) return { type: 'image/webp' };
  return {};
}
