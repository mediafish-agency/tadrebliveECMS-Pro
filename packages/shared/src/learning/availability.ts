/**
 * Is «التعلّم» there for a center? (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md D3, D25, §2.5.) Plain TS, any chunk.
 *   available = the platform setting `learning` lists the center (every center, or the listed ones) — the staff see the
 *               menu entry, the settings, the roles editor's permissions;
 *   video     = the platform setting `learning.video` lists it too (protected video, P2; uploads of videos answer 409
 *               learn_video_off otherwise);
 *   open      = available + `lrn_settings.enabled` (which needs the owner's processor addendum, a DB check) + the portal
 *               OPEN (available + enabled + not billing_only): learners see «التعلّم».
 * EVERYTHING SHIPS OFF (D25): the platform setting lists no center by default, so a release changes nothing for any
 * center; clearing it closes «التعلّم» everywhere at once (files and data stay).
 *
 * Phase 10 (saas-plans.ts, docs/PHASE10-PLANS-PLAN.md): the setting's `byPlan` (default false = Phase 9's rule, byte for
 * byte) makes `allCenters` mean «every center whose plan includes it» — the center's entitlements (centerEntitlements:
 * the plan in force, a pending paid plan whose day has come, the grace of the paying Basic centers) decide, and
 * `tenantIds` stays the exception list (a listed center has it whatever its plan: the demo pilot). The same for
 * `video` with the `video` entitlement. With `byPlan` on, a caller that passes no entitlements gets FALSE for an
 * unlisted center (fail closed): every reader goes through the API's learningAvailability(tenantId) (B2).
 */

/** Platform setting `learning` (platform-settings.ts LearningPlatformSettingsSchema). */
export interface LearningPlatformSetting {
  allCenters: boolean;
  tenantIds: number[];
  /** Phase 10: `allCenters` follows the plans (absent / false = every center, Phase 9) */
  byPlan?: boolean;
  video: { allCenters: boolean; tenantIds: number[] };
  worker: { paused: boolean; offPeak: { from: string; to: string }; dayDuty: number; maxQueuedPerCenter: number };
}

/** A center's entitlements as the availability helpers read them (saas-plans.ts CenterEntitlements fits). */
export interface LearningEntitlementFlags {
  learning: boolean;
  video: boolean;
}

export const learningAvailableFor = (s: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan'>, tenantId: number, ent?: LearningEntitlementFlags | null): boolean =>
  s.tenantIds.includes(tenantId) || (s.allCenters && (!s.byPlan || !!ent?.learning));
export const learningVideoFor = (s: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'video' | 'byPlan'>, tenantId: number, ent?: LearningEntitlementFlags | null): boolean =>
  learningAvailableFor(s, tenantId, ent) && (s.video.tenantIds.includes(tenantId) || (s.video.allCenters && (!s.byPlan || !!ent?.video)));
/** Protected video is offered to at least one center (p9b-int: the CMS seed's `video` gate, cms/seed/gates.ts). */
export const learningVideoAny = (s: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'video'>): boolean =>
  s.video.allCenters ? s.allCenters || s.tenantIds.length > 0 : s.video.tenantIds.some((id) => learningAvailableFor(s, id));

/**
 * BootResponse.learning (center hosts): ABSENT while the platform has not made learning available (the boot is then
 * byte for byte the one before Phase 9). Present:
 *   available  always true (the staff menu «التعلّم», the settings, the roles editor's learning permissions);
 *   video      protected video available (P2);
 *   app        the learner area is OPEN (lrn_settings.enabled + the portal open): the portal shell's «التعلّم» entry and
 *              Phase 8's app `learn` tab (D24: Phase 8 reads `boot.learning?.app`).
 */
export interface LearningBootFlags {
  available: true;
  video: boolean;
  app: boolean;
}
