import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { BrandMark } from '../ui/brand-mark';
import { TourHelpMenu } from '../tour/tour-help-menu';
import { NotificationBell } from './notification-bell';
import { UserMenu } from './user-menu';

/** OWNER: F1. White 60px app bar: sidebar/drawer toggle, center logo + name, ع/EN, theme, «؟» tours and notifications bell (centers only), user menu. */
@Component({
  selector: 'ecms-topbar',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiHint, BrandMark, NotificationBell, TourHelpMenu, UserMenu],
  host: { class: 'ecms-topbar', '[class.platform]': 'ctx.isPlatform()' },
  template: `
    <!-- desktop: collapse/expand the sidebar panel (the panel glyph mirrors with the sidebar in RTL); phones: the drawer -->
    <button tuiIconButton type="button" appearance="flat" size="s" class="toggle" [class.rtl-flip]="!mobile()"
            [iconStart]="mobile() ? '@tui.menu' : menuOpen() ? '@tui.panel-left-close' : '@tui.panel-left-open'" (click)="menuToggle.emit()"
            aria-controls="app-sidebar" [attr.aria-expanded]="menuOpen()" [tuiHint]="'shell.toggleMenu' | transloco"
            data-testid="shell-menu-toggle">{{ 'shell.toggleMenu' | transloco }}</button>

    <!-- named by its own text, never an aria-label: on phones the name is clipped to nothing and the visible text is the
         mark alone, so a label could not contain it (WCAG 2.5.3, axe label-content-name-mismatch) -->
    <a class="brand" routerLink="/">
      <ecms-brand-mark [size]="34" [decorative]="true" />
      <span class="name">{{ i18n.l(ctx.displayName()) }}</span>
      <span class="sr-only"> — {{ 'nav.home' | transloco }}</span>
    </a>

    <span class="spacer"></span>

    <div class="tools">
      <!-- the same «English» / «العربية» + translate icon as the login page, settings and the receipt (icon only on phones) -->
      <button tuiButton type="button" appearance="flat" size="s" class="lang" iconStart="@tui.languages" (click)="toggleLang()"
              [attr.data-testid]="TID.shell.langToggle" [tuiHint]="'shell.switchLanguage' | transloco"
              [attr.aria-label]="'shell.switchLanguage' | transloco" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'">
        <span class="lang-label">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</span>
      </button>
      <button tuiIconButton type="button" appearance="flat" size="s" class="theme" (click)="toggleTheme()" data-testid="theme-toggle"
              [iconStart]="theme.isDark() ? '@tui.sun' : '@tui.moon'"
              [tuiHint]="(theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco">
        {{ (theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco }}
      </button>
      <!-- «؟»: the guided tours and this page's guide (center staff only; never the console) -->
      @if (!ctx.isPlatform()) { <ecms-tour-help-menu /> }
      @if (!ctx.isPlatform()) { <ecms-notification-bell /> }
      <span class="sep" aria-hidden="true"></span>
      <ecms-user-menu />
    </div>
  `,
  styles: `
    :host {
      display: flex; align-items: center; gap: 8px; flex: none;
      block-size: var(--ecms-topbar-h); padding-inline: 12px 16px;
      background: var(--ecms-surface); box-shadow: inset 0 -1px 0 var(--ecms-border);
      position: relative; z-index: 3;
    }
    .toggle { color: var(--ecms-text-2); }
    .brand {
      display: flex; align-items: center; gap: 10px; min-inline-size: 0;
      text-decoration: none; color: inherit; padding-inline: 4px; border-radius: var(--ecms-radius-s);
    }
    .name { font: var(--ecms-font-heading); min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .spacer { flex: 1 1 auto; }
    .tools { display: flex; align-items: center; gap: 4px; flex: none; }
    .lang { min-inline-size: 40px; font-weight: 500; padding-inline: 10px; }
    .theme { color: var(--ecms-text-2); }
    .sep { inline-size: 1px; block-size: 24px; background: var(--ecms-border); margin-inline: 8px; }
    @media (max-width: 599.98px) {
      :host { padding-inline: 8px; gap: 4px; }
      .sep { display: none; }
      .name { font-size: 15px; }
      /* 40px touch targets (the global hitbox adds 2px around each) */
      .toggle[tuiIconButton], .theme[tuiIconButton], .lang[tuiButton] { --t-size: var(--tui-height-m); }
      .lang { padding-inline: 0; inline-size: var(--tui-height-m); }
      .lang-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
      .tools { gap: 2px; }
      .brand { min-block-size: 44px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Topbar {
  readonly menuOpen = input(false);
  /** phone/tablet layout: the toggle opens the drawer (hamburger) instead of collapsing the sidebar */
  readonly mobile = input(false);
  readonly menuToggle = output<void>();
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);

  toggleLang() {
    this.i18n.toggle();
    this.prefs.save({ lang: this.i18n.lang() }).catch((e) => this.toast.error(e));
  }

  toggleTheme() {
    this.theme.toggle().catch((e) => this.toast.error(e));
  }
}
