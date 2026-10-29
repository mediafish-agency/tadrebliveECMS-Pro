import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputNumber, TuiSegmented, TuiSelect, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { STAFF_PAYMENT_METHODS, type CenterSettings, type L, type ReceiptPaper } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { formState } from '../../../core/forms/form-state';
import { CheckChips } from '../../../core/ui/check-chips';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    receiptPrefix: ['', [Validators.maxLength(10)]],
    receiptFooter: ['', [Validators.maxLength(300)]],
    receiptPaper: fb.control<ReceiptPaper>('a5'),
    graceDays: fb.control<number | null>(0, [Validators.required, Validators.min(0), Validators.max(90)]),
    paymentMethods: fb.control<string[]>(['cash']),
    showPiasters: [false],
    defaultPlanId: fb.control<number | null>(null),
  });
type FinanceForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-finance-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TuiChevron,
    TuiInputNumber, TuiSegmented, TuiSelect, TuiSwitch, TuiTextarea, CheckChips, SettingsSection,
  ],
  template: `
    <ecms-settings-section icon="wallet" [title]="'settings.center.sections.finance' | transloco"
                           [hint]="'settings.center.hints.finance' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="span-2 notice muted"><tui-icon icon="@tui.banknote" /><span>{{ 'settings.center.currency' | transloco }}</span></div>

        <div class="field" [attr.data-testid]="TID.settings.field('receiptPrefix')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.receiptPrefix' | transloco }}</label>
            <input tuiInput formControlName="receiptPrefix" dir="ltr" class="ltr" maxlength="10" autocapitalize="characters" />
          </tui-textfield>
          <small class="field-hint">{{ 'settings.center.receiptPrefixHint' | transloco }}</small>
        </div>
        <div class="field" [attr.data-testid]="TID.settings.field('receiptPaper')">
          <span class="field-label" id="paper-label">{{ 'settings.center.receiptPaper' | transloco }}</span>
          <tui-segmented class="segmented" aria-labelledby="paper-label" [attr.aria-describedby]="thermal() ? 'paper-hint' : null">
            <label><input type="radio" formControlName="receiptPaper" value="a5" />{{ 'settings.center.paperA5' | transloco }}</label>
            <label><input type="radio" formControlName="receiptPaper" value="80mm" />{{ 'settings.center.paper80' | transloco }}</label>
            <label><input type="radio" formControlName="receiptPaper" value="58mm" />{{ 'settings.center.paper58' | transloco }}</label>
          </tui-segmented>
          @if (thermal()) {
            <small class="field-hint" id="paper-hint">{{ 'settings.center.paperThermalHint' | transloco }}</small>
          }
        </div>
        <div class="field span-2" [attr.data-testid]="TID.settings.field('receiptFooter')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.receiptFooter' | transloco }}</label>
            <textarea tuiTextarea formControlName="receiptFooter" [min]="2" [max]="4" maxlength="300"></textarea>
          </tui-textfield>
          <small class="field-hint">{{ 'settings.center.receiptFooterHint' | transloco }}</small>
        </div>

        <div class="field" [attr.data-testid]="TID.settings.field('graceDays')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.graceDays' | transloco }}</label>
            <input tuiInputNumber formControlName="graceDays" [min]="0" [max]="90" [postfix]="' ' + ('settings.center.days' | transloco)" />
          </tui-textfield>
          <tui-error formControlName="graceDays" />
          <small class="field-hint">{{ 'settings.center.graceDaysHint' | transloco }}</small>
        </div>
        <div class="field">
          <tui-textfield tuiChevron [stringify]="planName">
            <label tuiLabel>{{ 'settings.center.defaultPlan' | transloco }}</label>
            <input tuiSelect formControlName="defaultPlanId" [placeholder]="'settings.center.noPlan' | transloco" />
            <tui-data-list *tuiDropdown>
              <button tuiOption type="button" [value]="null">{{ 'settings.center.noPlan' | transloco }}</button>
              @for (p of plans(); track p.id) { <button tuiOption type="button" [value]="p.id">{{ i18n.l(p.label) }}</button> }
            </tui-data-list>
          </tui-textfield>
        </div>

        <div class="field span-2" [attr.data-testid]="TID.settings.field('paymentMethods')">
          <span class="field-label">{{ 'settings.center.paymentMethods' | transloco }}</span>
          <ecms-check-chips formControlName="paymentMethods" [options]="methodOptions()" [label]="'settings.center.paymentMethods' | transloco"
                            testIdPrefix="pay-method-" />
        </div>
        <label class="span-2 switch-row">
          <input tuiSwitch type="checkbox" formControlName="showPiasters" />
          <span>{{ 'settings.center.showPiasters' | transloco }}</span>
        </label>
      </form>
    </ecms-settings-section>
  `,
  styles: `
    .segmented { inline-size: fit-content; max-inline-size: 100%; }
    .switch-row { display: inline-flex; align-items: center; gap: 12px; cursor: pointer; inline-size: fit-content; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSection extends CenterSectionBase<FinanceForm> {
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  private readonly paper = toSignal(this.form.controls.receiptPaper.valueChanges, { initialValue: this.form.controls.receiptPaper.value });
  /** a roll: the printer must be set to the roll width with no margins */
  readonly thermal = computed(() => this.paper() !== 'a5');
  readonly plans = signal<{ id: number; label: L }[]>([]);
  // what staff record (D4: never a system method such as carrier_cod)
  readonly methodOptions = computed(() => STAFF_PAYMENT_METHODS.map((m) => ({ value: m.value as string, label: this.i18n.l(m.label) })));
  readonly planName = (id: number | null) => {
    const p = this.plans().find((x) => x.id === id);
    return p ? this.i18n.l(p.label) : '';
  };
  private models = inject(ModelApi);

  constructor() {
    super();
    void this.loadPlans();
  }

  private async loadPlans() {
    try {
      const r = await firstValueFrom(this.models.search<{ nameAr?: string; nameEn?: string | null }>('payment-plan', { fields: ['nameAr', 'nameEn'], limit: 200, order: 'nameAr asc' }));
      this.plans.set(r.records.map((p) => ({ id: p.id, label: { ar: p.nameAr ?? `#${p.id}`, en: p.nameEn || p.nameAr || `#${p.id}` } })));
    } catch {
      this.plans.set([]);
    }
  }

  protected fromSettings(s: CenterSettings) {
    return {
      receiptPrefix: s.receiptPrefix ?? '',
      receiptFooter: s.receiptFooter ?? '',
      receiptPaper: s.receiptPaper ?? 'a5',
      graceDays: s.graceDays ?? 0,
      paymentMethods: s.paymentMethods?.length ? [...s.paymentMethods] : ['cash'],
      showPiasters: !!s.showPiasters,
      defaultPlanId: s.defaultPlanId ?? null,
    };
  }

  protected toPatch(v: ReturnType<FinanceForm['getRawValue']>): Partial<CenterSettings> {
    return {
      receiptPrefix: v.receiptPrefix.trim(),
      receiptFooter: v.receiptFooter.trim() || null,
      receiptPaper: v.receiptPaper,
      graceDays: Number(v.graceDays) || 0,
      paymentMethods: STAFF_PAYMENT_METHODS.map((m) => m.value).filter((m) => v.paymentMethods.includes(m)),
      showPiasters: v.showPiasters,
      defaultPlanId: v.defaultPlanId,
    };
  }
}
