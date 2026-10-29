import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { API, TID, type PortalMe, type TourState, type TourViewer } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { apiError, flush, portalHarness } from '../portal-harness.testing';
import { PortalSession } from '../portal-session';
import { PORTAL_TOURS, PORTAL_WELCOME_TOUR } from './defs';
import {
  portalAutoDecision, portalAutomated, portalGuideUrl, portalMatchUrl, portalPageTour, portalTourPage, portalViewKey, portalWelcomeAt,
} from './portal-tour-rules';
import { PortalTourService } from './portal-tour.service';

const viewer = (phone = false): TourViewer => ({ can: () => false, isOwner: false, features: new Set(['portal']), phone });
const fresh = (s: Partial<TourState> = {}): TourState => ({ auto: true, seen: {}, ...s });
const seen = (...ids: string[]): TourState['seen'] => Object.fromEntries(ids.map((id) => [id, { v: 1, s: 'done' as const }]));

describe('the portal tours\' rules (portal-tour-rules.ts)', () => {
  it('a student\'s tab is its own page view; «نظرة عامة» and ?tab=overview are the bare page', () => {
    expect(portalViewKey('/portal/s/12')).toBe('/portal/s/12');
    expect(portalViewKey('/portal/s/12?tab=overview')).toBe('/portal/s/12');
    expect(portalViewKey('/portal/s/12?tab=marks')).toBe('/portal/s/12?tab=marks');
    expect(portalViewKey('/portal/s/12?tab=marks#x')).toBe('/portal/s/12?tab=marks');
    // any other query is the same view
    expect(portalViewKey('/portal/learn/s/3?x=1')).toBe('/portal/learn/s/3');
    expect(portalMatchUrl('/portal/s/12?tab=overview')).toBe('/portal/s/12');
  });

  it('tours run on the portal\'s pages, never on its sign-in page', () => {
    expect(portalTourPage('/portal')).toBe(true);
    expect(portalTourPage('/portal/s/1?tab=marks')).toBe(true);
    expect(portalTourPage('/portal/login')).toBe(false);
    expect(portalTourPage('/portal/login?x=1')).toBe(false);
    expect(portalTourPage('/m/student')).toBe(false);
  });

  it('an automated browser gets no automatic tour unless it opts in', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(portalAutomated({ webdriver: false }, store(null))).toBe(false);
    expect(portalAutomated({ webdriver: true }, store(null))).toBe(true);
    expect(portalAutomated({ webdriver: true }, store('on'))).toBe(false);
    expect(portalAutomated({ webdriver: true }, { getItem: () => { throw new Error('blocked'); } })).toBe(true);
    expect(portalAutomated(undefined, undefined)).toBe(false);
  });

  it('each page and each tab finds its own tour (the most specific match)', () => {
    expect(portalPageTour(PORTAL_TOURS, '/portal', viewer())?.id).toBe('portal-home');
    expect(portalPageTour(PORTAL_TOURS, '/portal/s/7', viewer())?.id).toBe('portal-tab-overview');
    expect(portalPageTour(PORTAL_TOURS, '/portal/s/7?tab=overview', viewer())?.id).toBe('portal-tab-overview');
    for (const tab of ['attendance', 'marks', 'exams', 'results', 'schedule', 'lms', 'learning', 'money']) {
      expect(portalPageTour(PORTAL_TOURS, `/portal/s/7?tab=${tab}`, viewer())?.id).toBe(`portal-tab-${tab}`);
    }
    expect(portalPageTour(PORTAL_TOURS, '/portal/devices', viewer())?.id).toBe('portal-devices');
    expect(portalPageTour(PORTAL_TOURS, '/portal/learn/s/7/c/3', viewer())?.id).toBe('portal-learn-course');
    expect(portalPageTour(PORTAL_TOURS, '/portal/learn/s/7/a/3', viewer())).toBeNull();
  });

  it('the first-sign-in tour belongs to the home page only', () => {
    expect(portalWelcomeAt('/portal', PORTAL_WELCOME_TOUR)).toBe(PORTAL_WELCOME_TOUR);
    expect(portalWelcomeAt('/portal?x=1', PORTAL_WELCOME_TOUR)).toBe(PORTAL_WELCOME_TOUR);
    expect(portalWelcomeAt('/portal/s/1', PORTAL_WELCOME_TOUR)).toBeNull();
  });

  it('the automatic starts: the invitation, then the first-sign-in tour once, then each tab\'s tour once', () => {
    const d = (s: TourState, url: string) => portalAutoDecision(s, url, PORTAL_TOURS, PORTAL_WELCOME_TOUR, viewer());
    expect(d(fresh({ auto: false, invite: 'pending' }), '/portal')).toEqual({ show: 'invite' });
    expect(d(fresh(), '/portal')).toEqual({ show: 'welcome', def: PORTAL_WELCOME_TOUR });
    // the welcome seen: the home page's own tour on a later view
    expect(d(fresh({ seen: seen('portal-welcome') }), '/portal')).toMatchObject({ show: 'page', def: { id: 'portal-home' } });
    // a student's page before the welcome: its own tour (the welcome waits for the home page)
    expect(d(fresh(), '/portal/s/1?tab=marks')).toMatchObject({ show: 'page', def: { id: 'portal-tab-marks' } });
    expect(d(fresh({ seen: seen('portal-welcome', 'portal-tab-marks') }), '/portal/s/1?tab=marks')).toBeNull();
    expect(d(fresh({ seen: seen('portal-welcome', 'portal-tab-marks') }), '/portal/s/1?tab=exams')).toMatchObject({ def: { id: 'portal-tab-exams' } });
    // «عدم إظهار الجولات تلقائيًا»
    expect(d(fresh({ auto: false }), '/portal')).toBeNull();
    // a busy page: nothing
    expect(portalAutoDecision(fresh(), '/portal', PORTAL_TOURS, PORTAL_WELCOME_TOUR, viewer(), true)).toBeNull();
  });

  it('«دليل هذه الصفحة»: the platform site\'s article, on the page\'s port', () => {
    expect(portalGuideUrl('ecms.localhost', '/help/portal/portal', { protocol: 'http:', port: '4492' })).toBe('http://ecms.localhost:4492/help/portal/portal');
    expect(portalGuideUrl('ecms.tadreb.live', 'help/x', { protocol: 'https:', port: '' })).toBe('https://ecms.tadreb.live/help/x');
  });

  it('«دليل هذه الصفحة» in English: the English article under /en', () => {
    const loc = { protocol: 'https:', port: '' };
    expect(portalGuideUrl('ecms.tadreb.live', '/help/portal/portal', loc, 'en')).toBe('https://ecms.tadreb.live/en/help/portal/portal');
    expect(portalGuideUrl('ecms.tadreb.live', '/help/portal/portal', loc, 'ar')).toBe('https://ecms.tadreb.live/help/portal/portal');
    expect(portalGuideUrl('ecms.tadreb.live', '/pricing', loc, 'en')).toBe('https://ecms.tadreb.live/pricing');
  });
});

/* ------------------------------------------------------------------ the service */

const me = (tours?: TourState, accepted: number | null = 1): PortalMe => ({ phoneMasked: '010****5678', lang: 'ar', notice: { required: 1, accepted }, studentCount: 2, ...(tours ? { tours } : {}) });

function world(opts: { tours?: TourState; accepted?: number | null; patch?: (body: unknown) => unknown } = {}) {
  const events = new Subject<unknown>();
  const router = { events, url: '/portal', navigateByUrl: async () => true };
  const bodies: unknown[] = [];
  const h = portalHarness((req) => {
    if (req.method === 'GET' && req.url === API.portal.me) return me(opts.tours, opts.accepted ?? 1);
    if (req.method === 'PATCH' && req.url === API.portal.tours) {
      bodies.push(req.body);
      return opts.patch ? opts.patch(req.body) : { auto: true, seen: {} };
    }
    return apiError(404, 'not_found');
  }, [PortalSession, PortalApi, PortalTourService, { provide: Router, useValue: router }]);
  const session = h.injector.get(PortalSession);
  const tours = h.injector.get(PortalTourService);
  // what pageView hands to the engine (no engine chunk in a node test)
  const handed: string[] = [];
  (tours as unknown as { load: () => Promise<unknown> }).load = () => Promise.resolve({ onNavigation: (u: string) => handed.push(u), close: () => undefined });
  const signIn = (accepted: number | null = 1) => {
    if (session.state() === 'in') session.me.set(me(undefined, accepted));
    else session.signIn({ accessToken: 't1', expiresIn: 900, me: me(undefined, accepted) });
  };
  return { h, session, tours, router, handed, bodies, signIn };
}

describe('PortalTourService: the identity\'s state and the automatic starts', () => {
  it('reads the state once per session from GET API.portal.me; an older identity\'s invitation comes through', async () => {
    const w = world({ tours: { auto: false, invite: 'pending', seen: {} } });
    w.signIn();
    const s = await w.tours.loadState();
    expect(s).toEqual({ auto: false, invite: 'pending', seen: {} });
    await w.tours.loadState();
    expect(w.h.requests.filter((r) => r.url === API.portal.me)).toHaveLength(1);
    expect(w.tours.auto()).toBe(false);
  });

  it('saves through PATCH API.portal.tours: applied at once, then the server\'s answer', async () => {
    const w = world({ tours: { auto: true, seen: {} }, patch: (b) => ({ auto: true, seen: (b as { seen: TourState['seen'] }).seen }) });
    w.signIn();
    await w.tours.loadState();
    const saving = w.tours.save({ seen: { 'portal-welcome': { v: 1, s: 'done' } } });
    expect(w.tours.state()?.seen['portal-welcome']).toEqual({ v: 1, s: 'done' });
    await saving;
    expect(w.bodies).toEqual([{ seen: { 'portal-welcome': { v: 1, s: 'done' } } }]);
    const patch = w.h.requests.find((r) => r.method === 'PATCH')!;
    expect(patch.headers.get('X-ECMS')).toBe('1');
  });

  it('a page view reaches the engine only when signed in, the notice accepted, not automated and something may start', async () => {
    const w = world({ tours: { auto: true, seen: {} } });
    // signed out: nothing (no state read either)
    w.tours.pageView('/portal');
    await flush();
    expect(w.handed).toEqual([]);
    expect(w.h.requests).toHaveLength(0);
    // the privacy notice not accepted yet: nothing
    w.signIn(null);
    w.tours.pageView('/portal');
    await flush();
    expect(w.handed).toEqual([]);
    // signed in: the engine decides
    w.signIn(1);
    w.tours.pageView('/portal');
    await flush();
    expect(w.handed).toEqual(['/portal']);
    // never the sign-in page
    w.tours.pageView('/portal/login');
    await flush();
    expect(w.handed).toEqual(['/portal']);
  });

  it('automatic tours off: the engine is not even loaded (unless the invitation is pending)', async () => {
    const off = world({ tours: { auto: false, seen: {} } });
    off.signIn();
    off.tours.pageView('/portal');
    await flush();
    expect(off.handed).toEqual([]);
    const invited = world({ tours: { auto: false, invite: 'pending', seen: {} } });
    invited.signIn();
    invited.tours.pageView('/portal');
    await flush();
    expect(invited.handed).toEqual(['/portal']);
  });

  it('the anchor of «؟» is the staff one (TID.tour.help): the first-sign-in tour points at it', () => {
    expect(PORTAL_WELCOME_TOUR.steps.some((s) => s.anchors?.includes(TID.tour.help))).toBe(true);
  });
});
