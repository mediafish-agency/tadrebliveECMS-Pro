import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiCell, TuiDataList, TuiDropdown, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { IS_DESKTOP_APP } from '../context/desktop-shell';
import { AuthService } from '../auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LoginPipe } from '../i18n/pipes';
import { UserAvatar } from '../../shared/ui/user-avatar';
import { DESKTOP_DOWNLOADS_ENABLED } from './menu';

/** Avatar letters (@ecms/shared people.ts initialsOf: one Arabic letter, two Latin ones, a title skipped; null = icon). */
export { initialsOf } from '@ecms/shared';

/** OWNER: F1. Avatar button + Taiga dropdown: إعداداتي, الأمان (platform staff, A4), إعدادات المركز, تطبيق الكمبيوتر (not inside the desktop app), تسجيل الخروج. */
@Component({
  selector: 'ecms-user-menu',
  imports: [RouterLink, TranslocoPipe, TuiCell, TuiDataList, TuiDropdown, TuiIcon, TuiTitle, LoginPipe, UserAvatar],
  template: `
    <button type="button" class="trigger" [tuiDropdown]="menu" [(tuiDropdownOpen)]="open" tuiDropdownAlign="end"
            [attr.data-testid]="TID.shell.userMenu" [class.open]="open()">
      <ecms-user-avatar size="s" tone="ink" [name]="user()?.name" [src]="user()?.avatar" />
      <!-- its name is what it shows (the person's name), then «حسابي» for a screen reader (WCAG 2.5.3: no aria-label
           that leaves the visible name out; on a phone the name is hidden and «حسابي» alone remains) -->
      <span class="name">{{ user()?.name }}</span>
      <span class="sr-only">{{ 'shell.userMenu' | transloco }}</span>
      <tui-icon icon="@tui.chevron-down" class="chev" />
    </button>
    <ng-template #menu>
      <div tuiCell="m" class="who">
        <ecms-user-avatar size="m" tone="ink" [name]="user()?.name" [src]="user()?.avatar" />
        <div tuiTitle>
          <span class="who-name">{{ user()?.name }}</span>
          <span tuiSubtitle class="who-login"><bdi dir="ltr">{{ user()?.login | login }}</bdi></span>
        </div>
      </div>
      <tui-data-list [attr.aria-label]="'shell.userMenu' | transloco">
        <a tuiOption iconStart="@tui.user-cog" routerLink="/settings/me" data-testid="menu-my-settings" (click)="close()">
          {{ 'nav.mySettings' | transloco }}
        </a>
        @if (isPlatform()) {
          <!-- «الأمان» (A4): the member's two-step verification -->
          <a tuiOption iconStart="@tui.shield-check" routerLink="/security" data-testid="menu-security" (click)="close()">
            {{ i18n.l(securityLabel) }}
          </a>
        }
        @if (showCenterSettings()) {
          <a tuiOption iconStart="@tui.settings" routerLink="/settings/center" data-testid="menu-center-settings" (click)="close()">
            {{ 'nav.centerSettings' | transloco }}
          </a>
        }
        @if (showDesktopLink) {
          <a tuiOption iconStart="@tui.monitor-down" routerLink="/download" data-testid="menu-download" (click)="close()">
            {{ 'nav.desktopApp' | transloco }}
          </a>
        }
        <hr class="sep" />
        <button tuiOption type="button" iconStart="@tui.log-out" class="logout" (click)="logout()" [attr.data-testid]="TID.shell.logout">
          {{ 'shell.logout' | transloco }}
        </button>
      </tui-data-list>
    </ng-template>
  `,
  styles: `
    .trigger {
      display: inline-flex; align-items: center; gap: 8px; block-size: 40px; padding-block: 0; padding-inline: 4px 8px;
      border: 0; border-radius: var(--ecms-radius-pill); background: transparent;
      color: inherit; font: inherit; cursor: pointer;
      transition: background-color var(--ecms-dur) var(--ecms-ease);
    }
    .trigger:hover, .trigger.open { background: var(--ecms-surface-2); }
    .trigger:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .name { max-inline-size: 160px; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .chev { font-size: 16px; color: var(--ecms-text-3); transition: transform var(--ecms-dur) var(--ecms-ease); }
    .trigger.open .chev { transform: rotate(180deg); }
    /* the signed-in person as a TuiCell (avatar + title + subtitle) above the menu options */
    .who { min-inline-size: 248px; margin: 4px 0 2px; }
    .who-name { font-weight: 600; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .who-login { text-align: start; }
    .logout::before { transform: scaleX(var(--tui-inline, 1)); }
    .sep { border: 0; block-size: 1px; background: var(--ecms-border); margin: 4px 0; }
    @media (max-width: 599.98px) {
      .name, .chev { display: none; }
      /* a 44px touch target around the 32px avatar */
      .trigger { justify-content: center; padding: 0; border: 0; block-size: 44px; min-inline-size: 44px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserMenu {
  protected readonly TID = TID;
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  /** the desktop app doesn't advertise itself */
  protected readonly inDesktopApp = inject(IS_DESKTOP_APP);
  /** download links: only when installers are published, and never inside the desktop app itself */
  protected readonly showDesktopLink = DESKTOP_DOWNLOADS_ENABLED && !this.inDesktopApp;
  readonly open = signal(false);
  readonly user = this.auth.user;
  protected readonly i18n = inject(I18nService);
  protected readonly securityLabel = { ar: 'الأمان', en: 'Security' };
  readonly isPlatform = computed(() => this.ctx.isPlatform() && this.user()?.kind === 'platform');
  readonly showCenterSettings = computed(() => {
    this.user();
    return !this.ctx.isPlatform() && this.auth.canAny('settings:center', 'users:manage');
  });

  close() {
    this.open.set(false);
  }

  logout() {
    this.open.set(false);
    void this.auth.logout();
  }
}
