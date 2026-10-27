import { describe, expect, it } from 'vitest';
import { ONBOARDING_STEPS, onboardingStateOf, type OnboardingFacts, type OnboardingStepKey } from '../src/onboarding.js';
import { API } from '../src/routes.js';
import { TID } from '../src/testids.js';

const none = Object.fromEntries(ONBOARDING_STEPS.map((k) => [k, false])) as Record<OnboardingStepKey, boolean>;
const facts = (over: Partial<OnboardingFacts> = {}): OnboardingFacts => ({ done: { ...none }, groupId: null, dismissed: false, completed: false, ...over });

describe('onboardingStateOf: «ابدأ مركزك خطوة بخطوة»', () => {
  it('the copy deck\'s seven steps, in its order (teacher and payment since the guided tours)', () => {
    expect(ONBOARDING_STEPS).toEqual(['logo', 'teacher', 'group', 'students', 'cards', 'attendance', 'payment']);
  });

  it('a new eligible center: visible, nothing done, the steps in order', () => {
    expect(onboardingStateOf(facts(), true)).toEqual({
      visible: true, hiddenBy: null, groupId: null,
      steps: ONBOARDING_STEPS.map((key) => ({ key, done: false })),
    });
  });

  it('each step follows its fact; the group to open passes through', () => {
    const s = onboardingStateOf(facts({ done: { ...none, logo: true, group: true }, groupId: 7 }), true);
    expect(s.steps.filter((x) => x.done).map((x) => x.key)).toEqual(['logo', 'group']);
    expect(s).toMatchObject({ visible: true, hiddenBy: null, groupId: 7 });
  });

  it('hidden for an established (founding) center, whatever its data', () => {
    expect(onboardingStateOf(facts(), false)).toMatchObject({ visible: false, hiddenBy: 'established' });
    expect(onboardingStateOf(facts({ dismissed: true }), false).hiddenBy).toBe('established');
  });

  it('hidden once the owner hid it, even with steps left', () => {
    expect(onboardingStateOf(facts({ dismissed: true, done: { ...none, logo: true } }), true)).toMatchObject({ visible: false, hiddenBy: 'dismissed' });
  });

  it('hidden once every step is done — and for good: data deleted later does not bring it back', () => {
    const all = Object.fromEntries(ONBOARDING_STEPS.map((k) => [k, true])) as Record<OnboardingStepKey, boolean>;
    expect(onboardingStateOf(facts({ done: all }), true)).toMatchObject({ visible: false, hiddenBy: 'complete' });
    expect(onboardingStateOf(facts({ done: { ...all, students: false }, completed: true }), true)).toMatchObject({ visible: false, hiddenBy: 'complete' });
  });

  it('routes and test ids', () => {
    expect(API.onboarding).toEqual({ state: '/api/onboarding', dismiss: '/api/onboarding/dismiss', cardsPrinted: '/api/onboarding/cards-printed' });
    expect(TID.onboarding.step('logo')).toBe('onboarding-step-logo');
    expect(TID.onboarding.showMe('payment')).toBe('onboarding-show-me-payment');
  });
});
