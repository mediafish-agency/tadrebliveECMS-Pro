import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { mergeTourState, normalizeTourState, type TourFeature, type TourId, type TourState, type TourStatePatch } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalSessionPort } from '@ecms/client/portal/portal-session.port';
import { portalAutomated, portalTourPage } from './portal-tour-rules';
import type { PortalTourEngine } from './portal-tour-engine';

/** What the portal shell lends the tours (it may read the staff app's context; the tours may not). */
export interface PortalTourHooks {
  /** the platform's host, for «دليل هذه الصفحة» (the help center) */
  platformHost(): string;
  /** the center features that are on (`portal`, and `learning` while the learner area is open) */
  features(): ReadonlySet<TourFeature>;
}

/**
 * «الجولة الإرشادية» of the student and guardian portal — the EAGER part, inside the portal's own chunk (never the staff
 * app's): the mirror of core/tour/tour.service.ts. The state is the signed-in identity's (GET API.portal.me `tours`,
 * read once per session; saved with PATCH API.portal.tours, optimistic); the engine chunk (portal-tour-engine.ts: the
 * runner, the overlay, PORTAL_TOURS and the `portal-tour` texts) loads only when a tour may start or «؟» asks for one.
 * Nothing starts before the privacy notice is accepted, and an automated browser gets no automatic tour unless it
 * opts in (portalAutomated). Portal boundary: @ecms/shared, @ecms/client and this folder only.
 */
/** Provided on the portal's route (portal.routes.ts), beside PortalApi and the session port it uses. */
@Injectable()
export class PortalTourService {
  private readonly router = inject(Router);
  private readonly api = inject(PortalApi);
  private readonly session = inject(PortalSessionPort);
  private readonly injector = inject(Injector);
  private engine: Promise<PortalTourEngine> | null = null;
  private hooks: PortalTourHooks | null = null;
  private watching = false;
  /** the state's load for the current session (epoch) */
  private stateLoad: { epoch: number; p: Promise<TourState | null> } | null = null;

  /** the tour on screen (null = none) */
  readonly running = signal<TourId | null>(null);
  /** this identity's tours (null until read) */
  readonly state = signal<TourState | null>(null);
  readonly auto = computed(() => this.state()?.auto ?? true);
  /** signed in and the privacy notice accepted: the portal's data (and so its tours) may show */
  readonly ready = computed(() => {
    const me = this.session.me();
    return this.session.state() === 'in' && !!me && me.notice.accepted === me.notice.required;
  });

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => this.pageView(e.urlAfterRedirects));
  }

  /** the shell lends what only it may read */
  attach(hooks: PortalTourHooks): void {
    this.hooks = hooks;
    if (this.watching) return;
    this.watching = true;
    // a sign-in (or the privacy notice accepted) shows the page without a navigation: the page view starts here
    effect(() => {
      const ready = this.ready();
      this.session.epoch();
      untracked(() => {
        if (ready) this.pageView(this.router.url);
        else if (this.engine) void this.engine.then((e) => e.close());
      });
    }, { injector: this.injector });
  }

  platformHost(): string {
    return this.hooks?.platformHost() ?? (typeof location === 'undefined' ? '' : location.hostname.split('.').slice(-2).join('.'));
  }

  features(): ReadonlySet<TourFeature> {
    return this.hooks?.features() ?? new Set<TourFeature>(['portal']);
  }

  /** «جولة في هذه الصفحة»: false when the page has none */
  async startPage(): Promise<boolean> {
    await this.loadState();
    return (await this.load()).startPage(this.router.url);
  }

  /** «الجولة الترحيبية» (the first-sign-in tour, on the home page) */
  async startWelcome(): Promise<void> {
    await this.loadState();
    await (await this.load()).startWelcome();
  }

  /** what «؟» offers on this page: its tour, its guide (absolute; null = none) */
  async offers(): Promise<{ page: boolean; guide: string | null }> {
    const e = await this.load();
    return { page: e.hasPageTour(this.router.url), guide: e.pageGuide(this.router.url) };
  }

  /** «تشغيل الجولات تلقائيًا» */
  setAuto(on: boolean): Promise<void> {
    return this.save({ auto: on });
  }

  /** The state, read once per session (GET API.portal.me carries it); null while signed out or when it cannot be read. */
  loadState(): Promise<TourState | null> {
    const epoch = this.session.epoch();
    if (this.stateLoad?.epoch !== epoch) {
      this.state.set(null);
      const p = this.api.me().then(
        (me) => {
          const s = normalizeTourState(me.tours);
          if (this.session.epoch() === epoch) this.state.set(s);
          return s;
        },
        () => {
          // nothing could be read: the next page view asks again
          if (this.stateLoad?.epoch === epoch) this.stateLoad = null;
          return null;
        },
      );
      this.stateLoad = { epoch, p };
    }
    return this.stateLoad!.p;
  }

  /** a PATCH of this identity's tours: applied at once here, then the server's answer */
  async save(patch: TourStatePatch): Promise<void> {
    const cur = this.state() ?? (await this.loadState());
    if (cur) this.state.set(mergeTourState(cur, patch));
    const next = await this.api.tours(patch);
    this.state.set(next);
  }

  /** the engine chunk (loaded once) */
  load(): Promise<PortalTourEngine> {
    this.engine ??= import('./portal-tour-engine').then((m) => new m.PortalTourEngine(this, this.injector));
    return this.engine;
  }

  /** A page view of the portal (a navigation, or the page shown once signed in): what may start by itself. */
  pageView(url: string): void {
    if (!portalTourPage(url)) {
      if (this.running() && this.engine) void this.engine.then((e) => e.close());
      return;
    }
    if (!this.ready()) return;
    if (!this.running() && portalAutomated(typeof navigator === 'undefined' ? undefined : navigator, safeStorage())) return;
    void this.loadState().then((s) => {
      if (!s) return;
      // nothing can start by itself: the engine stays unloaded (unless a tour is on screen and must follow the page)
      if (!this.running() && !s.auto && s.invite !== 'pending') return;
      void this.load().then((e) => e.onNavigation(url));
    });
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
