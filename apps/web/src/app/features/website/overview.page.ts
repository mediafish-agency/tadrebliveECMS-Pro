import { ChangeDetectionStrategy, Component, Injector, computed, inject, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadgeNotification, TuiButtonLoading, TuiProgress, TuiSwitch } from '@taiga-ui/kit';
import { TID, type CenterLearnTrim } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../core/i18n/pipes';
import { NAV_BADGES } from '@ecms/client/notifications/nav-badges';
import { CopyButton } from '../../core/ui/copy-button';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import { apiCode, publishIssuesOf } from '../../shared/site-editor/draft-saver';
import { learnTrimLines, learnTrimsOf } from './learn-trims';
import { StarterDialog, type StarterDialogResult } from './starter.dialog';
import { INQUIRIES_LINK, websiteAccess } from './website-access';
import { formatBytes } from './website-format';
import { WEBSITE_BASE } from './website-layout';
import { SeoReadinessCard } from './seo-readiness';
import { SiteStateChip, StaleNotice, siteState } from './website-ui';
import { WebsiteStore } from './website.store';

/**
 * «نظرة عامة»: what visitors see now (the state, the last publish, the live link), «تفعيل الموقع» with what it changes
 * (`/` becomes the site, staff use /admin; the desktop app must be updated first), «نشر الموقع», the starter site when
 * there is no page yet, and shortcuts (pages, inquiries, the media quota). Phase 9 (item 20): a publish that went ahead
 * with the public learn catalog trimmed shows what was left out, and why, under the publish button (a warning, until the
 * next publish). SEO-B: the «جاهزية محركات البحث» card; for an editor, the logo's icons and the older images' 320 px
 * thumbnails are made in the background (website.store.ts).
 */
@Component({
  selector: 'ecms-website-overview',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiBadgeNotification, TuiButton, TuiButtonLoading, TuiIcon, TuiProgress, TuiSwitch, AppDatePipe, NumPipe,
    CopyButton, SiteStateChip, StaleNotice, SeoReadinessCard,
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

    <section class="card" [attr.data-testid]="TID.website.area('status')">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.globe" /></span>
        <div class="heads"><h2>{{ 'website.overview.statusTitle' | transloco }}</h2><div class="hint">{{ ('website.stateHint.' + state()) | transloco: { admin: adminPath } }}</div></div>
        <div class="actions"><ecms-site-state-chip [state]="state()" /></div>
      </header>
      <dl class="facts">
        <div class="wide"><dt>{{ 'website.overview.link' | transloco }}</dt>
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
          @if ((store.status()?.siteVersion ?? 0) > 1) {
            <button tuiButton type="button" appearance="flat" iconStart="@tui.undo-2" [loading]="rollingBack()" [disabled]="publishing()"
                    data-testid="website-rollback" (click)="rollback()">{{ 'website.overview.rollback' | transloco }}</button>
          }
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.send" [loading]="publishing()" [disabled]="!store.settings() || store.empty()"
                  [attr.data-testid]="TID.website.publishSite" (click)="publishSite()">{{ 'website.overview.publish' | transloco }}</button>
        </div>
      }
      @if (learnLines().length) {
        <div class="notice warn trims" role="status" data-testid="website-learn-trimmed">
          <tui-icon icon="@tui.triangle-alert" />
          <div class="trims-text">
            <b>{{ 'website.overview.learnTrimmed.title' | transloco }}</b>
            <ul>
              @for (line of learnLines(); track $index) { <li>{{ line }}</li> }
            </ul>
            <small>{{ 'website.overview.learnTrimmed.hint' | transloco }}</small>
          </div>
        </div>
      }
    </section>

    <!-- SEO-B: «جاهزية محركات البحث» -->
    <ecms-seo-readiness [readiness]="store.seo()" />

    <section class="card" [attr.data-testid]="TID.website.area('enable')">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.power" /></span>
        <div class="heads"><h2>{{ 'website.enable.title' | transloco }}</h2><div class="hint">{{ 'website.enable.hint' | transloco }}</div></div>
      </header>
      <label class="switch">
        <input tuiSwitch type="checkbox" [disabled]="!access().publish || !store.settings() || toggling()" [ngModel]="shown()" (ngModelChange)="toggle($event)"
               [attr.data-testid]="TID.website.enable" />
        <span class="sw-text">{{ (shown() ? 'website.enable.on' : 'website.enable.off') | transloco }}
          <small>{{ 'website.enable.what' | transloco: { admin: adminPath } }}</small>
          @if (!access().publish) { <small class="perm">{{ 'website.enable.needsPublish' | transloco }}</small> }</span>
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
        <a class="tile" [routerLink]="inquiriesLink">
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
    .facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); margin: 0; }
    .facts .wide { grid-column: 1 / -1; }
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
    .sw-text small.perm { color: var(--ecms-warn); }
    .caution { margin-block-start: var(--ecms-space-3); align-items: flex-start; }
    .trims { margin-block-start: var(--ecms-space-3); align-items: flex-start; }
    .trims-text { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; overflow-wrap: anywhere; }
    .trims-text ul { margin: 0; padding-inline-start: 1.25em; display: flex; flex-direction: column; gap: 2px; }
    .trims-text small { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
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
  /** the staff entry once the site is on (core/auth/landing.ts staffEntryHref), a left-to-right isolate inside the texts */
  protected readonly adminPath = '\u2066/admin\u2069';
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
  protected readonly rollingBack = signal(false);
  /** item 20: what the last «نشر الموقع» of this screen left out of «التعلّم الإلكتروني» (its warnings) */
  protected readonly learnTrims = signal<CenterLearnTrim[]>([]);
  protected readonly learnLines = computed(() => {
    const lang = this.i18n.lang();
    const fmt = new Intl.NumberFormat(this.i18n.locale());
    return learnTrimLines(this.learnTrims(), lang, (key, params) => this.i18n.t(key, params), (n) => (lang === 'ar' ? ltrNumber(fmt.format(n)) : fmt.format(n)));
  });

  constructor() {
    void this.store.ensure().then(() => {
      void this.store.loadSeo();
      if (!this.access().edit) return;
      void this.store.ensureLogoIcons();
      void this.store.backfillThumbs().then((made) => (made ? this.store.loadSeo() : undefined));
    });
  }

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
      // switched off, the API takes the site down at once (A5): the status follows
      await this.store.refreshStatus();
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
    this.learnTrims.set([]);
    try {
      const r = await this.store.publishSite();
      this.learnTrims.set(learnTrimsOf(r));
      this.toast.success(this.i18n.t('website.overview.published'));
      void this.store.loadSeo();
    } catch (e) {
      // 422 site_publish_invalid: the home page is not published yet, or a link of the settings points nowhere
      const issues = publishIssuesOf(e);
      if (apiCode(e) === 'site_publish_invalid' && issues.length) {
        const home = issues.some((i) => i.path === 'pages.home');
        this.toast.error({ message: this.i18n.t(home ? 'website.overview.homeFirst' : 'website.overview.settingsIssues', { paths: issues.map((i) => i.path).join('، ') }) });
      } else this.toast.error(e, 'website.overview.publishFailed');
    } finally {
      this.publishing.set(false);
    }
  }

  /** «التراجع عن آخر نشر»: the previous snapshot's pages and layout, published again as a new version. */
  protected async rollback(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('website.overview.rollbackTitle'), message: this.i18n.t('website.overview.rollbackMessage'),
      confirmText: this.i18n.t('website.overview.rollback'), icon: 'undo-2', confirmTestId: 'website-rollback-confirm',
    });
    if (!ok) return;
    this.rollingBack.set(true);
    try {
      await this.store.publishSite(true);
      this.toast.success(this.i18n.t('website.overview.rolledBack'));
      void this.store.loadSeo();
    } catch (e) {
      this.toast.error(e, 'website.overview.publishFailed');
    } finally {
      this.rollingBack.set(false);
    }
  }

  protected async starter(): Promise<void> {
    const res = await this.dialogs.open<StarterDialogResult>(StarterDialog, {
      label: this.i18n.t('website.starter.title'), size: 'l', injector: this.injector,
    });
    if (res?.done) void this.router.navigate([WEBSITE_BASE, 'pages']);
  }
}
