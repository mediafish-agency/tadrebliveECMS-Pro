import { describe, expect, it } from 'vitest';
import { mergeUserSettings, normalizeUserSettings } from '../src/api.js';
import {
  TOUR_IDS, autoTourDecision, defineTour, isTourId, tourAllowed, tourForUrl, tourModelOf, tourPathMatches, tourRouteScore, tourSeen,
  tourStateForAccountAge, tourStepsFor, type TourDef, type TourViewer,
} from '../src/tours.js';
import { DEFAULT_TOUR_STATE, TOUR_LIMITS, mergeTourState, normalizeTourState } from '../src/tours-state.js';

const def = (over: Partial<TourDef> & Pick<TourDef, 'id' | 'route'>): TourDef =>
  defineTour({ version: 1, surface: 'staff', kind: 'screen', steps: [{ id: 'a' }], ...over });

const viewer = (over: Partial<TourViewer> = {}): TourViewer => ({ can: () => true, isOwner: false, features: new Set(), phone: false, ...over });

describe('«الجولة الإرشادية»: definitions', () => {
  it('defineTour fills the default keys and keeps explicit ones', () => {
    const d = defineTour({ id: 'list', version: 1, surface: 'staff', kind: 'screen', route: '/m/:model', steps: [{ id: 'search' }, { id: 'intro', title: 'list.intro.title' }] });
    expect(d.steps.map((s) => [s.title, s.text])).toEqual([['list.search.title', 'list.search.text'], ['list.intro.title', 'list.intro.text']]);
  });

  it('TOUR_IDS: unique, tour-id shaped, short', () => {
    expect(new Set(TOUR_IDS).size).toBe(TOUR_IDS.length);
    for (const id of TOUR_IDS) expect(id).toMatch(/^[a-z][a-z0-9-]{0,63}$/);
    expect(TOUR_IDS.length).toBeLessThan(TOUR_LIMITS.seenMax);
    expect(isTourId('welcome')).toBe(true);
    expect(isTourId('nope')).toBe(false);
    expect(isTourId(7)).toBe(false);
  });
});

describe('«الجولة الإرشادية»: routes', () => {
  const list = def({ id: 'list', route: '/m/:model' });
  const form = def({ id: 'form', route: '/m/:model/:id' });
  const student = def({ id: 'form-student', route: '/m/:model/:id', model: 'student' });
  const identity = def({ id: 'settings-identity', route: '/settings/center/identity' });
  const settings = def({ id: 'settings', route: '/settings/center/:section' });
  const marks = def({ id: 'portal-tab-marks', route: '/portal/s/:id?tab=marks', surface: 'portal' });
  const portal = def({ id: 'portal-tab-overview', route: '/portal/s/:id', surface: 'portal' });
  const pos = def({ id: 'pos', route: '/pos', surface: 'pos' });
  const all = [list, form, student, identity, settings, marks, portal, pos];

  it('the most specific definition wins: a literal segment and a model beat a parameter', () => {
    expect(tourForUrl(all, 'staff', '/m/student/12')?.id).toBe('form-student');
    expect(tourForUrl(all, 'staff', '/m/student/new')?.id).toBe('form-student');
    expect(tourForUrl(all, 'staff', '/m/group/12')?.id).toBe('form');
    expect(tourForUrl(all, 'staff', '/m/group?q=x')?.id).toBe('list');
    expect(tourForUrl(all, 'staff', '/settings/center/identity')?.id).toBe('settings-identity');
    expect(tourForUrl(all, 'staff', '/settings/center/finance')?.id).toBe('settings');
    expect(tourForUrl(all, 'portal', '/portal/s/3?tab=marks')?.id).toBe('portal-tab-marks');
    expect(tourForUrl(all, 'portal', '/portal/s/3')?.id).toBe('portal-tab-overview');
    expect(tourForUrl(all, 'pos', '/pos')?.id).toBe('pos');
  });

  it(':id is a record id (digits or new): /m/student/import is not a form', () => {
    expect(tourRouteScore(form, '/m/student/import')).toBeNull();
    expect(tourForUrl(all, 'staff', '/m/student/import')).toBeNull();
  });

  it('surfaces, kinds and lengths never mix', () => {
    expect(tourForUrl(all, 'staff', '/pos')).toBeNull();
    expect(tourForUrl(all, 'portal', '/m/student')).toBeNull();
    expect(tourForUrl([{ ...list, kind: 'task' }], 'staff', '/m/student')).toBeNull();
    expect(tourRouteScore(list, '/m/student/1')).toBeNull();
    expect(tourRouteScore(def({ id: 'dashboard', route: '/' }), '/')).toBe(0);
  });

  it('task paths: :id = digits, * = any segment, queries exact', () => {
    expect(tourPathMatches('/m/group/:id', '/m/group/12')).toBe(true);
    expect(tourPathMatches('/m/group/:id', '/m/group/new')).toBe(false);
    expect(tourPathMatches('/m/student/*', '/m/student/import')).toBe(true);
    expect(tourPathMatches('/m/student/*', '/m/student')).toBe(false);
    expect(tourPathMatches('/pos', '/pos?x=1')).toBe(true);
    expect(tourPathMatches('/portal/s/:id?tab=marks', '/portal/s/3?tab=money')).toBe(false);
    expect(tourModelOf('/m/payment-plan/3?x=1')).toBe('payment-plan');
    expect(tourModelOf('/attendance')).toBeNull();
  });
});

describe('«الجولة الإرشادية»: who sees what', () => {
  const tour = defineTour({
    id: 'welcome', version: 1, surface: 'staff', kind: 'welcome', route: '/',
    steps: [
      { id: 'all' },
      { id: 'money', perms: ['report:finance'] },
      { id: 'either', perms: ['site:edit', 'users:manage'] },
      { id: 'owner', ownerOnly: true },
      { id: 'chat', features: ['chat'] },
      { id: 'desk', phone: 'skip' },
      { id: 'phone', phone: 'only' },
    ],
  });
  const ids = (v: TourViewer) => tourStepsFor(tour.steps, v).map((s) => s.id);

  it('permissions are any-of, features all-of, owner-only and phone variants', () => {
    expect(ids(viewer({ can: () => false }))).toEqual(['all', 'desk']);
    expect(ids(viewer({ can: (p) => p === 'users:manage' }))).toEqual(['all', 'either', 'desk']);
    expect(ids(viewer({ isOwner: true, features: new Set(['chat']) }))).toEqual(['all', 'money', 'either', 'owner', 'chat', 'desk']);
    expect(ids(viewer({ phone: true }))).toEqual(['all', 'money', 'either', 'phone']);
  });

  it('a whole tour: its own perms, features and owner flag', () => {
    expect(tourAllowed({ perms: ['settings:center'] }, viewer({ can: () => false }))).toBe(false);
    expect(tourAllowed({ ownerOnly: true }, viewer())).toBe(false);
    expect(tourAllowed({ ownerOnly: true }, viewer({ isOwner: true }))).toBe(true);
    expect(tourAllowed({ features: ['learning'] }, viewer())).toBe(false);
    expect(tourAllowed({}, viewer({ can: () => false }))).toBe(true);
  });
});

describe('«الجولة الإرشادية»: the state and its bounds', () => {
  it('normalize: defaults, bad entries dropped (unknown ids too with `known`), invite kept, at most seenMax ids', () => {
    expect(normalizeTourState(null)).toEqual({ auto: true, seen: {} });
    expect(normalizeTourState({})).toEqual(DEFAULT_TOUR_STATE);
    expect(normalizeTourState({ auto: false, invite: 'pending', seen: { welcome: { v: 1, s: 'done' } } })).toEqual({ auto: false, invite: 'pending', seen: { welcome: { v: 1, s: 'done' } } });
    const messy = {
      auto: 'no', invite: 'maybe',
      seen: {
        welcome: { v: 2, s: 'skipped', extra: 1 }, nope: { v: 1, s: 'done' }, list: { v: 0, s: 'done' }, form: { v: 1, s: 'later' }, pos: null,
        dashboard: { v: 1.5, s: 'done' }, 'Bad Id': { v: 1, s: 'done' }, ['x'.repeat(70)]: { v: 1, s: 'done' },
      },
    };
    expect(normalizeTourState(messy)).toEqual({ auto: true, seen: { welcome: { v: 2, s: 'skipped' }, nope: { v: 1, s: 'done' } } });
    expect(normalizeTourState(messy, isTourId)).toEqual({ auto: true, seen: { welcome: { v: 2, s: 'skipped' } } });
    const many = Object.fromEntries([...TOUR_IDS, ...Array.from({ length: 400 }, (_, i) => `x-${i}`)].map((id) => [id, { v: 1, s: 'done' }]));
    expect(Object.keys(normalizeTourState({ seen: many }, isTourId).seen).length).toBe(TOUR_IDS.length);
    // the cap: the last seenMax ids are kept
    const capped = normalizeTourState({ seen: many });
    expect(Object.keys(capped.seen).length).toBe(TOUR_LIMITS.seenMax);
    expect(Object.keys(capped.seen).at(-1)).toBe('x-399');
  });

  it('merge: auto / invite replace, seen merges per id, null forgets, unknown ids dropped with `known`', () => {
    const a = normalizeTourState({ seen: { welcome: { v: 1, s: 'done' }, list: { v: 1, s: 'skipped' } } });
    expect(mergeTourState(a, { auto: false, seen: { list: null, pos: { v: 3, s: 'done' }, bogus: { v: 1, s: 'done' } } }, isTourId))
      .toEqual({ auto: false, seen: { welcome: { v: 1, s: 'done' }, pos: { v: 3, s: 'done' } } });
    expect(mergeTourState({ auto: false, invite: 'pending', seen: {} }, { invite: 'done' })).toEqual({ auto: false, invite: 'done', seen: {} });
  });

  it('seen: a higher version shows again only with reshow', () => {
    const s = normalizeTourState({ seen: { list: { v: 1, s: 'done' } } });
    expect(tourSeen(s, { id: 'list', version: 1 })).toBe(true);
    expect(tourSeen(s, { id: 'list', version: 2 })).toBe(true);
    expect(tourSeen(s, { id: 'list', version: 2, reshow: true })).toBe(false);
    expect(tourSeen(s, { id: 'form', version: 1 })).toBe(false);
  });

  it('UserSettings carries the tours: normalized, merged, the other keys untouched', () => {
    const s = normalizeUserSettings({ lang: 'en', tours: { auto: false, seen: { welcome: { v: 1, s: 'done' }, junk: 1 } } } as never);
    expect(s.tours).toEqual({ auto: false, seen: { welcome: { v: 1, s: 'done' } } });
    expect(normalizeUserSettings(null).tours).toEqual({ auto: true, seen: {} });
    const m = mergeUserSettings(s, { tours: { seen: { list: { v: 1, s: 'skipped' } } } });
    expect(m.tours).toEqual({ auto: false, seen: { welcome: { v: 1, s: 'done' }, list: { v: 1, s: 'skipped' } } });
    expect(m.lang).toBe('en');
    expect(mergeUserSettings(s, { theme: 'dark' }).tours).toBe(s.tours);
  });
});

describe('«الجولة الإرشادية»: when a tour starts by itself (§5)', () => {
  const welcome = { id: 'welcome', version: 1 } as const;
  const page = { id: 'list', version: 1, kind: 'screen' } as const;
  const fresh = normalizeTourState({});

  it('the welcome tour first, then each page\'s tour once', () => {
    expect(autoTourDecision(fresh, welcome, page)).toEqual({ show: 'welcome' });
    const afterWelcome = mergeTourState(fresh, { seen: { welcome: { v: 1, s: 'skipped' } } });
    expect(autoTourDecision(afterWelcome, welcome, page)).toEqual({ show: 'page' });
    expect(autoTourDecision(mergeTourState(afterWelcome, { seen: { list: { v: 1, s: 'done' } } }), welcome, page)).toBeNull();
    expect(autoTourDecision(afterWelcome, null, null)).toBeNull();
  });

  it('automatic tours off: nothing; busy (a dialog, a collection): nothing; a task tour never by itself', () => {
    expect(autoTourDecision({ ...fresh, auto: false }, welcome, page)).toBeNull();
    expect(autoTourDecision(fresh, welcome, page, true)).toBeNull();
    const seenWelcome = mergeTourState(fresh, { seen: { welcome: { v: 1, s: 'done' } } });
    expect(autoTourDecision(seenWelcome, welcome, { ...page, kind: 'task' })).toBeNull();
    expect(autoTourDecision(seenWelcome, welcome, { ...page, auto: false })).toBeNull();
  });

  it('an older account: the one-time invitation, and no tour by itself once answered', () => {
    const old = tourStateForAccountAge(new Date('2026-09-01T00:00:00Z'), new Date('2026-10-27T00:00:00Z'));
    expect(old).toEqual({ auto: false, invite: 'pending', seen: {} });
    expect(autoTourDecision(old, welcome, page)).toEqual({ show: 'invite' });
    expect(autoTourDecision(mergeTourState(old, { invite: 'done' }), welcome, page)).toBeNull();
  });

  it('the 30-day line: a newer account behaves like a new user', () => {
    const now = new Date('2026-10-27T12:00:00Z');
    expect(tourStateForAccountAge(new Date('2026-09-28T12:00:00Z'), now)).toEqual({ auto: true, seen: {} });
    expect(tourStateForAccountAge(new Date('2026-09-27T11:59:00Z'), now).invite).toBe('pending');
  });
});
