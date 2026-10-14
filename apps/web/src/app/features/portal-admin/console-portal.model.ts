/**
 * OWNER: W7 (Phase 4). The console's «بوابة الطلاب وأولياء الأمور» availability (platform_settings.portal), pure: does a
 * change take the portal away from centers that had it (asked first: their portals close at once)?
 */
import { portalAvailableFor, type PortalPlatformSetting } from '@ecms/shared';

/**
 * 'all' = «جميع المراكز» turned off: every center not on the list loses the portal; 'some' = listed centers taken off
 * (while «جميع المراكز» stays off); 'none' = nobody loses it (only additions, or «جميع المراكز» on).
 */
export function availabilityLosses(prev: PortalPlatformSetting, next: PortalPlatformSetting): 'all' | 'some' | 'none' {
  if (next.allCenters) return 'none';
  if (prev.allCenters) return 'all';
  return prev.tenantIds.some((id) => !portalAvailableFor(next, id)) ? 'some' : 'none';
}

/** The same ids, whatever the order. */
export function sameIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((v, i) => v === y[i]);
}
