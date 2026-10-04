import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { I18nService } from '../i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { BrandMark } from '../ui/brand-mark';
import { UserMenu } from './user-menu';

/** OWNER: F1. White 60px app bar: menu toggle, center logo + name, ع/EN, theme, user menu. */
@Component({
  selector: 'ecms-topbar',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiHint, BrandMark, UserMenu],
  host: { class: 'ecms-topbar', '[class.platform]': 'ctx.isPlatform()' },
  template: `
    <button tuiIconButton type="button" appearance="flat" size="s" class="toggle" [class.rtl-flip]="menuOpen()"
            [iconStart]="menuOpen() ? '@font.menu_open' : '@font.menu'" (click)="menuToggle.emit()"
            aria-controls="app-sidebar" [attr.aria-expanded]="menuOpen()" [tuiHint]="'shell.toggleMenu' | transloco"
            data-testid="shell-menu-toggle">{{ 'shell.toggleMenu' | transloco }}</button>

    <a class="brand" routerLink="/" [attr.aria-label]="'nav.home' | transloco">
      <ecms-brand-mark [size]="34" />
      <span class="name">{{ i18n.l(ctx.displayName()) }}</span>
    </a>

    <span class="spacer"></span>

    <div class="tools">
      <!-- the same «English» / «العربية» + translate icon as the login page, settings and the receipt (icon only on phones) -->
      <button tuiButton type="button" appearance="flat" size="s" class="lang" iconStart="@font.translate" (click)="toggleLang()"
              [attr.data-testid]="TID.shell.langToggle" [tuiHint]="'shell.switchLanguage' | transloco"
              [attr.aria-label]="'shell.switchLanguage' | transloco" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'">
        <span class="lang-label">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</span>
      </button>
      <button tuiIconButton type="button" appearance="flat" size="s" class="theme" (click)="toggleTheme()" data-testid="theme-toggle"
              [iconStart]="theme.isDark() ? '@font.light_mode' : '@font.dark_mode'"
              [tuiHint]="(theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco">
        {{ (theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco }}
      </button>
      <span class="sep" aria-hidden="true"></span>
      <ecms-user-menu />
    </div>
  `,
  styles: `
    :host {
      display: flex; align-items: center; gap: 8px; flex: none;
      block-size: var(--ecms-topbar-h); padding-inline: 12px 16px;
      background: var(--ecms-surface); border-block-end: 1px solid var(--ecms-border);
      position: relative; z-index: 3;
    }
    .brand {
      display: flex; align-items: center; gap: 10px; min-inline-size: 0;
      text-decoration: none; color: inherit; padding-inline: 4px; border-radius: var(--ecms-radius-s);
    }
    .name { font-weight: 600; font-size: 16px; letter-spacing: -0.01em; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .spacer { flex: 1 1 auto; }
    .tools { display: flex; align-items: center; gap: 4px; flex: none; }
    .lang { min-inline-size: 40px; font-weight: 600; padding-inline: 10px; }
    .sep { inline-size: 1px; block-size: 24px; background: var(--ecms-border); margin-inline: 6px; }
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
