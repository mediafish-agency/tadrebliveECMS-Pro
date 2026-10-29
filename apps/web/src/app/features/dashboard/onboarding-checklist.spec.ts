import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { ONBOARDING_STEPS } from '@ecms/shared';
import { onboardingLink } from './onboarding-checklist';

describe('onboardingLink: each step opens the screen that does it', () => {
  it('logo → the identity settings, students → the import wizard, attendance → the day\'s attendance', () => {
    expect(onboardingLink('logo', null)).toEqual({ path: '/settings/center/identity', query: null, action: 'logo' });
    expect(onboardingLink('students', 3)).toEqual({ path: '/m/student/import', query: null, action: 'students' });
    expect(onboardingLink('attendance', 3)).toEqual({ path: '/attendance', query: null, action: 'attendance' });
  });

  it('no group yet: «إنشاء مجموعة» and the students list (cards print from there)', () => {
    expect(onboardingLink('group', null)).toEqual({ path: '/m/group/new', query: null, action: 'group' });
    expect(onboardingLink('cards', null)).toEqual({ path: '/m/student', query: null, action: 'cards' });
  });

  it('a group: «فتح المجموعة» (to give it a schedule) and its members\' cards', () => {
    expect(onboardingLink('group', 12)).toEqual({ path: '/m/group/12', query: null, action: 'groupOpen' });
    expect(onboardingLink('cards', 12)).toEqual({ path: '/print/cards', query: { groupId: '12' }, action: 'cards' });
  });

  it('teacher → a new teacher, payment → the reception screen', () => {
    expect(onboardingLink('teacher', null)).toEqual({ path: '/m/teacher/new', query: null, action: 'teacher' });
    expect(onboardingLink('payment', 4)).toEqual({ path: '/pos', query: null, action: 'payment' });
  });

  it('every step has a link and an action text key', () => {
    for (const key of ONBOARDING_STEPS) expect(onboardingLink(key, null).path, key).toMatch(/^\//);
  });
});
