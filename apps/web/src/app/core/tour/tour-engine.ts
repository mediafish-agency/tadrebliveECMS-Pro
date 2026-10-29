import { DOCUMENT, type Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  API, ONBOARDING_STEPS, TID, TOUR_LIMITS, tourAllowed, tourForUrl, tourModelOf, tourSeen, tourStepsFor,
  type OnboardingState, type OnboardingStepKey, type TourBeforeAction, type TourDef, type TourFeature, type TourStatePatch,
  type TourStep, type TourSurface, type TourViewer,
} from '@ecms/shared';
import { DomTourHost, waitForShown } from '@ecms/client/tour/dom-host';
import type { TourLabels } from '@ecms/client/tour/overlay';
import { TourRunner, type RunStep, type TourEndReason } from '@ecms/client/tour/runner';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { tourHelpUrl } from './help-url';
import { autoDecision, outsideShell } from './tour-pages';
import { TENANT_MENU, matchMenuItem, navCan } from '../layout/menu';
import { STAFF_TOURS } from './defs';
import { TASK_TOURS } from './defs/tasks';
import { WELCOME_TOUR } from './defs/welcome';
import type { TourService } from './tour.service';

const PHONE = '(max-width: 599.98px)';
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Where each «أرني كيف» starts (its first steps whose `at` does not match are skipped). */
export const TASK_START: Readonly<Record<OnboardingStepKey, (groupId: number | null) => string>> = {
  logo: () => '/settings/center/identity',
  teacher: () => '/m/teacher',
  group: () => '/m/group',
  students: () => '/m/student',
  cards: (g) => (g ? `/m/group/${g}` : '/m/group'),
  attendance: () => '/attendance',
  payment: () => '/pos',
};

/** The address's surface: the full-screen reception screen, else the shell. */
export const surfaceOf = (url: string): TourSurface => (/^\/pos(?:[/?#]|$)/.test(url) ? 'pos' : 'staff');

/** The steps a run shows: a tour that extends a base gets the base's steps first while the base is unseen (or replayed). */
export function composeTour(def: TourDef, all: readonly TourDef[], seen: (base: TourDef) => boolean, replay: boolean): { steps: TourStep[]; mark: TourDef[] } {
  const base = def.extends ? all.find((d) => d.id === def.extends) : undefined;
  if (base && (replay || !seen(base))) return { steps: [...base.steps, ...def.steps], mark: [def, base] };
  return { steps: [...def.steps], mark: [def] };
}

interface Active {
  def: TourDef;
  mark: TourDef[];
  runner: TourRunner<Element>;
}

/**
 * OWNER: tour-a. The LAZY part of «الجولة الإرشادية» (imported by TourService the first time a tour may start): the
 * automatic start rules on each page view, the runs (definitions → translated steps → TourRunner over the DOM host),
 * the state they leave (UserSettings.tours), the invitation of older accounts, «أرني كيف» and its next-step notice.
 */
export class TourEngine {
  private readonly router: Router;
  private readonly transloco: TranslocoService;
  private readonly i18n: I18nService;
  private readonly ctx: AppContext;
  private readonly auth: AuthService;
  private readonly http: HttpClient;
  private readonly doc: Document;
  private active: Active | null = null;
  /** the page view an automatic tour was decided on (one per page view) */
  private autoView = -1;
  /** page views: a new path (a change of the query alone is the same view) */
  private view = 0;
  /** a «أرني كيف» is opening its page: no automatic tour meanwhile */
  private starting = false;
  private drawerOpened = false;
  private readonly loaded = new Map<string, Promise<void>>();
  /** the page the last navigation showed: a change of its query alone (a list's filters) is the same page view */
  private lastPath: string | null = null;
  /** the latest run asked for (an older one still loading its texts gives way) */
  private runSeq = 0;

  constructor(private readonly svc: TourService, injector: Injector) {
    this.router = injector.get(Router);
    this.transloco = injector.get(TranslocoService);
    this.i18n = injector.get(I18nService);
    this.ctx = injector.get(AppContext);
    this.auth = injector.get(AuthService);
    this.http = injector.get(HttpClient);
    this.doc = injector.get(DOCUMENT);
  }

  /* ---------------------------------------------------------------- what the service asks */

  async onNavigation(url: string): Promise<void> {
    const path = url.split(/[?#]/)[0]!;
    if (path === this.lastPath) return;
    this.lastPath = path;
    const view = ++this.view;
    const a = this.active;
    if (a) {
      if (a.runner.isTask) return a.runner.routeChanged(url); // a task follows the owner (or pauses)
      a.runner.close(); // a screen tour belongs to its page
    }
    if (this.starting) return;
    await this.maybeAuto(url, view);
  }

  /** «جولة في هذه الصفحة»: false when the page has none */
  async startPage(url: string): Promise<boolean> {
    const def = this.pageDef(url, this.viewer());
    if (!def) return false;
    await this.run(def, true);
    return true;
  }

  hasPageTour(url: string): boolean {
    return !!this.pageDef(url, this.viewer());
  }

  async startWelcome(): Promise<void> {
    if (surfaceOf(this.router.url) !== 'staff') await this.router.navigateByUrl('/');
    await this.run(WELCOME_TOUR, true);
  }

  async startTask(step: string, opts: { groupId?: number | null }): Promise<void> {
    const def = TASK_TOURS.find((t) => t.task === step);
    const start = TASK_START[step as OnboardingStepKey];
    if (!def || !start) return;
    this.active?.runner.close();
    this.starting = true;
    try {
      await this.router.navigateByUrl(start(opts.groupId ?? null));
    } finally {
      this.starting = false;
    }
    await this.run(def, true);
  }

  pageGuide(url: string): string | null {
    const help = this.pageDef(url, this.viewer())?.help;
    return help ? tourHelpUrl(this.ctx.platformHost(), help, this.i18n.lang()) : null;
  }

  /* ---------------------------------------------------------------- automatic starts */

  private async maybeAuto(url: string, view: number): Promise<void> {
    if (this.autoView === view) return;
    const viewer = this.viewer();
    const surface = surfaceOf(url);
    const page = this.pageDef(url, viewer);
    // the welcome and the invitation need the shell (its «؟», its menu): never on the full-screen POS or the student cards
    const inShell = surface === 'staff' && !outsideShell(url);
    const welcome = inShell && tourAllowed(WELCOME_TOUR, viewer) ? WELCOME_TOUR : null;
    const state = this.svc.state();
    const decision = autoDecision(state, welcome, page, inShell);
    if (!decision) return;
    const ready = decision.show === 'page' ? (page!.ready ?? page!.steps[0]?.anchors?.[0] ?? null) : TID.tour.help;
    if (ready && !(await waitForShown(this.doc, [ready], TOUR_LIMITS.readyWaitMs))) return;
    // still this page view, nothing on screen, nothing busy (a dialog, a collection at the POS)
    if (this.view !== view || this.active || this.starting || this.svc.busy() || this.dialogOpen()) return;
    this.autoView = view;
    if (decision.show === 'invite') await this.invite();
    else await this.run(decision.show === 'welcome' ? WELCOME_TOUR : page!, false);
  }

  private dialogOpen(): boolean {
    return !!this.doc.querySelector('tui-dialog, [role="dialog"][aria-modal="true"]:not(.ecms-tour-card)');
  }

  /** «جديد: الجولة الإرشادية» (an account older than the tours): once; «بدء الجولة» runs the welcome tour */
  private async invite(): Promise<void> {
    await this.texts();
    const t = (k: string) => this.t(`ui.invite.${k}`);
    const answer = await this.card({ title: t('title'), text: t('text'), primary: t('start'), secondary: t('later'), testid: TID.tour.invite });
    await this.save({ invite: 'done' });
    if (answer === 'primary') await this.run(WELCOME_TOUR, true);
  }

  /* ---------------------------------------------------------------- runs */

  /** runs a tour (a replay shows a base's steps again; any run is recorded as seen unless nothing could be shown) */
  private async run(def: TourDef, replay: boolean): Promise<void> {
    const seq = ++this.runSeq;
    this.active?.runner.close();
    await this.texts();
    if (seq !== this.runSeq) return;
    this.active?.runner.close();
    const viewer = this.viewer();
    const { steps, mark } = composeTour(def, STAFF_TOURS, (b) => tourSeen(this.svc.state(), b), replay);
    const shown = tourStepsFor(steps, viewer);
    if (!shown.length) return;
    const params = this.params();
    const runSteps: RunStep[] = shown.map((s) => ({
      id: s.id, anchors: s.anchors ?? [], title: this.t(s.title, params), text: this.text(s, params), placement: s.placement,
      orCenter: s.orCenter, before: s.before, advanceOn: s.advanceOn, at: s.at,
    }));
    const auto = def.kind !== 'task';
    let runner!: TourRunner<Element>;
    const host = this.host(def.help ? tourHelpUrl(this.ctx.platformHost(), def.help, this.i18n.lang()) : null, auto, () => runner);
    runner = new TourRunner(host, runSteps, {
      anchorWaitMs: TOUR_LIMITS.anchorWaitMs,
      taskWaitMs: TOUR_LIMITS.readyWaitMs,
      onEnd: (reason) => void this.ended(def, mark, reason),
      onPause: () => this.svc.paused.set(true),
      onStep: () => this.svc.paused.set(false),
    });
    this.active = { def, mark, runner };
    this.svc.running.set(def.id);
    this.svc.paused.set(false);
    await runner.start();
  }

  private async ended(def: TourDef, mark: TourDef[], reason: TourEndReason): Promise<void> {
    if (this.active?.def === def) this.active = null;
    this.svc.running.set(null);
    this.svc.paused.set(false);
    this.closeDrawer();
    if (reason === 'empty') return;
    const seen: TourStatePatch['seen'] = {};
    for (const d of mark) seen[d.id] = { v: d.version, s: reason === 'done' ? 'done' : 'skipped' };
    await this.save({ seen, ...(reason === 'never' ? { auto: false } : {}) });
    if (def.kind === 'task' && def.task && reason === 'done') await this.afterTask(def.task as OnboardingStepKey);
  }

  /**
   * After a «أرني كيف»: the checklist's state from the API; when the step is now done, a notice names the next step
   * («أرني كيف» starts it) — or says every step is done.
   */
  private async afterTask(step: OnboardingStepKey): Promise<void> {
    let state: OnboardingState;
    try {
      state = await firstValueFrom(this.http.get<OnboardingState>(API.onboarding.state));
    } catch {
      return;
    }
    if (!state.steps.find((s) => s.key === step)?.done) return;
    await this.texts();
    const name = (k: string) => this.t(`onboarding.step.${k}`, {}, 'dashboard');
    const next = ONBOARDING_STEPS.find((k) => !state.steps.find((s) => s.key === k)?.done);
    const answer = next
      ? await this.card({
        title: this.t('setup.stepDone', { step: name(step) }), text: this.t('setup.next', { step: name(next) }),
        primary: this.t('setup.showMe'), secondary: this.t('setup.later'), testid: TID.onboarding.nextNotice,
      })
      : await this.card({ title: this.t('setup.allDone'), text: this.t('setup.allDoneText'), primary: this.t('ui.close'), testid: TID.onboarding.nextNotice });
    if (next && answer === 'primary') await this.startTask(next, { groupId: state.groupId });
  }

  /** a one-step card with its own buttons; resolves with the button pressed (Esc / × = secondary) */
  private card(c: { title: string; text: string; primary: string; secondary?: string; testid: string }): Promise<'primary' | 'secondary'> {
    this.active?.runner.close();
    return new Promise((resolve) => {
      let runner!: TourRunner<Element>;
      const host = this.host(null, false, () => runner);
      runner = new TourRunner(host, [{ id: 'card', anchors: [], title: c.title, text: c.text, placement: 'center', cta: { primary: c.primary, secondary: c.secondary }, testid: c.testid }], {
        anchorWaitMs: 0,
        onEnd: (reason) => resolve(reason === 'done' ? 'primary' : 'secondary'),
      });
      void runner.start();
    });
  }

  private host(helpUrl: string | null, never: boolean, runner: () => TourRunner<Element>): DomTourHost {
    const lang = this.i18n.lang();
    return new DomTourHost({
      doc: this.doc,
      labels: this.labels(never),
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      lang,
      helpUrl,
      url: () => this.router.url,
      navigate: async (url) => {
        await this.router.navigateByUrl(url);
      },
      before: (a, signal) => this.before(a, signal),
      handlers: {
        next: () => void runner().next(),
        prev: () => void runner().prev(),
        skip: () => runner().skip(),
        finish: () => runner().finish(),
        never: () => runner().never(),
        resume: () => void runner().resume(),
        closePaused: () => runner().close(),
      },
    });
  }

  /** the shell's part of a step's `before` (click:<tid> and close-overlays are the DOM host's) */
  private async before(action: TourBeforeAction, signal: AbortSignal): Promise<void> {
    const shell = this.svc.shellHooks();
    const mobile = !!shell?.isMobile();
    if (action === 'open-drawer' || action.startsWith('open-group:')) {
      if (mobile && !this.drawerOpen()) {
        shell!.openDrawer();
        this.drawerOpened = true;
        await pause(320); // the drawer slides in
      }
      if (action.startsWith('open-group:') && !signal.aborted) {
        const head = await waitForShown(this.doc, [TID.shell.navGroup(action.slice('open-group:'.length))], 1000, signal);
        if (head?.getAttribute('aria-expanded') === 'false') {
          (head as HTMLElement).click();
          await pause(250);
        }
      }
    } else if (action === 'close-drawer') {
      if (mobile && this.drawerOpen()) {
        shell!.closeDrawer();
        await pause(280);
      }
    }
  }

  private drawerOpen(): boolean {
    return !!this.doc.querySelector('ecms-shell.drawer-open');
  }

  private closeDrawer(): void {
    if (!this.drawerOpened) return;
    this.drawerOpened = false;
    const shell = this.svc.shellHooks();
    if (shell?.isMobile() && this.drawerOpen()) shell.closeDrawer();
  }

  /* ---------------------------------------------------------------- the viewer, the page, the texts */

  private viewer(): TourViewer {
    const user = this.auth.user();
    const wa = this.ctx.whatsapp();
    const on: TourFeature[] = ['website', 'lms'];
    if (wa) on.push('whatsapp');
    if (wa?.chat) on.push('chat');
    if (this.ctx.learning()) on.push('learning');
    if (this.ctx.portal().available) on.push('portal');
    if (this.ctx.app()) on.push('app');
    return { can: navCan(user), isOwner: !!user?.isOwner, features: new Set(on), phone: !!this.doc.defaultView?.matchMedia(PHONE).matches };
  }

  /** the page's screen tour this viewer may see (the most specific match) */
  private pageDef(url: string, viewer: TourViewer): TourDef | null {
    return tourForUrl(STAFF_TOURS.filter((d) => tourAllowed(d, viewer)), surfaceOf(url), url.split('#')[0]!);
  }

  private params(): Record<string, string> {
    const model = tourModelOf(this.router.url);
    const item = model ? matchMenuItem(TENANT_MENU, `/m/${model}`) : null;
    const modelLabel = item ? this.transloco.translate(item.label) : (this.doc.querySelector(`[data-testid="${TID.cp.title}"] h1`)?.textContent?.trim() ?? '');
    return { center: this.i18n.l(this.ctx.displayName()), model: modelLabel, modelKey: model ?? '' };
  }

  private texts(): Promise<void> {
    const lang = this.i18n.lang();
    const load = (scope: string) => {
      const key = `${scope}/${lang}`;
      let p = this.loaded.get(key);
      if (!p) {
        p = firstValueFrom(this.transloco.load(key)).then(() => undefined);
        this.loaded.set(key, p);
      }
      return p;
    };
    return Promise.all([load('tour'), load('dashboard')]).then(() => undefined);
  }

  /** a key of a scope (default `tour`), {{params}} filled in; the key itself when missing */
  private t(key: string, params: Record<string, string> = {}, scope = 'tour'): string {
    const v = this.lookup(key, scope);
    return (v ?? key).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => params[k] ?? '');
  }

  /** a step's text: `{model}` in the key, else the fallback key */
  private text(s: TourStep, params: Record<string, string>): string {
    const key = s.text.replace('{model}', params['modelKey'] || 'generic');
    if (this.lookup(key, 'tour') === null && s.fallbackText) return this.t(s.fallbackText, params);
    return this.t(key, params);
  }

  private lookup(key: string, scope: string): string | null {
    const dict = this.transloco.getTranslation(`${scope}/${this.i18n.lang()}`) as Record<string, unknown>;
    const flat = dict[key];
    if (typeof flat === 'string') return flat;
    const nested = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), dict);
    return typeof nested === 'string' ? nested : null;
  }

  private labels(never: boolean): TourLabels {
    const u = (k: string) => this.t(`ui.${k}`);
    const num = new Intl.NumberFormat(this.i18n.locale());
    return {
      next: u('next'), prev: u('prev'), finish: u('finish'), skip: u('skip'), close: u('close'),
      progress: (n, total) => this.t('ui.progress', { n: num.format(n), total: num.format(total) }),
      readGuide: u('readGuide'), never: never ? u('never') : '', taskHint: u('taskHint'), resume: u('resume'), resumeClose: u('resumeClose'),
    };
  }

  private async save(patch: TourStatePatch): Promise<void> {
    try {
      await this.svc.save(patch);
    } catch {
      /* the next page view tries again: the local copy is already updated */
    }
  }
}
