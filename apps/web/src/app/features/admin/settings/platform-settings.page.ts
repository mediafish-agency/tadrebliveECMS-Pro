import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiCell, TuiIcon, TuiTitle, tuiCellOptionsProvider } from '@taiga-ui/core';
import { TuiAvatar } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { PageHeader } from '../../../core/ui/page-header';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { PlatformBillingSection } from './billing.section';
import { PlatformEnforcementSection } from './enforcement.section';
import { PlatformIntegrationsSection } from './integrations.section';
import { PlatformLifecycleSection } from './lifecycle.section';
import { PlatformOtpSection } from './otp.section';
import { PlatformSalesAlertSection } from './sales-alert.section';
import { PlatformCenterResetSection } from './center-reset.section';
import { PlatformSignupSection } from './signup.section';
import { PlatformPortalSection } from '../../portal-admin/console-portal.section';
import { PlatformWhatsappSection } from '../../whatsapp/console-whatsapp.section';
import { PlatformLearningSection } from './learning.section';
import { PlatformAppsSection } from './apps.section';

export type PlatformSettingsSectionKey = 'signup' | 'lifecycle' | 'enforcement' | 'otp' | 'billing' | 'portal' | 'whatsapp' | 'learning' | 'apps' | 'integrations';

interface SectionDef {
  key: PlatformSettingsSectionKey;
  icon: string;
  /** any of these */
  perms: readonly string[];
}

const SECTIONS: readonly SectionDef[] = [
  // the signup mode and caps, then «تنبيه المبيعات» (the new-trial alert to the sales phone, ./sales-alert.section)
  { key: 'signup', icon: 'user-round-plus', perms: ['settings:platform'] },
  // the subscription timers, then «إعادة تهيئة بيانات المركز» for the centers' owners (./center-reset.section; center-wipe.ts)
  { key: 'lifecycle', icon: 'calendar-clock', perms: ['settings:platform'] },
  { key: 'enforcement', icon: 'shield-check', perms: ['settings:platform'] },
  { key: 'otp', icon: 'message-square-lock', perms: ['settings:platform'] },
  // Phase 2 (W4): invoicing on / off and the test centers
  { key: 'billing', icon: 'receipt-text', perms: ['settings:platform'] },
  // Phase 4 (W7): which centers the student and guardian portal exists for (features/portal-admin; this page is lazy)
  { key: 'portal', icon: 'smartphone', perms: ['settings:platform'] },
  // Phase 5 (W1): which centers may connect their own WhatsApp Business number (features/whatsapp; this page is lazy)
  { key: 'whatsapp', icon: 'message-circle-more', perms: ['settings:platform'] },
  // Phase 9 (L-C1): which centers «التعلّم» exists for (./learning.section)
  { key: 'learning', icon: 'book-open-check', perms: ['settings:platform'] },
  // Phase 8 (P8-W): which centers the «ECMS Pro» app works for, push, and the app's versions (./apps.section)
  { key: 'apps', icon: 'tablet-smartphone', perms: ['settings:platform'] },
  { key: 'integrations', icon: 'plug', perms: ['settings:platform', 'integrations:test'] },
];

/**
 * Scroll a section chip into the middle of its row when the row scrolls sideways (phones) and the chip is out of view.
 */
function revealTab(tab: HTMLElement): void {
  const nav = tab.parentElement;
  if (!nav || nav.scrollWidth <= nav.clientWidth) return;
  const t = tab.getBoundingClientRect();
  const n = nav.getBoundingClientRect();
  if (t.left < n.left || t.right > n.right) nav.scrollBy({ left: t.left - n.left - (n.width - t.width) / 2, behavior: 'instant' });
}

/**
 * /admin/settings/:section «إعدادات المنصة» (docs/SAAS-DESIGN.md §5.6): vertical tabs (TuiCell rows, the center
 * settings' recipe) and one card per section — signup mode and caps, the subscription lifecycle timers, enforcement
 * off / shadow / on, OTP budgets and the SMS template, and the Odoo integration checks. platform_settings through A3's
 * settings endpoints; secrets are never shown. An unknown section opens the first one the member may see.
 */
@Component({
  selector: 'ecms-platform-settings-page',
  imports: [
    RouterLink, TranslocoPipe, TuiAvatar, TuiCell, TuiIcon, TuiTitle, PageHeader,
    PlatformSignupSection, PlatformSalesAlertSection, PlatformLifecycleSection, PlatformCenterResetSection, PlatformEnforcementSection, PlatformOtpSection, PlatformBillingSection, PlatformIntegrationsSection,
    PlatformPortalSection,
    PlatformWhatsappSection, PlatformLearningSection, PlatformAppsSection,
  ],
  providers: [PLATFORM_SCOPE, tuiCellOptionsProvider({ size: 'm' })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'platform.admin.settings' | transloco" [subtitle]="'platform.settings.subtitle' | transloco" />
      @if (!sections().length) {
        <div class="card empty-hint"><tui-icon icon="@tui.ban" /><span>{{ 'common.notAllowed' | transloco }}</span></div>
      } @else {
        <div class="layout">
          <nav class="tabs" [attr.aria-label]="'platform.admin.settings' | transloco">
            @for (s of sections(); track s.key) {
              <a tuiCell class="tab" [attr.data-key]="s.key" [routerLink]="['/settings', s.key]" [class.on]="s.key === current()" [class.signal-notch]="s.key === current()" replaceUrl
                 [attr.aria-current]="s.key === current() ? 'page' : null" [attr.data-testid]="TID.settingsTab(s.key)">
                <span class="tab-ico" size="s" [round]="false" [tuiAvatar]="'@tui.' + s.icon" aria-hidden="true"></span>
                <span tuiTitle class="tab-text">
                  <span class="tab-title">{{ 'platform.settings.sections.' + s.key | transloco }}</span>
                  <span tuiSubtitle class="tab-hint">{{ 'platform.settings.hints.' + s.key | transloco }}</span>
                </span>
              </a>
            }
          </nav>
          <div class="body">
            @switch (current()) {
              @case ('signup') { <ecms-platform-signup-section /> <ecms-platform-sales-alert-section /> }
              @case ('lifecycle') { <ecms-platform-lifecycle-section /> <ecms-platform-center-reset-section /> }
              @case ('enforcement') { <ecms-platform-enforcement-section /> }
              @case ('otp') { <ecms-platform-otp-section /> }
              @case ('billing') { <ecms-platform-billing-section /> }
              @case ('portal') { <ecms-platform-portal-section /> }
              @case ('whatsapp') { <ecms-platform-whatsapp-section /> }
              @case ('learning') { <ecms-platform-learning-section /> }
              @case ('apps') { <ecms-platform-apps-section /> }
              @case ('integrations') { <ecms-platform-integrations-section /> }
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
    .tab { border-radius: var(--ecms-radius-m); text-decoration: none; color: var(--ecms-text-2);
      transition: background-color var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease); }
    .tab:hover, .tab.on { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .tab:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tab.signal-notch::before { inset-inline-start: -8px; }
    .tab-ico { align-self: center; background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .tab.on .tab-ico { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    .tab-text { min-inline-size: 0; }
    .tab-title { font-weight: 500; line-height: 1.4; }
    .tab .tab-hint { display: block; color: var(--ecms-text-3); line-height: 1.4; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .body { min-inline-size: 0; display: flex; flex-direction: column; gap: 12px; }
    .empty-hint { display: flex; align-items: center; gap: 8px; color: var(--ecms-text-2); }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .tabs { flex-direction: row; overflow-x: auto; position: static; padding: 0 16px; gap: 8px; background: none; box-shadow: none;
        scrollbar-width: none; margin-inline: -16px; }
      .tab { flex: none; min-block-size: 44px; box-sizing: border-box; padding-block: 6px; padding-inline: 6px 14px; border-radius: var(--ecms-radius-pill);
        border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
      .tab.signal-notch::before { display: none; }
      .tab.on { border-color: var(--ecms-ink); }
      .tab .tab-ico { --t-size: 28px; border-radius: 50%; }
      .tab .tab-hint { display: none; }
    }
  `,
})
export class PlatformSettingsPage {
  protected readonly TID = ADMIN_TID;
  /** route param (withComponentInputBinding): signup | lifecycle | enforcement | otp | integrations */
  readonly section = input<string | undefined>(undefined);
  private access = inject(PlatformAccess);
  private router = inject(Router);
  protected readonly sections = computed(() => SECTIONS.filter((s) => this.access.canAny(...s.perms)));
  protected readonly current = computed<PlatformSettingsSectionKey | null>(() => {
    const visible = this.sections();
    return visible.find((s) => s.key === this.section())?.key ?? visible[0]?.key ?? null;
  });

  constructor() {
    // phones: the sections are one row of chips that scrolls sideways; the open one is scrolled into view (the last
    // ones, «رموز التحقق» and «التكاملات», start off-screen at 390px). The chips take their width when the texts load,
    // after the first render: the open chip is watched (ResizeObserver) and revealed once it has its size
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let watch: ResizeObserver | null = null;
    afterRenderEffect(() => {
      const key = this.current();
      watch?.disconnect();
      const tab = key ? host.querySelector<HTMLElement>(`.tab[data-key="${key}"]`) : null;
      if (!tab || typeof ResizeObserver === 'undefined') return;
      watch = new ResizeObserver(() => revealTab(tab));
      watch.observe(tab);
    });
    inject(DestroyRef).onDestroy(() => watch?.disconnect());
    // an unknown or forbidden section: show the first allowed one in the address bar too
    effect(() => {
      const cur = this.current();
      const asked = this.section();
      untracked(() => {
        if (cur && asked !== cur) void this.router.navigate(['/settings', cur], { replaceUrl: true });
      });
    });
  }
}
