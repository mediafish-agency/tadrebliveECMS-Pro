import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSegmented } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { SAAS_PERIOD_OPTIONS, cairoToday, saasNetOf, type SaasPeriod } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { MoneyInput } from '../../../shared/ui/money-input';
import { ADMIN_TID } from '../admin-tid';
import type { PriceRow } from './plan-pricing';
import { PLAN_PRICE_SOURCE, type PriceSource } from './plan-prices.store';
import { PRODUCT_CODE_RE, productCodeRequired, suggestedProductCode, type PriceOwner } from './plan-catalog';
import { PLATFORM_SCOPE } from '../platform-api';
import { LabelFor } from '../../../engine/form/label-for';

export interface PriceDialogData {
  /** the owner's id: the plan's, or (source = add-on prices) the add-on's */
  planId: number;
  planName: string;
  period: SaasPeriod;
  /** Phase 10: whose price it is (default: a plan's) */
  source?: PriceSource;
  /** the plan's or add-on's code: the product code proposed, and whether it is required */
  owner?: PriceOwner;
}

/**
 * «سعر جديد»: a new `saas-plan-price` row (VAT-included EGP; prices are never edited in place — a change is a new
 * row, §4.4). Creates it through the engine and closes with the new row; the page then offers to archive the price
 * it replaces. Phase 10: also an add-on's price per pack (`saas-addon-price`); the mediafish product code is proposed
 * (ECMS-LRN-M, ECMS-STG5-Y…, plan-catalog.ts) and required for every owner but the Basic plan (whose empty code falls
 * back to ECMS-STD-*): a second plan without its own code would rename the Basic product in mediafish.
 */
@Component({
  selector: 'ecms-price-dialog',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiInputDate,
    TuiLabel, LabelFor, TuiSegmented, TuiTextfield, MoneyInput, ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead"><bdi>{{ d.planName }}</bdi></p>
      <div class="field">
        <span class="field-label">{{ 'platform.plans.period' | transloco }}</span>
        <tui-segmented class="segmented" [attr.data-testid]="TID.pricePeriod">
          @for (o of periods; track o.value) {
            <label><input type="radio" formControlName="period" [value]="o.value" />{{ 'platform.subscription.period.' + o.value | transloco }}</label>
          }
        </tui-segmented>
      </div>
      <div class="field">
        <!-- the money input shows its own error -->
        <ecms-money-input formControlName="amountGross" [label]="'platform.plans.amountGross' | transloco" [required]="true" [testId]="TID.priceAmount" />
        @if (net() !== null) {
          <small class="field-hint">{{ 'platform.plans.netHint' | transloco: { net: (net() | money) } }}</small>
        }
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.plans.validFrom' | transloco }}</label>
          <input tuiInputDate formControlName="validFrom" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <small class="field-hint">{{ 'platform.plans.validFromHint' | transloco }}</small>
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.plans.odooCode' | transloco }}@if (!codeRequired) { ({{ 'common.optional' | transloco }}) }</label>
          <input tuiInput formControlName="odooProductCode" dir="ltr" class="ltr" maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false"
                 (input)="upper($event)" [attr.data-testid]="CODE_TID" />
        </tui-textfield>
        @if (form.controls.odooProductCode.touched && form.controls.odooProductCode.invalid) {
          <tui-error [error]="(form.controls.odooProductCode.hasError('required') ? 'platform.plans.codeRequired' : 'platform.plans.codeInvalid') | transloco" />
        } @else {
          <small class="field-hint">{{ (codeRequired ? 'platform.plans.codeHint' : 'platform.plans.codeHintBasic') | transloco }}</small>
        }
      </div>
      <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.plans.newPriceNote' | transloco }}</span></div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(null)" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.check" [loading]="busy()" [attr.data-testid]="TID.priceSubmit">
          {{ 'platform.plans.addPrice' | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text); font-weight: 600; }
    .segmented { inline-size: 100%; }
  `,
})
export class PriceDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly CODE_TID = 'price-product-code';
  protected readonly ctx = dialogContext<PriceDialogData, PriceRow | null>();
  protected readonly d = this.ctx.data;
  private readonly source = this.d.source ?? PLAN_PRICE_SOURCE;
  private readonly owner: PriceOwner | null = this.d.owner?.code ? this.d.owner : null;
  protected readonly codeRequired = this.owner ? productCodeRequired(this.owner) : this.source.kind === 'addon';
  private models = inject(ModelApi);
  private toast = inject(Toast);
  protected readonly periods = SAAS_PERIOD_OPTIONS;
  protected readonly busy = signal(false);

  readonly form = inject(NonNullableFormBuilder).group({
    period: [this.d.period as SaasPeriod],
    amountGross: [null as number | null, [Validators.required, Validators.min(0.01)]],
    validFrom: [cairoToday() as string | null],
    odooProductCode: [this.suggest(this.d.period), this.codeRequired ? [Validators.required, Validators.pattern(PRODUCT_CODE_RE)] : [Validators.pattern(PRODUCT_CODE_RE)]],
  });
  private readonly amount = signal<number | null>(null);
  protected readonly net = () => {
    const a = this.amount();
    return a && a > 0 ? saasNetOf(a) : null;
  };

  constructor() {
    this.form.controls.amountGross.valueChanges.subscribe((v) => this.amount.set(v));
    // the proposed code follows the period until the admin types their own
    this.form.controls.period.valueChanges.subscribe((p) => {
      const c = this.form.controls.odooProductCode;
      if (!c.dirty) c.setValue(this.suggest(p));
    });
  }

  /** product codes are capitals, digits and dashes: what is typed is upper-cased as it goes */
  protected upper(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const v = el.value.toUpperCase().replace(/\s+/g, '');
    if (v !== el.value) this.form.controls.odooProductCode.setValue(v);
  }

  /** the proposed product code (the Basic plan proposes none: its empty code falls back to ECMS-STD-*) */
  private suggest(period: SaasPeriod): string {
    return this.owner && this.codeRequired ? suggestedProductCode(this.owner, period) : '';
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const r = await firstValueFrom(this.models.create<Omit<PriceRow, 'id'>>(this.source.model, {
        [this.source.fk]: this.d.planId, period: v.period, amountGross: v.amountGross, validFrom: v.validFrom || null,
        odooProductCode: v.odooProductCode.trim() || null,
      }));
      this.ctx.busy(false);
      this.ctx.close({
        id: r.id, period: v.period, amountGross: Number(v.amountGross), validFrom: v.validFrom || null, active: true,
        odooProductCode: v.odooProductCode.trim() || null,
      });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
