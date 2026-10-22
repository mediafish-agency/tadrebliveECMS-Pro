/**
 * The platform setting `apps` of the «ECMS Pro» app (p8-0, the lead's; @ecms/shared mobile.ts AppsPlatformSetting,
 * platform-settings.ts AppsSettingsSchema). The guards read it on EVERY app request (MobileGateGuard; P8-A1's `m:t:` and
 * P8-A2's `m:p:` live checks; the CORS rule of P8-A1), so each process keeps it MOBILE_LIMITS.settingsCacheSec (60 s):
 * unlisting a center reaches every process within a minute, and the saving process at once (the console's save calls
 * invalidateAppsSetting() after its commit: platform/settings/platform-settings.service.ts). Fail-closed: a read error
 * reads as the default (nothing listed) and is not cached.
 */
import { DEFAULT_PLATFORM_SETTINGS, MOBILE_LIMITS, appBootFlags, appsAnyMobile, appsMobileFor, appsPushFor, type AppBootFlags, type AppsPlatformSetting } from '@ecms/shared';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { platformDb } from '../db/platform-db.js';

let cached: { at: number; value: AppsPlatformSetting } | null = null;
let inflight: Promise<AppsPlatformSetting> | null = null;

/** The setting (cached; the default on a read error). Never throws. */
export async function appsSetting(): Promise<AppsPlatformSetting> {
  if (cached && Date.now() - cached.at < MOBILE_LIMITS.settingsCacheSec * 1000) return cached.value;
  inflight ??= getSetting('apps', platformDb())
    .then((value) => {
      cached = { at: Date.now(), value };
      return value;
    })
    .catch(() => structuredClone(DEFAULT_PLATFORM_SETTINGS.apps))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Drop the cached value (after the console saved `apps`; tests). */
export function invalidateAppsSetting(): void {
  cached = null;
}

/** `apps.mobile` lists this center. */
export const appsMobileListed = async (tenantId: number): Promise<boolean> => appsMobileFor(await appsSetting(), tenantId);
/** `apps.mobile` lists at least one center (the marketing host's @MobileApi routes). */
export const appsAnyListed = async (): Promise<boolean> => appsAnyMobile(await appsSetting());
/** Push is on for this center (listed + `apps.push`). */
export const appsPushOn = async (tenantId: number): Promise<boolean> => appsPushFor(await appsSetting(), tenantId);
/** BootResponse.app: absent (undefined) unless the center is listed. */
export const appBoot = async (tenantId: number): Promise<AppBootFlags | undefined> => appBootFlags(await appsSetting(), tenantId);
