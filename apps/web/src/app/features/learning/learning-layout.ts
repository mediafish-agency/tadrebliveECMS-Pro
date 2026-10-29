import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiCell, TuiTitle, tuiCellOptionsProvider } from '@taiga-ui/core';
import { TuiAvatar } from '@taiga-ui/kit';
import { filter, map } from 'rxjs';
import { LRN_TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { PageHeader } from '../../core/ui/page-header';
import { learningAccess } from './learning-access';
import { LEARNING_SCOPE } from './learning.scope';

const BASE = '/learning';

interface Tab {
  key: 'overview' | 'courses' | 'bank' | 'quizzes' | 'media' | 'settings' | 'security';
  icon: string;
  link: string;
}

const TABS: readonly Tab[] = [
  { key: 'overview', icon: 'layout-dashboard', link: '' },
  { key: 'courses', icon: 'book-open', link: 'courses' },
  { key: 'bank', icon: 'library', link: 'bank' },
  { key: 'quizzes', icon: 'list-checks', link: 'quizzes' },
  { key: 'media', icon: 'folder-open', link: 'media' },
  { key: 'settings', icon: 'settings-2', link: 'settings' },
  // Phase 9b (video-core): «تنبيهات الحماية» (manage, protected video on)
  { key: 'security', icon: 'shield-alert', link: 'security' },
];

/**
 * OWNER: L-W2. The frame of «التعلّم» (docs/PHASE9-LMS-PLAN.md §9.1): vertical tabs on the start side, a pill strip on
 * phones (like «الموقع الإلكتروني»); each tab shows only to whom it serves (authoring: teach; quizzes: teach or grade;
 * settings: manage).
 */
@Component({
  selector: 'ecms-learning-layout',
  imports: [RouterLink, RouterOutlet, TranslocoPipe, TuiAvatar, TuiCell, TuiTitle, PageHeader],
  providers: [LEARNING_SCOPE, tuiCellOptionsProvider({ size: 'm' })],
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'learning.title' | transloco" [subtitle]="'learning.subtitle' | transloco" />
      <div class="layout">
        <nav class="tabs" [attr.aria-label]="'learning.title' | transloco" [attr.data-testid]="TID.nav">
          @for (t of tabs(); track t.key) {
            <a tuiCell class="tab" [routerLink]="t.link ? base + '/' + t.link : base" [class.on]="t.key === current()" [class.signal-notch]="t.key === current()"
               [attr.aria-current]="t.key === current() ? 'page' : null" [attr.data-testid]="TID.navTab(t.key)">
              <span class="tab-ico" size="s" [round]="false" [tuiAvatar]="'@tui.' + t.icon" aria-hidden="true"></span>
              <span tuiTitle class="tab-text">
                <span class="tab-title">{{ 'learning.nav.' + t.key | transloco }}</span>
                <span tuiSubtitle class="tab-hint">{{ 'learning.navHint.' + t.key | transloco }}</span>
              </span>
            </a>
          }
        </nav>
        <div class="body"><router-outlet /></div>
      </div>
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 248px minmax(0, 1fr); gap: 24px; align-items: start; }
    .tabs {
      display: flex; flex-direction: column; gap: 2px; position: sticky; inset-block-start: 16px; padding: 8px;
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .tab { border-radius: var(--ecms-radius-m); text-decoration: none; color: var(--ecms-text-2); transition: background-color var(--ecms-dur) var(--ecms-ease); }
    .tab:hover, .tab.on { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tab.signal-notch::before { inset-inline-start: -8px; }
    .tab-ico { align-self: center; background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .tab.on .tab-ico { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .tab-text { min-inline-size: 0; }
    .tab-title { font-weight: 500; line-height: 1.4; }
    .tab .tab-hint { display: block; color: var(--ecms-text-3); line-height: 1.4; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .tabs { flex-direction: row; overflow-x: auto; position: static; padding: 0; gap: 8px; background: none; box-shadow: none;
        scrollbar-width: none; margin-inline: -16px; padding-inline: 16px; }
      .tab { flex: none; min-block-size: 44px; box-sizing: border-box; padding-block: 6px; padding-inline: 6px 14px; border-radius: var(--ecms-radius-pill);
        border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
      .tab.signal-notch::before { display: none; }
      .tab.on { border-color: var(--ecms-ink); }
      .tab .tab-ico { --t-size: 28px; border-radius: 50%; }
      .tab .tab-hint { display: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningLayout {
  protected readonly TID = LRN_TID;
  protected readonly base = BASE;
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(AppContext);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly tabs = computed<Tab[]>(() => {
    const a = learningAccess(this.auth.user());
    // authoring tabs: teach; the overview and the quizzes (graders read them and reach the attempts): teach or grade;
    // the settings: manage
    const video = this.ctx.learning()?.video === true;
    return TABS.filter((t) => (t.key === 'security' ? a.manage && video : t.key === 'settings' ? a.manage : t.key === 'overview' || t.key === 'quizzes' ? a.teach || a.grade : a.teach));
  });

  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  protected readonly current = computed(() => {
    const path = this.url().split(/[?#]/)[0]!;
    const rest = path.startsWith(BASE) ? path.slice(BASE.length).replace(/^\/+/, '').split('/')[0] : '';
    return TABS.find((t) => t.link === rest)?.key ?? 'overview';
  });

  constructor() {
    effect(() => {
      this.current();
      afterNextRender(() => this.revealActiveTab(), { injector: this.injector });
    });
  }

  private revealActiveTab(): void {
    const strip = this.host.nativeElement.querySelector<HTMLElement>('.tabs');
    const tab = strip?.querySelector<HTMLElement>('.tab.on');
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
