import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCell, TuiIcon, TuiTitle, tuiCellOptionsProvider } from '@taiga-ui/core';
import { TuiAvatar, TuiProgress } from '@taiga-ui/kit';
import { filter, map } from 'rxjs';
import { TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { websiteElementProviders } from './center-editor-api';
import { INQUIRIES_LINK, websiteAccess } from './website-access';
import { WebsiteStore } from './website.store';

export const WEBSITE_BASE = '/settings/website';

interface Tab {
  key: string;
  icon: string;
  /** the path under /settings/website ('' = the overview), or an absolute link (the inquiries list) */
  link: string;
  external?: boolean;
}

const TABS: readonly Tab[] = [
  { key: 'overview', icon: 'layout-dashboard', link: '' },
  { key: 'theme', icon: 'palette', link: 'theme' },
  { key: 'pages', icon: 'files', link: 'pages' },
  { key: 'teachers', icon: 'book-user', link: 'teachers' },
  { key: 'groups', icon: 'users', link: 'groups' },
  { key: 'settings', icon: 'settings-2', link: 'settings' },
];

/**
 * /settings/website «الموقع الإلكتروني» — the builder's frame (docs/SAAS-DESIGN.md §6): vertical tabs on the start side
 * (a pill strip on phones, like «إعدادات المركز»), the screen on the other; «طلبات الالتحاق» links to the engine list.
 * Loads the store once; a server without the website API (501) gets one clear notice instead of broken screens.
 */
@Component({
  selector: 'ecms-website-layout',
  imports: [RouterLink, RouterOutlet, TranslocoPipe, TuiAvatar, TuiButton, TuiCell, TuiIcon, TuiProgress, TuiTitle, PageHeader],
  providers: [...websiteElementProviders(), provideTranslocoScope('website', 'cms'), tuiCellOptionsProvider({ size: 'm' })],
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'website.title' | transloco" [subtitle]="'website.subtitle' | transloco" />
      <div class="layout">
        <nav class="tabs" [attr.aria-label]="'website.title' | transloco" [attr.data-testid]="TID.website.tabs">
          @for (t of tabs(); track t.key) {
            <a tuiCell class="tab" [routerLink]="t.external ? t.link : (t.link ? base + '/' + t.link : base)" [class.on]="t.key === current()"
               [class.signal-notch]="t.key === current()" [attr.aria-current]="t.key === current() ? 'page' : null" [attr.data-testid]="TID.website.nav(t.key)">
              <span class="tab-ico" size="s" [round]="false" [tuiAvatar]="'@tui.' + t.icon" aria-hidden="true"></span>
              <span tuiTitle class="tab-text">
                <span class="tab-title">{{ ('website.nav.' + t.key) | transloco }}</span>
                <span tuiSubtitle class="tab-hint">{{ ('website.navHint.' + t.key) | transloco }}</span>
              </span>
            </a>
          }
        </nav>
        <div class="body">
          @if (store.load() === 'loading') { <progress tuiProgressBar size="xs" class="loading" [attr.aria-label]="'common.loading' | transloco"></progress> }
          @if (store.unavailableReason(); as why) {
            <div class="notice warn" role="status" data-testid="website-unavailable-site">
              <tui-icon icon="@tui.circle-off" /><span>{{ ('website.availability.' + why) | transloco }}</span>
            </div>
          }
          @if (store.unavailable()) {
            <div class="notice warn" role="status" data-testid="website-unavailable">
              <tui-icon icon="@tui.construction" /><span>{{ 'website.unavailable' | transloco }}</span>
            </div>
          } @else if (store.load() === 'failed') {
            <div class="notice bad" role="alert">
              <tui-icon icon="@tui.cloud-off" /><span class="grow">{{ 'errors.generic' | transloco }}</span>
              <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="store.reload()">{{ 'common.retry' | transloco }}</button>
            </div>
          }
          <router-outlet />
        </div>
      </div>
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 248px minmax(0, 1fr); gap: 24px; align-items: start; }
    .tabs {
      display: flex; flex-direction: column; gap: 2px; position: sticky; inset-block-start: 16px; padding: 8px;
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .tab { border-radius: var(--ecms-radius-m); text-decoration: none; color: var(--ecms-text-2);
      transition: background-color var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease); }
    .tab:hover, .tab.on { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tab.signal-notch::before { inset-inline-start: -8px; }
    .tab-ico { align-self: center; background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .tab.on .tab-ico { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .tab-text { min-inline-size: 0; }
    .tab-title { font-weight: 500; line-height: 1.4; }
    .tab .tab-hint { display: block; color: var(--ecms-text-3); line-height: 1.4; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    .loading { inline-size: 100%; color: var(--ecms-ink); }
    .grow { flex: 1; align-self: center; }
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
export class WebsiteLayout {
  protected readonly TID = TID;
  protected readonly base = WEBSITE_BASE;
  protected readonly store = inject(WebsiteStore);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly tabs = computed<Tab[]>(() => {
    const a = websiteAccess(this.auth.user());
    return [
      ...TABS.filter((t) => (t.key === 'teachers' ? a.teachers : t.key === 'groups' ? a.groups : true)),
      ...(a.inquiries ? [{ key: 'inquiries', icon: 'inbox', link: INQUIRIES_LINK, external: true }] : []),
    ];
  });

  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  /** the tab of the current address (/settings/website/theme → theme; a deeper page keeps its tab) */
  protected readonly current = computed(() => {
    const path = this.url().split(/[?#]/)[0]!;
    const i = path.indexOf(WEBSITE_BASE);
    const rest = i >= 0 ? path.slice(i + WEBSITE_BASE.length).replace(/^\/+/, '').split('/')[0] : '';
    return TABS.find((t) => t.link === rest)?.key ?? 'overview';
  });

  constructor() {
    void this.store.ensure();
    // keep the active tab visible in the phone strip
    effect(() => {
      this.current();
      this.i18n.t('website.nav.overview');
      afterNextRender(() => this.revealActiveTab(), { injector: this.injector });
    });
  }

  private revealActiveTab(): void {
    const strip = this.host.nativeElement.querySelector<HTMLElement>('.tabs');
    const tab = strip?.querySelector<HTMLElement>('.tab.on');
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    const s = strip.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < s.left) strip.scrollLeft += t.left - s.left - 16;
    else if (t.right > s.right) strip.scrollLeft += t.right - s.right + 16;
  }
}
