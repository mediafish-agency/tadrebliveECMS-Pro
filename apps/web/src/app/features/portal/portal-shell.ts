import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked, type Type } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { filter, map } from 'rxjs';
import { TID, type PortalAuthConfig } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { usePublicLinkMeta } from '../../core/http/public-link';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalFonts } from '../../core/theme/portal-fonts';
import { PortalTheme, portalThemeLook } from '../../core/theme/portal-theme';
import { PortalNotice } from './notice/portal-notice';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { usePortalHead } from './portal-head';
import { PortalInstall } from './portal-install';
import { takeHeldLinkToken, takeLinkToken } from '@ecms/client/portal/portal-link';
import { PortalSession } from './portal-session';
import { PortalConfig } from '@ecms/client/portal/portal-config';
import { PortalTourHelp } from './tour/portal-tour-help';
import { PortalTourService } from './tour/portal-tour.service';

/** `/portal/login` (with a query or nothing after it) */
const isLoginUrl = (url: string): boolean => /^\/portal\/login(?:[/?#]|$)/.test(url);

/**
 * OWNER: W6 (Phase 4). The frame of «بوابة الطلاب وأولياء الأمور» (/portal/**; docs/SAAS-DESIGN.md §7, docs/CONTRACTS.md
 * «Phase 4»). In order:
 *  1. a login link's token (`#t=`) left the address bar before the app started (main.ts → portal-preload.ts, Q4-B3); the
 *     shell takes it from memory (portal-link.ts), or from the address bar for a link pasted into an open tab;
 *  2. closed by the boot (AppContext.portal().enabled false, or a `billing_only` center) → the neutral page «البوابة غير
 *     مفعّلة لهذا المركز» with NO API call; else the config the boot brought (`/api/boot?portal=1`), or GET
 *     API.portal.auth.config — any failure → the same page, nothing else;
 *  3. open: the center's look (core/theme: the website's theme tokens and font pair), the head (the per-center manifest,
 *     theme colour, title), then the session: a pending link goes to the login page, otherwise one silent refresh
 *     through the cookie (a network failure offers «إعادة المحاولة», never the login form);
 *  4. signed out → /portal/login (the address is kept to continue there); signed in on the login page → /portal;
 *     signed in with the privacy notice not accepted (first login, a new version) → the notice instead of any page.
 * Never indexed, no Referer (usePublicLinkMeta). No staff code: the session is the portal's own (portal-session.ts).
 */
@Component({
  selector: 'ecms-portal-shell',
  imports: [NgComponentOutlet, RouterOutlet, RouterLink, TuiButton, TuiIcon, TuiLoader, TranslocoDirective, PortalNotice, PortalTourHelp, ...I18N_PIPES],
  providers: [provideTranslocoScope('portal')],
  template: `
    <div class="portal" *transloco="let t" [attr.data-testid]="TID.portal.shell" [attr.data-header]="look()?.header" [attr.data-buttons]="look()?.buttons"
         [attr.data-shadow]="look()?.shadow">
      @switch (view()) {
        @case ('loading') {
          <div class="boot" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            <tui-loader size="l" [attr.data-testid]="TID.portal.loading" />
          </div>
        }
        @case ('closed') {
          <main class="closed-wrap">
            <section class="closed" [attr.data-testid]="TID.portal.disabled">
              <tui-icon icon="@tui.lock" class="ico" aria-hidden="true" />
              <p class="center">{{ ctx.displayName() | l }}</p>
              <h1>{{ t('portal.disabled.title') }}</h1>
              <p class="hint">{{ t('portal.disabled.hint') }}</p>
            </section>
          </main>
        }
        @case ('open') {
          <a class="skip" href="#portal-main" (click)="skip($event)">{{ t('portal.skip') }}</a>
          <header class="bar">
            <div class="bar-in">
              <a class="brand" [routerLink]="signedIn() ? '/portal' : '/portal/login'">
                @if (config()?.center?.logoUrl; as logo) {
                  <img class="logo" [src]="logo" alt="" width="40" height="40" />
                } @else {
                  <span class="logo mono" aria-hidden="true">{{ initial() }}</span>
                }
                <span class="names">
                  <span class="center-name">{{ centerName() }}</span>
                  <span class="sub">{{ t('portal.title') }}</span>
                </span>
              </a>
              <nav class="tools" [attr.aria-label]="t('portal.tools')">
                <button tuiButton type="button" appearance="flat" size="s" class="tool" iconStart="@tui.languages" (click)="toggleLang()"
                        [attr.data-testid]="TID.portal.lang">
                  <span class="tool-text" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</span>
                </button>
                @if (signedIn()) {
                  <!-- «الجولة الإرشادية»: «؟» replays the page's tour, the first-sign-in tour, opens the guide, switches automatic tours -->
                  <ecms-portal-tour-help />
                  <a tuiButton appearance="flat" size="s" class="tool" iconStart="@tui.smartphone" routerLink="/portal/devices"
                     [attr.data-testid]="TID.portal.devicesLink">
                    <span class="tool-text">{{ t('portal.devices.title') }}</span>
                  </a>
                  <button tuiButton type="button" appearance="flat" size="s" class="tool" iconStart="@tui.log-out" (click)="logout()" [attr.data-testid]="TID.portal.logout">
                    <span class="tool-text">{{ t('portal.logout') }}</span>
                  </button>
                }
              </nav>
            </div>
          </header>
          @if (!online()) {
            <p class="offline" role="status"><tui-icon icon="@tui.wifi-off" />{{ t('portal.offlineBanner') }}</p>
          }
          <main class="body" id="portal-main" tabindex="-1">
            @switch (gate()) {
              @case ('restoring') {
                <div class="restoring" aria-busy="true" [attr.aria-label]="t('portal.loading')">
                  <tui-loader size="m" [attr.data-testid]="TID.portal.loading" />
                </div>
              }
              @case ('restore-failed') {
                <section class="problem" role="alert">
                  <tui-icon icon="@tui.wifi-off" class="ico" aria-hidden="true" />
                  <h1>{{ t('portal.errors.offlineTitle') }}</h1>
                  <p>{{ t('portal.errors.offline') }}</p>
                  <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="restore()">{{ t('portal.retry') }}</button>
                </section>
              }
              @case ('notice') {
                <ecms-portal-notice [centerName]="centerName()" (declined)="logout()" />
              }
              @default {
                <router-outlet />
              }
            }
          </main>
          @if (fontComponent(); as font) { <ng-container *ngComponentOutlet="font" /> }
          <footer class="foot">
            <span lang="en" dir="ltr">Powered by</span>
            <img src="brand/tadreb-live.png" alt="tadreb.live" width="80" height="18" />
          </footer>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; min-block-size: 100dvh; background: var(--ecms-canvas); color: var(--ecms-text); font: var(--ecms-font-body); }
    .portal { min-block-size: 100dvh; display: flex; flex-direction: column; }
    .boot, .restoring { display: grid; place-items: center; min-block-size: 50vh; }
    .boot { min-block-size: 100dvh; }

    .closed-wrap { display: flex; justify-content: center; padding: 15vh 16px 24px; }
    .closed {
      max-inline-size: 420px; inline-size: 100%; box-sizing: border-box; text-align: center; padding: 32px 24px;
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .closed .ico, .problem .ico { font-size: 40px; color: var(--ecms-text-3); }
    .closed .center { margin: 12px 0 0; color: var(--ecms-text-2); }
    .closed h1, .problem h1 { margin: 8px 0; font: var(--ecms-font-heading); color: var(--ecms-text); }
    .closed .hint { margin: 0; color: var(--ecms-text-2); }

    .skip { position: absolute; inset-inline-start: 8px; inset-block-start: 8px; z-index: 10; padding: 8px 12px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface); color: var(--ecms-text); transform: translateY(-200%); }
    .skip:focus { transform: none; box-shadow: var(--ecms-elevation-2); }

    .bar { position: sticky; inset-block-start: 0; z-index: 5; background: var(--portal-header-bg, var(--ecms-surface)); color: var(--portal-header-ink, var(--ecms-text));
      border-block-end: 1px solid var(--portal-header-line, var(--ecms-border)); }
    .bar-in { display: flex; align-items: center; gap: 8px; max-inline-size: 960px; margin-inline: auto; padding: 10px 16px; box-sizing: border-box; min-block-size: 60px; }
    .brand { display: flex; align-items: center; gap: 10px; min-inline-size: 0; flex: 1 1 auto; color: inherit; text-decoration: none; border-radius: var(--ecms-radius-s); }
    .brand:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    .logo { inline-size: 40px; block-size: 40px; flex: none; object-fit: contain; border-radius: var(--ecms-radius-s); }
    .mono { display: grid; place-items: center; background: var(--portal-primary, var(--ecms-signal)); color: var(--portal-on-primary, #fff); font-weight: 700; font-size: 18px; }
    [data-header='brand'] .mono { background: var(--portal-on-primary); color: var(--portal-primary); }
    .names { display: flex; flex-direction: column; min-inline-size: 0; }
    .center-name { font-weight: var(--portal-display-weight, 600); font-size: 15px; line-height: 1.4; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .sub { font-size: 12px; line-height: 1.4; opacity: .82; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .tools { display: flex; align-items: center; gap: 2px; flex: none; }
    .tools [tuiButton] { color: var(--portal-header-ink, var(--ecms-text)); }
    .offline { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; padding: 8px 16px; background: var(--ecms-warn-bg); color: var(--ecms-warn);
      font-size: 13px; font-weight: 500; tui-icon { font-size: 16px; } }

    .body { flex: 1 0 auto; inline-size: 100%; max-inline-size: 960px; margin-inline: auto; padding: 20px 16px 32px; box-sizing: border-box; outline: none; }
    .problem { max-inline-size: 460px; margin: 10vh auto 0; text-align: center; padding: 28px 20px; background: var(--ecms-surface);
      border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); }
    .problem p { margin: 0 0 16px; color: var(--ecms-text-2); }

    .foot { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 16px; direction: ltr; font-size: 12px; color: var(--ecms-text-3); }
    .foot img { display: block; block-size: 18px; inline-size: auto; }

    @media (max-width: 599.98px) {
      /* icon-only on a phone: the text stays the button's accessible name */
      .tool { inline-size: 44px; block-size: 44px; padding: 0; justify-content: center; }
      .tool-text { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .sub { display: none; }
    }
    @media (min-width: 600px) { .body { padding-block-start: 28px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalShell {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(PortalApi);
  private readonly session = inject(PortalSession);
  private readonly router = inject(Router);
  private readonly theme = inject(PortalTheme);
  private readonly fonts = inject(PortalFonts);
  private readonly shared = inject(PortalConfig);
  private readonly head = usePortalHead();

  protected readonly view = signal<'loading' | 'closed' | 'open'>('loading');
  /** the center's portal config (the pages read it from PortalConfig) */
  readonly config = this.shared.config;
  private readonly restoreFailed = signal(false);
  protected readonly online = signal(typeof navigator === 'undefined' || navigator.onLine !== false);
  protected readonly look = computed(() => {
    const c = this.config();
    return c ? portalThemeLook(c.theme) : null;
  });
  protected readonly signedIn = computed(() => this.session.state() === 'in' && !this.session.noticeRequired());
  protected readonly centerName = computed(() => {
    const c = this.config()?.center;
    if (!c) return this.i18n.l(this.ctx.displayName());
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });
  protected readonly initial = computed(() => this.centerName().trim().charAt(0));
  protected readonly gate = computed<'restoring' | 'restore-failed' | 'notice' | 'outlet'>(() => {
    if (this.restoreFailed()) return 'restore-failed';
    const s = this.session.state();
    if (s === 'unknown') return 'restoring';
    return s === 'in' && this.session.noticeRequired() ? 'notice' : 'outlet';
  });
  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), {
    initialValue: this.router.url,
  });
  /** the center's font pair's @font-face rules (a lazy component drawn while the portal is shown) */
  protected readonly fontComponent = signal<Type<unknown> | null>(null);
  private releaseTheme: () => void = () => undefined;

  constructor() {
    // FIRST: a login link's token — taken out of the address bar by the startup, before the app started (main.ts →
    // portal-preload.ts, Q4-B3), or still there (a test bed, a page that skipped the preload): never in a request URL
    const link = takeHeldLinkToken() ?? (typeof location === 'undefined' ? null : takeLinkToken(location, history));
    if (link !== null) this.session.pendingLink.set(link);
    usePublicLinkMeta();
    inject(PortalInstall).start();
    // «الجولة الإرشادية»: what only the shell may read (the tours themselves import no staff code)
    inject(PortalTourService).attach({
      platformHost: () => this.ctx.platformHost(),
      features: () => new Set(this.ctx.learning()?.app ? (['portal', 'learning'] as const) : (['portal'] as const)),
    });
    this.watchConnection();
    this.watchLinks();
    inject(DestroyRef).onDestroy(() => this.releaseTheme());

    // the head follows the language (the title names the center in it)
    effect(() => {
      const c = this.config();
      const name = this.centerName();
      const title = `${name} — ${this.i18n.t('portal.title')}`;
      if (c && this.view() === 'open') untracked(() => this.head.apply(c, name, title));
    });

    // the page follows the session: signed out → the login page (keeping where the visitor was going), signed in → in
    effect(() => {
      if (this.view() !== 'open' || this.gate() === 'restoring' || this.gate() === 'restore-failed') return;
      const state = this.session.state();
      const url = this.url();
      untracked(() => {
        if (state === 'out' && !isLoginUrl(url)) {
          // a sign-out starts over at /portal; an expired or refused session continues where it was
          if (url.startsWith('/portal') && this.session.ended() !== 'logged_out') this.session.returnTo.set(url);
          void this.router.navigateByUrl('/portal/login', { replaceUrl: true });
        } else if (state === 'in' && isLoginUrl(url) && !this.session.pendingLink()) {
          const to = this.session.returnTo();
          this.session.returnTo.set(null);
          void this.router.navigateByUrl(to && !isLoginUrl(to) ? to : '/portal', { replaceUrl: true });
        }
      });
    });

    void this.load();
  }

  private async load(): Promise<void> {
    // the dark mode of a staff member's device never reaches the portal (the center websites are light)
    this.releaseTheme = this.theme.apply(null);
    if (!this.ctx.portal().enabled || this.ctx.access() === 'billing_only') {
      this.session.pendingLink.set(null);
      this.view.set('closed');
      return;
    }
    let config: PortalAuthConfig;
    try {
      // the boot of a /portal page brought it (AppContext: /api/boot?portal=1); otherwise ask
      const fromBoot = this.ctx.takePortalConfig();
      // with the boot's config, yield once: the first render and the center's theme are separate tasks (no long task)
      if (fromBoot) await new Promise((r) => setTimeout(r));
      config = fromBoot ?? (await this.api.config());
    } catch {
      this.session.pendingLink.set(null);
      this.view.set('closed');
      return;
    }
    this.releaseTheme();
    this.releaseTheme = this.theme.apply(config.theme);
    this.config.set(config);
    this.view.set('open');
    void this.fonts.component(config.theme?.fontPair).then((c) => this.fontComponent.set(c));
    if (this.session.pendingLink() !== null) {
      // a login link replaces whatever session this browser had: the login page redeems it
      if (this.session.state() === 'unknown') this.session.state.set('out');
      if (!isLoginUrl(this.router.url)) void this.router.navigateByUrl('/portal/login', { replaceUrl: true });
      return;
    }
    if (this.session.state() === 'unknown') await this.restore();
  }

  /** The silent refresh (and «إعادة المحاولة» after a network failure). */
  protected async restore(): Promise<void> {
    this.restoreFailed.set(false);
    try {
      await this.session.restore();
    } catch {
      this.restoreFailed.set(true);
    }
  }

  protected toggleLang(): void {
    this.i18n.toggle();
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
  }

  protected skip(e: Event): void {
    e.preventDefault();
    (document.getElementById('portal-main') as HTMLElement | null)?.focus();
  }

  /**
   * A login link opened in a tab that already shows the portal (a pasted link changes only the fragment: no page load):
   * the token leaves the address bar at once and the login page redeems it.
   */
  private watchLinks(): void {
    const w = typeof window === 'undefined' ? null : window;
    if (!w) return;
    const onHash = () => {
      const token = takeLinkToken(location, history);
      if (token === null) return;
      this.session.pendingLink.set(token);
      if (this.view() !== 'open') return;
      if (this.session.state() !== 'out') this.session.reset();
      if (!isLoginUrl(this.router.url)) void this.router.navigateByUrl('/portal/login', { replaceUrl: true });
    };
    w.addEventListener('hashchange', onHash);
    inject(DestroyRef).onDestroy(() => w.removeEventListener('hashchange', onHash));
  }

  private watchConnection(): void {
    const w = typeof window === 'undefined' ? null : window;
    if (!w) return;
    const on = () => this.online.set(true);
    const off = () => this.online.set(false);
    w.addEventListener('online', on);
    w.addEventListener('offline', off);
    inject(DestroyRef).onDestroy(() => {
      w.removeEventListener('online', on);
      w.removeEventListener('offline', off);
    });
  }
}
