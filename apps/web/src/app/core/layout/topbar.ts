import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { I18nService } from '../i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { ThemeService } from '../theme/theme.service';
import { Toast } from '../feedback/toast.service';
import { BrandMark } from '../ui/brand-mark';
import { UserMenu } from './user-menu';

/** OWNER: F1. 56px app bar: menu toggle, center logo + name, ع/EN, theme, user menu. */
@Component({
  selector: 'ecms-topbar',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatTooltipModule, TranslocoPipe, BrandMark, UserMenu],
  host: { class: 'ecms-topbar', '[class.platform]': 'ctx.isPlatform()' },
  template: `
    <button mat-icon-button type="button" (click)="menuToggle.emit()" [attr.aria-label]="'shell.toggleMenu' | transloco"
            [matTooltip]="'shell.toggleMenu' | transloco" data-testid="shell-menu-toggle">
      <mat-icon>{{ menuOpen() ? 'menu_open' : 'menu' }}</mat-icon>
    </button>
    <a class="brand" routerLink="/" [attr.aria-label]="'nav.home' | transloco">
      <ecms-brand-mark [size]="36" />
      <span class="names">
        <span class="name">{{ ctx.isPlatform() ? 'ECMS Pro' : i18n.l(ctx.displayName()) }}</span>
        @if (ctx.isPlatform()) { <span class="tag">{{ 'shell.platformBadge' | transloco }}</span> }
      </span>
    </a>
    <span class="spacer"></span>
    <button mat-button type="button" class="lang" (click)="toggleLang()" [attr.data-testid]="TID.shell.langToggle"
            [matTooltip]="'shell.switchLanguage' | transloco" [attr.aria-label]="'shell.switchLanguage' | transloco">
      {{ i18n.lang() === 'ar' ? 'EN' : 'ع' }}
    </button>
    <button mat-icon-button type="button" (click)="toggleTheme()" data-testid="theme-toggle"
            [matTooltip]="(theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco"
            [attr.aria-label]="(theme.isDark() ? 'shell.lightMode' : 'shell.darkMode') | transloco">
      <mat-icon>{{ theme.isDark() ? 'light_mode' : 'dark_mode' }}</mat-icon>
    </button>
    <ecms-user-menu />
  `,
  styles: `
    :host {
      display: flex; align-items: center; gap: 4px; block-size: var(--ecms-topbar-h); padding-inline: 8px 12px;
      background: var(--mat-sys-surface); border-block-end: 1px solid var(--ecms-outline); position: relative; z-index: 3;
    }
    :host(.platform) { box-shadow: inset 0 3px 0 var(--mat-sys-tertiary); }
    .brand { display: flex; align-items: center; gap: 10px; min-inline-size: 0; text-decoration: none; color: inherit; padding-inline: 4px; }
    .names { display: flex; align-items: center; gap: 8px; min-inline-size: 0; }
    .name { font-weight: 700; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tag {
      font-size: 11px; font-weight: 700; padding: 1px 8px; border-radius: 999px;
      background: var(--mat-sys-tertiary-container); color: var(--mat-sys-on-tertiary-container);
    }
    .lang { min-inline-size: 44px; font-weight: 700; font-size: 15px; }
    @media (max-width: 599.98px) { .tag { display: none; } .name { font-size: 15px; } }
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
