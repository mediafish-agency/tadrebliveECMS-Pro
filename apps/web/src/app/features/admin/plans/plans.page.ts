import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { L } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { I18nService } from '../../../core/i18n/i18n.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { cardPrices, daysText, type CardPrices, type PriceRow } from './plan-pricing';
import { PRICE_FIELDS } from './plan-prices.store';

interface PlanRow {
  id: number;
  code: string;
  name: L | null;
  nameAr: string;
  tagline: L | null;
  billable: boolean;
  isPublic: boolean;
  trialDays: number;
  highlight: boolean;
  active: boolean;
  sort: number | null;
}

interface PlanCard extends PlanRow {
  prices: CardPrices;
}

/**
 * /admin/plans «الباقات والأسعار» (docs/SAAS-DESIGN.md §5.6): every plan (archived ones dimmed) with its live prices
 * (VAT-included EGP), public / highlighted / free flags and trial days; a card opens the plan page (form, pricing
 * card preview, price history). The engine lists stay available at /m/saas-plan and /m/saas-plan-price.
 */
@Component({
  selector: 'ecms-plans-page',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiSkeleton, TuiStatus, PageHeader, EmptyState, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE, NumPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'platform.plans.title' | transloco" [subtitle]="'platform.plans.subtitle' | transloco">
        <a tuiButton appearance="secondary" iconStart="@tui.list" routerLink="/m/saas-plan-price">{{ 'platform.plans.allPrices' | transloco }}</a>
        @if (canCreate()) {
          <a tuiButton appearance="accent" iconStart="@tui.plus" routerLink="/plans/new">{{ 'platform.plans.new' | transloco }}</a>
        }
      </ecms-page-header>
      <div class="notice muted"><tui-icon icon="@tui.receipt-text" /><span>{{ 'platform.plans.vatNote' | transloco }}</span></div>

      @if (loading() && !cards().length) {
        <div class="grid">@for (i of [0, 1]; track i) { <span class="card sk" [tuiSkeleton]="true"></span> }</div>
      } @else if (failed()) {
        <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </ecms-empty-state></div>
      } @else if (!cards().length) {
        <div class="card"><ecms-empty-state icon="badge-percent" [title]="'platform.plans.empty' | transloco" message="" /></div>
      } @else {
        <div class="grid stagger">
          @for (p of cards(); track p.id) {
            <a class="plan card" [routerLink]="['/plans', p.id]" [class.archived]="!p.active" [attr.data-testid]="TID.planRow(p.id)">
              <div class="top">
                <span class="name">{{ p.name ? (p.name | l) : p.nameAr }}</span>
                <bdi dir="ltr" class="code mono">{{ p.code }}</bdi>
              </div>
              @if (p.tagline) { <p class="tagline">{{ p.tagline | l }}</p> }
              <div class="prices">
                @if (!p.billable) {
                  <span class="free">{{ 'platform.plans.free' | transloco }}</span>
                } @else if (p.prices.month === null && p.prices.year === null) {
                  <span class="contact">{{ 'platform.plans.noPrices' | transloco }}</span>
                } @else {
                  @if (p.prices.month !== null) {
                    <span class="price"><strong>{{ p.prices.month | money }}</strong> {{ 'platform.plans.perMonth' | transloco }}</span>
                  }
                  @if (p.prices.year !== null) {
                    <span class="price"><strong>{{ p.prices.year | money }}</strong> {{ 'platform.plans.perYear' | transloco }}
                      @if (p.prices.savingPct) { <small class="save">{{ 'platform.plans.saving' | transloco: { n: (p.prices.savingPct | num: 0 : 'percent') } }}</small> }
                    </span>
                  }
                }
              </div>
              <div class="tags">
                @if (!p.active) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.archived' | transloco }}</span> }
                @if (p.isPublic) { <span tuiBadge tuiStatus appearance="positive" size="s">{{ 'platform.plans.public' | transloco }}</span> }
                @else { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.notPublic' | transloco }}</span> }
                @if (p.highlight) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.highlighted' | transloco }}</span> }
                @if (p.billable && p.trialDays) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.trialDays' | transloco: { days: days(p.trialDays) } }}</span> }
              </div>
            </a>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: var(--ecms-space-4); }
    .sk { display: block; block-size: 180px; }
    .plan {
      display: flex; flex-direction: column; gap: var(--ecms-space-3); color: inherit; text-decoration: none;
      transition: box-shadow var(--ecms-dur) var(--ecms-ease), transform var(--ecms-dur) var(--ecms-ease);
    }
    .plan:hover { box-shadow: var(--ecms-elevation-2); transform: translateY(-1px); }
    .plan:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .plan.archived { opacity: 0.7; }
    .top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-2); }
    .name { font: var(--ecms-font-heading); color: var(--ecms-text); }
    .code { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .tagline { margin: 0; color: var(--ecms-text-2); }
    .prices { display: flex; flex-direction: column; gap: 2px; }
    .price { color: var(--ecms-text-2); }
    .price strong { color: var(--ecms-text); font-size: 18px; font-weight: 600; }
    .save { margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-2); color: var(--ecms-text); }
    .free, .contact { color: var(--ecms-text-2); font-weight: 500; }
    .tags { display: flex; flex-wrap: wrap; gap: var(--ecms-space-1); margin-block-start: auto; }
  `,
})
export class PlansPage {
  protected readonly TID = ADMIN_TID;
  private models = inject(ModelApi);
  private access = inject(PlatformAccess);
  private i18n = inject(I18nService);
  private num = inject(NumPipe);
  readonly loading = signal(false);
  readonly failed = signal(false);
  private readonly plans = signal<PlanRow[]>([]);
  private readonly prices = signal<(PriceRow & { planId: { id: number } | number })[]>([]);
  protected readonly canCreate = computed(() => this.access.can('saas-plan:create'));
  protected readonly cards = computed<PlanCard[]>(() => {
    const all = this.prices();
    return this.plans().map((p) => ({
      ...p,
      prices: cardPrices(all.filter((x) => (typeof x.planId === 'number' ? x.planId : x.planId?.id) === p.id)),
    }));
  });

  constructor() {
    void this.load();
  }

  /** «14 يومًا» in the reader's numerals */
  protected days(n: number): string {
    return daysText(n, this.i18n.lang()).replace(String(n), this.num.transform(n, 0));
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      const [plans, prices] = await Promise.all([
        firstValueFrom(this.models.search<Omit<PlanRow, 'id'>>('saas-plan', {
          active: 'all', order: 'sort asc', limit: 100,
          fields: ['code', 'name', 'nameAr', 'tagline', 'billable', 'isPublic', 'trialDays', 'highlight', 'active', 'sort'],
        })),
        firstValueFrom(this.models.search<Omit<PriceRow, 'id'> & { planId: { id: number } }>('saas-plan-price', { active: 'active', fields: PRICE_FIELDS, limit: 200 })),
      ]);
      this.plans.set(plans.records.map((p) => ({ ...p, active: p.active !== false })));
      this.prices.set(prices.records.map((x) => ({ ...x, amountGross: Number(x.amountGross), active: true })));
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}
