import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TID, cairoToday, type CenterSubscriptionView } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';
import { CenterSubscriptionStore } from './subscription.store';
import { SUBSCRIPTION_STATE_TONE, type SubscriptionFacts, canSubscribe, subscriptionFacts, trialEnded, whatsappLink } from './subscription.view';

/**
 * «اشتراك المركز» — the center's own SaaS subscription (docs/SAAS-DESIGN.md §4, §1.3 "One subscription route").
 * The ONE top-level route `subscription`: /subscription under the root base, /admin/subscription under /admin; the
 * center settings only link to it. Center hosts only; the page is the owner's (users.is_owner; the API answers 403
 * owner_only otherwise). OWNER: W3 (the trial view: plan, state, dates; «الاشتراك الآن» shows «التواصل معنا» on
 * WhatsApp while billing is off), then W4 (Phase 2: checkout, invoices, the billing_only paywall view).
 */
@Component({
  selector: 'ecms-subscription-page',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiSkeleton, TuiStatus, PageHeader, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription')],
  template: `
    <section class="page narrow enter" [attr.data-testid]="TID.subscription.page">
      <ecms-page-header [title]="'subscription.title' | transloco" [subtitle]="'subscription.subtitle' | transloco" [pinnable]="false" />

      @if (!isOwner()) {
        <div class="card">
          <ecms-empty-state icon="lock-keyhole" [title]="'subscription.ownerOnly' | transloco" [message]="'subscription.ownerOnlyHint' | transloco" />
        </div>
      } @else {
        @switch (store.load()) {
          @case ('ready') {
            @let v = store.view()!;
            <div class="card summary">
              <div class="head">
                <span class="plan-ico" aria-hidden="true"><tui-icon icon="@tui.badge-check" /></span>
                <div class="plan-text">
                  <span class="label">{{ 'subscription.plan' | transloco }}</span>
                  <h2 class="plan" [attr.data-testid]="TID.subscription.plan">
                    {{ v.billingMode === 'free' ? ('subscription.foundingTitle' | transloco) : (v.plan.name | l) }}
                  </h2>
                </div>
                <!-- data-subscription-state, not data-state: Taiga's appearance owns data-state on the badge -->
                <span tuiBadge tuiStatus size="l" [appearance]="tone()" [attr.data-subscription-state]="v.state" [attr.data-testid]="TID.subscription.state">
                  {{ (ended() ? 'subscription.trialEndedBadge' : 'subscription.states.' + v.state) | transloco }}
                </span>
              </div>

              @if (facts().days; as d) {
                <p class="days" [attr.data-kind]="d.kind" [attr.data-testid]="TID.subscription.daysLeft">
                  <tui-icon icon="@tui.hourglass" />{{ 'subscription.days.' + d.kind | transloco: { n: (d.n | num) } }}
                </p>
              }

              @if (v.period || facts().dates.length) {
                <dl class="facts">
                  @if (v.period) {
                    <div><dt>{{ 'subscription.period' | transloco }}</dt><dd>{{ 'subscription.periods.' + v.period | transloco }}</dd></div>
                  }
                  @for (row of facts().dates; track row.key) {
                    <div><dt>{{ 'subscription.' + row.key | transloco }}</dt><dd>{{ row.date | appDate }}</dd></div>
                  }
                </dl>
              }

              @if (v.billingMode === 'free') {
                <div class="notice ok"><tui-icon icon="@tui.sparkles" /><span>{{ 'subscription.founding' | transloco }}</span></div>
              } @else if (v.cancelAtPeriodEnd) {
                <div class="notice warn"><tui-icon icon="@tui.calendar-x" /><span>{{ 'subscription.cancelAtPeriodEnd' | transloco }}</span></div>
              } @else if (v.state === 'trialing') {
                <div class="notice"><tui-icon icon="@tui.info" /><span>{{ 'subscription.trialNote' | transloco }}</span></div>
              } @else if (ended()) {
                <div class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'subscription.trialEndedNote' | transloco }}</span></div>
              } @else if (v.state === 'active') {
                <div class="notice ok"><tui-icon icon="@tui.circle-check" /><span>{{ 'subscription.activeNote' | transloco }}</span></div>
              }

              @if (subscribable()) {
                <div class="actions">
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.credit-card" (click)="showContact.set(true)"
                          [attr.aria-expanded]="showContact()" aria-controls="subscription-contact" [attr.data-testid]="TID.subscription.subscribe">
                    {{ 'subscription.subscribe' | transloco }}
                  </button>
                </div>
              }
            </div>

            @if (subscribable() && showContact()) {
              <div class="card contact enter" id="subscription-contact" role="region" [attr.aria-label]="'subscription.contactTitle' | transloco">
                <header class="section-header">
                  <span class="section-icon"><tui-icon icon="@tui.message-circle" /></span>
                  <h2>{{ 'subscription.contactTitle' | transloco }}</h2>
                </header>
                @if (contactHref(); as href) {
                  <p class="body">{{ 'subscription.contactBody' | transloco }}</p>
                  <a tuiButton appearance="secondary" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer"
                     [attr.data-testid]="TID.subscription.contact">{{ 'subscription.contact' | transloco }}</a>
                } @else {
                  <p class="body" [attr.data-testid]="TID.subscription.contact">{{ 'subscription.contactNoNumber' | transloco }}</p>
                }
              </div>
            }
          }
          @case ('missing') {
            <div class="card">
              <ecms-empty-state icon="file-question" [title]="'subscription.missing' | transloco" [message]="'subscription.missingHint' | transloco" />
            </div>
          }
          @case ('forbidden') {
            <div class="card">
              <ecms-empty-state icon="lock-keyhole" [title]="'subscription.ownerOnly' | transloco" [message]="'subscription.ownerOnlyHint' | transloco" />
            </div>
          }
          @case ('failed') {
            <div class="card">
              <ecms-empty-state icon="cloud-off" [title]="'subscription.loadFailed' | transloco" message="">
                <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="store.reload()">
                  {{ 'subscription.retry' | transloco }}
                </button>
              </ecms-empty-state>
            </div>
          }
          @default {
            <div class="card skeleton" aria-busy="true">
              <span class="sk sk-title" [tuiSkeleton]="true">—</span>
              <span class="sk sk-line" [tuiSkeleton]="true">—</span>
              <span class="sk sk-block" [tuiSkeleton]="true">—</span>
            </div>
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .card > .section-header { margin-block-end: 0; }
    .head { display: flex; align-items: center; gap: var(--ecms-space-3); flex-wrap: wrap; }
    .plan-ico {
      display: grid; place-items: center; inline-size: 44px; block-size: 44px; border-radius: var(--ecms-radius-m); flex: none;
      background: var(--ecms-ink); color: var(--ecms-on-ink); tui-icon { font-size: 22px; }
    }
    /* the state badge wraps under the plan on a phone rather than squeezing its name */
    .plan-text { display: flex; flex-direction: column; min-inline-size: min(100%, 12rem); flex: 1; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .plan { margin: 0; font: var(--ecms-font-title); }
    .days { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-heading); tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--ecms-space-3); margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .facts dt { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .facts dd { margin: 0; font: var(--ecms-font-heading); font-variant-numeric: tabular-nums; }
    .actions { display: flex; justify-content: flex-end; }
    .contact .body { margin: 0; color: var(--ecms-text-2); max-inline-size: 64ch; }
    .contact a { align-self: flex-start; }
    .skeleton { gap: var(--ecms-space-3); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-title { block-size: 28px; inline-size: 45%; }
    .sk-line { block-size: 16px; inline-size: 30%; }
    .sk-block { block-size: 96px; }
    @media (max-width: 599.98px) {
      .actions button { inline-size: 100%; }
      .contact a { align-self: stretch; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionPage {
  protected readonly TID = TID;
  protected readonly store = inject(CenterSubscriptionStore);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  private i18n = inject(I18nService);

  /** «الاشتراك الآن» was pressed: the contact panel (billing is off in Phase 1) */
  readonly showContact = signal(false);
  readonly isOwner = computed(() => !!this.auth.user()?.isOwner);
  private readonly view = computed<CenterSubscriptionView | null>(() => (this.store.load() === 'ready' ? this.store.view() : null));
  readonly tone = computed(() => {
    const v = this.view();
    return v ? SUBSCRIPTION_STATE_TONE[v.state] : 'neutral';
  });
  /** the countdown line and the dates (subscriptionFacts: only what runs while billing is off) */
  readonly facts = computed<SubscriptionFacts>(() => {
    const v = this.view();
    return v ? subscriptionFacts(v, cairoToday()) : { days: null, dates: [] };
  });
  readonly ended = computed(() => {
    const v = this.view();
    return !!v && trialEnded(v);
  });
  readonly subscribable = computed(() => {
    const v = this.view();
    return !!v && canSubscribe(v);
  });
  /** «التواصل معنا»: WhatsApp to sales, with the center named in the message */
  readonly contactHref = computed(() => {
    const v = this.view();
    const text = this.i18n.t('subscription.whatsappText', { center: this.i18n.l(this.ctx.displayName()), host: location.host });
    return v ? whatsappLink(v.contactWhatsApp, text) : null;
  });

  constructor() {
    effect(() => {
      if (this.isOwner()) untracked(() => void this.store.ensure());
    });
  }
}
