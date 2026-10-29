import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLink } from '@taiga-ui/core';
import { APP_WEB_TID } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppContext } from '../../../core/context/app-context';
import { CopyButton } from '../../../core/ui/copy-button';
import { printAppPoster, removeAppPoster } from '../../app-landing/app-poster';
import { appQr, posterUrl } from '../../app-landing/app-qr';
import { SETTINGS_SCOPE } from './center-section.base';
import { SettingsSection } from './settings-section';

/**
 * OWNER: P8-W (Phase 8). Settings → «تطبيق المحمول» (center/extra-sections.ts `app`; settings:center), shown only while the
 * platform made the «ECMS Pro» app available to the center (AppContext.app()): who uses the app, the center's poster —
 * a QR to `https://<primary host>/app` and the address to type in the app's «إضافة مركز», printed on one A4 page — how
 * to pair a self check-in tablet (Users → «الأجهزة»), and whether push notifications are available. Read-only.
 */
@Component({
  selector: 'ecms-mobile-app-section',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLink, CopyButton, SettingsSection],
  providers: [SETTINGS_SCOPE],
  template: `
    <ecms-settings-section icon="tablet-smartphone" [title]="'settings.center.sections.app' | transloco" [hint]="'settings.center.hints.app' | transloco"
                           [savable]="false" [attr.data-testid]="TID.section">
      <p class="intro">{{ 'settings.center.app.intro' | transloco }}</p>

      @if (host(); as h) {
        <div class="poster" [attr.data-testid]="TID.poster">
          <div class="qr-box"><img [src]="qr()" width="200" height="200" [alt]="'settings.center.app.qrAlt' | transloco" /></div>
          <div class="poster-text">
            <h3>{{ 'settings.center.app.posterTitle' | transloco }}</h3>
            <p class="muted">{{ 'settings.center.app.posterHint' | transloco }}</p>
            <p class="label">{{ 'settings.center.app.address' | transloco }}</p>
            <p class="address"><bdi dir="ltr">{{ h }}</bdi><ecms-copy-button [value]="h" /></p>
            <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.printer" (click)="print()" [attr.data-testid]="TID.print">
              {{ 'settings.center.app.print' | transloco }}
            </button>
          </div>
        </div>
      }

      <div class="rows">
        <div class="row" [attr.data-testid]="TID.kiosk">
          <span class="row-ico" aria-hidden="true"><tui-icon icon="@tui.tablet" /></span>
          <div class="row-text">
            <strong>{{ 'settings.center.app.kioskTitle' | transloco }}</strong>
            <span>{{ 'settings.center.app.kioskHint' | transloco }}</span>
            <a tuiLink routerLink="/settings/center/users">{{ 'settings.center.app.kioskLink' | transloco }}</a>
          </div>
        </div>
        <div class="row" [attr.data-testid]="TID.push">
          <span class="row-ico" aria-hidden="true"><tui-icon [icon]="push() ? '@tui.bell' : '@tui.bell-off'" /></span>
          <div class="row-text">
            <strong>{{ 'settings.center.app.pushTitle' | transloco }}</strong>
            <span>{{ (push() ? 'settings.center.app.pushOn' : 'settings.center.app.pushOff') | transloco }}</span>
          </div>
        </div>
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .intro { margin: 0 0 var(--ecms-space-4); color: var(--ecms-text-2); line-height: 1.7; }
    .poster { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-5); padding: var(--ecms-space-4); border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-l); }
    .qr-box { flex: none; padding: var(--ecms-space-2); border-radius: var(--ecms-radius-m); background: #fff; box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .qr-box img { display: block; inline-size: 200px; block-size: 200px; image-rendering: pixelated; }
    .poster-text { flex: 1 1 16rem; min-inline-size: 0; display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-2); }
    h3 { margin: 0; font: var(--ecms-font-heading); }
    .muted { margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.6; }
    .label { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .address { display: flex; align-items: center; gap: 4px; margin: 0 0 var(--ecms-space-2); font-weight: 600; overflow-wrap: anywhere; }
    .rows { display: flex; flex-direction: column; margin-block-start: var(--ecms-space-4); }
    .row { display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding-block: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .row-ico { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    .row-text { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-inline-size: 0; line-height: 1.6;
      span { color: var(--ecms-text-2); font-size: 13px; } }
    @media (max-width: 599.98px) {
      .poster { justify-content: center; }
      .poster-text button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MobileAppSection {
  protected readonly TID = APP_WEB_TID.centerApp;
  private ctx = inject(AppContext);
  private i18n = inject(I18nService);
  private doc = inject(DOCUMENT);

  /** the center's primary host (BootResponse.primaryHost: sent only while the app is available) */
  protected readonly host = computed(() => this.ctx.primaryHost());
  protected readonly push = computed(() => this.ctx.app()?.push === true);
  protected readonly qr = computed(() => {
    const h = this.host();
    return h ? appQr(posterUrl(h)).src : '';
  });

  constructor() {
    // a poster left behind (no afterprint) never reaches a later print
    inject(DestroyRef).onDestroy(() => removeAppPoster(this.doc));
  }

  protected print(): void {
    const host = this.host();
    if (!host) return;
    const lang = this.i18n.lang();
    const t = (k: string) => this.i18n.t(`settings.center.app.${k}`);
    void printAppPoster(this.doc, {
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      lang,
      center: this.i18n.l(this.ctx.displayName()),
      logoSrc: this.ctx.logoUrl(),
      headline: t('posterHeadline'),
      lead: t('posterLead'),
      qrSrc: this.qr(),
      qrAlt: t('qrAlt'),
      steps: [t('posterStep1'), t('posterStep2'), t('posterStep3')],
      addressLabel: t('posterAddress'),
      address: host,
    });
  }
}
