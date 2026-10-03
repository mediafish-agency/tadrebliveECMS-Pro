import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { PLATFORM_MENU, TENANT_MENU, visibleMenu } from './menu';

/** OWNER: F1. Navigation list (full 256px or 72px icon rail with tooltips). */
@Component({
  selector: 'ecms-sidebar',
  imports: [RouterLink, RouterLinkActive, MatIconModule, MatTooltipModule, TranslocoPipe],
  template: `
    <nav class="nav" [class.rail]="rail()" [attr.aria-label]="'shell.navigation' | transloco">
      @for (section of sections(); track section.key) {
        @if (section.label && !rail()) { <div class="section-title">{{ section.label | transloco }}</div> }
        @if (section.label && rail()) { <div class="section-sep"></div> }
        @for (item of section.items; track item.key) {
          <a class="item" [routerLink]="item.link" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: !!item.exact }"
             #rla="routerLinkActive" [attr.aria-current]="rla.isActive ? 'page' : null"
             [matTooltip]="rail() ? (item.label | transloco) : ''" matTooltipPosition="after"
             [attr.data-testid]="item.testId ?? TID.shell.nav(item.key)" (click)="navigate.emit()">
            <mat-icon [class.icon-filled]="rla.isActive">{{ item.icon }}</mat-icon>
            @if (!rail()) { <span class="label">{{ item.label | transloco }}</span> }
          </a>
        }
      }
    </nav>
    @if (!rail()) {
      <div class="foot muted small">ECMS Pro · {{ (isPlatform() ? 'shell.platformBadge' : 'app.tagline') | transloco }}</div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; block-size: 100%; }
    .nav { flex: 1; overflow-y: auto; padding: 8px 12px 16px; display: flex; flex-direction: column; gap: 2px; }
    .nav.rail { padding-inline: 8px; align-items: stretch; }
    .section-title {
      padding: 16px 12px 6px; font-size: 12px; font-weight: 700; letter-spacing: .02em;
      color: var(--mat-sys-on-surface-variant);
    }
    .section-sep { block-size: 1px; background: var(--ecms-outline); margin: 10px 8px; }
    .item {
      display: flex; align-items: center; gap: 12px; min-block-size: 44px; padding-inline: 14px;
      border-radius: var(--ecms-radius-pill); color: var(--mat-sys-on-surface-variant); text-decoration: none;
      font-weight: 600; transition: background-color .15s ease, color .15s ease;
    }
    .rail .item { justify-content: center; padding-inline: 0; }
    .item:hover { background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface); }
    .item.active { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .item.active mat-icon { color: var(--mat-sys-primary); }
    .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    :host-context(html.compact) .item { min-block-size: 38px; }
    .foot { padding: 12px 24px 16px; border-block-start: 1px solid var(--ecms-outline); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sidebar {
  readonly rail = input(false);
  readonly navigate = output<void>();
  protected readonly TID = TID;
  private ctx = inject(AppContext);
  private auth = inject(AuthService);
  protected readonly isPlatform = this.ctx.isPlatform;
  readonly sections = computed(() => {
    this.auth.user(); // re-evaluate when the session/permissions change
    return visibleMenu(this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU, (p) => this.auth.can(p));
  });
}
