import { DOCUMENT, type Injector } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  TID, TOUR_LIMITS, tourStepsFor, type TourDef, type TourStatePatch, type TourStep, type TourViewer,
} from '@ecms/shared';
import { DomTourHost, waitForShown } from '@ecms/client/tour/dom-host';
import type { TourLabels } from '@ecms/client/tour/overlay';
import { TourRunner, type RunStep, type TourEndReason } from '@ecms/client/tour/runner';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PORTAL_TOURS, PORTAL_WELCOME_TOUR } from './defs';
import { PORTAL_PHONE, portalAutoDecision, portalGuideUrl, portalPageTour, portalViewKey } from './portal-tour-rules';
import type { PortalTourService } from './portal-tour.service';

/** the texts' scope (apps/web/public/i18n/portal-tour/{ar,en}.json) */
const SCOPE = 'portal-tour';

interface Active {
  def: TourDef;
  runner: TourRunner<Element>;
}

/**
 * The LAZY part of the portal's «الجولة الإرشادية» (imported by PortalTourService the first time a tour may start), the
 * mirror of core/tour/tour-engine.ts: the automatic start rules on each page view (a student's tab is its own page view),
 * the runs (PORTAL_TOURS → translated steps → TourRunner over the DOM host), the state they leave (PATCH
 * API.portal.tours), the invitation of identities older than the tours. The portal knows no permissions: a viewer here
 * can nothing (TourViewer.can is false), its steps depend on what the page shows.
 */
export class PortalTourEngine {
  private readonly router: Router;
  private readonly transloco: TranslocoService;
  private readonly i18n: I18nService;
  private readonly doc: Document;
  private active: Active | null = null;
  /** the page view an automatic tour was decided on (one per page view) */
  private autoView = -1;
  private view = 0;
  private lastView: string | null = null;
  private readonly loaded = new Map<string, Promise<void>>();
  /** the latest run asked for (an older one still loading its texts gives way) */
  private runSeq = 0;

  constructor(private readonly svc: PortalTourService, injector: Injector) {
    this.router = injector.get(Router);
    this.transloco = injector.get(TranslocoService);
    this.i18n = injector.get(I18nService);
    this.doc = injector.get(DOCUMENT);
  }

  /* ---------------------------------------------------------------- what the service asks */

  async onNavigation(url: string): Promise<void> {
    const key = portalViewKey(url);
    if (key === this.lastView) return;
    this.lastView = key;
    const view = ++this.view;
    // a tour belongs to its page (and a tab's to its tab)
    this.active?.runner.close();
    await this.maybeAuto(url, view);
  }

  /** «جولة في هذه الصفحة»: false when the page has none */
  async startPage(url: string): Promise<boolean> {
    const def = portalPageTour(PORTAL_TOURS, url, this.viewer());
    if (!def) return false;
    await this.run(def);
    return true;
  }

  hasPageTour(url: string): boolean {
    return !!portalPageTour(PORTAL_TOURS, url, this.viewer());
  }

  /** «الجولة الترحيبية»: on the home page, where its anchors are */
  async startWelcome(): Promise<void> {
    if (this.router.url.split(/[?#]/)[0] !== '/portal') {
      await this.router.navigateByUrl('/portal');
      this.lastView = portalViewKey('/portal');
      ++this.view;
    }
    await this.run(PORTAL_WELCOME_TOUR);
  }

  pageGuide(url: string): string | null {
    const help = portalPageTour(PORTAL_TOURS, url, this.viewer())?.help;
    return help ? portalGuideUrl(this.svc.platformHost(), help, location, this.i18n.lang()) : null;
  }

  /** a page left the portal (a sign-out, the login page): its tour goes */
  close(): void {
    this.active?.runner.close();
    this.lastView = null;
  }

  /* ---------------------------------------------------------------- automatic starts */

  private async maybeAuto(url: string, view: number): Promise<void> {
    if (this.autoView === view) return;
    const state = this.svc.state();
    if (!state) return;
    const decision = portalAutoDecision(state, url, PORTAL_TOURS, PORTAL_WELCOME_TOUR, this.viewer());
    if (!decision) return;
    const ready = decision.show === 'invite' ? TID.tour.help : (decision.def.ready ?? decision.def.steps.find((s) => s.anchors?.length)?.anchors?.[0] ?? null);
    if (ready && !(await waitForShown(this.doc, [ready], TOUR_LIMITS.readyWaitMs))) return;
    // still this page view, nothing on screen, no dialog
    if (this.view !== view || this.active || this.dialogOpen()) return;
    this.autoView = view;
    if (decision.show === 'invite') await this.invite();
    else await this.run(decision.def);
  }

  private dialogOpen(): boolean {
    return !!this.doc.querySelector('tui-dialog, [role="dialog"][aria-modal="true"]:not(.ecms-tour-card)');
  }

  /** «جديد: الجولة الإرشادية» (an identity older than the tours): once; «بدء الجولة» runs the first-sign-in tour */
  private async invite(): Promise<void> {
    await this.texts();
    const t = (k: string) => this.t(`ui.invite.${k}`);
    const answer = await this.card({ title: t('title'), text: t('text'), primary: t('start'), secondary: t('later') });
    await this.save({ invite: 'done' });
    if (answer === 'primary') await this.startWelcome();
  }

  /* ---------------------------------------------------------------- runs */

  /** runs a tour; any run is recorded as seen (done / skipped) unless nothing could be shown */
  private async run(def: TourDef): Promise<void> {
    const seq = ++this.runSeq;
    this.active?.runner.close();
    await this.texts();
    if (seq !== this.runSeq) return;
    this.active?.runner.close();
    const shown = tourStepsFor(def.steps, this.viewer());
    if (!shown.length) return;
    const runSteps: RunStep[] = shown.map((s) => ({
      id: s.id, anchors: s.anchors ?? [], title: this.t(s.title), text: this.text(s), placement: s.placement, orCenter: s.orCenter,
      before: s.before, advanceOn: s.advanceOn, at: s.at,
    }));
    let runner!: TourRunner<Element>;
    const host = this.host(def.help ? portalGuideUrl(this.svc.platformHost(), def.help, location, this.i18n.lang()) : null, true, () => runner);
    runner = new TourRunner(host, runSteps, {
      anchorWaitMs: TOUR_LIMITS.anchorWaitMs,
      taskWaitMs: TOUR_LIMITS.readyWaitMs,
      onEnd: (reason) => void this.ended(def, reason),
    });
    this.active = { def, runner };
    this.svc.running.set(def.id);
    await runner.start();
  }

  private async ended(def: TourDef, reason: TourEndReason): Promise<void> {
    if (this.active?.def === def) this.active = null;
    if (!this.active) this.svc.running.set(null);
    if (reason === 'empty') return;
    await this.save({ seen: { [def.id]: { v: def.version, s: reason === 'done' ? 'done' : 'skipped' } }, ...(reason === 'never' ? { auto: false } : {}) });
  }

  /** a one-step card with its own buttons; resolves with the button pressed (Esc / × = secondary) */
  private card(c: { title: string; text: string; primary: string; secondary: string }): Promise<'primary' | 'secondary'> {
    this.active?.runner.close();
    return new Promise((resolve) => {
      let runner!: TourRunner<Element>;
      const host = this.host(null, false, () => runner);
      runner = new TourRunner(host, [{ id: 'card', anchors: [], title: c.title, text: c.text, placement: 'center', cta: { primary: c.primary, secondary: c.secondary }, testid: TID.tour.invite }], {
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
      // the portal has no drawer and no side menu: `click:<tid>` and `close-overlays` are the DOM host's
      before: () => undefined,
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

  /* ---------------------------------------------------------------- the viewer, the texts */

  private viewer(): TourViewer {
    return { can: () => false, isOwner: false, features: this.svc.features(), phone: !!this.doc.defaultView?.matchMedia(PORTAL_PHONE).matches };
  }

  private texts(): Promise<void> {
    const key = `${SCOPE}/${this.i18n.lang()}`;
    let p = this.loaded.get(key);
    if (!p) {
      p = firstValueFrom(this.transloco.load(key)).then(() => undefined);
      this.loaded.set(key, p);
    }
    return p;
  }

  /** a key of the `portal-tour` scope, {{params}} filled in; the key itself when missing */
  private t(key: string, params: Record<string, string> = {}): string {
    const v = this.lookup(key);
    return (v ?? key).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => params[k] ?? '');
  }

  private text(s: TourStep): string {
    if (this.lookup(s.text) === null && s.fallbackText) return this.t(s.fallbackText);
    return this.t(s.text);
  }

  private lookup(key: string): string | null {
    const dict = this.transloco.getTranslation(`${SCOPE}/${this.i18n.lang()}`) as Record<string, unknown>;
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
      /* the local copy is already updated; the next change sends it again */
    }
  }
}
