import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { PAYMENT_METHODS, type CenterSettings, type L } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    receiptPrefix: ['', [Validators.maxLength(10)]],
    receiptFooter: ['', [Validators.maxLength(300)]],
    receiptPaper: fb.control<'a5' | '80mm'>('a5'),
    graceDays: [0, [Validators.required, Validators.min(0), Validators.max(90)]],
    paymentMethods: fb.control<string[]>(['cash']),
    showPiasters: [false],
    defaultPlanId: fb.control<number | null>(null),
  });
type FinanceForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-finance-section',
  imports: [
    ReactiveFormsModule, MatButtonToggleModule, MatChipsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    MatSlideToggleModule, TranslocoPipe, SettingsSection,
  ],
  template: `
    <ecms-settings-section icon="account_balance_wallet" [title]="'settings.center.sections.finance' | transloco"
                           [hint]="'settings.center.hints.finance' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="span-2 notice"><mat-icon>payments</mat-icon><span>{{ 'settings.center.currency' | transloco }}</span></div>

        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.receiptPrefix' | transloco }}</mat-label>
          <input matInput formControlName="receiptPrefix" dir="ltr" class="ltr" maxlength="10" />
          <mat-hint>{{ 'settings.center.receiptPrefixHint' | transloco }}</mat-hint>
        </mat-form-field>
        <div class="field-block">
          <span class="field-label">{{ 'settings.center.receiptPaper' | transloco }}</span>
          <mat-button-toggle-group formControlName="receiptPaper" hideSingleSelectionIndicator>
            <mat-button-toggle value="a5">{{ 'settings.center.paperA5' | transloco }}</mat-button-toggle>
            <mat-button-toggle value="80mm">{{ 'settings.center.paper80' | transloco }}</mat-button-toggle>
          </mat-button-toggle-group>
        </div>
        <mat-form-field appearance="outline" class="span-2">
          <mat-label>{{ 'settings.center.receiptFooter' | transloco }}</mat-label>
          <textarea matInput formControlName="receiptFooter" rows="2" maxlength="300"></textarea>
          <mat-hint>{{ 'settings.center.receiptFooterHint' | transloco }}</mat-hint>
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.graceDays' | transloco }}</mat-label>
          <input matInput type="number" formControlName="graceDays" min="0" max="90" class="num" />
          <span matTextSuffix>{{ 'settings.center.days' | transloco }}</span>
          <mat-hint>{{ 'settings.center.graceDaysHint' | transloco }}</mat-hint>
          @if (form.controls.graceDays.invalid) { <mat-error>{{ 'errors.validation' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.defaultPlan' | transloco }}</mat-label>
          <mat-select formControlName="defaultPlanId">
            <mat-option [value]="null">{{ 'settings.center.noPlan' | transloco }}</mat-option>
            @for (p of plans(); track p.id) { <mat-option [value]="p.id">{{ i18n.l(p.label) }}</mat-option> }
          </mat-select>
        </mat-form-field>

        <div class="span-2 field-block">
          <span class="field-label">{{ 'settings.center.paymentMethods' | transloco }}</span>
          <mat-chip-listbox formControlName="paymentMethods" multiple [attr.aria-label]="'settings.center.paymentMethods' | transloco">
            @for (m of methods; track m.value) { <mat-chip-option [value]="m.value">{{ i18n.l(m.label) }}</mat-chip-option> }
          </mat-chip-listbox>
        </div>
        <div class="span-2">
          <mat-slide-toggle formControlName="showPiasters">{{ 'settings.center.showPiasters' | transloco }}</mat-slide-toggle>
        </div>
      </form>
    </ecms-settings-section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSection extends CenterSectionBase<FinanceForm> {
  readonly methods = PAYMENT_METHODS;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  readonly plans = signal<{ id: number; label: L }[]>([]);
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
      paymentMethods: PAYMENT_METHODS.map((m) => m.value).filter((m) => v.paymentMethods.includes(m)),
      showPiasters: v.showPiasters,
      defaultPlanId: v.defaultPlanId,
    };
  }
}
