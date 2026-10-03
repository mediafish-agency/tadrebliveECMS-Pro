import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';

/** OWNER: F1. Avatar button + menu: إعداداتي, إعدادات السنتر, خروج. */
@Component({
  selector: 'ecms-user-menu',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatMenuModule, MatDividerModule, TranslocoPipe],
  template: `
    <button type="button" class="trigger" [matMenuTriggerFor]="menu" [attr.data-testid]="TID.shell.userMenu"
            [attr.aria-label]="'shell.userMenu' | transloco">
      <span class="avatar" aria-hidden="true">{{ initials() }}</span>
      <span class="name">{{ user()?.name }}</span>
      <mat-icon class="chev">expand_more</mat-icon>
    </button>
    <mat-menu #menu="matMenu" xPosition="before">
      <div class="who" role="presentation">
        <div class="strong">{{ user()?.name }}</div>
        <div class="muted small"><bdi dir="ltr">{{ user()?.login }}</bdi></div>
      </div>
      <mat-divider />
      <a mat-menu-item routerLink="/settings/me" data-testid="menu-my-settings">
        <mat-icon>manage_accounts</mat-icon><span>{{ 'nav.mySettings' | transloco }}</span>
      </a>
      @if (showCenterSettings()) {
        <a mat-menu-item routerLink="/settings/center" data-testid="menu-center-settings">
          <mat-icon>settings</mat-icon><span>{{ 'nav.centerSettings' | transloco }}</span>
        </a>
      }
      <mat-divider />
      <button mat-menu-item type="button" (click)="logout()" [attr.data-testid]="TID.shell.logout">
        <mat-icon class="rtl-flip">logout</mat-icon><span>{{ 'shell.logout' | transloco }}</span>
      </button>
    </mat-menu>
  `,
  styles: `
    .trigger {
      display: inline-flex; align-items: center; gap: 8px; padding-block: 4px; padding-inline: 4px 8px;
      border: 1px solid var(--ecms-outline); border-radius: var(--ecms-radius-pill); background: transparent;
      color: inherit; font: inherit; cursor: pointer;
    }
    .trigger:hover { background: var(--mat-sys-surface-container-high); }
    .avatar {
      display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: 50%;
      background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); font-weight: 700; font-size: 13px;
    }
    .name { max-inline-size: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    .chev { font-size: 20px; inline-size: 20px; block-size: 20px; }
    .who { padding: 8px 16px 12px; min-inline-size: 200px; }
    @media (max-width: 599.98px) { .name, .chev { display: none; } .trigger { padding: 2px; border: 0; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserMenu {
  protected readonly TID = TID;
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  readonly user = this.auth.user;
  readonly initials = computed(() => initialsOf(this.user()?.name ?? ''));
  readonly showCenterSettings = computed(() => {
    this.user();
    return !this.ctx.isPlatform() && this.auth.canAny('settings:center', 'users:manage');
  });

  logout() {
    void this.auth.logout();
  }
}

/** Avatar letters: one letter for Arabic names (joined Arabic initials read as a word), two for Latin ones. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (/[\u0600-\u06FF]/.test(parts[0]!)) return parts[0]![0]!;
  return (parts.length === 1 ? parts[0]!.slice(0, 2) : parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
