/**
 * PortalAuthConfig — what the portal's SPA needs before anyone signs in (the lead's; docs/CONTRACTS.md «Phase 4»): the
 * center's name and logo, the website's theme tokens, how to sign in. One builder for its two readers:
 *   GET API.portal.auth.config            (PortalPublicController, @PortalPublic: 404 portal_disabled while closed);
 *   GET API.bootPortal (/api/boot?portal=1) (BootController: BootResponse.portalConfig, only while the portal is OPEN —
 *                                          the portal's startup then needs one call instead of two in a row).
 */
import { API, OTP_LIMITS, PORTAL_PRIVACY_NOTICE, renderableLogo, resolveCenterTheme, type CenterThemeTokens, type PortalAuthConfig } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { centerSettings, siteSettings } from '../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../db/types.js';
import type { PortalSettingsRow } from './contracts.js';

/** The config of an open portal (`otpAvailable`: OtpService.deliveryAvailableFor(center)). */
export async function portalAuthConfig(
  conn: TenantConn, tenant: Pick<TenantRecord, 'nameAr' | 'nameEn'> | null, settings: PortalSettingsRow, otpAvailable: boolean,
): Promise<PortalAuthConfig> {
  const [center, theme, otp] = await Promise.all([portalCenter(conn, tenant), portalTheme(conn), getSetting('otp')]);
  return {
    center,
    theme,
    otp: {
      available: otpAvailable, smsFallback: settings.smsFallback, codeLength: OTP_LIMITS.codeLength,
      resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: otp.ttlSec,
    },
    allowStudents: settings.allowStudents,
    allowGuardians: settings.allowGuardians,
    privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version,
    manifestUrl: API.portal.auth.manifest,
  };
}

/** The center's names and its uploaded logo (center_settings; the tenant record's names when the row is missing). */
export async function portalCenter(conn: TenantConn, t: Pick<TenantRecord, 'nameAr' | 'nameEn'> | null): Promise<PortalAuthConfig['center']> {
  const [s] = await conn.select({ nameAr: centerSettings.nameAr, nameEn: centerSettings.nameEn, logoUrl: centerSettings.logoUrl })
    .from(centerSettings).where(eq(centerSettings.id, 1)).limit(1);
  return { nameAr: s?.nameAr ?? t?.nameAr ?? '', nameEn: s?.nameEn ?? t?.nameEn ?? null, logoUrl: renderableLogo(s?.logoUrl) };
}

/** The center's website theme (site_settings, Phase 3) — the default «إشارة» when it never chose one or the row is missing. */
export async function portalTheme(conn: TenantConn): Promise<CenterThemeTokens> {
  const [s] = await conn.select({ key: siteSettings.themeKey, tokens: siteSettings.tokens }).from(siteSettings).where(eq(siteSettings.id, 1)).limit(1)
    .catch(() => []);
  try {
    return resolveCenterTheme(s?.key ?? 'signal', s?.tokens ?? null);
  } catch {
    return resolveCenterTheme('signal');
  }
}
