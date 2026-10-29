import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import type { TourId, TourStatePatch } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import type { TourEngine } from './tour-engine';
import { tourWatches } from './tour-pages';

/** localStorage key that lets an automated browser (Playwright: e2e/tour.spec.ts) get automatic tours */
export const TOUR_AUTOMATION_KEY = 'ecms.tours.automation';

/**
 * A browser driven by automation (navigator.webdriver: Playwright, the showcase shots) gets no AUTOMATIC tour — they
 * would cover every other suite's pages — unless it opts in (localStorage TOUR_AUTOMATION_KEY = 'on'). «؟» still works.
 */
function automated(): boolean {
  if (typeof navigator === 'undefined' || !navigator.webdriver) return false;
  try {
    return localStorage.getItem(TOUR_AUTOMATION_KEY) !== 'on';
  } catch {
    return true;
  }
}

/** What the shell lends the tours (the phone drawer). */
export interface TourShellHooks {
  isMobile(): boolean;
  openDrawer(): void;
  closeDrawer(): void;
}

/**
 * OWNER: tour-a. «الجولة الإرشادية» for the staff app — the EAGER part, kept tiny: it reads UserSettings.tours, watches
 * the navigation and loads the engine chunk (tour-engine.ts: the runner, the overlay, every definition and the `tour`
 * texts) only when a tour may start or the «؟» menu asks for one. Center staff sessions only (never the console, the
 * kiosk, the portal or a print page other than the student cards: tour-pages.ts).
 */
@Injectable({ providedIn: 'root' })
export class TourService {
  private readonly router = inject(Router);
  private readonly prefs = inject(UserPrefs);
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(AppContext);
  private readonly injector = inject(Injector);
  private engine: Promise<TourEngine> | null = null;
  private shell: TourShellHooks | null = null;
  /** checks that say «not now» (a POS collection in progress…), by owner */
  private readonly busyChecks = new Map<string, () => boolean>();

  /** the tour on screen (null = none) and whether it waits paused («استكمال الجولة») */
  readonly running = signal<TourId | null>(null);
  readonly paused = signal(false);
  readonly state = computed(() => this.prefs.settings().tours);
  readonly auto = computed(() => this.state().auto);
  /** a center staff member (tours are not for the console) */
  readonly enabled = computed(() => !this.ctx.isPlatform() && this.auth.user()?.kind === 'tenant');

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => this.onNavigation(e.urlAfterRedirects));
  }

  /** the shell lends its drawer (phones) */
  attachShell(hooks: TourShellHooks | null): void {
    this.shell = hooks;
  }

  shellHooks(): TourShellHooks | null {
    return this.shell;
  }

  /** a page that must not be interrupted while `check()` says so (the POS during a collection) */
  setBusy(owner: string, check: (() => boolean) | null): void {
    if (check) this.busyChecks.set(owner, check);
    else this.busyChecks.delete(owner);
  }

  busy(): boolean {
    return [...this.busyChecks.values()].some((c) => c());
  }

  /** «جولة في هذه الصفحة» */
  async startPage(): Promise<boolean> {
    return (await this.load()).startPage(this.url());
  }

  /** «الجولة الترحيبية» */
  async startWelcome(): Promise<void> {
    await (await this.load()).startWelcome();
  }

  /** «أرني كيف» of an onboarding step («ابدأ مركزك خطوة بخطوة») */
  async startTask(step: string, ctx: { groupId?: number | null } = {}): Promise<void> {
    await (await this.load()).startTask(step, ctx);
  }

  /** the help article of this page («دليل هذه الصفحة»), absolute; null = none */
  async pageGuide(): Promise<string | null> {
    return (await this.load()).pageGuide(this.url());
  }

  /** «تشغيل الجولات تلقائيًا» */
  setAuto(on: boolean): Promise<void> {
    return this.save({ auto: on });
  }

  save(patch: TourStatePatch): Promise<void> {
    return this.prefs.save({ tours: patch });
  }

  /** the engine chunk (loaded once) */
  load(): Promise<TourEngine> {
    this.engine ??= import('./tour-engine').then((m) => new m.TourEngine(this, this.injector));
    return this.engine;
  }

  url(): string {
    return this.router.url;
  }

  private onNavigation(url: string): void {
    if (!this.enabled() || !tourWatches(url)) return;
    if (!this.running() && automated()) return;
    const s = this.state();
    // nothing can start by itself: the engine stays unloaded (unless a tour is on screen and must follow the page)
    if (!this.running() && !s.auto && s.invite !== 'pending') return;
    void this.load().then((e) => e.onNavigation(url));
  }
}
