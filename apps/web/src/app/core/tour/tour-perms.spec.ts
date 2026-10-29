import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, normalizeTourState, tourStepsFor, type PermUser, type TourDef, type TourFeature, type TourViewer } from '@ecms/shared';
import { navCan } from '../layout/menu';
import { DASHBOARD_TOUR } from './defs/dashboard';
import { FORM_STUDENT_TOUR, FORM_TOUR, LIST_TOUR } from './defs/engine';
import { STAFF_TOURS } from './defs';
import { POS_TOUR } from './defs/pos';
import { TASK_TOURS } from './defs/tasks';
import { WELCOME_TOUR } from './defs/welcome';
import { TASK_START, composeTour, surfaceOf } from './tour-engine';

/** A user with one seeded role (the owner: is_owner, every permission). */
const user = (role: string): PermUser => {
  if (role === 'owner') return { isOwner: true, roles: ['owner'], perms: ['*'] };
  const r = SEEDED_ROLES.find((x) => x.key === role)!;
  return { isOwner: false, roles: [role], perms: r.permissions };
};
const viewer = (role: string, over: Partial<TourViewer> = {}): TourViewer => {
  const u = user(role);
  return { can: navCan(u), isOwner: u.isOwner, features: new Set<TourFeature>(['website', 'lms']), phone: false, ...over };
};
const steps = (def: TourDef, v: TourViewer) => tourStepsFor(def.steps, v).map((s) => s.id);

describe('«الجولة الإرشادية»: the steps each role gets', () => {
  it('welcome — owner: every section, «ابدأ مركزك»; the inbox and «التعلّم» only with their features', () => {
    expect(steps(WELCOME_TOUR, viewer('owner'))).toEqual([
      'hello', 'nav-pos', 'nav-students', 'nav-groups', 'nav-finance', 'nav-books', 'nav-master', 'nav-lms', 'nav-admin', 'favorites', 'notifications', 'display',
      'account', 'help', 'setup',
    ]);
    const all = steps(WELCOME_TOUR, viewer('owner', { features: new Set<TourFeature>(['chat', 'learning']) }));
    expect(all).toContain('nav-chat');
    expect(all).toContain('nav-learning');
  });

  it('welcome — a secretary: no finance, no administration (settings), no owner setup', () => {
    const s = steps(WELCOME_TOUR, viewer('secretary'));
    expect(s).not.toContain('nav-finance');
    expect(s).not.toContain('nav-admin');
    expect(s).not.toContain('setup');
    expect(s).toEqual(expect.arrayContaining(['nav-pos', 'nav-students', 'nav-groups', 'nav-master']));
  });

  it('welcome — admin and accountant see finance; the accountant no administration', () => {
    expect(steps(WELCOME_TOUR, viewer('admin'))).toEqual(expect.arrayContaining(['nav-finance', 'nav-admin']));
    const acc = steps(WELCOME_TOUR, viewer('accountant'));
    expect(acc).toContain('nav-finance');
    expect(acc).not.toContain('nav-admin');
  });

  it('welcome — an assistant and a teacher-limited user: never money, master data, LMS or settings', () => {
    for (const role of ['assistant', 'teacher']) {
      const s = steps(WELCOME_TOUR, viewer(role));
      for (const no of ['nav-finance', 'nav-master', 'nav-lms', 'nav-admin', 'setup']) expect(s, `${role} ${no}`).not.toContain(no);
      // «الكتب والمذكرات»: never a teacher-limited user's (navCan)
      if (role === 'teacher') expect(s).not.toContain('nav-books');
      expect(s, role).toEqual(expect.arrayContaining(['hello', 'nav-pos', 'nav-students', 'nav-groups', 'help']));
    }
  });

  it('the dashboard: money steps for the finance users only, never for a teacher', () => {
    expect(steps(DASHBOARD_TOUR, viewer('owner'))).toEqual(['hello', 'kpis', 'quick', 'onboarding', 'sessions', 'overdue', 'chart']);
    expect(steps(DASHBOARD_TOUR, viewer('admin'))).not.toContain('onboarding');
    for (const role of ['teacher', 'assistant']) {
      const s = steps(DASHBOARD_TOUR, viewer(role));
      expect(s).not.toContain('overdue');
      expect(s).not.toContain('chart');
    }
    expect(steps(DASHBOARD_TOUR, viewer('accountant'))).toContain('chart');
  });

  it('the student page: dues and «تحصيل دفعة» never for a teacher; enrolling for those who may', () => {
    const t = steps(FORM_STUDENT_TOUR, viewer('teacher'));
    expect(t).not.toContain('due');
    expect(t).not.toContain('collect');
    expect(t).not.toContain('enroll');
    expect(steps(FORM_STUDENT_TOUR, viewer('secretary'))).toEqual(['header', 'card', 'due', 'tabs', 'enroll', 'collect']);
    expect(steps(FORM_STUDENT_TOUR, viewer('accountant'))).toEqual(['header', 'card', 'due', 'tabs', 'collect']);
  });

  it('the POS: collecting for payment:collect; the tabs for attendance / marks', () => {
    expect(steps(POS_TOUR, viewer('secretary'))).toContain('collect');
    expect(steps(POS_TOUR, viewer('assistant'))).not.toContain('collect');
    expect(steps(POS_TOUR, viewer('assistant'))).toContain('tabs');
    expect(steps(POS_TOUR, viewer('accountant'))).not.toContain('tabs');
    // «الكتب» and «بيع سريع» (tour-int): book:sell — the secretary and the assistant, never the accountant
    expect(steps(POS_TOUR, viewer('secretary'))).toEqual(expect.arrayContaining(['books', 'quickSale']));
    expect(steps(POS_TOUR, viewer('accountant'))).not.toContain('books');
  });

  it('lists and phones: the table steps on a desk, the cards step on a phone', () => {
    expect(steps(LIST_TOUR, viewer('owner'))).toEqual(['intro', 'search', 'filters', 'pin', 'new', 'actions', 'select', 'open']);
    expect(steps(LIST_TOUR, viewer('owner', { phone: true }))).toEqual(['intro', 'search', 'filters', 'pin', 'new', 'actions', 'cards']);
  });

  it('the task tours are the owner\'s', () => {
    for (const t of TASK_TOURS) expect(t.ownerOnly, t.id).toBe(true);
  });
});

describe('«الجولة الإرشادية»: composing and routing', () => {
  const seen = (ids: string[]) => {
    const s = normalizeTourState({ seen: Object.fromEntries(ids.map((id) => [id, { v: 1, s: 'done' }])) });
    return (d: TourDef) => !!s.seen[d.id];
  };

  it('a model\'s form shows the generic form steps first while `form` is unseen, and on replay', () => {
    const first = composeTour(FORM_STUDENT_TOUR, STAFF_TOURS, seen([]), false);
    expect(first.steps.map((s) => s.id)).toEqual([...FORM_TOUR.steps.map((s) => s.id), ...FORM_STUDENT_TOUR.steps.map((s) => s.id)]);
    expect(first.mark.map((d) => d.id)).toEqual(['form-student', 'form']);
    const later = composeTour(FORM_STUDENT_TOUR, STAFF_TOURS, seen(['form']), false);
    expect(later.steps.map((s) => s.id)).toEqual(FORM_STUDENT_TOUR.steps.map((s) => s.id));
    expect(later.mark.map((d) => d.id)).toEqual(['form-student']);
    expect(composeTour(FORM_STUDENT_TOUR, STAFF_TOURS, seen(['form']), true).steps.length).toBe(FORM_TOUR.steps.length + FORM_STUDENT_TOUR.steps.length);
    expect(composeTour(LIST_TOUR, STAFF_TOURS, seen([]), false).mark.map((d) => d.id)).toEqual(['list']);
  });

  it('surfaces: /pos is full screen, everything else the shell', () => {
    expect(surfaceOf('/pos')).toBe('pos');
    expect(surfaceOf('/pos?x=1')).toBe('pos');
    expect(surfaceOf('/posters')).toBe('staff');
    expect(surfaceOf('/m/student')).toBe('staff');
  });

  it('every task tour has a start page, and its first step belongs there', () => {
    for (const t of TASK_TOURS) {
      const start = TASK_START[t.task as keyof typeof TASK_START];
      expect(start, t.id).toBeTypeOf('function');
      expect(t.steps[0]!.at, t.id).toBeTruthy();
    }
    expect(TASK_START.cards(7)).toBe('/m/group/7');
    expect(TASK_START.cards(null)).toBe('/m/group');
  });
});
