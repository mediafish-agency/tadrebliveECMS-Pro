import { ChangeDetectionStrategy, Component, Injector, computed, inject, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadgeNotification, TuiButtonLoading, TuiProgress, TuiSwitch } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../core/i18n/pipes';
import { NAV_BADGES } from '../../core/notifications/nav-badges';
import { CopyButton } from '../../core/ui/copy-button';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { StarterDialog, type StarterDialogResult } from './starter.dialog';
import { INQUIRIES_LINK, websiteAccess } from './website-access';
import { formatBytes } from './website-format';
import { WEBSITE_BASE } from './website-layout';
import { SiteStateChip, StaleNotice, siteState } from './website-ui';
import { WebsiteStore } from './website.store';

/**
 * «نظرة عامة»: what visitors see now (the state, the last publish, the live link), «تفعيل الموقع» with what it changes
 * (`/` becomes the site, staff use /admin; the desktop app must be updated first), «نشر الموقع», the starter site when
 * there is no page yet, and shortcuts (pages, inquiries, the media quota).
 */
@Component({
  selector: 'ecms-website-overview',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiBadgeNotification, TuiButton, TuiButtonLoading, TuiIcon, TuiProgress, TuiSwitch, AppDatePipe, NumPipe,
    CopyButton, SiteStateChip, StaleNotice,
  ],
  template: `
    <ecms-website-stale />
    @if (store.empty() && access().edit) {
      <section class="card starter">
        <span class="s-ico" aria-hidden="true"><tui-icon icon="@tui.sparkles" /></span>
        <div class="s-text">
          <h2>{{ 'website.starter.title' | transloco }}</h2>
          <p>{{ 'website.starter.hint' | transloco }}</p>
        </div>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.wand-sparkles" [attr.data-testid]="TID.website.starter" (click)="starter()">
          {{ 'website.starter.create' | transloco }}</button>
      </section>
    }

    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.globe" /></span>
        <div class="heads"><h2>{{ 'website.overview.statusTitle' | transloco }}</h2><div class="hint">{{ ('website.stateHint.' + state()) | transloco: { admin: adminPath } }}</div></div>
        <div class="actions"><ecms-site-state-chip [state]="state()" /></div>
      </header>
      <dl class="facts">
        <div><dt>{{ 'website.overview.link' | transloco }}</dt>
          <dd class="link">
            @if (url(); as u) {
              <a class="host" [href]="u" target="_blank" rel="noopener" [attr.data-testid]="TID.website.viewSite"><bdi dir="ltr">{{ host() }}</bdi></a>
              <ecms-copy-button [value]="u" />
            } @else { — }
          </dd></div>
        <div><dt>{{ 'website.overview.publishedAt' | transloco }}</dt>
          <dd>{{ (store.status()?.publishedAt | appDate: 'datetime') || ('website.overview.never' | transloco) }}</dd></div>
        <div><dt>{{ 'website.overview.refreshedAt' | transloco }}</dt>
          <dd>{{ (store.status()?.dataRefreshedAt | appDate: 'datetime') || '—' }}</dd></div>
      </dl>
      @if (access().publish) {
        <div class="form-actions">
          <span class="pub-hint">{{ 'website.overview.publishHint' | transloco }}</span>
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.send" [loading]="publishing()" [disabled]="!store.settings() || store.empty()"
                  [attr.data-testid]="TID.website.publishSite" (click)="publishSite()">{{ 'website.overview.publish' | transloco }}</button>
        </div>
      }
    </section>

    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.power" /></span>
        <div class="heads"><h2>{{ 'website.enable.title' | transloco }}</h2><div class="hint">{{ 'website.enable.hint' | transloco }}</div></div>
      </header>
      <label class="switch">
        <input tuiSwitch type="checkbox" [disabled]="!access().edit || !store.settings() || toggling()" [ngModel]="shown()" (ngModelChange)="toggle($event)"
               [attr.data-testid]="TID.website.enable" />
        <span class="sw-text">{{ (shown() ? 'website.enable.on' : 'website.enable.off') | transloco }}
          <small>{{ 'website.enable.what' | transloco: { admin: adminPath } }}</small></span>
      </label>
      <div class="notice warn caution" role="note">
        <tui-icon icon="@tui.monitor-down" />
        <span>{{ 'website.enable.desktop' | transloco: { admin: adminPath } }}</span>
      </div>
    </section>

    <div class="tiles">
      <a class="tile" [routerLink]="base + '/pages'">
        <span class="t-ico"><tui-icon icon="@tui.files" /></span>
        <span class="t-text"><b>{{ 'website.nav.pages' | transloco }}</b>
          <small>{{ 'website.overview.pagesCount' | transloco: { published: (published() | num), total: (total() | num) } }}</small></span>
      </a>
      @if (access().inquiries) {
        <a class="tile" [routerLink]="inquiriesLink" [queryParams]="{ f: 'new' }">
          <span class="t-ico"><tui-icon icon="@tui.inbox" /></span>
          <span class="t-text"><b>{{ 'website.nav.inquiries' | transloco }}</b><small>{{ 'website.overview.inquiriesHint' | transloco }}</small></span>
          @if (newInquiries()) { <tui-badge-notification size="m">{{ newInquiries() | num }}</tui-badge-notification> }
        </a>
      }
      @if (store.status()?.media; as m) {
        <div class="tile static" [attr.data-testid]="TID.website.mediaQuota">
          <span class="t-ico"><tui-icon icon="@tui.images" /></span>
          <span class="t-text"><b>{{ 'website.overview.media' | transloco }}</b>
            <small>{{ 'website.media.quota' | transloco: quotaParams() }}</small>
            <progress tuiProgressBar size="xs" max="100" [value]="quotaPct()"></progress></span>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .starter { display: flex; align-items: center; gap: var(--ecms-space-4); flex-wrap: wrap; background: var(--ecms-surface); }
    .s-ico { display: grid; place-items: center; inline-size: 48px; block-size: 48px; border-radius: var(--ecms-radius-m); background: var(--ecms-signal-soft);
      color: var(--ecms-signal-ink); font-size: 24px; flex: none; }
    .s-text { flex: 1 1 260px; min-inline-size: 0; }
    .s-text h2 { margin: 0 0 4px; font: var(--ecms-font-heading); }
    .s-text p { margin: 0; color: var(--ecms-text-2); }
    .facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ecms-space-3); margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    dt { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    dd { margin: 0; font: var(--ecms-font-body); overflow-wrap: anywhere; }
    .link { display: flex; align-items: center; gap: 4px; }
    .host { color: var(--ecms-link); font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
    .host:hover { text-decoration: underline; }
    .pub-hint { margin-inline-end: auto; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; font-weight: 500; }
    .sw-text small { font: var(--ecms-font-caption); color: var(--ecms-text-2); font-weight: 400; }
    .caution { margin-block-start: var(--ecms-space-3); align-items: flex-start; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .tile { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-l); background: var(--ecms-surface);
      box-shadow: var(--ecms-elevation-1); color: inherit; text-decoration: none; transition: box-shadow var(--ecms-dur) var(--ecms-ease); }
    a.tile:hover { box-shadow: var(--ecms-elevation-2); }
    a.tile:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .t-ico { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); font-size: 20px; flex: none; }
    .t-text { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .t-text small { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    @media (max-width: 719.98px) { .facts { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .form-actions { flex-wrap: wrap; } .pub-hint { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteOverviewPage {
  protected readonly TID = TID;
  protected readonly base = WEBSITE_BASE;
  protected readonly inquiriesLink = INQUIRIES_LINK;
  /** the staff entry once the site is on (core/auth/landing.ts staffEntryHref) */
  protected readonly adminPath = '/admin';
  protected readonly store = inject(WebsiteStore);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly badges = inject(NAV_BADGES);

  protected readonly access = computed(() => websiteAccess(this.auth.user()));
  protected readonly state = computed(() => siteState(this.store.status() ? { ...this.store.status()!, enabled: this.enabled() } : null));
  protected readonly enabled = computed(() => this.store.settings()?.enabled ?? this.store.status()?.enabled ?? false);
  protected readonly url = computed(() => this.store.status()?.url ?? null);
  protected readonly host = computed(() => (this.url() ?? '').replace(/^https?:\/\//, '').replace(/\/$/, ''));
  protected readonly total = computed(() => (this.store.pages() ?? []).filter((p) => p.status !== 'archived').length);
  protected readonly published = computed(() => (this.store.pages() ?? []).filter((p) => p.publishedVersionNo !== null && p.status !== 'archived').length);
  protected readonly newInquiries = computed(() => this.badges().inquiriesNew ?? 0);
  protected readonly quotaPct = computed(() => {
    const m = this.store.status()?.media;
    if (!m) return 0;
    return Math.min(100, Math.round(Math.max(m.maxBytes ? m.usedBytes / m.maxBytes : 0, m.maxCount ? m.usedCount / m.maxCount : 0) * 100));
  });
  protected readonly quotaParams = computed(() => {
    const m = this.store.status()?.media;
    const lang = this.i18n.lang();
    return m ? { used: formatBytes(m.usedBytes, lang), max: formatBytes(m.maxBytes, lang), count: m.usedCount, maxCount: m.maxCount } : {};
  });
  /** the switch as shown (follows the stored value; set back when the change is cancelled or refused) */
  protected readonly shown = linkedSignal(() => this.enabled());
  protected readonly toggling = signal(false);
  protected readonly publishing = signal(false);

  /** «تفعيل الموقع»: on — `/` becomes the site once published, staff use /admin; off — `/` is the staff app again. */
  protected async toggle(on: boolean): Promise<void> {
    if (on === this.enabled()) return;
    this.shown.set(on);
    const ok = await this.confirm.ask(on
      ? { title: this.i18n.t('website.enable.confirmOnTitle'), message: this.i18n.t('website.enable.confirmOn', { admin: this.adminPath }), confirmText: this.i18n.t('website.enable.turnOn'), icon: 'globe', confirmTestId: 'website-enable-confirm' }
      : { title: this.i18n.t('website.enable.confirmOffTitle'), message: this.i18n.t('website.enable.confirmOff'), confirmText: this.i18n.t('website.enable.turnOff'), danger: true, icon: 'power-off', confirmTestId: 'website-enable-confirm' });
    if (!ok) {
      this.shown.set(!on);
      return;
    }
    this.toggling.set(true);
    try {
      const out = await this.store.saveSettings({ enabled: on });
      if (!out.ok) {
        this.shown.set(!on);
        if (out.reason === 'error') this.toast.error(out.error);
        return;
      }
      // switched off while visitors still see the site: the publish takes it down (site:publish)
      if (!on && this.store.status()?.published && this.access().publish) await this.store.publishSite();
      this.toast.success(this.i18n.t(on ? 'website.enable.doneOn' : 'website.enable.doneOff'));
    } catch (e) {
      this.toast.error(e, 'website.overview.publishFailed');
    } finally {
      this.toggling.set(false);
    }
  }

  protected async publishSite(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('website.overview.publishTitle'), message: this.i18n.t(this.enabled() ? 'website.overview.publishOn' : 'website.overview.publishOff'),
      confirmText: this.i18n.t('website.overview.publish'), icon: 'send', confirmTestId: 'website-publish-confirm',
    });
    if (!ok) return;
    this.publishing.set(true);
    try {
      await this.store.publishSite();
      this.toast.success(this.i18n.t('website.overview.published'));
    } catch (e) {
      this.toast.error(e, 'website.overview.publishFailed');
    } finally {
      this.publishing.set(false);
    }
  }

  protected async starter(): Promise<void> {
    const res = await this.dialogs.open<StarterDialogResult>(StarterDialog, {
      label: this.i18n.t('website.starter.title'), size: 'l', injector: this.injector, data: { overwriteOffered: !this.store.empty() },
    });
    if (res?.done) void this.router.navigate([WEBSITE_BASE, 'pages']);
  }
}
