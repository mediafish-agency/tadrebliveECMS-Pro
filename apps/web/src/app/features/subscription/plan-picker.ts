import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon, TuiNumberFormat, TuiRadio, TuiTextfield, TuiLabel } from '@taiga-ui/core';
import { TuiBadge, TuiInputNumber } from '@taiga-ui/kit';
import { saasLineAmount, type SaasCheckoutAddonOption, type SaasCheckoutPlanOption, type SaasPeriod } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { SaasMoneyPipe } from './billing-money';
import { PLAN_PIPES } from './plan-format';
import { addonPrice, clampPacks, planIncludes, planPrice } from './plans.view';
import { PLAN_TID } from './plans.tids';

/**
 * The plan choice of the checkout and of «تغيير الباقة عند التجديد» (Phase 10): one card per plan — its name and
 * tagline, the price of the chosen period VAT included, what it includes (the whole center; «التعلّم» or not; the
 * learning storage) — as a radio group. «باقتك الحالية» / «باقة الفترة التجريبية» marks the plan in force.
 */
@Component({
  selector: 'ecms-plan-picker',
  imports: [FormsModule, TranslocoPipe, TuiBadge, TuiIcon, TuiRadio, SaasMoneyPipe, ...PLAN_PIPES, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="plans" role="radiogroup" [attr.aria-label]="'subscription.plans.checkout.planStep' | transloco">
      @for (p of plans(); track p.code) {
        @let price = priceOf(p);
        <label class="plan" [class.on]="value() === p.code" [class.off]="disabled()">
          <input tuiRadio type="radio" [name]="name()" [value]="p.code" [ngModel]="value()" (ngModelChange)="value.set($event)" [disabled]="disabled()"
                 [attr.data-testid]="PLAN_TID.option(p.code)" />
          <span class="p-body">
            <span class="p-head">
              <span class="p-name">{{ p.name | l }}</span>
              @if (p.current) {
                <span tuiBadge appearance="neutral" size="s">{{ (trial() ? 'subscription.plans.trialPlan' : 'subscription.plans.current') | transloco }}</span>
              }
            </span>
            @if ((p.tagline | l); as tag) { <span class="p-tag">{{ tag }}</span> }
            @if (price !== null) {
              <span class="p-price"><span class="amount">{{ price | saasMoney }}</span><span class="per">{{ 'subscription.checkout.per.' + period() | transloco }}</span></span>
            }
            <ul class="p-inc" [attr.aria-label]="'subscription.plans.includes.label' | transloco">
              <li><tui-icon icon="@tui.check" class="yes" /><span>{{ 'subscription.plans.includes.core' | transloco }}</span></li>
              @if (learning(p)) {
                <li><tui-icon icon="@tui.check" class="yes" /><span>{{ 'subscription.plans.includes.learning' | transloco }}</span></li>
                @if (video(p)) {
                  <li><tui-icon icon="@tui.check" class="yes" /><span>{{ 'subscription.plans.includes.video' | transloco }}</span></li>
                }
                @if (p.includedStorageBytes) {
                  <li><tui-icon icon="@tui.check" class="yes" /><span>{{ 'subscription.plans.includes.storage' | transloco: { size: (p.includedStorageBytes | storageSize) } }}</span></li>
                }
              } @else {
                <li class="no"><tui-icon icon="@tui.minus" class="noi" /><span>{{ 'subscription.plans.includes.noLearning' | transloco }}</span></li>
              }
            </ul>
          </span>
        </label>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: var(--ecms-space-3); }
    .plan {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-4); cursor: pointer; min-inline-size: 0;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      transition: border-color var(--ecms-dur) var(--ecms-ease), background-color var(--ecms-dur) var(--ecms-ease);
      &:hover { background: var(--ecms-surface-2); }
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      &.off { cursor: default; }
      input { flex: none; margin-block-start: 3px; }
    }
    .p-body { display: flex; flex-direction: column; gap: 6px; min-inline-size: 0; flex: 1; }
    .p-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .p-name { font-weight: 600; color: var(--ecms-text); font: var(--ecms-font-subheading); }
    .p-tag { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; }
    .p-price { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
    .p-price .amount { font: var(--ecms-font-title); font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .p-price .per { color: var(--ecms-text-2); }
    .p-inc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .p-inc li { display: flex; align-items: flex-start; gap: 6px; color: var(--ecms-text); font: var(--ecms-font-caption); line-height: 1.5; }
    .p-inc li.no { color: var(--ecms-text-2); }
    .p-inc tui-icon { flex: none; font-size: 16px; margin-block-start: 1px; }
    .yes { color: var(--ecms-ok); }
    .noi { color: var(--ecms-text-3); }
  `,
})
export class PlanPicker {
  protected readonly PLAN_TID = PLAN_TID;
  readonly plans = input.required<readonly SaasCheckoutPlanOption[]>();
  readonly period = input<SaasPeriod | null>(null);
  readonly value = model<string | null>(null);
  /** the plan in force is the trial's (its badge says «باقة الفترة التجريبية») */
  readonly trial = input(false);
  readonly disabled = input(false);
  /** the radio group's name (two pickers on a page must differ) */
  readonly name = input('plan-choice');

  protected priceOf(p: SaasCheckoutPlanOption): number | null {
    return planPrice(p, this.period());
  }
  protected learning(p: SaasCheckoutPlanOption): boolean {
    return planIncludes(p, 'learning');
  }
  protected video(p: SaasCheckoutPlanOption): boolean {
    return planIncludes(p, 'video');
  }
}

/**
 * The number of storage packs (Phase 10 «مساحة تعلّم إضافية 5 جيجابايت»): Taiga's number field with its step buttons,
 * whole packs within [min, max], the price per pack of the period and what each pack adds.
 */
@Component({
  selector: 'ecms-packs-field',
  imports: [FormsModule, TranslocoPipe, TuiInputNumber, TuiLabel, TuiNumberFormat, TuiTextfield, SaasMoneyPipe, ...PLAN_PIPES, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="packs" [attr.data-testid]="PLAN_TID.packs">
      <tui-textfield class="field" [tuiTextfieldCleaner]="false">
        <label tuiLabel [for]="inputId()">{{ 'subscription.plans.checkout.packsField' | transloco }}</label>
        <input tuiInputNumber [id]="inputId()" [min]="min()" [max]="max()" [step]="1" [tuiNumberFormat]="{ precision: 0 }"
               [ngModel]="value()" (ngModelChange)="set($event)" [disabled]="disabled()" [attr.aria-describedby]="inputId() + '-hint'"
               [attr.data-testid]="PLAN_TID.addonQty(addon().code)" />
      </tui-textfield>
      <div class="p-text" [id]="inputId() + '-hint'">
        <span class="p-total">{{ value() | counted: 'packs' }}@if (showTotal() && value() > 0 && unit()) { · {{ total() | saasMoney }} }</span>
        @if (unit(); as u) {
          <span class="p-hint">{{ 'subscription.plans.checkout.packsHint' | transloco: { size: (addon().unitValue | storageSize), price: (u | saasMoney), per: ('subscription.checkout.per.' + period() | transloco) } }}</span>
        }
        <span class="p-max">{{ 'subscription.plans.checkout.packsMax' | transloco: { n: (max() | num) } }}</span>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .packs { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-3) var(--ecms-space-4); }
    .field { inline-size: 11rem; flex: none; }
    .p-text { display: flex; flex-direction: column; gap: 2px; flex: 1 1 16rem; min-inline-size: 0; }
    .p-total { font-weight: 600; color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    .p-hint { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; }
    .p-max { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    @media (max-width: 599.98px) { .field { inline-size: 100%; } }
  `,
})
export class PacksField {
  protected readonly PLAN_TID = PLAN_TID;
  readonly addon = input.required<SaasCheckoutAddonOption>();
  readonly period = input<SaasPeriod | null>(null);
  readonly value = model(0);
  readonly min = input(0);
  readonly disabled = input(false);
  readonly inputId = input('plan-packs');
  /** the packs' full-period price next to the count (not in a prorated quote: the quote says what is due) */
  readonly showTotal = input(true);
  protected readonly max = computed(() => Math.max(this.min(), this.addon().maxQuantity));
  protected readonly unit = computed(() => addonPrice(this.addon(), this.period()));
  protected readonly total = computed(() => saasLineAmount(this.unit() ?? 0, this.value()));

  protected set(v: unknown): void {
    this.value.set(clampPacks(v ?? this.min(), this.max(), this.min()));
  }
}
