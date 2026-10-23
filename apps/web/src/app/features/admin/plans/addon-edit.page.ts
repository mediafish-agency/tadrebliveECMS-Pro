import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { SAAS_ADDON_LIMITS, SAAS_STORAGE_PACK_BYTES, type L, type PlanEntitlementKey } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { FieldWidget } from '../../../engine/form/field';
import { FormShell } from '../../../engine/form/form-shell';
import { FormStore } from '../../../engine/form/form-store';
import { PLATFORM_SCOPE } from '../platform-api';
import { AddonUnitEditor } from './addon-unit';
import { PlanFormBridge } from './plan-edit.page';
import { PlanPrices } from './plan-prices';
import { ADDON_PRICE_SOURCE, PlanPricesStore } from './plan-prices.store';
import { addonUnitText } from './plan-catalog';

/** Test ids of the add-on page (e2e/admin-plans.spec.ts). */
export const ADDON_TID = { page: 'addon-page', preview: 'addon-preview' } as const;

/** A new add-on starts as the storage pack's twin: +5 GB of learning storage per pack, for plans with «التعلّم». */
const NEW_ADDON_DEFAULTS = {
  limitKey: 'learningStorageBytes', unitValue: SAAS_STORAGE_PACK_BYTES, requiresEntitlement: 'learning', maxQuantity: SAAS_ADDON_LIMITS.maxQuantity, isPublic: true,
} as const;

/**
 * The add-on's preview: how the checkout and /pricing name it per pack («مساحة تعلّم إضافية 5 جيجابايت — 150 ج.م
 * شهريًا لكل حزمة»), with the plan it needs and the most a center may buy. Inside <ecms-form-shell> (FormStore scope).
 */
@Component({
  selector: 'ecms-addon-preview',
  imports: [TranslocoPipe, TuiIcon, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="ttl">{{ 'platform.addons.preview' | transloco }}</h2>
    <article class="pack" [attr.data-testid]="TID.preview">
      <tui-icon icon="@tui.database" class="ico" />
      <div class="body">
        <span class="name">{{ name() || '—' }}</span>
        <span class="unit">{{ 'platform.addons.unit' | transloco: { size: unit() } }}</span>
        @if (card().month !== null) { <span class="price"><strong>{{ card().month | money }}</strong> {{ 'platform.addons.perMonth' | transloco }}</span> }
        @if (card().year !== null) { <span class="price"><strong>{{ card().year | money }}</strong> {{ 'platform.addons.perYear' | transloco }}</span> }
        @if (card().month === null && card().year === null) { <span class="muted">{{ 'platform.addons.noPrices' | transloco }}</span> }
        <span class="muted">
          @if (requires(); as r) { {{ 'platform.addons.requires.' + r | transloco }} · }
          {{ 'platform.addons.max' | transloco: { n: (max() | num) } }}
        </span>
      </div>
    </article>
    <p class="note"><tui-icon icon="@tui.info" /><span>{{ 'platform.addons.previewNote' | transloco }}</span></p>
  `,
  styles: `
    :host { display: block; }
    .ttl { margin: 0 0 var(--ecms-space-3); font: var(--ecms-font-heading); }
    .pack { display: flex; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-l);
      background: var(--ecms-surface); }
    .ico { flex: none; font-size: 22px; color: var(--ecms-text-2); }
    .body { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; }
    .name { font-weight: 600; color: var(--ecms-text); }
    .unit { color: var(--ecms-text-2); }
    .price { color: var(--ecms-text-2); strong { color: var(--ecms-text); font-size: 16px; font-weight: 600; } }
    .muted { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: var(--ecms-space-3) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6;
      tui-icon { flex: none; font-size: 14px; margin-block-start: 3px; } }
  `,
})
export class AddonPreview {
  protected readonly TID = ADDON_TID;
  private store = inject(FormStore);
  private prices = inject(PlanPricesStore);
  private i18n = inject(I18nService);
  protected readonly card = this.prices.card;
  protected readonly name = computed(() => {
    const n = this.store.values()['name'] as L | null | undefined;
    return n && typeof n === 'object' ? this.i18n.l(n) : '';
  });
  protected readonly unit = computed(() => addonUnitText(String(this.store.values()['limitKey'] ?? ''), Number(this.store.values()['unitValue'] ?? 0), this.i18n.lang()));
  protected readonly requires = computed(() => {
    const r = this.store.values()['requiresEntitlement'];
    return r === 'learning' || r === 'video' ? (r as PlanEntitlementKey) : null;
  });
  protected readonly max = computed(() => Number(this.store.values()['maxQuantity'] ?? 0) || 0);
}

/**
 * /admin/m/saas-addon/:id «الإضافة» (Phase 10, FORM_OVERRIDES['saas-addon']; the list is the engine's /m/saas-addon,
 * «الإضافات» in the menu, and the plans page shows the catalog): the engine form of `saas-addon` (bilingual name and
 * description, the most a center may buy, public, order), «ما تزيده الإضافة» (AddonUnitEditor: the limit, the amount
 * per pack, the plan entitlement it needs — fixed once it exists), its prices per pack with their history (PlanPrices
 * over `saas-addon-price`, each with its own mediafish product code) and a preview of how the checkout names it. `new`
 * creates one (the storage pack's defaults).
 */
@Component({
  selector: 'ecms-addon-edit-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, FormShell, FieldWidget, PlanFormBridge, PlanPrices, AddonUnitEditor, AddonPreview],
  providers: [PLATFORM_SCOPE, PlanPricesStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-form-shell class="sectioned" model="saas-addon" [recordId]="key()" [defaults]="isNew() ? defaults : null" [attr.data-testid]="TID.page">
      <ecms-plan-form-bridge (planId)="onAddon($event)" />
      <div class="grid">
        <div class="main">
          <section class="section">
            <header class="head">
              <h2 class="section-title">{{ 'platform.addons.details' | transloco }}</h2>
              <a tuiButton appearance="flat" size="s" iconStart="@tui.badge-percent" routerLink="/plans">{{ 'platform.addons.backToPlans' | transloco }}</a>
            </header>
            <div class="fields">
              <ecms-field name="code" [readonly]="!isNew()" />
              <ecms-field name="maxQuantity" />
              <ecms-field name="name" />
              <ecms-field name="description" />
              <ecms-field name="isPublic" />
              <ecms-field name="sort" />
            </div>
          </section>
          <section class="section"><ecms-addon-unit /></section>
          @if (addonId()) { <ecms-plan-prices /> }
        </div>
        <aside class="side"><div class="sticky"><ecms-addon-preview /></div></aside>
      </div>
    </ecms-form-shell>
  `,
  styles: `
    :host { display: block; --ecms-form-max: 1280px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); gap: var(--ecms-space-4); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .section { padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-4); }
    .section-title { margin: 0; font: var(--ecms-font-heading); color: var(--ecms-text); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .sticky { position: sticky; inset-block-start: var(--ecms-space-4); }
    @media (max-width: 1023.98px) { .grid { grid-template-columns: minmax(0, 1fr); } .sticky { position: static; } }
    @media (max-width: 719.98px) { .fields { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding: var(--ecms-space-4); } }
  `,
})
export class AddonEditPage {
  /** FORM_OVERRIDES host (/m/saas-addon/:id): 'new' or the add-on id */
  readonly recordId = input.required<string>();
  protected readonly TID = ADDON_TID;
  protected readonly defaults = NEW_ADDON_DEFAULTS;
  protected readonly key = computed(() => this.recordId() || 'new');
  protected readonly isNew = computed(() => this.key() === 'new');
  private prices = inject(PlanPricesStore);
  protected readonly addonId = signal<number | null>(null);

  constructor() {
    this.prices.source.set(ADDON_PRICE_SOURCE);
  }

  protected onAddon(id: number | null): void {
    if (id === this.addonId()) return;
    this.addonId.set(id);
    void this.prices.load(id).catch(() => undefined);
  }
}
