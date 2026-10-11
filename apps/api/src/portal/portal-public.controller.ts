/**
 * The portal's two public reads (p4-0, the lead's; complete): what the SPA needs before anyone signs in. Both are
 * @PortalPublic(): 404 `portal_disabled` while the portal is closed (the SPA shows «البوابة غير مفعّلة لهذا المركز»).
 *   GET API.portal.auth.config   → PortalAuthConfig (name, logo, the website's theme tokens, how to sign in)
 *   GET API.portal.auth.manifest → PortalWebManifest (application/manifest+json): «إضافة إلى الشاشة الرئيسية»
 */
import { Controller, Get, Res } from '@nestjs/common';
import {
  API, OTP_LIMITS, PORTAL_PRIVACY_NOTICE, renderableLogo, resolveCenterTheme, type CenterThemeTokens, type PortalAuthConfig, type PortalWebManifest,
} from '@ecms/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { PortalPublic } from '../auth/decorators.js';
import { OtpService } from '../commerce/otp/otp.service.js';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { ctx, tdb } from '../core/tenancy/tenant-context.js';
import { centerSettings, siteSettings } from '../db/tenant.schema.js';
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
    const [center, theme, otp] = await Promise.all([this.center(), this.theme(), getSetting('otp')]);
    return {
      center,
      theme,
      otp: {
        available: this.otp.deliveryAvailable(), smsFallback: settings.smsFallback, codeLength: OTP_LIMITS.codeLength,
        resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: otp.ttlSec,
      },
      allowStudents: settings.allowStudents,
      allowGuardians: settings.allowGuardians,
      privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version,
      manifestUrl: API.portal.auth.manifest,
    };
  }

  @PortalPublic()
  @Get('manifest')
  async manifest(@Res({ passthrough: true }) res: Response): Promise<PortalWebManifest> {
    const [center, theme] = await Promise.all([this.center(), this.theme()]);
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

  private async center(): Promise<PortalAuthConfig['center']> {
    const [s] = await tdb().select({ nameAr: centerSettings.nameAr, nameEn: centerSettings.nameEn, logoUrl: centerSettings.logoUrl })
      .from(centerSettings).where(eq(centerSettings.id, 1)).limit(1);
    const t = ctx().tenant;
    return { nameAr: s?.nameAr ?? t?.nameAr ?? '', nameEn: s?.nameEn ?? t?.nameEn ?? null, logoUrl: renderableLogo(s?.logoUrl) };
  }

  /** The center's website theme (site_settings, Phase 3) — the default «إشارة» when it never chose one or the row is missing. */
  private async theme(): Promise<CenterThemeTokens> {
    const [s] = await tdb().select({ key: siteSettings.themeKey, tokens: siteSettings.tokens }).from(siteSettings).where(eq(siteSettings.id, 1)).limit(1)
      .catch(() => []);
    try {
      return resolveCenterTheme(s?.key ?? 'signal', s?.tokens ?? null);
    } catch {
      return resolveCenterTheme('signal');
    }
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
