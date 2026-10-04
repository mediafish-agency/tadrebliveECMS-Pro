import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { IS_DESKTOP_APP } from '../context/desktop-shell';
import { AuthService } from '../auth/auth.service';
import { LoginPipe } from '../i18n/pipes';
import { DESKTOP_DOWNLOADS_ENABLED } from './menu';

/** OWNER: F1. Avatar button + Taiga dropdown: إعداداتي, إعدادات السنتر, تطبيق الكمبيوتر (not inside the desktop app), خروج. */
@Component({
  selector: 'ecms-user-menu',
  imports: [RouterLink, TranslocoPipe, TuiAvatar, TuiDataList, TuiDropdown, TuiIcon, LoginPipe],
  template: `
    <button type="button" class="trigger" [tuiDropdown]="menu" [(tuiDropdownOpen)]="open" tuiDropdownAlign="end"
            [attr.data-testid]="TID.shell.userMenu" [attr.aria-label]="'shell.userMenu' | transloco" [class.open]="open()">
      <span tuiAvatar size="s" class="avatar" aria-hidden="true">{{ initials() }}</span>
      <span class="name">{{ user()?.name }}</span>
      <tui-icon icon="@font.expand_more" class="chev" />
    </button>
    <ng-template #menu>
      <div class="who">
        <span tuiAvatar size="m" class="avatar big" aria-hidden="true">{{ initials() }}</span>
        <div class="who-text">
          <div class="who-name">{{ user()?.name }}</div>
          <span class="who-login"><bdi dir="ltr">{{ user()?.login | login }}</bdi></span>
        </div>
      </div>
      <tui-data-list [attr.aria-label]="'shell.userMenu' | transloco">
        <a tuiOption iconStart="@font.manage_accounts" routerLink="/settings/me" data-testid="menu-my-settings" (click)="close()">
          {{ 'nav.mySettings' | transloco }}
        </a>
        @if (showCenterSettings()) {
          <a tuiOption iconStart="@font.settings" routerLink="/settings/center" data-testid="menu-center-settings" (click)="close()">
            {{ 'nav.centerSettings' | transloco }}
          </a>
        }
        @if (showDesktopLink) {
          <a tuiOption iconStart="@font.install_desktop" routerLink="/download" data-testid="menu-download" (click)="close()">
            {{ 'nav.desktopApp' | transloco }}
          </a>
        }
        <hr class="sep" />
        <button tuiOption type="button" iconStart="@font.logout" class="logout" (click)="logout()" [attr.data-testid]="TID.shell.logout">
          {{ 'shell.logout' | transloco }}
        </button>
      </tui-data-list>
    </ng-template>
  `,
  styles: `
    .trigger {
      display: inline-flex; align-items: center; gap: 8px; block-size: 42px; padding-block: 0; padding-inline: 4px 10px;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-pill); background: transparent;
      color: inherit; font: inherit; cursor: pointer;
      transition: background-color var(--ecms-dur) var(--ecms-ease), border-color var(--ecms-dur) var(--ecms-ease);
    }
    .trigger:hover, .trigger.open { background: var(--ecms-surface-2); border-color: var(--ecms-border-strong); }
    .avatar { background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; }
    .name { max-inline-size: 160px; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .chev { font-size: 20px; color: var(--ecms-text-2); transition: transform var(--ecms-dur) var(--ecms-ease); }
    .trigger.open .chev { transform: rotate(180deg); }
    .who { display: flex; align-items: center; gap: 12px; padding: 14px 16px 10px; min-inline-size: 240px; }
    .who-text { display: flex; flex-direction: column; min-inline-size: 0; }
    .who-name { font-weight: 600; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .who-login { color: var(--ecms-text-2); font-size: 12px; text-align: start; }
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
  readonly initials = computed(() => initialsOf(this.user()?.name ?? ''));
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

/** Avatar letters: one letter for Arabic names (joined Arabic initials read as a word), two for Latin ones. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (/[؀-ۿ]/.test(parts[0]!)) return parts[0]![0]!;
  return (parts.length === 1 ? parts[0]!.slice(0, 2) : parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
