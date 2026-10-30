/**
 * The platform setting `desktop_release` (D1; @ecms/shared desktop.ts, the console's «تطبيق ECMS Pro»): the app's minimum
 * version (platform/app-public/desktop-version.controller.ts) and the web app's download links (BootResponse.desktopDownloads,
 * boot.controller.ts). Read once per process a minute; the saving process forgets it at once.
 */
import { MOBILE_LIMITS, type DesktopReleaseSetting } from '@ecms/shared';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { platformDb } from '../db/platform-db.js';

let cached: { at: number; value: DesktopReleaseSetting } | null = null;
let inflight: Promise<DesktopReleaseSetting | null> | null = null;

/** `desktop_release` (cached a minute), or null when it cannot be read (not cached). Never throws. */
export async function desktopReleaseSetting(): Promise<DesktopReleaseSetting | null> {
  if (cached && Date.now() - cached.at < MOBILE_LIMITS.settingsCacheSec * 1000) return cached.value;
  inflight ??= getSetting('desktop_release', platformDb())
    .then((value) => {
      cached = { at: Date.now(), value };
      return value;
    })
    .catch(() => null)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Forget the cached setting (the console's save; tests). */
export function invalidateDesktopReleaseSetting(): void {
  cached = null;
}

/** BootResponse.desktopDownloads: absent unless the console switched the links on (and on any read failure). */
export const desktopBootFlag = async (): Promise<true | undefined> => ((await desktopReleaseSetting())?.downloads === true ? true : undefined);
