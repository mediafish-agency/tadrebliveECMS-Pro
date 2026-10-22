import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, input, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import { APP_WEB_TID, MOBILE_PATHS, MOBILE_PLATFORMS, isStoreUrl, mobileSchemeUrl, type AppVersionDto, type MobilePlatform } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppContext } from '../../core/context/app-context';
import { usePublicLinkMeta } from '../../core/http/public-link';
import { PageTitle } from '../../core/layout/page-title.service';
import { CopyButton } from '../../core/ui/copy-button';

export type AppLandingMode = 'landing' | 'pair';

/** The kiosk pairing QR's fragment (`#c=<code>`, @ecms/shared pairingUrl): taken out of the address bar at once. */
const PAIR_FRAGMENT = /(?:^#|&)c=/;

/**
 * OWNER: P8-W (Phase 8, plan §2.7). The «ECMS Pro» app's pages on a center host (public, no sign-in; the App Links paths
 * APP_SPA_PATHS):
 *  - `/app` «تطبيق ECMS Pro للمحمول»: while the platform made the app available to the center (AppContext.app()), the
 *    store buttons once published (`storeUrl` of GET MOBILE_PATHS.publicApp.version, A4 — https on the stores only)
 *    else «قريبًا على Google Play وApp Store», «فتح المركز في التطبيق» (`ecmspro://center?h=<primary host>`) and how to
 *    add the center (its primary host); while it is not: «قريبًا» and nothing of the app is asked for. Always: the way in
 *    from a browser — «دخول المركز» and, when the center's portal is on, the portal;
 *  - `/app/pair` (the kiosk pairing QR opened by a phone's camera): «افتح هذا الرمز من تطبيق ECMS Pro على الجهاز
 *    اللوحي». The code (`#c=`, a fragment: never sent to a server) leaves the address bar at once; the page is
 *    `noindex` with no Referer.
 */
@Component({
  selector: 'ecms-app-landing',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon, CopyButton],
  providers: [provideTranslocoScope('app-landing')],
  host: { class: 'ecms-canvas' },
  template: `
    <div class="app-page" *transloco="let t; prefix: 'appLanding'" [attr.data-testid]="mode() === 'pair' ? TID.pair : TID.page" [attr.data-app]="app() ? 'on' : 'off'">
      <header class="bar">
        <span class="brand" dir="ltr"><img src="brand/mark.svg" alt="" width="28" height="28" /><span class="brand-name">ECMS <b>Pro</b></span></span>
        <span class="spacer"></span>
        <button tuiButton type="button" appearance="flat" size="s" class="lang" iconStart="@tui.languages" (click)="i18n.toggle()"
                [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</button>
      </header>

      <main class="content">
        @if (mode() === 'pair') {
          <section class="hero pair enter">
            <span class="hero-ico" aria-hidden="true"><tui-icon icon="@tui.tablet" /></span>
            <h1>{{ t('pairTitle') }}</h1>
            <p class="lead strong">{{ t('pairText') }}</p>
            <p class="lead">{{ t('pairMore') }}</p>
            <a tuiButton appearance="secondary" size="m" iconStart="@tui.smartphone" routerLink="/app">{{ t('pairBack') }}</a>
          </section>
        } @else {
          <section class="hero enter">
            <p class="kicker">
              @if (ctx.logoUrl(); as logo) { <img class="logo" [src]="logo" alt="" width="28" height="28" /> }
              <bdi>{{ centerName() }}</bdi><span class="dot" aria-hidden="true"></span><span>{{ t('kicker') }}</span>
            </p>
            <h1>{{ t('title') }}</h1>
            <p class="lead">{{ t('lead') }}</p>

            @if (app()) {
              <div class="stores" [attr.data-testid]="TID.badges">
                @for (s of stores(); track s.platform) {
                  <a tuiButton appearance="accent" size="l" iconStart="@tui.download" [href]="s.url" target="_blank" rel="noopener noreferrer"
                     [attr.data-platform]="s.platform">{{ t(s.platform === 'ios' ? 'getIos' : 'getAndroid') }}</a>
                } @empty {
                  <p class="soon-chip" [attr.data-testid]="TID.soon"><tui-icon icon="@tui.clock" />{{ t('storesSoon') }}</p>
                }
              </div>
              @if (schemeUrl(); as href) {
                <p class="open-app"><a tuiButton appearance="secondary" size="m" iconStart="@tui.external-link" [href]="href">{{ t('openApp') }}</a>
                  <span>{{ t('openAppHint') }}</span></p>
              }
            } @else {
              <div class="notice soon" role="status" [attr.data-testid]="TID.soon">
                <tui-icon icon="@tui.clock" /><div><strong>{{ t('soonTitle') }}</strong><span>{{ t('soon') }}</span></div>
              </div>
            }
          </section>

          @if (app() && host(); as h) {
            <section class="card steps">
              <h2>{{ t('stepsTitle') }}</h2>
              <ol>
                <li>{{ t('step1') }}</li>
                <li>{{ t('step2') }}
                  <span class="address"><bdi dir="ltr">{{ h }}</bdi><ecms-copy-button [value]="h" /></span>
                </li>
                <li>{{ t('step3') }}</li>
              </ol>
            </section>
          }

          <section class="who">
            <div class="card who-card">
              <span class="who-ico" aria-hidden="true"><tui-icon icon="@tui.users-round" /></span>
              <h2>{{ t('staffTitle') }}</h2>
              <p>{{ t('staffText') }}</p>
              <a tuiButton appearance="secondary" size="m" iconStart="@tui.log-in" [href]="staffHref()" [attr.data-testid]="TID.staff">{{ t('staffLink') }}</a>
            </div>
            @if (ctx.portal().enabled) {
              <div class="card who-card">
                <span class="who-ico" aria-hidden="true"><tui-icon icon="@tui.graduation-cap" /></span>
                <h2>{{ t('portalTitle') }}</h2>
                <p>{{ t('portalText') }}</p>
                <a tuiButton appearance="secondary" size="m" iconStart="@tui.log-in" href="/portal" [attr.data-testid]="TID.portal">{{ t('portalLink') }}</a>
              </div>
            }
          </section>
        }
      </main>
    </div>
  `,
  styles: `
    :host { display: block; min-block-size: 100dvh; }
    .app-page { display: flex; flex-direction: column; min-block-size: 100dvh; }
    .bar { display: flex; align-items: center; gap: var(--ecms-space-1); inline-size: min(100% - 2 * var(--ecms-space-4), 960px); margin-inline: auto;
      padding-block: var(--ecms-space-3); }
    .brand { display: flex; align-items: center; gap: 10px; min-block-size: 44px; img { flex: none; } }
    .brand-name { font-size: 17px; font-weight: 500; white-space: nowrap; b { font-weight: 700; } }
    .spacer { flex: 1 1 auto; }
    .lang { font-weight: 600; padding-inline: 10px; }
    .content { display: flex; flex-direction: column; gap: var(--ecms-space-5); inline-size: min(100% - 2 * var(--ecms-space-4), 960px); margin-inline: auto;
      padding-block: var(--ecms-space-4) var(--ecms-space-7); }
    .hero { display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-3); padding-block: var(--ecms-space-5) var(--ecms-space-2); }
    .hero.pair { align-items: center; text-align: center; }
    .hero-ico { display: grid; place-items: center; inline-size: 64px; block-size: 64px; border-radius: var(--ecms-radius-l); background: var(--ecms-surface);
      box-shadow: var(--ecms-elevation-1); color: var(--ecms-signal); tui-icon { font-size: 32px; } }
    .kicker { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; color: var(--ecms-text-2); font-size: 14px; font-weight: 500; }
    .logo { inline-size: 28px; block-size: 28px; object-fit: contain; border-radius: var(--ecms-radius-xs); }
    .dot { inline-size: 4px; block-size: 4px; border-radius: 50%; background: var(--ecms-text-3); }
    h1 { margin: 0; font-size: clamp(28px, 5vw, 44px); font-weight: 600; line-height: 1.25; text-wrap: balance; }
    .lead { margin: 0; max-inline-size: 52ch; font-size: 16px; line-height: 1.8; color: var(--ecms-text-2); text-wrap: pretty; }
    .lead.strong { color: var(--ecms-text); font-weight: 500; }
    .stores { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
    .soon-chip { display: inline-flex; align-items: center; gap: 8px; margin: 0; padding: 10px 14px; border-radius: var(--ecms-radius-pill);
      background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); font-weight: 500; tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .open-app { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); margin: 0; span { color: var(--ecms-text-2); font-size: 13px; } }
    .notice.soon { display: flex; align-items: flex-start; gap: var(--ecms-space-3); max-inline-size: 52ch; padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-info-bg); color: var(--ecms-info);
      tui-icon { flex: none; font-size: 20px; } div { display: flex; flex-direction: column; gap: 2px; } span { color: var(--ecms-text); } }
    h2 { margin: 0; font: var(--ecms-font-heading); }
    .steps ol { margin: var(--ecms-space-3) 0 0; padding-inline-start: 1.4em; display: flex; flex-direction: column; gap: var(--ecms-space-2); line-height: 1.7; }
    .address { display: inline-flex; align-items: center; gap: 4px; margin-inline-start: 4px; font-weight: 600; overflow-wrap: anywhere; }
    .who { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--ecms-space-3); }
    .who-card { display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-2); p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; } }
    .who-ico { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 20px; } }
    @media (max-width: 599.98px) {
      .stores a, .open-app a, .who-card a, .hero.pair a { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppLandingPage {
  protected readonly TID = APP_WEB_TID.appLanding;
  /** route data (app-landing.routes.ts): `/app` or `/app/pair` */
  readonly mode = input<AppLandingMode>('landing');
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  private http = inject(HttpClient);
  private doc = inject(DOCUMENT);

  protected readonly app = computed(() => this.ctx.app());
  protected readonly host = computed(() => this.ctx.primaryHost());
  protected readonly centerName = computed(() => this.i18n.l(this.ctx.displayName()));
  protected readonly schemeUrl = computed(() => {
    const h = this.host();
    return h ? mobileSchemeUrl(h) : null;
  });
  /** the staff app's entry: `/admin` when the center's website takes the root, else the root */
  protected readonly staffHref = computed(() => (this.ctx.siteEnabled() ? '/admin' : '/'));
  /** the published stores (their own hosts over https only), in the order Android, iOS */
  protected readonly stores = signal<{ platform: MobilePlatform; url: string }[]>([]);

  constructor() {
    inject(PageTitle).set('ECMS Pro');
    const win = this.doc.defaultView;
    if (win && PAIR_FRAGMENT.test(win.location.hash)) {
      // the pairing code never stays in the address bar or the history (a fragment: no request ever carried it)
      win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}`);
    }
    // (the route's `mode` input is not set yet here: the address says which page this is)
    if (win?.location.pathname.replace(/\/+$/, '').endsWith('/app/pair')) usePublicLinkMeta();
    else if (this.ctx.app()) void this.loadStores();
  }

  private async loadStores(): Promise<void> {
    const found: { platform: MobilePlatform; url: string }[] = [];
    await Promise.all(MOBILE_PLATFORMS.map(async (platform) => {
      try {
        // any version: only the store link is read (the endpoint answers `ok` on any failure, cached 5 minutes)
        const params = new HttpParams().set('platform', platform).set('version', '0.0.0');
        const v = await firstValueFrom(this.http.get<AppVersionDto>(MOBILE_PATHS.publicApp.version, { params }));
        if (v?.storeUrl && isStoreUrl(platform, v.storeUrl)) found.push({ platform, url: v.storeUrl });
      } catch {
        /* not published yet, or the endpoint is not there: «قريبًا» */
      }
    }));
    this.stores.set(MOBILE_PLATFORMS.flatMap((p) => found.filter((s) => s.platform === p)));
  }
}
