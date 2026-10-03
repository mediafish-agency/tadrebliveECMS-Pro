import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoPipe } from '@jsverse/transloco';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { AcademicSection } from './center/academic.section';
import { SETTINGS_SCOPE } from './center/center-section.base';
import { CenterSettingsStore } from './center/center-settings.store';
import { ContactSection } from './center/contact.section';
import { DomainSection } from './center/domain.section';
import { FinanceSection } from './center/finance.section';
import { IdentitySection } from './center/identity.section';
import { RolesSection } from './center/roles.section';
import { UsersSection } from './center/users.section';

interface SectionDef {
  key: 'identity' | 'contact' | 'finance' | 'academic' | 'domain' | 'users' | 'roles';
  icon: string;
  perm: string;
}

const SECTIONS: readonly SectionDef[] = [
  { key: 'identity', icon: 'badge', perm: 'settings:center' },
  { key: 'contact', icon: 'call', perm: 'settings:center' },
  { key: 'finance', icon: 'account_balance_wallet', perm: 'settings:center' },
  { key: 'academic', icon: 'calendar_month', perm: 'settings:center' },
  { key: 'domain', icon: 'language', perm: 'settings:center' },
  { key: 'users', icon: 'group', perm: 'users:manage' },
  { key: 'roles', icon: 'admin_panel_settings', perm: 'users:manage' },
];

/** OWNER: F1. /settings/center/:section — vertical tabs, one card per section. */
@Component({
  selector: 'ecms-center-settings',
  imports: [
    RouterLink, MatIconModule, MatProgressBarModule, TranslocoPipe, PageHeader,
    IdentitySection, ContactSection, FinanceSection, AcademicSection, DomainSection, UsersSection, RolesSection,
  ],
  providers: [CenterSettingsStore, SETTINGS_SCOPE],
  template: `
    <div class="page">
      <ecms-page-header icon="settings" [title]="'settings.center.title' | transloco" [subtitle]="'settings.center.subtitle' | transloco" />

      @if (ctx.isPlatform()) {
        <div class="notice"><mat-icon>info</mat-icon><span>{{ 'settings.center.platformOnly' | transloco }}</span></div>
      } @else if (!sections().length) {
        <div class="notice bad"><mat-icon>block</mat-icon><span>{{ 'common.notAllowed' | transloco }}</span></div>
      } @else {
        <div class="layout">
          <nav class="tabs" [attr.aria-label]="'settings.center.title' | transloco">
            @for (s of sections(); track s.key) {
              <a class="tab" [routerLink]="['/settings/center', s.key]" [class.on]="s.key === current()" replaceUrl
                 [attr.aria-current]="s.key === current() ? 'page' : null" [attr.data-testid]="'settings-tab-' + s.key">
                <mat-icon [class.icon-filled]="s.key === current()">{{ s.icon }}</mat-icon>
                <span class="tab-text">
                  <span class="tab-title">{{ 'settings.center.sections.' + s.key | transloco }}</span>
                  <span class="tab-hint">{{ 'settings.center.hints.' + s.key | transloco }}</span>
                </span>
              </a>
            }
          </nav>
          <div class="body">
            @if (needsSettings() && store.loading()) { <mat-progress-bar mode="indeterminate" /> }
            @switch (current()) {
              @case ('identity') { <ecms-identity-section /> }
              @case ('contact') { <ecms-contact-section /> }
              @case ('finance') { <ecms-finance-section /> }
              @case ('academic') { <ecms-academic-section /> }
              @case ('domain') { <ecms-domain-section /> }
              @case ('users') { <ecms-users-section /> }
              @case ('roles') { <ecms-roles-section /> }
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 24px; align-items: start; }
    .tabs { display: flex; flex-direction: column; gap: 4px; position: sticky; inset-block-start: 16px; }
    .tab {
      display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 14px; text-decoration: none;
      color: var(--mat-sys-on-surface-variant); border: 1px solid transparent;
    }
    .tab:hover { background: var(--mat-sys-surface-container-high); }
    .tab.on { background: var(--mat-sys-surface); border-color: var(--ecms-outline); color: var(--mat-sys-on-surface); }
    .tab.on mat-icon { color: var(--mat-sys-primary); }
    .tab-text { display: flex; flex-direction: column; min-inline-size: 0; }
    .tab-title { font-weight: 700; }
    .tab-hint { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .tabs { flex-direction: row; overflow-x: auto; position: static; padding-block-end: 4px; }
      .tab { flex: none; padding: 8px 14px; border-radius: 999px; border-color: var(--ecms-outline); }
      .tab-hint { display: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterSettingsPage {
  /** route param :section */
  readonly section = input<string | undefined>(undefined);
  protected readonly ctx = inject(AppContext);
  protected readonly store = inject(CenterSettingsStore);
  private auth = inject(AuthService);
  private router = inject(Router);
  protected readonly i18n = inject(I18nService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly sections = computed(() => {
    this.auth.user();
    return SECTIONS.filter((s) => this.auth.can(s.perm));
  });
  readonly current = computed(() => {
    const list = this.sections();
    return list.find((s) => s.key === this.section())?.key ?? list[0]?.key ?? null;
  });
  readonly needsSettings = computed(() => this.sections().some((s) => s.perm === 'settings:center'));

  constructor() {
    effect(() => {
      const cur = this.current();
      if (cur && cur !== this.section()) untracked(() => void this.router.navigate(['/settings/center', cur], { replaceUrl: true }));
    });
    effect(() => {
      if (!this.ctx.isPlatform() && this.needsSettings()) untracked(() => void this.store.load());
    });
    // Keep the active tab visible in the horizontal (mobile) tab strip.
    effect(() => {
      if (this.current()) afterNextRender(() => this.host.nativeElement.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), { injector: this.injector });
    });
  }
}
