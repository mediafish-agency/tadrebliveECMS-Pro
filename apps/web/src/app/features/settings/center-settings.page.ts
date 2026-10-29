import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, runInInjectionContext, signal, untracked,
  type Type,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiCell, TuiIcon, TuiTitle, tuiCellOptionsProvider } from '@taiga-ui/core';
import { TuiAvatar, TuiProgress } from '@taiga-ui/kit';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TID, canManageLms } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { AcademicSection } from './center/academic.section';
import { AnnouncementsSection } from './center/announcements.section';
import { SETTINGS_SCOPE } from './center/center-section.base';
import { CenterSettingsStore } from './center/center-settings.store';
import { ContactSection } from './center/contact.section';
import { DomainSection } from './center/domain.section';
import { EXTRA_SETTINGS_SECTIONS } from './center/extra-sections';
import { FinanceSection } from './center/finance.section';
import { IdentitySection } from './center/identity.section';
import { LmsSection } from './center/lms.section';
import { MarksSection } from './center/marks.section';
import { RolesSection } from './center/roles.section';
import { SubscriptionSection } from './center/subscription.section';
import { UsersSection } from './center/users.section';
import { WhatsappSection } from './center/whatsapp.section';

interface SectionDef {
  /** a built-in section's key, or an extra section's (center/extra-sections.ts, drawn lazily) */
  key: 'identity' | 'contact' | 'whatsapp' | 'marks' | 'finance' | 'academic' | 'domain' | 'users' | 'roles' | 'announcements' | 'lms' | 'subscription' | (string & {});
  icon: string;
  /** a permission, or `owner` = the center owner only (users.is_owner) */
  perm: string;
  /** the tab's title / hint keys when they live outside the `settings` scope (default settings.center.sections|hints.<key>) */
  title?: string;
  hint?: string;
}

const SECTIONS: readonly SectionDef[] = [
  { key: 'identity', icon: 'id-card', perm: 'settings:center' },
  { key: 'contact', icon: 'phone', perm: 'settings:center' },
  { key: 'whatsapp', icon: 'message-circle', perm: 'settings:center' },
  { key: 'marks', icon: 'graduation-cap', perm: 'settings:center' },
  { key: 'finance', icon: 'wallet', perm: 'settings:center' },
  { key: 'academic', icon: 'calendar-days', perm: 'settings:center' },
  { key: 'domain', icon: 'globe', perm: 'settings:center' },
  { key: 'users', icon: 'users-round', perm: 'users:manage' },
  { key: 'roles', icon: 'shield-user', perm: 'users:manage' },
  { key: 'announcements', icon: 'megaphone', perm: 'announcement:send' },
  // «المنصة التعليمية»: never for teacher-limited users (canManageLms), whatever their roles grant
  { key: 'lms', icon: 'monitor-play', perm: 'lms:manage' },
  // «اشتراك المركز» (W3): the owner only; a link to the one subscription route (texts in the `subscription` scope)
  { key: 'subscription', icon: 'calendar-sync', perm: 'owner', title: 'subscription.settings.title', hint: 'subscription.settings.hint' },
];

/** The center owner's own pseudo-permission in SECTIONS. */
const OWNER_ONLY = 'owner';

/** OWNER: F1. /settings/center/:section — vertical tabs (TuiCell rows), one card per section. */
@Component({
  selector: 'ecms-center-settings',
  imports: [
    NgComponentOutlet, RouterLink, TranslocoPipe, TuiAvatar, TuiButton, TuiCell, TuiIcon, TuiProgress, TuiTitle, PageHeader,
    IdentitySection, ContactSection, WhatsappSection, MarksSection, FinanceSection, AcademicSection, DomainSection, UsersSection, RolesSection,
    AnnouncementsSection, LmsSection, SubscriptionSection,
  ],
  providers: [CenterSettingsStore, SETTINGS_SCOPE, provideTranslocoScope('subscription'), tuiCellOptionsProvider({ size: 'm' })],
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'settings.center.title' | transloco" [subtitle]="'settings.center.subtitle' | transloco" />

      @if (ctx.isPlatform()) {
        <div class="notice"><tui-icon icon="@tui.info" /><span>{{ 'settings.center.platformOnly' | transloco }}</span></div>
      } @else if (!sections().length) {
        <div class="card empty-hint"><tui-icon icon="@tui.ban" /><span>{{ 'common.notAllowed' | transloco }}</span></div>
      } @else {
        <div class="layout">
          <nav class="tabs" [attr.aria-label]="'settings.center.title' | transloco" [attr.data-testid]="TID.settings.tabs">
            @for (s of sections(); track s.key) {
              <a tuiCell class="tab" [routerLink]="['/settings/center', s.key]" [class.on]="s.key === current()" [class.signal-notch]="s.key === current()"
                 replaceUrl [attr.aria-current]="s.key === current() ? 'page' : null" [attr.data-testid]="TID.settings.tab(s.key)">
                <span class="tab-ico" size="s" [round]="false" [tuiAvatar]="'@tui.' + s.icon" aria-hidden="true"></span>
                <span tuiTitle class="tab-text">
                  <span class="tab-title">{{ (s.title ?? 'settings.center.sections.' + s.key) | transloco }}</span>
                  <span tuiSubtitle class="tab-hint">{{ (s.hint ?? 'settings.center.hints.' + s.key) | transloco }}</span>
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
                <tui-icon icon="@tui.cloud-off" />
                <span class="grow">{{ 'errors.generic' | transloco }}</span>
                <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="store.load()">{{ 'common.retry' | transloco }}</button>
              </div>
            }
            @switch (current()) {
              @case ('identity') { <ecms-identity-section /> }
              @case ('contact') { <ecms-contact-section /> }
              @case ('whatsapp') { <ecms-whatsapp-section /> }
              @case ('marks') { <ecms-marks-section /> }
              @case ('finance') { <ecms-finance-section /> }
              @case ('academic') { <ecms-academic-section /> }
              @case ('domain') { <ecms-domain-section /> }
              @case ('users') { <ecms-users-section /> }
              @case ('roles') { <ecms-roles-section /> }
              @case ('announcements') { <ecms-announcements-section /> }
              @case ('lms') { <ecms-lms-section /> }
              @case ('subscription') { <ecms-subscription-section /> }
              @default {
                <!-- an extra section (center/extra-sections.ts: Phase 4 «بوابة الطلاب وأولياء الأمور»), lazy -->
                @if (extraComponent(); as c) { <ng-container *ngComponentOutlet="c" /> }
              }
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
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    /* TuiCell rows: avatar tile + title/subtitle; the current one is a filled row with the red notch */
    .tab {
      border-radius: var(--ecms-radius-m); text-decoration: none; color: var(--ecms-text-2);
      transition: background-color var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease);
    }
    .tab:hover { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab.on { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tab.signal-notch::before { inset-inline-start: -8px; }
    .tab-ico { align-self: center; background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .tab.on .tab-ico { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .tab-text { min-inline-size: 0; }
    .tab-title { font-weight: 500; line-height: 1.4; }
    /* block, not Taiga's flex subtitle: an ellipsis needs a block box (a flex container's text never gets one) */
    .tab .tab-hint { display: block; color: var(--ecms-text-3); line-height: 1.4; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    .loading { inline-size: 100%; color: var(--ecms-ink); }
    .grow { flex: 1; align-self: center; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .tabs {
        flex-direction: row; overflow-x: auto; position: static; padding: 0; gap: 8px; background: none; border: 0; box-shadow: none;
        scrollbar-width: none; margin-inline: -16px; padding-inline: 16px;
      }
      .tab { flex: none; min-block-size: 44px; box-sizing: border-box; padding-block: 6px; padding-inline: 6px 14px; border-radius: var(--ecms-radius-pill); border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
      .tab.signal-notch::before { display: none; }
      .tab.on { border-color: var(--ecms-ink); }
      .tab .tab-ico { --t-size: 28px; border-radius: 50%; }
      .tab .tab-hint { display: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterSettingsPage {
  protected readonly TID = TID;
  /** route param :section */
  readonly section = input<string | undefined>(undefined);
  protected readonly ctx = inject(AppContext);
  protected readonly store = inject(CenterSettingsStore);
  private auth = inject(AuthService);
  private router = inject(Router);
  protected readonly i18n = inject(I18nService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly sections = computed<readonly SectionDef[]>(() => {
    const user = this.auth.user();
    const own = SECTIONS.filter((s) =>
      s.perm === OWNER_ONLY ? !!user?.isOwner : s.perm === 'lms:manage' ? canManageLms(user) : this.auth.can(s.perm),
    );
    // the registry slot: an extra section while it is visible (signals read in an injection context) and allowed
    const extra = EXTRA_SETTINGS_SECTIONS.filter((x) => x.allowed(user) && runInInjectionContext(this.injector, () => x.visible()))
      .map((x): SectionDef => ({ key: x.key, icon: x.icon, perm: 'extra' }));
    return [...own, ...extra];
  });
  /** the current extra section's component, once its chunk is loaded */
  protected readonly extraComponent = signal<Type<unknown> | null>(null);
  readonly current = computed(() => {
    const list = this.sections();
    const want = this.section();
    if (list.some((s) => s.key === want)) return want;
    // a link straight to an extra section whose visibility is still on its way (an API answer): nothing yet, no fallback
    const user = this.auth.user();
    const waiting = EXTRA_SETTINGS_SECTIONS.some((x) => x.key === want && x.pending && x.allowed(user) && runInInjectionContext(this.injector, () => x.pending!()));
    return waiting ? null : (list[0]?.key ?? null);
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
    // an extra section's lazy chunk (center/extra-sections.ts)
    effect(() => {
      const extra = EXTRA_SETTINGS_SECTIONS.find((x) => x.key === this.current());
      this.extraComponent.set(null);
      if (extra) void extra.load().then((c) => { if (this.current() === extra.key) this.extraComponent.set(c); }, () => undefined);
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
