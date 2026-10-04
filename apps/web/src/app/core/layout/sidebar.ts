import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiHint, TuiIcon } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { IS_DESKTOP_APP } from '../context/desktop-shell';
import { AuthService } from '../auth/auth.service';
import { PLATFORM_MENU, TENANT_MENU, visibleMenu } from './menu';

/**
 * OWNER: F1. Sidebar content on the charcoal surface (the host <aside> is a tuiTheme="dark" island):
 * product mark, grouped navigation (full 264px or a 72px icon rail with hints), "Powered by tadreb.live" footer.
 * Active item: red notch on the inline-start edge (.signal-notch, mirrored in RTL) + bolder icon stroke.
 */
@Component({
  selector: 'ecms-sidebar',
  imports: [RouterLink, RouterLinkActive, TranslocoPipe, TuiHint, TuiIcon],
  host: { '[class.rail]': 'rail()' },
  template: `
    <a class="product" routerLink="/" (click)="navigate.emit()" [attr.aria-label]="'ECMS Pro · ' + ('nav.home' | transloco)">
      <img class="mark" src="brand/mark.svg" alt="" width="28" height="28" />
      <span class="product-text">
        <span class="product-name">ECMS <b>Pro</b></span>
        <span class="product-tag">{{ (isPlatform() ? 'shell.platformBadge' : 'app.tagline') | transloco }}</span>
      </span>
    </a>

    <nav class="nav" [attr.aria-label]="'shell.navigation' | transloco">
      @for (section of sections(); track section.key; let first = $first) {
        <div class="group" role="group" [attr.aria-label]="section.label ? (section.label | transloco) : null">
          @if (section.label) {
            <div class="section-title" aria-hidden="true">{{ section.label | transloco }}</div>
          } @else if (!first) {
            <div class="section-sep" aria-hidden="true"></div>
          }
          @for (item of section.items; track item.key) {
            <a class="item" [routerLink]="item.link" routerLinkActive="active signal-notch" [routerLinkActiveOptions]="{ exact: !!item.exact }"
               #rla="routerLinkActive" [attr.aria-current]="rla.isActive ? 'page' : null"
               [tuiHint]="rail() ? (item.label | transloco) : ''" tuiHintDirection="end"
               [attr.data-testid]="item.testId ?? TID.shell.nav(item.key)" (click)="navigate.emit()">
              <tui-icon class="ico" [icon]="'@tui.' + item.icon" />
              <span class="label">{{ item.label | transloco }}</span>
            </a>
          }
        </div>
      }
    </nav>

    <footer class="foot" dir="ltr">
      <span class="powered">Powered by</span>
      <img src="brand/tadreb-live-light.png" alt="tadreb.live" class="tadreb" width="96" height="18" />
    </footer>
  `,
  styles: `
    :host { display: flex; flex-direction: column; block-size: 100%; min-block-size: 0; }

    .product {
      display: flex; align-items: center; gap: 10px; flex: none;
      block-size: var(--ecms-topbar-h); padding-inline: 20px; text-decoration: none; color: inherit;
    }
    .mark { inline-size: 28px; block-size: 28px; flex: none; } /* red chevron straight on the charcoal surface */
    .product-text { display: flex; flex-direction: column; min-inline-size: 0; line-height: 1.25; }
    .product-name { font-size: 16px; font-weight: 500; letter-spacing: -0.01em; white-space: nowrap; direction: ltr; text-align: start; }
    .product-name b { font-weight: 700; }
    .product-tag { font: var(--ecms-font-caption); font-size: 11px; color: var(--ecms-text-3); white-space: nowrap; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; }

    .nav { flex: 1; min-block-size: 0; overflow-y: auto; overflow-x: hidden; padding: 4px 12px 16px; scrollbar-color: var(--ecms-sidebar-line) transparent; }
    .group { display: flex; flex-direction: column; gap: 2px; }
    .section-title {
      padding: 16px 12px 6px; font: var(--ecms-font-overline);
      color: var(--ecms-text-3); white-space: nowrap; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis;
    }
    .section-sep { block-size: 1px; background: var(--ecms-sidebar-line); margin: 12px 8px; }

    /* nav rows: 40px, 10px radius; the active row is a lighter layer with the red notch and a bolder icon stroke */
    .item {
      display: flex; align-items: center; gap: 12px; min-block-size: 40px; padding-inline: 12px;
      border-radius: var(--ecms-radius-m); color: var(--ecms-text-2); text-decoration: none; font-weight: 500;
      transition: background-color var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease);
    }
    .item:hover { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .item:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .item.active { background: var(--ecms-surface-3); color: var(--ecms-text); }
    /* the notch touches the sidebar's inline-start edge */
    .item.signal-notch::before { inset-inline-start: -12px; inset-block: 25%; }
    .ico { font-size: 20px; flex: none; color: var(--ecms-text-3); transition: color var(--ecms-dur) var(--ecms-ease); }
    .item:hover .ico { color: var(--ecms-text-2); }
    .item.active .ico { color: var(--ecms-text); --tui-stroke-width: 0.125rem; }
    .label { flex: 1; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    :host-context(html.compact) .item { min-block-size: 36px; }
    /* short desktop viewports (1440×900): the whole menu, down to «الإدارة», fits without a hidden scroll */
    @media (min-width: 600px) and (max-height: 959.98px) {
      .item { min-block-size: 36px; }
      .section-title { padding-block: 10px 4px; }
    }
    /* phones (drawer): 44px touch targets in every density */
    @media (max-width: 599.98px) {
      .item, :host-context(html.compact) .item { min-block-size: 44px; }
    }

    /* dir="ltr": «Powered by [tadreb.live]» reads in English order in the Arabic UI too (as on the receipt) */
    .foot {
      flex: none; display: flex; align-items: center; gap: 8px; padding: 14px 20px;
      border-block-start: 1px solid var(--ecms-sidebar-line); color: var(--ecms-text-3); font-size: 12px;
    }
    .tadreb { block-size: 18px; inline-size: auto; }
    :host-context(html[dir='rtl']) .foot { justify-content: flex-end; } /* still on the page's start (right) edge */

    /* Icon rail */
    :host(.rail) .product { padding-inline: 0; justify-content: center; }
    :host(.rail) .product-text,
    :host(.rail) .label,
    :host(.rail) .section-title { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    :host(.rail) .nav { padding-inline: 12px; }
    :host(.rail) .group:not(:first-child)::before { content: ''; display: block; block-size: 1px; background: var(--ecms-sidebar-line); margin: 10px 6px; }
    :host(.rail) .section-sep { display: none; }
    :host(.rail) .item { justify-content: center; padding-inline: 0; }
    :host(.rail) .foot { display: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sidebar {
  readonly rail = input(false);
  readonly navigate = output<void>();
  protected readonly TID = TID;
  private ctx = inject(AppContext);
  private auth = inject(AuthService);
  private desktopApp = inject(IS_DESKTOP_APP);
  protected readonly isPlatform = this.ctx.isPlatform;
  readonly sections = computed(() => {
    this.auth.user(); // re-evaluate when the session/permissions change
    return visibleMenu(this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU, (p) => this.auth.can(p), { desktopApp: this.desktopApp });
  });
}
