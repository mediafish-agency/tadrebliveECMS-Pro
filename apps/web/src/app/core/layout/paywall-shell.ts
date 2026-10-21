import { ChangeDetectionStrategy, Component, DestroyRef, DOCUMENT, computed, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TID, type L } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { SubscriptionAccess } from '../api/subscription-access';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../i18n/pipes';
import { ThemeService } from '../theme/theme.service';
import { EmptyState } from '../../shared/ui/empty-state';

/** What a staff member who is not the owner reads (the API's 402 text, docs/SAAS-DESIGN.md §4.3). */
export const PAYWALL_MEMBER: { title: L; message: L } = {
  title: { ar: 'انتهى اشتراك المركز.', en: 'The center subscription has ended.' },
  message: { ar: 'تواصل مع مالك المركز.', en: 'Contact the center owner.' },
};

/**
 * The minimal paywall shell «اشتراك المركز» (docs/SAAS-DESIGN.md §4.3; p2-0 seam, OWNER: B2).
 * A center whose access is `billing_only` (locked / ended) reaches ONLY the subscription route inside this frame:
 * app.routes.ts matches the whole app to it with `billingOnlyAccess` (core/context/host-guards.ts) and redirects every
 * other path to `subscription`.
 *  - The OWNER (`users.is_owner`) gets the outlet: the ONE SubscriptionPage (features/subscription/**, W4: the
 *    paywall view, the checkout), whose calls are the API's @BillingAccess routes.
 *  - Anyone else gets «انتهى اشتراك المركز. تواصل مع مالك المركز.» and sign-out — the page is never built for them, so
 *    nothing is asked of the API (every call would answer 402).
 * Deliberately NOT the full Shell: no side menu, no top bar, so no notification stream (SSE), no badge polling, no LMS
 * status calls — nothing that would fire a burst of 402s. Nothing here writes to the API (the language switch is
 * local: `settings/me` is not @BillingAccess).
 * Leaving it: after a payment the page reloads the boot and navigates (W4); and whenever the tab becomes visible again
 * the boot is read once more (GET /api/boot: public, no 402) — a center paid for meanwhile (by the owner elsewhere, or
 * reactivated by the platform) goes back to the normal app at `/`.
 */
@Component({
  selector: 'ecms-paywall-shell',
  imports: [RouterOutlet, TranslocoPipe, TuiButton, EmptyState, ...I18N_PIPES],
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
      @if (isOwner()) {
        <router-outlet />
      } @else {
        <section class="member" role="alert" data-paywall="member">
          <ecms-empty-state icon="lock-keyhole" [title]="member.title | l" [message]="member.message | l">
            <button tuiButton type="button" appearance="primary" size="m" iconStart="@tui.log-out" (click)="logout()">{{ 'shell.logout' | transloco }}</button>
          </ecms-empty-state>
        </section>
      }
    </main>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-block-size: 100dvh; background: var(--ecms-canvas); }
    .bar { display: flex; align-items: center; gap: 12px; block-size: 60px; padding-inline: 16px; background: var(--tui-background-base); border-block-end: 1px solid var(--tui-border-normal); }
    .logo { block-size: 32px; inline-size: auto; border-radius: 6px; }
    .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-inline-size: 0; }
    .grow { flex: 1; }
    .canvas { flex: 1; outline: none; }
    .member {
      max-inline-size: 560px; margin: var(--ecms-space-6, 32px) auto; padding-inline: 16px;
    }
    .member ecms-empty-state {
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l, 16px);
    }
    @media (max-width: 599.98px) {
      .bar { gap: 8px; padding-inline: 12px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaywallShell {
  protected readonly TID = TID;
  protected readonly member = PAYWALL_MEMBER;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  private readonly access = inject(SubscriptionAccess);
  private readonly router = inject(Router);
  protected readonly isOwner = computed(() => !!this.auth.user()?.isOwner);

  constructor() {
    inject(ThemeService); // theme / density on <html>, like the full shell
    this.access.paywallActive.set(true);
    const doc = inject(DOCUMENT);
    const onVisible = () => {
      if (doc.visibilityState === 'visible') void this.recheck();
    };
    doc.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      doc.removeEventListener('visibilitychange', onVisible);
      this.access.paywallActive.set(false);
    });
  }

  logout() {
    void this.auth.logout();
  }

  /** The boot again; when the center is no longer locked, back to the normal app. */
  private async recheck(): Promise<void> {
    await this.access.reloadBoot();
    if (!this.ctx.isPlatform() && this.ctx.access() !== 'billing_only') await this.router.navigateByUrl('/', { replaceUrl: true });
  }
}
