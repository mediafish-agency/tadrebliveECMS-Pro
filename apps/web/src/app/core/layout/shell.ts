import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { MatSidenavModule } from '@angular/material/sidenav';
import { filter, map } from 'rxjs';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { PLATFORM_HOME, landingUrl } from '../auth/home';
import { I18nService } from '../i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { PageTitle } from './page-title.service';
import { PLATFORM_MENU, TENANT_MENU, matchMenuItem } from './menu';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';

/**
 * OWNER: F1. Authenticated app frame: top bar + mat-sidenav (start side = right in RTL).
 * Desktop: 256px sidebar collapsible to a 72px icon rail (UserPrefs.sidebarCollapsed). Mobile: overlay drawer.
 * The platform host has no dashboard, so '/' redirects to the centers list.
 */
@Component({
  selector: 'ecms-shell',
  imports: [RouterOutlet, MatSidenavModule, Sidebar, Topbar],
  template: `
    <ecms-topbar [menuOpen]="menuOpen()" (menuToggle)="toggleMenu()" />
    <mat-sidenav-container class="frame" [autosize]="true" [hasBackdrop]="isMobile()" (backdropClick)="mobileOpen.set(false)">
      <mat-sidenav class="sidenav" position="start" [mode]="isMobile() ? 'over' : 'side'" [opened]="isMobile() ? mobileOpen() : true"
                   [disableClose]="!isMobile()" (closedStart)="mobileOpen.set(false)" [class.rail]="rail()"
                   [attr.data-testid]="TID.shell.sidebar">
        <ecms-sidebar [rail]="rail()" (navigate)="onNavigate()" />
      </mat-sidenav>
      <mat-sidenav-content class="content">
        <main id="main" tabindex="-1">
          <router-outlet />
        </main>
      </mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styles: `
    :host { display: flex; flex-direction: column; block-size: 100dvh; overflow: hidden; }
    .frame { flex: 1; min-block-size: 0; background: var(--mat-sys-surface-container-low); }
    .sidenav {
      inline-size: var(--ecms-sidebar-w); background: var(--mat-sys-surface); transition: inline-size .2s ease;
      --mat-sidenav-container-divider-color: var(--ecms-outline);
    }
    .sidenav.mat-drawer-side { --mat-sidenav-container-shape: 0; }
    .sidenav.rail { inline-size: var(--ecms-rail-w); }
    .content { display: flex; flex-direction: column; }
    main { flex: 1; outline: none; min-inline-size: 0; }
    @media (prefers-reduced-motion: reduce) { .sidenav { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {
  protected readonly TID = TID;
  private router = inject(Router);
  private ctx = inject(AppContext);
  private prefs = inject(UserPrefs);
  private i18n = inject(I18nService);
  private toast = inject(Toast);
  private pageTitle = inject(PageTitle);

  readonly isMobile = toSignal(
    inject(BreakpointObserver).observe('(max-width: 959.98px)').pipe(map((s) => s.matches)),
    { initialValue: false },
  );
  readonly mobileOpen = signal(false);
  readonly rail = computed(() => !this.isMobile() && this.prefs.sidebarCollapsed());
  readonly menuOpen = computed(() => (this.isMobile() ? this.mobileOpen() : !this.rail()));
  private firstNavigation = true;

  constructor() {
    inject(ThemeService); // applies theme/density/brand classes on <html>
    this.prefs.applyUserSettings(); // saved language + numerals of the signed-in user
    const destroyRef = inject(DestroyRef);
    this.router.events.pipe(filter((e) => e instanceof NavigationStart), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.pageTitle.set(this.menuTitle((e as NavigationStart).url));
    });
    // The shell is a route component, so it always exists before the NavigationEnd of the navigation that created it.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed(destroyRef)).subscribe((e) => {
      this.onNavigationEnd((e as NavigationEnd).urlAfterRedirects);
    });
  }

  toggleMenu() {
    if (this.isMobile()) {
      this.mobileOpen.update((o) => !o);
      return;
    }
    this.prefs.save({ sidebarCollapsed: !this.prefs.sidebarCollapsed() }).catch((e) => this.toast.error(e));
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

  private menuTitle(url: string): string {
    const path = url.split(/[?#]/)[0] || '/';
    const item = matchMenuItem(this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU, path);
    return item ? this.i18n.t(item.label) : '';
  }
}
