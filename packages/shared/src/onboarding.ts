/**
 * «ابدأ مركزك في خمس خطوات» — the onboarding checklist on a new center's home page (docs/SAAS-DESIGN.md §5.4 step 4:
 * after the handoff the owner lands on it; the texts are the copy deck's, docs/design/copy/signup.md). The center
 * owner only (`users.is_owner`). Every step is detected from the center's own data, never ticked by hand:
 *  - `logo`        «أضف شعار مركزك»: an uploaded logo (center_settings.logo_url);
 *  - `students`    «استورد طلابك من ملف إكسل»: any student (imported or added one by one);
 *  - `group`       «أنشئ مجموعة وولّد حصصها»: any session (an active group with a schedule generates them);
 *  - `cards`       «اطبع بطاقات الطلاب»: the cards page's «طباعة» was pressed once (POST API.onboarding.cardsPrinted);
 *  - `attendance`  «سجّل حضور أول حصة»: any attendance mark (or a session marked as taken).
 * Shown to a self-serve center (`tenants.source = 'signup'`) and to any center that is not on the free founding plan
 * (a new console center's trial); hidden for the founding centers (established), once the owner hides it, and for good
 * once every step is done (`completedAt` is kept, so deleting data later never brings it back).
 * Kept in `center_settings.extra.onboarding` ({dismissedAt, dismissedBy, cardsPrintedAt, completedAt}): no migration.
 */

/** The copy deck's order. */
export const ONBOARDING_STEPS = ['logo', 'students', 'group', 'cards', 'attendance'] as const;
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];

/** Why the checklist is not shown (null = it is). */
export type OnboardingHiddenBy = 'established' | 'dismissed' | 'complete';

export interface OnboardingStep {
  key: OnboardingStepKey;
  done: boolean;
}

/** GET API.onboarding.state / POST API.onboarding.dismiss (center host; the owner only, else 403 owner_only). */
export interface OnboardingState {
  /** show the card: an eligible center, not hidden by the owner, not every step done */
  visible: boolean;
  hiddenBy: OnboardingHiddenBy | null;
  /** every step, in ONBOARDING_STEPS order */
  steps: OnboardingStep[];
  /**
   * The group the `group` / `cards` steps open (the one with the most active members, else the newest), or null when
   * the center has none yet (the steps then open «مجموعة جديدة» / the students list).
   */
  groupId: number | null;
}

/** Facts read from the center's database (the pure part of the state: onboardingStateOf). */
export interface OnboardingFacts {
  done: Record<OnboardingStepKey, boolean>;
  groupId: number | null;
  dismissed: boolean;
  /** every step was seen done once (center_settings.extra.onboarding.completedAt) */
  completed: boolean;
}

/**
 * The checklist's state from the center's facts and its kind: `eligible` = a self-serve center, or one not on the free
 * founding plan. Pure (packages/shared/test/onboarding.spec.ts).
 */
export function onboardingStateOf(f: OnboardingFacts, eligible: boolean): OnboardingState {
  const steps = ONBOARDING_STEPS.map((key) => ({ key, done: !!f.done[key] }));
  const complete = f.completed || steps.every((s) => s.done);
  const hiddenBy: OnboardingHiddenBy | null = !eligible ? 'established' : f.dismissed ? 'dismissed' : complete ? 'complete' : null;
  return { visible: hiddenBy === null, hiddenBy, steps, groupId: f.groupId };
}
