import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterOutlet } from '@angular/router';
import { TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { API, TID, type PortalAuthConfig } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { usePublicLinkMeta } from '../../core/http/public-link';
import { I18N_PIPES } from '../../core/i18n/pipes';

/**
 * OWNER: W6 (Phase 4). The portal's frame — p4-0 placeholder with the contract every page relies on:
 *  - closed by the boot (AppContext.portal().enabled false, or the center is billing_only) → the neutral page «البوابة
 *    غير مفعّلة لهذا المركز» at once, with NO API call (a closed portal's 404 would be a console error);
 *  - else GET API.portal.auth.config first: any failure (404 `portal_disabled` — switched off since the boot —, a network
 *    error) → the same neutral page and nothing else (no login form, no other call);
 *  - never indexed, no Referer (usePublicLinkMeta: the login link's token is in the URL fragment);
 *  - no staff code: HttpClient, AppContext, the i18n pipes and Taiga only.
 * W6 adds the per-center theme (config.theme → core/theme/**), the web manifest link (config.manifestUrl), the portal
 * session (its own client: Bearer + API.portal.auth.refresh; the app's interceptor never adds a staff token here).
 */
@Component({
  selector: 'ecms-portal-shell',
  imports: [RouterOutlet, TuiIcon, TuiLoader, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('portal')],
  template: `
    <main class="portal" *transloco="let t" [attr.data-testid]="TID.portal.shell">
      @switch (state()) {
        @case ('loading') {
          <tui-loader size="l" class="loading" [attr.data-testid]="TID.portal.loading" />
        }
        @case ('closed') {
          <section class="closed" [attr.data-testid]="TID.portal.disabled">
            <tui-icon icon="@tui.lock" class="ico" aria-hidden="true" />
            <p class="center">{{ ctx.displayName() | l }}</p>
            <h1>{{ t('portal.disabled.title') }}</h1>
            <p class="hint">{{ t('portal.disabled.hint') }}</p>
          </section>
        }
        @case ('open') {
          <router-outlet />
        }
      }
    </main>
  `,
  styles: `
    :host { display: block; min-block-size: 100dvh; background: var(--ecms-bg, var(--ecms-surface-2)); }
    .portal { min-block-size: 100dvh; box-sizing: border-box; padding: 24px 16px; display: flex; flex-direction: column; align-items: center; }
    .loading { margin-block-start: 30vh; }
    .closed {
      margin-block-start: 15vh; max-inline-size: 420px; inline-size: 100%; box-sizing: border-box; text-align: center;
      padding: 32px 24px; background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .ico { font-size: 40px; color: var(--ecms-text-3); }
    .center { margin: 12px 0 0; color: var(--ecms-text-2); }
    h1 { margin: 8px 0; font: var(--ecms-font-heading); color: var(--ecms-text); }
    .hint { margin: 0; color: var(--ecms-text-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalShell {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  private readonly http = inject(HttpClient);
  protected readonly state = signal<'loading' | 'closed' | 'open'>('loading');
  /** the center's portal config (W6's pages read it from here) */
  readonly config = signal<PortalAuthConfig | null>(null);

  constructor() {
    usePublicLinkMeta();
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.ctx.portal().enabled || this.ctx.access() === 'billing_only') {
      this.state.set('closed');
      return;
    }
    try {
      this.config.set(await firstValueFrom(this.http.get<PortalAuthConfig>(API.portal.auth.config)));
      this.state.set('open');
    } catch {
      this.state.set('closed');
    }
  }
}
