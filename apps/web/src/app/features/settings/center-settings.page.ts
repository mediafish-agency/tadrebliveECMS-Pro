import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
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
import { WhatsappSection } from './center/whatsapp.section';

interface SectionDef {
  key: 'identity' | 'contact' | 'whatsapp' | 'finance' | 'academic' | 'domain' | 'users' | 'roles';
  icon: string;
  perm: string;
}

const SECTIONS: readonly SectionDef[] = [
  { key: 'identity', icon: 'badge', perm: 'settings:center' },
  { key: 'contact', icon: 'call', perm: 'settings:center' },
  { key: 'whatsapp', icon: 'chat', perm: 'settings:center' },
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
    RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiProgress, PageHeader,
    IdentitySection, ContactSection, WhatsappSection, FinanceSection, AcademicSection, DomainSection, UsersSection, RolesSection,
  ],
  providers: [CenterSettingsStore, SETTINGS_SCOPE],
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'settings.center.title' | transloco" [subtitle]="'settings.center.subtitle' | transloco" />

      @if (ctx.isPlatform()) {
        <div class="notice"><tui-icon icon="@font.info" /><span>{{ 'settings.center.platformOnly' | transloco }}</span></div>
      } @else if (!sections().length) {
        <div class="card empty-hint"><tui-icon icon="@font.block" /><span>{{ 'common.notAllowed' | transloco }}</span></div>
      } @else {
        <div class="layout">
          <nav class="tabs" [attr.aria-label]="'settings.center.title' | transloco">
            @for (s of sections(); track s.key) {
              <a class="tab" [routerLink]="['/settings/center', s.key]" [class.on]="s.key === current()" [class.signal-notch]="s.key === current()"
                 replaceUrl [attr.aria-current]="s.key === current() ? 'page' : null" [attr.data-testid]="'settings-tab-' + s.key">
                <span class="tab-ico"><tui-icon [icon]="'@font.' + s.icon" [class.icon-filled]="s.key === current()" /></span>
                <span class="tab-text">
                  <span class="tab-title">{{ 'settings.center.sections.' + s.key | transloco }}</span>
                  <span class="tab-hint">{{ 'settings.center.hints.' + s.key | transloco }}</span>
                </span>
              </a>
            }
          </nav>
          <div class="body">
            @if (needsSettings() && store.loading()) {
              <progress tuiProgressBar size="xs" class="loading" [attr.aria-label]="'common.loading' | transloco"></progress>
            }
            @if (needsSettings() && store.loadError() && !store.loading()) {
              <div class="notice bad">
                <tui-icon icon="@font.cloud_off" />
                <span class="grow">{{ 'errors.generic' | transloco }}</span>
                <button tuiButton type="button" appearance="secondary" size="s" iconStart="@font.refresh" (click)="store.load()">{{ 'common.retry' | transloco }}</button>
              </div>
            }
            @switch (current()) {
              @case ('identity') { <ecms-identity-section /> }
              @case ('contact') { <ecms-contact-section /> }
              @case ('whatsapp') { <ecms-whatsapp-section /> }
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
    .layout { display: grid; grid-template-columns: 264px minmax(0, 1fr); gap: 24px; align-items: start; }
    .tabs {
      display: flex; flex-direction: column; gap: 2px; position: sticky; inset-block-start: 16px; padding: 8px;
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
    }
    .tab {
      display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: var(--ecms-radius-m); text-decoration: none;
      color: var(--ecms-text-2); transition: background-color var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease);
    }
    .tab:hover { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab.on { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab.signal-notch::before { inset-inline-start: -8px; }
    .tab-ico {
      display: grid; place-items: center; flex: none; inline-size: 34px; block-size: 34px; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 20px; }
    }
    .tab.on .tab-ico { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .tab-text { display: flex; flex-direction: column; min-inline-size: 0; line-height: 1.35; }
    .tab-title { font-weight: 500; }
    .tab-hint { font-size: 12px; color: var(--ecms-text-3); min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    .loading { inline-size: 100%; color: var(--ecms-ink); }
    .grow { flex: 1; align-self: center; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .tabs {
        flex-direction: row; overflow-x: auto; position: static; padding: 0; gap: 8px; background: none; border: 0;
        scrollbar-width: none; margin-inline: -16px; padding-inline: 16px;
      }
      .tab { flex: none; padding-block: 6px; padding-inline: 6px 14px; border-radius: var(--ecms-radius-pill); border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
      .tab.signal-notch::before { display: none; }
      .tab.on { border-color: var(--ecms-ink); }
      .tab-ico { inline-size: 28px; block-size: 28px; border-radius: 50%; tui-icon { font-size: 16px; } }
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
    // Keep the active tab visible in the horizontal (mobile) tab strip. Re-run when the tab labels change width
    // (scoped translations arriving, language switch): i18n.t() tracks both.
    effect(() => {
      const cur = this.current();
      this.i18n.t('settings.center.sections.identity');
      if (cur) afterNextRender(() => this.revealActiveTab(), { injector: this.injector });
    });
  }

  /** Scroll only the tab strip (not the page) so the active tab is in view. */
  private revealActiveTab() {
    const strip = this.host.nativeElement.querySelector<HTMLElement>('.tabs');
    const tab = strip?.querySelector<HTMLElement>('.tab.on');
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    const s = strip.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < s.left) strip.scrollLeft += t.left - s.left - 16;
    else if (t.right > s.right) strip.scrollLeft += t.right - s.right + 16;
  }
}
