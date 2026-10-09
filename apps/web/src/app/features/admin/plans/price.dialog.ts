import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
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
import { PLATFORM_SCOPE } from '../platform-api';
import { LabelFor } from '../../../engine/form/label-for';

export interface PriceDialogData {
  planId: number;
  planName: string;
  period: SaasPeriod;
}

/**
 * «سعر جديد»: a new `saas-plan-price` row (VAT-included EGP; prices are never edited in place — a change is a new
 * row, §4.4). Creates it through the engine and closes with the new row; the page then offers to archive the price
 * it replaces.
 */
@Component({
  selector: 'ecms-price-dialog',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiIcon, TuiInput, TuiInputDate,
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
          <label tuiLabel>{{ 'platform.plans.odooCode' | transloco }} ({{ 'common.optional' | transloco }})</label>
          <input tuiInput formControlName="odooProductCode" dir="ltr" class="ltr" maxlength="64" autocomplete="off" />
        </tui-textfield>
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
  protected readonly ctx = dialogContext<PriceDialogData, PriceRow | null>();
  protected readonly d = this.ctx.data;
  private models = inject(ModelApi);
  private toast = inject(Toast);
  protected readonly periods = SAAS_PERIOD_OPTIONS;
  protected readonly busy = signal(false);

  readonly form = inject(NonNullableFormBuilder).group({
    period: [this.d.period as SaasPeriod],
    amountGross: [null as number | null, [Validators.required, Validators.min(0.01)]],
    validFrom: [cairoToday() as string | null],
    odooProductCode: [''],
  });
  private readonly amount = signal<number | null>(null);
  protected readonly net = () => {
    const a = this.amount();
    return a && a > 0 ? saasNetOf(a) : null;
  };

  constructor() {
    this.form.controls.amountGross.valueChanges.subscribe((v) => this.amount.set(v));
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
      const r = await firstValueFrom(this.models.create<Omit<PriceRow, 'id'>>('saas-plan-price', {
        planId: this.d.planId, period: v.period, amountGross: v.amountGross, validFrom: v.validFrom || null,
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
