import { ChangeDetectionStrategy, Component, DestroyRef, Directive, computed, effect, inject, input, output } from '@angular/core';
import { Router, RouterLink, type IsActiveMatchOptions } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHintOverflow, tuiDropdownOptionsProvider } from '@taiga-ui/core';
import { TuiBadgeNotification, TuiChevron } from '@taiga-ui/kit';
import { TuiNavigation } from '@taiga-ui/layout';
import { TID, type NavBadgeKey } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { IS_DESKTOP_APP } from '../context/desktop-shell';
import { AuthService } from '../auth/auth.service';
import { Toast } from '../feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import { NAV_BADGES } from '@ecms/client/notifications/nav-badges';
import { UserPrefs } from '../prefs/user-prefs.service';
import { PlatformBadgesStore } from '../../features/admin/platform-badges';
import {
  PLATFORM_MENU, TENANT_MENU, groupForUrl, matchMenuItem, navCan, platformNavCan, urlPath, visibleMenu, type MenuItem, type MenuSection,
  type PlatformBadgeKey,
} from './menu';
import { NavCurrent, NavExpanded } from './nav-a11y';
import { NavPins } from './nav-pins';
import { NavState } from './nav-state';

/**
 * A footer group's rail sub-menu opens upwards: Taiga's sided dropdown spans down from its head, which runs off the
 * bottom of the screen there (the options merge with the aside's own: navigation appearance, end align, offset).
 */
@Directive({ selector: '[ecmsDropUp]', providers: [tuiDropdownOptionsProvider({ direction: 'top' })] })
export class DropUp {}

/** Favorites group key in NavState / UserSettings.nav.open (no menu section uses it). */
const FAVORITES = 'favorites';
/** a pin is "here" only on its exact URL (its filters included) */
const EXACT_URL: IsActiveMatchOptions = { paths: 'exact', queryParams: 'exact', fragment: 'ignored', matrixParams: 'ignored' };

/**
 * OWNER: F1. The side menu: Taiga's Navigation aside (`aside[tuiNavigationAside]`, a tuiTheme="dark" island on the
 * charcoal --tui-theme-color = --ecms-sidebar-bg) with the brand in its header, top-level items, one accordion
 * (`tui-aside-group`) per titled menu section, and a footer with Favorites, Collapse/Expand (desktop) and
 * the tadreb.live logo (no «Powered by» text in the menu; the owner's call). Collapsed (desktop rail) the groups open as hover sub-menus (TuiAsideGroup's own dropdown).
 * Phones: the same aside, always expanded, as the shell's off-canvas drawer (drawer CSS here, behaviour in shell.ts).
 *
 * Taiga 5.26 pitfalls handled here (docs/DESIGN.md §4 «Side navigation»):
 * - an aside item is a tuiButton that draws its icons with ::before/::after, so the red active notch is a child
 *   <span class="notch"> (not .signal-notch::before);
 * - RouterLinkActive is a host directive of tuiAsideItem (no `routerLinkActive` here, NG0309): the active row is
 *   computed with matchMenuItem (longest prefix) → `.is-active`; Taiga's own `_active` look is reset; aria-current goes
 *   through RouterLinkActive itself (`ecmsNavCurrent`), which removes any other value;
 * - Taiga's dropdown a11y removes aria-expanded from a group head while the menu is expanded: `ecmsNavExpanded`;
 * - the rail sub-menu's title is the group button's textContent, so counts never sit inside a group button (a dot);
 * - a closed group keeps its rows in the DOM (tui-expand, visibility: hidden) and the rail sub-menu renders a second
 *   copy: e2e reaches rows through `navItem()` (e2e/helpers/nav.ts);
 * - Taiga's sizes / sticky position / header joint are overridden below (its selectors are :where()-wrapped).
 */
@Component({
  selector: 'ecms-sidebar',
  imports: [RouterLink, TranslocoPipe, TuiNavigation, TuiChevron, TuiBadgeNotification, TuiButton, TuiHintOverflow, NavCurrent, NavExpanded, DropUp],
  providers: [NavState],
  template: `
    <aside [tuiNavigationAside]="expanded()" id="app-sidebar" class="aside" [class.mobile]="mobile()" [class.drawer-open]="drawerOpen()"
           [attr.data-testid]="TID.shell.sidebar" [attr.inert]="hidden() ? '' : null" [attr.aria-hidden]="hidden() ? 'true' : null">
      <header class="brand">
        <!-- named by what it shows, then «الرئيسية» for a screen reader (WCAG 2.5.3, axe label-content-name-mismatch) -->
        <a class="product" routerLink="/" (click)="navigate.emit()">
          <img class="mark" src="brand/mark.svg" alt="" width="28" height="28" />
          <span class="product-text">
            <span class="product-name">ECMS <b>Pro</b></span>
            <span class="product-tag">{{ (isPlatform() ? 'shell.platformBadge' : 'app.tagline') | transloco }}</span>
          </span>
          <span class="sr-only">{{ 'nav.home' | transloco }}</span>
        </a>
      </header>

      <nav class="menu" [attr.aria-label]="'shell.navigation' | transloco">
        @for (section of sections(); track section.key) {
          @if (!section.label) {
            @for (item of section.items; track item.key) {
              <a tuiAsideItem class="item" [iconStart]="'@tui.' + item.icon" [routerLink]="item.link"
                 [routerLinkActiveOptions]="{ exact: !!item.exact }" [class.is-active]="activeKey() === item.key"
                 [ecmsNavCurrent]="activeKey() === item.key"
                 [attr.data-testid]="item.testId ?? TID.shell.nav(item.key)" (click)="navigate.emit()">
                <span class="notch" aria-hidden="true"></span>
                <span class="label">{{ item.label | transloco }}</span>
                @if (count(item); as n) {
                  @if (expanded()) {
                    <tui-badge-notification size="m" class="count" [attr.data-testid]="TID.shell.navBadge(item.key)">{{ badgeText(n) }}</tui-badge-notification>
                  } @else {
                    <tui-badge-notification size="xs" class="dot" aria-hidden="true" />
                  }
                }
              </a>
            }
          } @else {
            <tui-aside-group class="group" [open]="nav.isOpen(section.key)" (openChange)="nav.set(section.key, $event)">
              <button tuiAsideItem tuiChevron type="button" class="item head" [iconStart]="'@tui.' + section.icon"
                      [class.has-active]="hasActive(section)" [ecmsNavExpanded]="expanded() ? nav.isOpen(section.key) : null"
                      [attr.data-testid]="TID.shell.navGroup(section.key)">
                <ng-template>
                  @for (item of section.items; track item.key) {
                    <a tuiAsideItem class="item child" [routerLink]="item.link" [routerLinkActiveOptions]="{ exact: !!item.exact }"
                       [class.is-active]="activeKey() === item.key" [ecmsNavCurrent]="activeKey() === item.key"
                       [attr.data-testid]="item.testId ?? TID.shell.nav(item.key)" (click)="navigate.emit()">
                      <span class="notch" aria-hidden="true"></span>
                      <span class="label">{{ item.label | transloco }}</span>
                      @if (count(item); as n) {
                        <tui-badge-notification size="m" class="count" [attr.data-testid]="TID.shell.navBadge(item.key)">{{ badgeText(n) }}</tui-badge-notification>
                      }
                    </a>
                  }
                </ng-template>
                <span class="notch" aria-hidden="true"></span>
                <span class="label">{{ section.label | transloco }}</span>
                <!-- the rail sub-menu takes this button's text as its title: a dot, never a number, in here. It shows in the
                     rail and on a closed group of the expanded menu (an open group shows its rows' counts) -->
                <tui-badge-notification size="xs" class="dot" [class.on]="groupHasBadge(section) && !(expanded() && nav.isOpen(section.key))" aria-hidden="true" />
              </button>
            </tui-aside-group>
          }
        }
      </nav>

      <footer class="foot">
        <tui-aside-group ecmsDropUp class="group" [open]="nav.isOpen(FAVORITES)" (openChange)="nav.set(FAVORITES, $event)">
          <button tuiAsideItem tuiChevron type="button" class="item head" iconStart="@tui.star"
                  [ecmsNavExpanded]="expanded() ? nav.isOpen(FAVORITES) : null" [attr.data-testid]="TID.shell.navFavorites">
            <ng-template>
              @for (pin of pins(); track pin.id; let i = $index) {
                <div class="pin">
                  <a tuiAsideItem class="item child" [routerLink]="pin.tree" [routerLinkActiveOptions]="EXACT_URL"
                     [attr.data-testid]="TID.shell.navPin(i)" (click)="navigate.emit()">
                    <!-- the full label in a hint when the row cuts it -->
                    <span class="label" [tuiHintOverflow]="pin.label">{{ pin.label }}</span>
                  </a>
                  <button tuiIconButton type="button" size="xs" appearance="icon" iconStart="@tui.x" class="unpin" (click)="unpin(pin.id)">
                    {{ 'nav.unpin' | transloco }}: {{ pin.label }}
                  </button>
                </div>
              } @empty {
                <p class="empty">{{ 'nav.noPins' | transloco }}</p>
              }
            </ng-template>
            <span class="label">{{ 'nav.favorites' | transloco }}</span>
          </button>
        </tui-aside-group>
        @if (!mobile()) {
          <button tuiAsideItem type="button" class="item collapse" [iconStart]="expanded() ? '@tui.panel-left-close' : '@tui.panel-left-open'"
                  aria-controls="app-sidebar" [attr.aria-expanded]="expanded()" [attr.data-testid]="TID.shell.navCollapse" (click)="toggleCollapse()">
            <span class="label">{{ (expanded() ? 'shell.collapseMenu' : 'shell.expandMenu') | transloco }}</span>
          </button>
        }
        @if (expanded()) {
          <!-- the logo alone (no «Powered by» text in the menu); the alt still names the credit for screen readers -->
          <div class="powered">
            <img src="brand/tadreb-live-light.png" alt="Powered by tadreb.live" class="tadreb" width="96" height="18" />
          </div>
        }
      </footer>
    </aside>
  `,
  styles: `
    :host { display: contents; }

    /* ── the aside: Taiga's defaults (sticky at 3rem, 3rem / 14.375rem, black) → the app shell's column ── */
    .aside {
      position: relative; inset: auto; z-index: 4; flex: none;
      block-size: 100%; inline-size: var(--ecms-rail-w);
      padding: 0 12px 8px;
      background: var(--tui-theme-color); color: var(--ecms-text);
      transition: inline-size var(--ecms-dur) var(--ecms-ease);
    }
    .aside._expanded { inline-size: var(--ecms-sidebar-w); }
    .aside::before { display: none; } /* the rounded joint with a tuiNavigationHeader (the app has its own top bar) */

    /* header: the brand, as tall as the top bar; the mark sits in the icon column (centred in the rail) */
    .brand { flex: none; margin: 0 -12px 8px; padding: 0; box-shadow: inset 0 -1px var(--ecms-sidebar-line); }
    .product {
      display: flex; align-items: center; gap: 10px; overflow: hidden;
      block-size: var(--ecms-topbar-h); padding-inline: 22px; text-decoration: none; color: inherit; border-radius: var(--ecms-radius-m);
    }
    .product:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -4px; }
    .mark { inline-size: 28px; block-size: 28px; flex: none; } /* red chevron straight on the charcoal surface */
    .product-text { display: flex; flex-direction: column; min-inline-size: 0; line-height: 1.25; }
    .product-name { font-size: 16px; font-weight: 500; letter-spacing: -0.01em; white-space: nowrap; direction: ltr; text-align: start; }
    .product-name b { font-weight: 700; }
    .product-tag { font: var(--ecms-font-caption); font-size: 11px; color: var(--ecms-text-3); white-space: nowrap; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; }
    .aside:not(._expanded) .product-text { visibility: hidden; }

    /* ── rows: 40px (44px on phones), 10px radius; the icon column stays put while the width animates ── */
    :host .aside .item, .item.child {
      --t-size: 2.5rem; --t-radius: var(--ecms-radius-m); --t-margin: 0; --t-padding: 0 14px;
      gap: 12px; margin-block-end: 2px;
      font: var(--ecms-font-body); font-weight: 500; color: var(--ecms-text-2);
    }
    :host .aside .item::before { font-size: 1.25rem; color: var(--ecms-text-3); }
    :host .aside .item:hover, :host .aside .item.is-active, :host .aside .item.has-active { color: var(--ecms-text); }
    :host .aside .item:hover::before { color: var(--ecms-text-2); }
    /* Taiga's RouterLinkActive look (any prefix match; a group head is _active through its rows) is replaced by ours:
       the best match only (.is-active), and its group head while that group is closed or in the rail (.has-active) */
    :host .aside .item._active:not(.is-active, .has-active) { background: transparent; }
    :host .aside .item._active:not(.is-active, .has-active):hover { background: var(--tui-background-neutral-1-hover); }
    :host .aside .item.is-active, :host .aside .item.has-active { background: var(--ecms-surface-3); }
    :host .aside .item.is-active::before, :host .aside .item.has-active::before { color: var(--ecms-text); --tui-stroke-width: 0.125rem; }
    :host .aside .item.is-active .label { font-weight: 600; }
    .label { flex: 1; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; text-align: start; }
    /* a long label (a pin) must not widen the row: tui-expand is a grid whose track takes the rows' min-content width */
    :host .aside .label { contain: inline-size; }

    /* children: text only, aligned with their group's label (14 + 20 + 12); logical, Taiga's --t-padding is physical */
    :host .aside .item.child { padding-inline-start: 46px; } /* (tui-expand is Taiga's: no _ngcontent to match) */
    .child.is-active .label { font-weight: 600; }

    /* the active notch: red bar on the row's inline-start edge (mirrors in RTL); on a closed group / in the rail the
       group head carries it. Inside the aside only (the rail sub-menu has Taiga's check) */
    .notch {
      display: none; position: absolute; inset-inline-start: 0; inset-block: 25%; inline-size: 3px;
      border-radius: 0 3px 3px 0; background: var(--ecms-signal); transform: scaleX(var(--tui-inline, 1));
    }
    :host .aside .is-active > .notch, :host .aside .has-active > .notch { display: block; }
    /* the rail sub-menu marks the current page with Taiga's check (RouterLinkActive: any prefix match): best match only */
    .item.child._link._active:not(.is-active)::after { opacity: 0; }

    /* counts (expanded) and dots (rail) */
    .count { flex: none; font-variant-numeric: tabular-nums; }
    .dot { position: absolute; inset-block-start: 7px; inset-inline-start: 31px; pointer-events: none; }
    .head .dot:not(.on) { display: none; }

    /* ── footer: Favorites, Collapse, the tadreb.live logo ── */
    .foot::before { display: none; } /* Taiga's spacer: the nav column already pushes the footer down */
    .foot { flex: none; margin-inline: -12px; padding: 8px 12px 0; box-shadow: inset 0 1px var(--ecms-sidebar-line); }
    .pin { position: relative; }
    :host .aside .pin .item { padding-inline-end: 40px; }
    .unpin { position: absolute; inset-block-start: 50%; inset-inline-end: 6px; transform: translateY(-50%); opacity: 0; color: var(--ecms-text-2); }
    .pin:hover .unpin, .pin:focus-within .unpin { opacity: 1; }
    @media (hover: none) { .unpin { opacity: 1; } }
    .empty { margin: 0; padding: 6px 12px; font: var(--ecms-font-caption); color: var(--ecms-text-3); } /* rail sub-menu */
    :host .aside .empty { padding-block: 4px 10px; padding-inline: 46px 14px; }
    :host .aside .collapse::before { transform: scaleX(var(--tui-inline, 1)); } /* the panel glyph mirrors with the menu */
    .powered {
      display: flex; align-items: center; gap: 8px; padding: 10px 8px 4px;
      color: var(--ecms-text-3); font-size: 12px; white-space: nowrap; overflow: hidden;
    }
    .tadreb { block-size: 18px; inline-size: auto; }

    :host-context(html.compact) .aside .item { --t-size: 2.25rem; }

    /* ── phones / tablets (< 960px): the shell's off-canvas drawer from the inline-start edge ── */
    .aside.mobile {
      position: fixed; inset-block: 0; inset-inline-start: 0; z-index: 30;
      inline-size: min(300px, 86vw);
      box-shadow: 0 0 40px rgb(0 0 0 / 35%);
      transform: translateX(calc(-104% * var(--tui-inline, 1)));
      visibility: hidden;
      transition: transform 260ms var(--ecms-ease), visibility 0s linear 260ms;
    }
    .aside.mobile.drawer-open { transform: none; visibility: visible; transition: transform 260ms var(--ecms-ease), visibility 0s; }
    /* 44px touch targets in every density */
    @media (max-width: 599.98px) {
      :host .aside .item, :host-context(html.compact) .aside .item { --t-size: 2.75rem; }
    }
    @media (prefers-reduced-motion: reduce) {
      .aside, .aside.mobile, .aside.mobile.drawer-open { transition: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sidebar {
  /** full width (false = the desktop icon rail); phones are always expanded */
  readonly expanded = input(true);
  /** phone / tablet layout: the aside is the shell's drawer */
  readonly mobile = input(false);
  readonly drawerOpen = input(false);
  /** a menu row was followed (the shell closes the drawer) */
  readonly navigate = output<void>();

  protected readonly TID = TID;
  protected readonly FAVORITES = FAVORITES;
  protected readonly EXACT_URL = EXACT_URL;
  protected readonly nav = inject(NavState);
  private ctx = inject(AppContext);
  private auth = inject(AuthService);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private router = inject(Router);
  private navPins = inject(NavPins);
  private desktopApp = inject(IS_DESKTOP_APP);
  private badges = inject(NAV_BADGES);
  /** the platform console's counters (new leads, signups awaiting approval, open alerts) */
  private platformBadges = inject(PlatformBadgesStore);
  protected readonly isPlatform = this.ctx.isPlatform;

  /** closed drawer: out of the tab order and the accessibility tree */
  protected readonly hidden = computed(() => this.mobile() && !this.drawerOpen());
  readonly sections = computed<MenuSection[]>(() => {
    const user = this.auth.user(); // re-evaluate when the session/permissions change
    const platform = this.ctx.isPlatform();
    // a center feature's item (Phase 5: the WhatsApp inbox; Phase 9: «التعلّم») only while the boot says it is on
    const chat = this.ctx.whatsapp()?.chat === true;
    const learning = this.ctx.learning() !== null;
    return visibleMenu(platform ? PLATFORM_MENU : TENANT_MENU, platform ? platformNavCan(user) : navCan(user), {
      desktopApp: this.desktopApp, desktopLinks: this.ctx.desktopDownloads(), features: (f) => (f === 'chat' && chat) || (f === 'learning' && learning),
    });
  });
  /** the one menu row of the current page (longest prefix), and its accordion group */
  protected readonly activeKey = computed(() => matchMenuItem(this.sections(), urlPath(this.nav.url()))?.key ?? null);
  protected readonly activeGroup = computed(() => groupForUrl(this.sections(), this.nav.url()));
  protected readonly pins = computed(() => this.navPins.pins().map((p) => ({ ...p, tree: this.router.parseUrl(p.url) })));

  constructor() {
    // the group holding the current page opens by itself (locally: NavState never saves it)
    effect(() => this.nav.reveal(this.activeGroup()));
    // the console's counters poll while its menu exists
    if (this.ctx.isPlatform()) {
      this.platformBadges.start();
      inject(DestroyRef).onDestroy(() => this.platformBadges.stop());
    }
  }

  /** a closed group (or any group in the rail) holding the current page shows the notch on its head */
  protected hasActive(section: MenuSection): boolean {
    return this.activeGroup() === section.key && !(this.expanded() && this.nav.isOpen(section.key));
  }

  protected count(item: MenuItem): number {
    if (!item.badge) return 0;
    if (this.ctx.isPlatform()) return this.platformBadges.count(item.badge as PlatformBadgeKey);
    return this.badges()[item.badge as NavBadgeKey] ?? 0;
  }

  protected groupHasBadge(section: MenuSection): boolean {
    return section.items.some((i) => this.count(i) > 0);
  }

  /** «99+» at most, in the user's numerals, left to right */
  protected badgeText(n: number): string {
    const s = new Intl.NumberFormat(this.i18n.locale()).format(Math.min(n, 99)) + (n > 99 ? '+' : '');
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  protected toggleCollapse(): void {
    this.prefs.save({ sidebarCollapsed: !this.prefs.sidebarCollapsed() }).catch((e: unknown) => this.toast.error(e));
  }

  protected unpin(id: string): void {
    void this.navPins.unpin(id);
  }
}
