import { learningAvailableFor, type LearningPlatformSetting } from '@ecms/shared';

/**
 * L-C1 — the console's «التعلّم» availability (platform_settings.learning), pure: does a change take «التعلّم» away from
 * centers that had it (asked first: it stops there at once)? 'all' = «جميع المراكز» turned off: every center not on the
 * list loses it; 'some' = listed centers taken off; 'none' = nobody loses it (only additions, or «جميع المراكز» on).
 */
export function learningLosses(prev: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds'>, next: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds'>): 'all' | 'some' | 'none' {
  if (next.allCenters) return 'none';
  if (prev.allCenters) return 'all';
  return prev.tenantIds.some((id) => !learningAvailableFor(next, id)) ? 'some' : 'none';
}

/** The same centers in any order (the section's «unsaved» check; features/portal-admin stays lazy: its own copy is there). */
export function sameIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((v, i) => v === y[i]);
}
