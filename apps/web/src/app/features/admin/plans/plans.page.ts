import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LIMIT_DEFAULTS, type L, type PlanEntitlementKey, type SaasPeriod } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { cardPrices, daysText, type CardPrices, type PriceRow } from './plan-pricing';
import { PRICE_FIELDS } from './plan-prices.store';
import { addonUnitText, includedKeys, includedStorage } from './plan-catalog';
import { formatLimit } from '../limits/limits.model';

/** Test ids of the plans page's Phase 10 pieces (e2e/admin-plans.spec.ts). */
export const PLANS_TID = {
  included: (planId: number) => `plan-included-${planId}`,
  addons: 'plans-addons',
  addonRow: (id: number) => `addon-row-${id}`,
  addonNew: 'addon-new',
} as const;

interface AddonRow {
  id: number;
  code: string;
  name: L | null;
  nameAr: string;
  limitKey: string;
  unitValue: number;
  requiresEntitlement: PlanEntitlementKey | null;
  maxQuantity: number;
  isPublic: boolean;
  active: boolean;
}

interface AddonCard extends AddonRow {
  unit: string;
  prices: Partial<Record<SaasPeriod, number>>;
}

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
  /** Phase 10 */
  entitlements?: unknown;
  limits?: unknown;
}

interface PlanCard extends PlanRow {
  prices: CardPrices;
  included: PlanEntitlementKey[];
  /** «5 جيجابايت» of learning storage when the plan includes «التعلّم» */
  storage: string | null;
}

/**
 * /admin/plans «الباقات والأسعار» (docs/SAAS-DESIGN.md §5.6): every plan (archived ones dimmed) with its live prices
 * (VAT-included EGP), public / highlighted / free flags and trial days; a card opens the plan page (form, pricing
 * card preview, price history). The engine lists stay available at /m/saas-plan and /m/saas-plan-price.
 * Phase 10: each card says what the plan includes («التعلّم» with its learning storage, «الفيديو المحمي»), and
 * «الإضافات» lists the add-ons (the storage pack) with their prices per pack — a card opens /m/saas-addon/:id
 * (AddonEditPage); hidden when the API does not serve the add-on models yet.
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
              @if (p.included.length || p.billable) {
                <ul class="included" [attr.data-testid]="PTID.included(p.id)">
                  @for (k of p.included; track k) {
                    <li [attr.data-key]="k"><tui-icon [icon]="k === 'learning' ? '@tui.book-open-check' : '@tui.clapperboard'" />
                      @if (k === 'learning') { {{ 'platform.plans.includes.learning' | transloco: { size: p.storage } }} }
                      @else { {{ 'platform.plans.includes.video' | transloco }} }
                    </li>
                  } @empty {
                    <li class="none"><tui-icon icon="@tui.minus" />{{ 'platform.plans.includes.none' | transloco }}</li>
                  }
                </ul>
              }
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

      @if (addonsServed()) {
        <section class="addons" [attr.data-testid]="PTID.addons" aria-labelledby="plans-addons-title">
          <header class="addons-head">
            <div>
              <h2 id="plans-addons-title">{{ 'platform.addons.title' | transloco }}</h2>
              <p class="addons-hint">{{ 'platform.addons.subtitle' | transloco }}</p>
            </div>
            @if (canCreateAddon()) {
              <a tuiButton appearance="secondary" size="m" iconStart="@tui.plus" routerLink="/m/saas-addon/new" [attr.data-testid]="PTID.addonNew">{{ 'platform.addons.new' | transloco }}</a>
            }
          </header>
          @if (!addonCards().length) {
            <div class="card"><ecms-empty-state icon="database" [title]="'platform.addons.empty' | transloco" message="" /></div>
          } @else {
            <div class="grid stagger">
              @for (a of addonCards(); track a.id) {
                <a class="plan card addon" [routerLink]="['/m/saas-addon', a.id]" [class.archived]="!a.active" [attr.data-testid]="PTID.addonRow(a.id)">
                  <div class="top">
                    <span class="name">{{ a.name ? (a.name | l) : a.nameAr }}</span>
                    <bdi dir="ltr" class="code mono">{{ a.code }}</bdi>
                  </div>
                  <p class="tagline">{{ 'platform.addons.unit' | transloco: { size: a.unit } }}</p>
                  <div class="prices">
                    @if (a.prices.month === undefined && a.prices.year === undefined) {
                      <span class="contact">{{ 'platform.addons.noPrices' | transloco }}</span>
                    } @else {
                      @if (a.prices.month !== undefined) {
                        <span class="price"><strong>{{ a.prices.month | money }}</strong> {{ 'platform.addons.perMonth' | transloco }}</span>
                      }
                      @if (a.prices.year !== undefined) {
                        <span class="price"><strong>{{ a.prices.year | money }}</strong> {{ 'platform.addons.perYear' | transloco }}</span>
                      }
                    }
                  </div>
                  <div class="tags">
                    @if (!a.active) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.archived' | transloco }}</span> }
                    @if (a.isPublic) { <span tuiBadge tuiStatus appearance="positive" size="s">{{ 'platform.plans.public' | transloco }}</span> }
                    @else { <span tuiBadge appearance="neutral" size="s">{{ 'platform.plans.notPublic' | transloco }}</span> }
                    @if (a.requiresEntitlement) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.addons.requires.' + a.requiresEntitlement | transloco }}</span> }
                    <span tuiBadge appearance="neutral" size="s">{{ 'platform.addons.max' | transloco: { n: (a.maxQuantity | num) } }}</span>
                  </div>
                </a>
              }
            </div>
          }
        </section>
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
    .included { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; color: var(--ecms-text); font-size: 13px; }
    .included li { display: flex; align-items: center; gap: 6px; }
    .included tui-icon { flex: none; font-size: 16px; color: var(--ecms-ok); }
    .included .none { color: var(--ecms-text-3); }
    .included .none tui-icon { color: var(--ecms-text-3); }
    .addons { display: flex; flex-direction: column; gap: var(--ecms-space-4); margin-block-start: var(--ecms-space-6); }
    .addons-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--ecms-space-3); }
    .addons-head h2 { margin: 0; font: var(--ecms-font-title); color: var(--ecms-text); }
    .addons-hint { margin: var(--ecms-space-1) 0 0; color: var(--ecms-text-2); }
  `,
})
export class PlansPage {
  protected readonly TID = ADMIN_TID;
  protected readonly PTID = PLANS_TID;
  private models = inject(ModelApi);
  private access = inject(PlatformAccess);
  private i18n = inject(I18nService);
  private num = inject(NumPipe);
  readonly loading = signal(false);
  readonly failed = signal(false);
  private readonly plans = signal<PlanRow[]>([]);
  private readonly prices = signal<(PriceRow & { planId: { id: number } | number })[]>([]);
  /** Phase 10 «الإضافات»: null = the add-on models are not served by this API (the section stays hidden) */
  private readonly addons = signal<AddonRow[] | null>(null);
  private readonly addonPrices = signal<{ addonId: { id: number } | number; period: SaasPeriod; amountGross: number }[]>([]);
  protected readonly canCreate = computed(() => this.access.can('saas-plan:create'));
  protected readonly canCreateAddon = computed(() => this.access.can('saas-addon:create'));
  protected readonly addonsServed = computed(() => this.addons() !== null);
  protected readonly cards = computed<PlanCard[]>(() => {
    const all = this.prices();
    const lang = this.i18n.lang();
    return this.plans().map((p) => {
      const storage = includedStorage(p.entitlements, p.limits, LIMIT_DEFAULTS.learningStorageBytes);
      return {
        ...p,
        prices: cardPrices(all.filter((x) => (typeof x.planId === 'number' ? x.planId : x.planId?.id) === p.id)),
        included: includedKeys(p.entitlements),
        storage: storage === null ? null : formatLimit('learningStorageBytes', storage, lang),
      };
    });
  });
  protected readonly addonCards = computed<AddonCard[]>(() => {
    const lang = this.i18n.lang();
    const prices = this.addonPrices();
    return (this.addons() ?? []).map((a) => {
      const own = prices.filter((x) => (typeof x.addonId === 'number' ? x.addonId : x.addonId?.id) === a.id);
      return {
        ...a,
        unit: addonUnitText(a.limitKey, Number(a.unitValue), lang),
        prices: Object.fromEntries(own.map((x) => [x.period, Number(x.amountGross)])) as Partial<Record<SaasPeriod, number>>,
      };
    });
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
          fields: ['code', 'name', 'nameAr', 'tagline', 'billable', 'isPublic', 'trialDays', 'highlight', 'active', 'sort', 'entitlements', 'limits'],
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
    void this.loadAddons();
  }

  /** «الإضافات» (Phase 10): the catalog and its live prices; an API without the add-on models leaves the section hidden. */
  private async loadAddons(): Promise<void> {
    if (!this.access.can('saas-addon:read')) return;
    try {
      const [addons, prices] = await Promise.all([
        firstValueFrom(this.models.search<Omit<AddonRow, 'id'>>('saas-addon', {
          active: 'all', order: 'sort asc', limit: 50,
          fields: ['code', 'name', 'nameAr', 'limitKey', 'unitValue', 'requiresEntitlement', 'maxQuantity', 'isPublic', 'active'],
        })),
        firstValueFrom(this.models.search<{ addonId: { id: number }; period: SaasPeriod; amountGross: number }>('saas-addon-price', {
          active: 'active', fields: ['addonId', 'period', 'amountGross'], limit: 200,
        })),
      ]);
      this.addons.set(addons.records.map((a) => ({ ...a, active: a.active !== false })));
      this.addonPrices.set(prices.records);
    } catch {
      this.addons.set(null);
    }
  }
}
