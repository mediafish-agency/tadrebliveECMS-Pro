import { learningAvailableFor, type LearningEntitlementFlags, type LearningPlatformSetting } from '@ecms/shared';

/**
 * L-C1 + Phase 10 — the console's «التعلّم» availability (platform_settings.learning), pure: does a change take
 * «التعلّم» away from centers that had it (asked first: it stops there at once)?
 *  - 'all'    «جميع المراكز» turned off: every center not on the list loses it;
 *  - 'byPlan' «حسب الباقة» turned on (with «جميع المراكز»): the centers whose plan does not include «التعلّم» (and
 *             that are not listed, nor within «يستمر التعلّم حتى») lose it — the section counts them before asking;
 *  - 'some'   listed centers taken off (one whose plan includes it keeps it while «حسب الباقة» is on);
 *  - 'none'   nobody loses it (only additions, «جميع المراكز» on, «حسب الباقة» off).
 * `ent(id)`: a listed center's entitlements when the section knows them (its plan, the grace); unknown = the worst case
 * (asked). Without `byPlan` on either side the answers are Phase 9's, unchanged.
 */
export type LearningLoss = 'all' | 'byPlan' | 'some' | 'none';
export type EntitlementsOf = (tenantId: number) => LearningEntitlementFlags | null | undefined;

type Availability = Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan'>;

/** What a center's plan may include, from nothing to everything (an unknown center can be any of them). */
export const ENTITLEMENT_CASES: readonly LearningEntitlementFlags[] = [
  { learning: false, video: false },
  { learning: true, video: false },
  { learning: true, video: true },
];
const FULL: LearningEntitlementFlags = { learning: true, video: true };

/** the cases a center's entitlements can be: the known one, else every case */
export const casesOf = (ent: LearningEntitlementFlags | null | undefined): readonly LearningEntitlementFlags[] => (ent ? [ent] : ENTITLEMENT_CASES);

export function learningLosses(prev: Availability, next: Availability, ent?: EntitlementsOf): LearningLoss {
  // a center on neither list: «جميع المراكز» (by plan or not) decides — the id 0 is never a center
  const unlisted = { ...next, tenantIds: [] as number[] };
  const wasUnlisted = { ...prev, tenantIds: [] as number[] };
  const lostUnlisted = (e: LearningEntitlementFlags) => learningAvailableFor(wasUnlisted, 0, e) && !learningAvailableFor(unlisted, 0, e);
  if (lostUnlisted(FULL)) return 'all';
  if (ENTITLEMENT_CASES.some(lostUnlisted)) return 'byPlan';
  const lostListed = prev.tenantIds.some((id) => casesOf(ent?.(id)).some((e) => learningAvailableFor(prev, id, e) && !learningAvailableFor(next, id, e)));
  return lostListed ? 'some' : 'none';
}

/** The same centers in any order (the section's «unsaved» check; features/portal-admin stays lazy: its own copy is there). */
export function sameIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((v, i) => v === y[i]);
}
