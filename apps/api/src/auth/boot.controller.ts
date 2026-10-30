/**
 * GET /api/boot — which host this is (platform console or a center), the center's public branding, and its access mode
 * (`tenants.access`: full | read_only | billing_only — the SPA starts the minimal paywall shell in billing_only).
 * Subscription details come from the owner-only GET /api/subscription.
 * Phase 3 (p3-0): `siteEnabled` = the center's website is switched on (`site_settings.enabled`): the SPA then makes
 * `/admin` its staff entry (landing.ts staffEntryHref). Off (the default, and any read failure): nothing changes.
 * Phase 4 (p4-0): `portal` = {available, enabled} of the student and guardian portal (portal/portal-state.ts: the
 * platform's availability first — one platform read; the center's switch only when available). Both false by default
 * and on any read failure: the staff app then shows nothing of the portal. `?portal=1` (API.bootPortal, the startup of a
 * `/portal/**` page) adds `portalConfig` (portal/portal-config.ts, = GET API.portal.auth.config) while the portal is OPEN:
 * the portal then starts with one call; a closed portal, or any failure building it, leaves it out.
 * Phase 5 (wa-0): `whatsapp` = the center's WhatsApp Business flags (whatsapp/wa-state.ts) — ABSENT while the platform
 * has not made it available (one platform read; nothing else read, and the answer is exactly as before); `mediaBase` =
 * the media CDN origin while MEDIA_STORAGE=spaces (core/storage/object-store.ts mediaCdnBase), absent with local storage.
 * The portal's `otp.available` asks OtpService.deliveryAvailableFor(center) (the central route, or — once M2 registers
 * OTP_CENTER_ROUTE — the center's own number).
 * Phase 9 (p9-0): `learning` = «التعلّم»'s flags (learning/learning-state.ts) — ABSENT while the platform has not made it
 * available (one platform read; nothing else read, and the answer is exactly as before): {available, video, app}.
 * Phase 8 (p8-0): `app` = the «ECMS Pro» app's flags {mobile, push} and `primaryHost` = the center's own subdomain
 * (cms/center/canonical.ts slugHost) — BOTH ABSENT while the platform setting `apps.mobile` does not list the center
 * (auth/apps-state.ts: one cached platform read; the answer is then byte for byte the one before Phase 8).
 * Phase 7 (docs/PHASE7-PLAN.md §A.2): on the platform's hosts, once CONSOLE_HOST is set, `surface` (console | site |
 * both), `siteOrigin` and `consoleOrigin` — the SPA restores no session on `site` and sends its console routes to the
 * console origin. Without CONSOLE_HOST, and on center hosts always, the answer is exactly the one before. Answered on
 * the marketing host after the move too (@SiteSafe).
 * D1 (desktop.ts): `desktopDownloads` = the platform setting `desktop_release.downloads`, on every host: ABSENT while off.
 */
import { readFileSync } from 'node:fs';
import { Controller, Get, Optional, Query } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { SkipThrottle } from '@nestjs/throttler';
import { renderableLogo, type BootResponse, type TenantPublicInfo } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { consoleOrigin, siteOrigin } from '../core/tenancy/console-host.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { centerSettings, siteSettings } from '../db/tenant.schema.js';
import { AnyHost, Public, SiteSafe } from './decorators.js';
import { OtpService } from '../commerce/otp/otp.service.js';
import { mediaCdnBase } from '../core/storage/object-store.js';
import { portalAuthConfig } from '../portal/portal-config.js';
import { portalState } from '../portal/portal-state.js';
import { waBootFlags, waState } from '../whatsapp/wa-state.js';
import { learningBootFlags, learningState } from '../learning/learning-state.js';
import { slugHost } from '../cms/center/canonical.js';
import { appBoot } from './apps-state.js';
import { desktopBootFlag } from './desktop-state.js';

function readVersion(): string {
  if (process.env.ECMS_VERSION) return process.env.ECMS_VERSION;
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ?? 'dev';
  } catch {
    return 'dev';
  }
}
const VERSION = readVersion();

@Controller('api')
export class BootController {
  constructor(@Optional() private readonly moduleRef?: ModuleRef) {}

  @Public()
  @AnyHost()
  @SiteSafe()
  @SkipThrottle()
  @Get('boot')
  async boot(@Query('portal') withPortal?: string): Promise<BootResponse> {
    const c = ctx();
    const mediaBase = mediaCdnBase();
    // D1: absent unless the console switched the web app's «تطبيق الكمبيوتر» links on
    const desktopDownloads = await desktopBootFlag();
    const base = { platformHost: env().PLATFORM_HOST, version: VERSION, ...(mediaBase ? { mediaBase } : {}), ...(desktopDownloads ? { desktopDownloads } : {}) };
    if (c.kind !== 'tenant' || !c.tenant || !c.db) {
      // Phase 7: the surface and both origins on the platform's hosts, only once the console has a host of its own —
      // without CONSOLE_HOST the answer is byte for byte the one before (the SPA then reads `both` and its own origin)
      const console = consoleOrigin();
      const p7 = console ? { surface: c.surface ?? 'both', siteOrigin: siteOrigin(), consoleOrigin: console } : {};
      return { kind: 'platform', tenant: null, ...base, ...p7 };
    }
    const t = c.tenant;
    const [s] = await c.db.select({ nameAr: centerSettings.nameAr, nameEn: centerSettings.nameEn, logoUrl: centerSettings.logoUrl, brand: centerSettings.brand })
      .from(centerSettings).where(eq(centerSettings.id, 1)).limit(1);
    // fail-closed to today's behaviour: a missing row (or any error) is "no website"
    const [site] = await c.db.select({ enabled: siteSettings.enabled }).from(siteSettings).where(eq(siteSettings.id, 1)).limit(1).catch(() => []);
    const portal = await portalState(c.db, t);
    const whatsapp = waBootFlags(await waState(c.db, t));
    // Phase 9: absent while the platform has not made learning available (one platform read; nothing else read then)
    const learning = learningBootFlags(await learningState(c.db, t));
    // Phase 8: absent (and so is primaryHost) while `apps.mobile` does not list the center
    const app = await appBoot(t.id);
    const tenant: TenantPublicInfo = {
      id: t.id, slug: t.slug, nameAr: s?.nameAr ?? t.nameAr, nameEn: s?.nameEn ?? t.nameEn,
      // only the uploaded logo (a same-origin path): the CSP blocks a link to another site anyway
      logoUrl: renderableLogo(s?.logoUrl), brand: s?.brand ?? null, status: t.status,
    };
    const portalConfig = withPortal === '1' && portal.open && portal.settings
      ? await portalAuthConfig(c.db, t, portal.settings, await this.otpAvailable(t.id)).catch(() => undefined)
      : undefined;
    return {
      kind: 'tenant', tenant, ...base, access: t.access, siteEnabled: site?.enabled === true,
      portal: { available: portal.available, enabled: portal.enabled },
      ...(portalConfig ? { portalConfig } : {}),
      ...(whatsapp ? { whatsapp } : {}),
      ...(learning ? { learning } : {}),
      ...(app ? { app, primaryHost: slugHost(t) } : {}),
    };
  }

  /** OtpService.deliveryAvailableFor(center) (found lazily: AuthModule does not import commerce); false without it. */
  private async otpAvailable(tenantId: number): Promise<boolean> {
    try {
      return (await this.moduleRef?.get(OtpService, { strict: false }).deliveryAvailableFor(tenantId)) ?? false;
    } catch {
      return false;
    }
  }
}
