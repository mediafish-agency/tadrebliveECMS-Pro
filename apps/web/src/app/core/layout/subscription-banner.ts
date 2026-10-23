import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, cairoToday } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { I18N_PIPES } from '../i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CenterSubscriptionStore } from '../../features/subscription/subscription.store';
import { CartApi } from '../../features/subscription/cart/cart.api';
import { type BannerRouteLabel, type SubscriptionBannerModel, isSubscriptionPage, subscriptionBanner } from '../../features/subscription/subscription.view';

/** localStorage (this browser, every tab): the plain trial notice hidden for the rest of the day («إخفاء»), as `<kind>:<YYYY-MM-DD>`. */
const DISMISS_KEY = 'ecms.subscriptionBanner';

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

const ICONS: Record<SubscriptionBannerModel['tone'], string> = { info: '@tui.calendar-clock', warn: '@tui.triangle-alert', bad: '@tui.lock' };
/** Phase 10: the grace notice's own icon («التعلّم») */
const KIND_ICONS: Partial<Record<SubscriptionBannerModel['kind'], string>> = { locked: '@tui.lock-keyhole', learningGrace: '@tui.graduation-cap' };

/**
 * OWNER: W3, then W4 (Phase 2). The shell's «اشتراك المركز» banner (docs/SAAS-DESIGN.md §4.2 rule 6, §4.3, §4.5),
 * between the top bar and the page: the trial's days left with a link to the subscription page; after the trial
 * (billing off) «انتهت الفترة التجريبية» with «التواصل معنا» on WhatsApp; read-only notices. With billing ON: the last
 * day of the running window (grace, read-only, the export after a cancellation) and «الاشتراك الآن» / «الدفع الآن» to
 * the page («الدفع الآن» goes straight to cart mode's open order, cart/cart.api.ts openOrderTarget). Nothing for founding or
 * active centers, nothing on the platform host. The owner's details come from CenterSubscriptionStore (one request per sign-in); other
 * staff only see what `AppContext.access()` says. The rules are `subscriptionBanner()` (features/subscription). Not
 * shown on the subscription page itself (it says the same, and more).
 */
@Component({
  selector: 'ecms-subscription-banner',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription')],
  template: `
    @if (model(); as b) {
      <div class="bar" role="region" [attr.data-tone]="b.tone" [attr.data-kind]="b.kind" [attr.aria-label]="'subscription.banner.label' | transloco"
           [attr.data-testid]="TID.subscription.banner">
        <tui-icon class="ico" [icon]="kindIcons[b.kind] ?? icons[b.tone]" />
        <span class="text">{{ 'subscription.banner.' + b.text | transloco: { n: (b.days | num), date: (b.date | appDate), number: b.order?.number, amount: (b.order?.amountGross | money) } }}</span>
        @switch (b.action?.kind) {
          @case ('route') {
            @if (routeLabel(b) === 'pay') {
              <!-- «الدفع الآن»: straight to the open order where it stands (cart mode), else the subscription page -->
              <button tuiButton type="button" size="s" appearance="secondary" class="act" [loading]="resolving()" (click)="pay()"
                      [attr.data-testid]="TID.subscription.bannerAction" data-action="pay">{{ 'subscription.banner.pay' | transloco }}</button>
            } @else {
              <a tuiButton size="s" appearance="secondary" class="act" routerLink="/subscription" [queryParams]="routeLabel(b) === 'plan' ? { change: 'renewal' } : null"
                 [attr.data-testid]="TID.subscription.bannerAction" [attr.data-action]="routeLabel(b)">{{ 'subscription.banner.' + (routeLabel(b) ?? 'open') | transloco }}</a>
            }
          }
          @case ('whatsapp') {
            <a tuiButton size="s" appearance="secondary" class="act" iconStart="@tui.message-circle" [href]="whatsappHref(b)" target="_blank"
               rel="noopener noreferrer" [attr.data-testid]="TID.subscription.bannerAction">{{ 'subscription.banner.contact' | transloco }}</a>
          }
        }
        @if (b.dismissible) {
          <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.x" class="dismiss" (click)="dismiss(b)"
                  [attr.data-testid]="TID.subscription.bannerDismiss">{{ 'subscription.banner.dismiss' | transloco }}</button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .bar {
      display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3);
      padding: var(--ecms-space-2) var(--ecms-space-4); min-block-size: 44px; box-sizing: border-box;
      background: var(--ecms-info-bg); color: var(--ecms-info); border-block-end: 1px solid var(--ecms-border);
      font: var(--ecms-font-body);
    }
    .bar[data-tone='warn'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .bar[data-tone='bad'] { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .ico { flex: none; font-size: 18px; }
    .text { flex: 1 1 16rem; min-inline-size: 0; font-weight: 500; }
    .act { flex: none; }
    .dismiss { flex: none; color: inherit; }
    @media (max-width: 599.98px) {
      .bar { padding-inline: var(--ecms-space-3); }
      .act { order: 3; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionBanner {
  protected readonly TID = TID;
  protected readonly icons = ICONS;
  protected readonly kindIcons = KIND_ICONS;
  private ctx = inject(AppContext);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private store = inject(CenterSubscriptionStore);
  private readonly dismissed = signal(readDismissed());
  private readonly today = cairoToday();
  private readonly router = inject(Router);
  private readonly cart = inject(CartApi);
  /** «الدفع الآن» is finding the open order */
  protected readonly resolving = signal(false);
  private readonly onSubscriptionPage = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => isSubscriptionPage(this.router.url)),
    ),
    { initialValue: isSubscriptionPage(this.router.url) },
  );

  readonly model = computed(() => {
    if (this.onSubscriptionPage()) return null;
    const view = this.store.view();
    const b = subscriptionBanner({
      isPlatform: this.ctx.isPlatform(),
      access: this.ctx.access(),
      isOwner: !!this.auth.user()?.isOwner,
      view,
      today: this.today,
      // only the «التواصل معنا» of a past_due center carries it (and its scope may still be loading for the others)
      whatsappText: view?.state === 'past_due' ? this.i18n.t('subscription.whatsappText', { center: this.i18n.l(this.ctx.displayName()), host: location.host }) : undefined,
    });
    return b && b.dismissible && this.dismissed() === `${b.kind}:${this.today}` ? null : b;
  });

  constructor() {
    // the owner's details: loaded once per sign-in (a staff member or the platform host never asks)
    effect(() => {
      this.auth.user();
      this.store.eligible();
      untracked(() => void this.store.ensure());
    });
  }

  /**
   * «الدفع الآن»: cart mode's open order is paid where it stands (its method list, a live attempt's page, the CVV of a
   * saved card); otherwise — invoice mode, no open order, any failure — the subscription page, as before.
   */
  protected async pay(): Promise<void> {
    if (this.resolving()) return;
    this.resolving.set(true);
    try {
      const t = await this.cart.openOrderTarget();
      await this.router.navigate(t.commands, { queryParams: t.queryParams });
    } finally {
      this.resolving.set(false);
    }
  }

  protected routeLabel(b: SubscriptionBannerModel): BannerRouteLabel | null {
    return b.action?.kind === 'route' ? b.action.label : null;
  }

  protected whatsappHref(b: SubscriptionBannerModel): string | null {
    return b.action?.kind === 'whatsapp' ? b.action.href : null;
  }

  protected dismiss(b: SubscriptionBannerModel): void {
    const value = `${b.kind}:${this.today}`;
    this.dismissed.set(value);
    try {
      localStorage.setItem(DISMISS_KEY, value);
    } catch {
      /* private mode: hidden for this page view only */
    }
  }
}
