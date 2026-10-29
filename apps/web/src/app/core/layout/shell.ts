import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { APP_BASE_HREF } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { filter, map } from 'rxjs';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { landingUrl, platformHome, staffEntryHref } from '../auth/home';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { TourService } from '../tour/tour.service';
import { PageTitle } from './page-title.service';
import { PLATFORM_MENU, TENANT_MENU, matchMenuItem } from './menu';
import { Sidebar } from './sidebar';
import { SubscriptionBanner } from './subscription-banner';
import { Topbar } from './topbar';

/** Below this width the sidebar becomes an overlay drawer. */
const MOBILE_QUERY = '(max-width: 959.98px)';

/**
 * OWNER: F1. Authenticated app frame: charcoal side menu (Taiga Navigation aside, `sidebar.ts`; inline-start = right in
 * RTL) + white 60px top bar + scrolling main. Desktop: 260px menu collapsible to a 72px icon rail
 * (UserPrefs.sidebarCollapsed: the top bar toggle and the menu's own Collapse item). Below 960px: the same aside,
 * always expanded, as an off-canvas drawer; its behaviour lives here (backdrop, Escape, close on navigation and on a
 * row click, inert/aria-hidden when closed, focus in on open and back to the toggle on close).
 * On the platform host '/' (the console's root, `/admin`) redirects to the member's console home (platformHome).
 */
@Component({
  selector: 'ecms-shell',
  imports: [RouterOutlet, Sidebar, SubscriptionBanner, Topbar],
  host: {
    class: 'ecms-shell',
    '[class.rail]': 'rail()',
    '[class.mobile]': 'isMobile()',
    '[class.drawer-open]': 'isMobile() && mobileOpen()',
    '(keydown.escape)': 'closeDrawer()',
  },
  template: `
    <!-- the aside itself (id="app-sidebar", shell-sidebar, inert/aria-hidden while the drawer is closed) -->
    <ecms-sidebar [expanded]="!rail()" [mobile]="isMobile()" [drawerOpen]="mobileOpen()" (navigate)="onNavigate()" />
    @if (isMobile()) {
      <div class="ecms-backdrop" [class.on]="mobileOpen()" (click)="closeDrawer()" aria-hidden="true"></div>
    }
    <div class="ecms-main">
      <ecms-topbar [menuOpen]="menuOpen()" [mobile]="isMobile()" (menuToggle)="toggleMenu()" />
      <!-- «اشتراك المركز» banner slot (W3: trial days left, past due, read-only); renders nothing on the platform host -->
      <ecms-subscription-banner />
      <main id="main" tabindex="-1" class="ecms-canvas">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    :host { display: flex; block-size: 100dvh; overflow: hidden; background: var(--ecms-canvas); }

    .ecms-main { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; }
    main { flex: 1; min-block-size: 0; overflow: auto; outline: none; scroll-padding-block-start: 16px; }

    /* Mobile: the drawer itself is styled in sidebar.ts; its backdrop is here. */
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
      .ecms-backdrop { transition: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {
  private router = inject(Router);
  private ctx = inject(AppContext);
  private auth = inject(AuthService);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private pageTitle = inject(PageTitle);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private document = inject(DOCUMENT);
  private baseHref = inject(APP_BASE_HREF, { optional: true }) ?? '/';

  readonly isMobile = toSignal(inject(BreakpointObserver).observe(MOBILE_QUERY).pipe(map((s) => s.matches)), {
    initialValue: typeof matchMedia === 'function' && matchMedia(MOBILE_QUERY).matches,
  });
  readonly mobileOpen = signal(false);
  readonly rail = computed(() => !this.isMobile() && this.prefs.sidebarCollapsed());
  readonly menuOpen = computed(() => (this.isMobile() ? this.mobileOpen() : !this.rail()));
  /** closed mobile drawer: out of the tab order and the accessibility tree */
  readonly drawerHidden = computed(() => this.isMobile() && !this.mobileOpen());

  constructor() {
    inject(ThemeService); // applies theme/density on <html> and Taiga's dark mode
    this.prefs.applyUserSettings(); // saved language + numerals of the signed-in user
    const destroyRef = inject(DestroyRef);
    // «الجولة الإرشادية»: the tours watch the navigation from here on and borrow the phone drawer
    const tours = inject(TourService);
    tours.attachShell({ isMobile: () => this.isMobile(), openDrawer: () => this.mobileOpen.set(true), closeDrawer: () => this.mobileOpen.set(false) });
    destroyRef.onDestroy(() => tours.attachShell(null));
    this.router.events.pipe(filter((e) => e instanceof NavigationStart), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.pageTitle.setKey(this.menuTitleKey((e as NavigationStart).url));
    });
    // The shell is a route component, so it always exists before the NavigationEnd of the navigation that created it.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.mobileOpen.set(false);
      this.onNavigationEnd((e as NavigationEnd).urlAfterRedirects, (e as NavigationEnd).id);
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
      // (the current page's group is open, so its row is focusable; a row of a closed group is skipped)
      if (this.mobileOpen()) this.focusAfterRender('#app-sidebar .is-active, #app-sidebar [tuiAsideItem]');
      return;
    }
    this.prefs.save({ sidebarCollapsed: !this.prefs.sidebarCollapsed() }).catch((e) => this.toast.error(e));
  }

  closeDrawer() {
    if (!this.isMobile() || !this.mobileOpen()) return;
    this.mobileOpen.set(false);
    this.focusAfterRender('[data-testid="shell-menu-toggle"]');
  }

  /**
   * Focuses the first shown match, trying the selectors of the list in order (querySelector would take the first in
   * document order); rows of a closed accordion group stay in the DOM, hidden, and are skipped.
   */
  private focusAfterRender(selectors: string) {
    afterNextRender(() => {
      for (const selector of selectors.split(',')) {
        const shown = [...this.host.nativeElement.querySelectorAll<HTMLElement>(selector)].find((el) => el.checkVisibility({ visibilityProperty: true }));
        if (shown) return shown.focus();
      }
    }, { injector: this.injector });
  }

  onNavigate() {
    if (this.isMobile()) this.mobileOpen.set(false);
  }

  private onNavigationEnd(url: string, navigationId: number) {
    const path = url.split(/[?#]/)[0] || '/';
    // the user's home page is where the APP opens: only its very first navigation (the router counts from 1) lands
    // there. A later «/» — «الرجوع إلى النظام» on the full-screen reception screen, which re-creates the shell, even
    // when the app was opened on /pos itself — is the dashboard.
    const first = navigationId === 1;
    if (path !== '/') return;
    if (this.ctx.isPlatform()) {
      void this.router.navigateByUrl(platformHome(this.auth.user()), { replaceUrl: true });
    } else if (first) {
      const home = landingUrl(false, this.prefs.settings());
      // a center with its website on: the app opened at the root's `/` moves to the staff entry `/admin` (Phase 3)
      const href = staffEntryHref(home, { isPlatform: false, siteEnabled: this.ctx.siteEnabled(), baseHref: this.baseHref });
      if (href) this.document.location.replace(href);
      else if (home !== '/') void this.router.navigateByUrl(home, { replaceUrl: true });
    }
  }

  private menuTitleKey(url: string): string | null {
    const path = url.split(/[?#]/)[0] || '/';
    return matchMenuItem(this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU, path)?.label ?? null;
  }
}
