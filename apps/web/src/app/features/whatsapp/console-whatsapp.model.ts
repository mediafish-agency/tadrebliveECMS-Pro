/**
 * OWNER: W1 (Phase 5). The console's «واتساب للأعمال» availability (platform_settings.whatsapp), pure: does a change take
 * WhatsApp Business away from centers that had it (asked first: they go back to wa.me + the central codes at once)?
 */
import { whatsappAvailableFor, type WhatsappPlatformSetting } from '@ecms/shared';

/**
 * 'all' = «جميع المراكز» turned off: every center not on the list loses it; 'some' = listed centers taken off (while
 * «جميع المراكز» stays off); 'none' = nobody loses it (only additions, or «جميع المراكز» on).
 */
export function waAvailabilityLosses(prev: WhatsappPlatformSetting, next: WhatsappPlatformSetting): 'all' | 'some' | 'none' {
  if (next.allCenters) return 'none';
  if (prev.allCenters) return 'all';
  return prev.tenantIds.some((id) => !whatsappAvailableFor(next, id)) ? 'some' : 'none';
}

/** The same ids, whatever the order. */
export function sameIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((v, i) => v === y[i]);
}
