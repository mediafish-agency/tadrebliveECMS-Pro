/**
 * The platform setting `app_release` for the gate's step 4 (auth/guards/mobile-gate.guard.ts, `versionGate` routes:
 * the sign-ins). Read once per process every MOBILE_LIMITS.settingsCacheSec (60 s), de-duplicated. FAIL-OPEN: a read
 * error reads as «no minimum» (appVersionStatus answers `ok` for anything missing or malformed) — an outage or a typo
 * must never lock users out (the moodleapp lesson); the console's save reaches every process within a minute.
 */
import { DEFAULT_PLATFORM_SETTINGS, MOBILE_LIMITS, appVersionStatus, type AppReleaseSetting, type MobileClient } from '@ecms/shared';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { platformDb } from '../../db/platform-db.js';

let cached: { at: number; value: AppReleaseSetting } | null = null;
let inflight: Promise<AppReleaseSetting> | null = null;

export async function appReleaseSetting(): Promise<AppReleaseSetting> {
  if (cached && Date.now() - cached.at < MOBILE_LIMITS.settingsCacheSec * 1000) return cached.value;
  inflight ??= getSetting('app_release', platformDb())
    .then((value) => {
      cached = { at: Date.now(), value };
      return value;
    })
    .catch(() => structuredClone(DEFAULT_PLATFORM_SETTINGS.app_release))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Tests; a console save of `app_release` may call it too. */
export function invalidateAppReleaseSetting(): void {
  cached = null;
}

/** The client's version is below its platform's `min` (426 app_update_required). */
export async function belowMinimum(client: MobileClient): Promise<boolean> {
  const rel = await appReleaseSetting();
  return appVersionStatus(rel[client.platform], client.version) === 'force';
}
