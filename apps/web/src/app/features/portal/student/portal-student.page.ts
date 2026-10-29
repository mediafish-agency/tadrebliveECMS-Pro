import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild, type Type,
} from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalChild, type PortalOverview } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalData } from '@ecms/client/portal/portal-data';
import { loadProblem, type LoadProblem } from '@ecms/client/portal/portal-errors';
import { PORTAL_TAB_ICONS, moneyParts, portalTabs, tabFromQuery, type PortalTabKey } from '../portal-tabs';
import { initials } from '@ecms/client/portal/portal-format';
import { PortalProblem } from '../ui/portal-problem';
import { PortalOverviewTab } from './portal-overview.tab';
import { SECTION_STYLES } from './section-styles';
import { revealTab, tabEdges } from './tab-reveal';

/** Every tab but the overview is a lazy chunk, loaded when it is opened (NgComponentOutlet; `@defer` would add its
 * runtime to the initial bundle). */
const TAB_LOADERS: Readonly<Record<Exclude<PortalTabKey, 'overview'>, () => Promise<Type<unknown>>>> = {
  attendance: () => import('./portal-attendance.tab').then((m) => m.PortalAttendanceTab),
  marks: () => import('./portal-marks.tab').then((m) => m.PortalMarksTab),
  exams: () => import('./portal-exams.tab').then((m) => m.PortalExamsTab),
  results: () => import('./portal-results.tab').then((m) => m.PortalResultsTab),
  schedule: () => import('./portal-schedule.tab').then((m) => m.PortalScheduleTab),
  lms: () => import('./portal-lms.tab').then((m) => m.PortalLmsTab),
  books: () => import('./portal-books.tab').then((m) => m.PortalBooksTab),
  learning: () => import('./portal-learning.tab').then((m) => m.PortalLearningTab),
  money: () => import('./portal-money.tab').then((m) => m.PortalMoneyTab),
};

/**
 * OWNER: W6 (Phase 4). /portal/s/:id — one student: the head (name, code, grade), the switcher between the students of
 * this number (when there are several), and the tabs: «نظرة عامة» then the sections the center shows (PortalOverview
 * .sections; portal-tabs.ts) — «المستحقات والإيصالات» only when the API says money is shown. The tab is in the address
 * (`?tab=`), so back / reload keep it. Every tab but the overview is a lazy chunk loaded when opened. A student
 * this number does not see is «الطالب غير موجود» (the API's 404, the same as one that does not exist).
 */
@Component({
  selector: 'ecms-portal-student',
  imports: [
    NgComponentOutlet, RouterLink, TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, PortalOverviewTab, ...I18N_PIPES,
  ],
  template: `
    <section class="student enter" *transloco="let t">
      @if (others().length) {
        <nav class="switcher" [attr.aria-label]="t('portal.home.title')" [attr.data-testid]="TID.portal.switcher">
          <a class="back" routerLink="/portal"><tui-icon icon="@tui.chevron-right" class="back-ico" aria-hidden="true" />{{ t('portal.home.title') }}</a>
          <ul role="list">
            @for (c of children(); track c.id) {
              <li>
                <a class="pill" [routerLink]="['/portal/s', c.id]" [queryParams]="tab() === 'overview' ? {} : { tab: tab() }"
                   [attr.aria-current]="c.id === studentId() ? 'page' : null" [attr.data-testid]="TID.portal.child(c.id)">{{ c.name }}</a>
              </li>
            }
          </ul>
        </nav>
      }

      @switch (state()) {
        @case ('loading') {
          <div class="head box" aria-busy="true">
            <span class="sk sk-avatar" [tuiSkeleton]="true"></span>
            <div class="grow"><span class="sk sk-name" [tuiSkeleton]="true">—</span><span class="sk sk-meta" [tuiSkeleton]="true">—</span></div>
          </div>
          <div class="box sk-tabs"><span class="sk sk-row" [tuiSkeleton]="true"></span><span class="sk sk-row" [tuiSkeleton]="true"></span></div>
        }
        @case ('failed') {
          <div class="box"><ecms-portal-problem [problem]="problem()" (retry)="load(true)" /></div>
        }
        @default {
          @let o = overview()!;
          <header class="head box" [attr.data-testid]="TID.portal.head">
            <span class="avatar" aria-hidden="true">{{ initialsOf(o.student.name) }}</span>
            <div class="grow">
              <h1>{{ o.student.name }}</h1>
              <p class="meta">
                <span><tui-icon icon="@tui.id-card" /><bdi dir="ltr" class="num">{{ o.student.code }}</bdi></span>
                @if (o.student.grade) { <span><tui-icon icon="@tui.graduation-cap" />{{ o.student.grade }}</span> }
              </p>
            </div>
          </header>

          <div #tabbar class="tabbar" role="tablist" [attr.data-testid]="TID.portal.tabs" [attr.aria-label]="t('portal.tabs.label')" (keydown)="onTabKey($event)" (scroll)="measureEdges()"
               [class.fade-start]="edges().start" [class.fade-end]="edges().end">
            @for (k of tabs(); track k) {
              <button type="button" role="tab" class="tab" [class.active]="tab() === k" [id]="'portal-tab-' + k" [attr.aria-selected]="tab() === k"
                      [tabIndex]="tab() === k ? 0 : -1" aria-controls="portal-tabpanel" (click)="select(k)" [attr.data-testid]="TID.portal.tab(k)">
                <tui-icon [icon]="icons[k]" aria-hidden="true" />{{ t('portal.tabs.' + k) }}
              </button>
            }
          </div>

          <div class="pane" id="portal-tabpanel" role="tabpanel" [attr.aria-labelledby]="'portal-tab-' + tab()">
            @if (tab() === 'overview') {
              <ecms-portal-overview-tab [o]="o" />
            } @else if (tabComponent(); as comp) {
              <ng-container *ngComponentOutlet="comp; inputs: tabInputs()" />
            } @else if (tabFailed()) {
              <div class="box"><ecms-portal-problem problem="offline" (retry)="loadTab(tab())" /></div>
            } @else {
              <div class="box rows" aria-busy="true"><span class="sk sk-row" [tuiSkeleton]="true"></span><span class="sk sk-row" [tuiSkeleton]="true"></span></div>
            }
          </div>
        }
      }
    </section>
  `,
  styles: [SECTION_STYLES, `
    .student { display: flex; flex-direction: column; gap: 16px; }
    .switcher { display: flex; flex-direction: column; gap: 8px; min-inline-size: 0; }
    .back { position: relative; display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; color: var(--ecms-link); font-size: 14px; font-weight: 500;
      text-decoration: none; }
    .back::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: 100%; block-size: 44px; transform: translate(-50%, -50%); }
    .back-ico { font-size: 18px; transform: scaleX(calc(-1 * var(--tui-inline, 1))); }
    .switcher ul { list-style: none; margin: 0; padding: 2px; display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; }
    .switcher ul::-webkit-scrollbar { display: none; }
    .pill { display: inline-flex; align-items: center; min-block-size: 40px; padding: 0 16px; border-radius: 999px; white-space: nowrap; font-weight: 500;
      text-decoration: none; color: var(--ecms-text); background: var(--ecms-surface); box-shadow: inset 0 0 0 1px var(--ecms-border-strong); }
    .pill[aria-current='page'] { background: var(--portal-primary, var(--ecms-ink)); color: var(--portal-on-primary, #fff); box-shadow: none; }
    .pill:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }

    .head { display: flex; align-items: center; gap: 14px; padding: 16px; min-inline-size: 0; }
    .avatar { display: grid; place-items: center; flex: none; inline-size: 56px; block-size: 56px; border-radius: 50%;
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); font-weight: 700; font-size: 20px; }
    .grow { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    h1 { margin: 0; font: var(--ecms-font-title); overflow-wrap: anywhere; }
    .meta { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; color: var(--ecms-text-2); font-size: 13px;
      span { display: inline-flex; align-items: center; gap: 4px; } tui-icon { font-size: 16px; color: var(--ecms-text-3); } }

    /* the tabs: one scrolling row when they do not fit, the open one underlined in the center's colour */
    .tabbar { display: flex; gap: 2px; margin-block-start: -4px; overflow-x: auto; scrollbar-width: none; box-shadow: inset 0 -1px var(--ecms-border);
      --tab-fade-start: 0px; --tab-fade-end: 0px; }
    /* an edge fades out only while it hides tabs (tabEdges, at any width): the cue that the row scrolls, and never over
       the open tab once it is revealed at the strip's very end */
    .tabbar.fade-start { --tab-fade-start: 20px; }
    .tabbar.fade-end { --tab-fade-end: 20px; }
    .tabbar.fade-start, .tabbar.fade-end {
      mask-image: linear-gradient(to var(--portal-tab-end, left), transparent, #000 var(--tab-fade-start), #000 calc(100% - var(--tab-fade-end)), transparent);
    }
    :host-context([dir='ltr']) .tabbar { --portal-tab-end: right; }
    .tabbar::-webkit-scrollbar { display: none; }
    .tab { position: relative; display: inline-flex; align-items: center; gap: 6px; flex: none; min-block-size: 44px; padding: 0 10px; border: 0; background: none;
      font: inherit; font-size: 14px; font-weight: 500; color: var(--ecms-text-2); cursor: pointer; white-space: nowrap; border-radius: var(--ecms-radius-s) var(--ecms-radius-s) 0 0;
      transition: color var(--ecms-dur) var(--ecms-ease), background var(--ecms-dur) var(--ecms-ease);
      tui-icon { font-size: 16px; } }
    .tab:hover { color: var(--ecms-text); background: var(--ecms-surface-2); }
    .tab:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tab.active { color: var(--portal-primary-text, var(--ecms-text)); font-weight: 600; }
    .tab.active::after { content: ''; position: absolute; inset-inline: 8px; inset-block-end: 0; block-size: 3px; border-radius: 3px 3px 0 0;
      background: var(--portal-primary, var(--ecms-ink)); }
    @media (prefers-reduced-motion: reduce) { .tab { transition: none; } }
    .pane { min-block-size: 200px; }

    .sk-avatar { inline-size: 56px; block-size: 56px; border-radius: 50%; }
    .sk-name { block-size: 24px; inline-size: 55%; }
    .sk-meta { block-size: 16px; inline-size: 35%; }
    .sk-tabs { padding: 4px 16px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'measureEdges()' },
})
export class PortalStudentPage {
  protected readonly TID = TID;
  protected readonly icons = PORTAL_TAB_ICONS;
  private readonly data = inject(PortalData);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  private readonly ctx = inject(AppContext);

  /** route param `:id` (withComponentInputBinding) */
  readonly id = input.required<string>();
  /** query param `?tab=` */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });

  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly problem = signal<LoadProblem>('error');
  protected readonly overview = signal<PortalOverview | null>(null);
  protected readonly children = signal<PortalChild[]>([]);
  protected readonly others = computed(() => this.children().filter((c) => c.id !== this.studentId()));
  protected readonly tabs = computed(() => portalTabs(this.overview()?.sections, this.ctx.learning()?.app === true));
  protected readonly tab = computed<PortalTabKey>(() => tabFromQuery(this.tabParam(), this.tabs()));
  protected readonly money = computed(() => moneyParts(this.overview()?.sections));
  /** the open tab's component (null while its chunk loads) and its inputs */
  protected readonly tabComponent = signal<Type<unknown> | null>(null);
  protected readonly tabFailed = signal(false);
  protected readonly tabInputs = computed<Record<string, unknown>>(() => {
    const studentId = this.studentId();
    return this.tab() === 'money' ? { studentId, showBalance: this.money().balance, showReceipts: this.money().receipts } : { studentId };
  });
  private seq = 0;
  private tabSeq = 0;
  private readonly injector = inject(Injector);
  private readonly tabbar = viewChild<ElementRef<HTMLElement>>('tabbar');
  /** the page's first reveal is instant (item 1) */
  private revealed = false;
  /** the strip's edges that hide tabs (the fade goes there) */
  protected readonly edges = signal({ start: false, end: false });

  constructor() {
    effect(() => {
      this.studentId();
      this.i18n.lang();
      untracked(() => void this.load());
    });
    effect(() => {
      const tab = this.tab();
      untracked(() => void this.loadTab(tab));
    });
    // Phase 9b item 1: the open tab inside the strip's view (on a phone «التعلّم» starts past the edge)
    effect(() => {
      const tab = this.tab();
      if (this.state() !== 'ready') return;
      this.tabs();
      untracked(() => afterNextRender({
        read: () => {
          revealTab(this.tabbar()?.nativeElement, document.getElementById(`portal-tab-${tab}`), !this.revealed);
          this.revealed = true;
          this.measureEdges();
          // the labels' font can arrive after the first render and change the row's width
          void document.fonts?.ready.then(() => this.measureEdges());
        },
      }, { injector: this.injector }));
    });
  }

  /** Which edges of the strip hide tabs now (on scroll, resize and after a reveal). */
  protected measureEdges(): void {
    const el = this.tabbar()?.nativeElement;
    if (!el) return;
    const next = tabEdges(el);
    const cur = this.edges();
    if (next.start !== cur.start || next.end !== cur.end) this.edges.set(next);
  }

  /** The tab's chunk (the overview is in this one). */
  protected async loadTab(tab: PortalTabKey): Promise<void> {
    const run = ++this.tabSeq;
    this.tabComponent.set(null);
    this.tabFailed.set(false);
    if (tab === 'overview') return;
    try {
      const comp = await TAB_LOADERS[tab]();
      if (run === this.tabSeq) this.tabComponent.set(comp);
    } catch {
      if (run === this.tabSeq) this.tabFailed.set(true);
    }
  }

  protected async load(force = false): Promise<void> {
    const id = this.studentId();
    const run = ++this.seq;
    if (!Number.isInteger(id) || id <= 0) {
      this.problem.set('not_found');
      this.state.set('failed');
      return;
    }
    if (force || this.overview()?.student.id !== id) this.state.set('loading');
    // the switcher's list (cached); its failure only hides the switcher
    this.data.children(force).then((r) => run === this.seq && this.children.set(r.children), () => undefined);
    try {
      const o = await this.data.overview(id, force);
      if (run !== this.seq) return;
      this.overview.set(o);
      this.state.set('ready');
    } catch (e) {
      if (run !== this.seq) return;
      this.problem.set(loadProblem(e));
      this.state.set('failed');
    }
  }

  /** ← → (in the reading direction), Home and End move between the tabs and open them (the WAI-ARIA tabs pattern). */
  protected onTabKey(e: KeyboardEvent): void {
    const tabs = this.tabs();
    const i = tabs.indexOf(this.tab());
    const rtl = this.i18n.isRtl();
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : step ? (i + step + tabs.length) % tabs.length : -1;
    if (to < 0 || !tabs[to]) return;
    e.preventDefault();
    this.select(tabs[to]!);
    const el = document.getElementById(`portal-tab-${tabs[to]}`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  protected select(tab: PortalTabKey): void {
    if (tab === this.tab()) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'overview' ? null : tab }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected initialsOf(name: string): string {
    return initials(name);
  }
}
