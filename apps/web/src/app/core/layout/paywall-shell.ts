import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { I18nService } from '../i18n/i18n.service';
import { I18N_PIPES } from '../i18n/pipes';
import { ThemeService } from '../theme/theme.service';

/**
 * The minimal paywall shell «اشتراك المركز» (docs/SAAS-DESIGN.md §4.3; p2-0 seam, **B2 owns this file** from here on).
 * A center whose access is `billing_only` (locked / ended) reaches ONLY the subscription route inside this frame:
 * app.routes.ts matches the whole app to it with `billingOnlyAccess` (core/context/host-guards.ts) and redirects every
 * other path to `subscription`. It renders the ONE SubscriptionPage (features/subscription/**, W4: the paywall view, the
 * checkout; a non-owner sees «انتهى اشتراك المركز. تواصل مع مالك المركز.»).
 * Deliberately NOT the full Shell: no side menu, no top bar, so no notification stream (SSE), no badge polling, no LMS
 * status calls — nothing that would fire a burst of 402s. Nothing here writes to the API (the language switch is
 * local: `settings/me` is not @BillingAccess). After a payment the page reloads the boot (`access` back to `full`) and
 * the normal shell takes over.
 */
@Component({
  selector: 'ecms-paywall-shell',
  imports: [RouterOutlet, TranslocoPipe, TuiButton, ...I18N_PIPES],
  template: `
    <header class="bar" [attr.data-testid]="TID.subscription.paywall">
      @if (ctx.logoUrl(); as logo) {
        <img class="logo" [src]="logo" alt="" />
      }
      <span class="name">{{ ctx.displayName() | l }}</span>
      <span class="grow"></span>
      <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.languages" (click)="i18n.toggle()" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'">
        {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
      </button>
      <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.log-out" (click)="logout()" [attr.data-testid]="TID.subscription.paywallLogout">
        {{ 'shell.logout' | transloco }}
      </button>
    </header>
    <main id="main" tabindex="-1" class="canvas">
      <router-outlet />
    </main>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-block-size: 100dvh; background: var(--ecms-canvas); }
    .bar { display: flex; align-items: center; gap: 12px; block-size: 60px; padding-inline: 16px; background: var(--tui-background-base); border-block-end: 1px solid var(--tui-border-normal); }
    .logo { block-size: 32px; inline-size: auto; border-radius: 6px; }
    .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .grow { flex: 1; }
    .canvas { flex: 1; outline: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaywallShell {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);

  constructor() {
    inject(ThemeService); // theme / density on <html>, like the full shell
  }

  logout() {
    void this.auth.logout();
  }
}
