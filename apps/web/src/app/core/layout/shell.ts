import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { filter, map } from 'rxjs';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { PLATFORM_HOME, landingUrl } from '../auth/home';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { PageTitle } from './page-title.service';
import { PLATFORM_MENU, TENANT_MENU, matchMenuItem } from './menu';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';

/** Below this width the sidebar becomes an overlay drawer. */
const MOBILE_QUERY = '(max-width: 959.98px)';

/**
 * OWNER: F1. Authenticated app frame: charcoal sidebar (inline-start = right in RTL) + white 60px top bar + scrolling main.
 * Desktop: 264px sidebar collapsible to a 72px icon rail (UserPrefs.sidebarCollapsed). Mobile: overlay drawer.
 * The platform host has no dashboard, so '/' redirects to the centers list.
 */
@Component({
  selector: 'ecms-shell',
  imports: [RouterOutlet, Sidebar, Topbar],
  host: {
    class: 'ecms-shell',
    '[class.rail]': 'rail()',
    '[class.mobile]': 'isMobile()',
    '[class.drawer-open]': 'isMobile() && mobileOpen()',
    '(keydown.escape)': 'closeDrawer()',
  },
  template: `
    <aside id="app-sidebar" class="ecms-sidebar" tuiTheme="dark" [attr.data-testid]="TID.shell.sidebar"
           [attr.inert]="drawerHidden() ? '' : null" [attr.aria-hidden]="drawerHidden() ? 'true' : null">
      <ecms-sidebar [rail]="rail()" (navigate)="onNavigate()" />
    </aside>
    @if (isMobile()) {
      <div class="ecms-backdrop" [class.on]="mobileOpen()" (click)="closeDrawer()" aria-hidden="true"></div>
    }
    <div class="ecms-main">
      <ecms-topbar [menuOpen]="menuOpen()" [mobile]="isMobile()" (menuToggle)="toggleMenu()" />
      <main id="main" tabindex="-1" class="ecms-canvas">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    :host { display: flex; block-size: 100dvh; overflow: hidden; background: var(--ecms-canvas); }

    .ecms-sidebar {
      flex: none;
      display: flex;
      flex-direction: column;
      inline-size: var(--ecms-sidebar-w);
      block-size: 100%;
      background: var(--ecms-sidebar-bg);
      color: var(--ecms-text);
      position: relative;
      z-index: 4;
      transition: inline-size var(--ecms-dur) var(--ecms-ease);
    }
    :host(.rail) .ecms-sidebar { inline-size: var(--ecms-rail-w); }

    .ecms-main { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; }
    main { flex: 1; min-block-size: 0; overflow: auto; outline: none; scroll-padding-block-start: 16px; }

    /* Mobile: off-canvas drawer from the inline-start edge. */
    :host(.mobile) .ecms-sidebar {
      position: fixed;
      inset-block: 0;
      inset-inline-start: 0;
      inline-size: min(300px, 86vw);
      z-index: 30;
      box-shadow: 0 0 40px rgb(0 0 0 / 35%);
      transform: translateX(calc(-104% * var(--tui-inline, 1)));
      visibility: hidden;
      transition: transform 260ms var(--ecms-ease), visibility 0s linear 260ms;
    }
    :host(.mobile.drawer-open) .ecms-sidebar {
      transform: none;
      visibility: visible;
      transition: transform 260ms var(--ecms-ease), visibility 0s;
    }
    .ecms-backdrop {
      position: fixed;
      inset: 0;
      z-index: 29;
      background: rgb(20 20 20 / 44%);
      opacity: 0;
      pointer-events: none;
      transition: opacity 260ms var(--ecms-ease);
    }
    .ecms-backdrop.on { opacity: 1; pointer-events: auto; }

    @media (prefers-reduced-motion: reduce) {
      .ecms-sidebar, :host(.mobile) .ecms-sidebar, .ecms-backdrop { transition: none !important; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {
  protected readonly TID = TID;
  private router = inject(Router);
  private ctx = inject(AppContext);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private pageTitle = inject(PageTitle);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly isMobile = toSignal(inject(BreakpointObserver).observe(MOBILE_QUERY).pipe(map((s) => s.matches)), {
    initialValue: typeof matchMedia === 'function' && matchMedia(MOBILE_QUERY).matches,
  });
  readonly mobileOpen = signal(false);
  readonly rail = computed(() => !this.isMobile() && this.prefs.sidebarCollapsed());
  readonly menuOpen = computed(() => (this.isMobile() ? this.mobileOpen() : !this.rail()));
  /** closed mobile drawer: out of the tab order and the accessibility tree */
  readonly drawerHidden = computed(() => this.isMobile() && !this.mobileOpen());
  private firstNavigation = true;

  constructor() {
    inject(ThemeService); // applies theme/density on <html> and Taiga's dark mode
    this.prefs.applyUserSettings(); // saved language + numerals of the signed-in user
    const destroyRef = inject(DestroyRef);
    this.router.events.pipe(filter((e) => e instanceof NavigationStart), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.pageTitle.setKey(this.menuTitleKey((e as NavigationStart).url));
    });
    // The shell is a route component, so it always exists before the NavigationEnd of the navigation that created it.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.mobileOpen.set(false);
      this.onNavigationEnd((e as NavigationEnd).urlAfterRedirects);
    });
    // leaving the mobile layout closes the drawer
    effect(() => {
      if (!this.isMobile()) this.mobileOpen.set(false);
    });
  }

  toggleMenu() {
    if (this.isMobile()) {
      this.mobileOpen.update((o) => !o);
      // keyboard users land inside the drawer that just opened
      if (this.mobileOpen()) this.focusAfterRender('#app-sidebar .item.active, #app-sidebar .item');
      return;
    }
    this.prefs.save({ sidebarCollapsed: !this.prefs.sidebarCollapsed() }).catch((e) => this.toast.error(e));
  }

  closeDrawer() {
    if (!this.isMobile() || !this.mobileOpen()) return;
    this.mobileOpen.set(false);
    this.focusAfterRender('[data-testid="shell-menu-toggle"]');
  }

  private focusAfterRender(selector: string) {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }

  onNavigate() {
    if (this.isMobile()) this.mobileOpen.set(false);
  }

  private onNavigationEnd(url: string) {
    const path = url.split(/[?#]/)[0] || '/';
    const first = this.firstNavigation;
    this.firstNavigation = false;
    if (path !== '/') return;
    if (this.ctx.isPlatform()) {
      void this.router.navigateByUrl(PLATFORM_HOME, { replaceUrl: true });
    } else if (first) {
      const home = landingUrl(false, this.prefs.settings());
      if (home !== '/') void this.router.navigateByUrl(home, { replaceUrl: true });
    }
  }

  private menuTitleKey(url: string): string | null {
    const path = url.split(/[?#]/)[0] || '/';
    return matchMenuItem(this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU, path)?.label ?? null;
  }
}
