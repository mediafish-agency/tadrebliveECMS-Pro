import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiDataList, TuiDropdown, TuiError, TuiLabel, TuiNumberFormat, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputNumber, TuiSelect } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { LIMIT_KEYS, LIMIT_LABELS, PLAN_ENTITLEMENT_KEYS, type LimitKey, type PlanEntitlementKey } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { FormStore } from '../../../engine/form/form-store';
import { LabelFor } from '../../../engine/form/label-for';
import { LIMIT_DECIMALS, LIMIT_EDIT_UNIT, fromEditValue, limitUnitLabel, toEditValue } from '../limits/limits.model';
import { isLimitKey } from './plan-catalog';

/** Test ids of «ما تزيده الإضافة» (e2e/admin-plans.spec.ts). */
export const ADDON_UNIT_TID = { limitKey: 'addon-limit-key', unit: 'addon-unit-value', requires: 'addon-requires' } as const;

type Requires = PlanEntitlementKey | 'none';

/**
 * Phase 10 — an add-on's «ما تزيده الإضافة» on its page (saas-addon: `limitKey`, `unitValue`, `requiresEntitlement`):
 * the limit it raises, how much one unit (a pack) adds in that limit's own unit (5 GB, not 5368709120 bytes) and the
 * plan entitlement the center's plan must include (the storage pack: «التعلّم»). Edits the engine form's fields
 * (FormStore, inside <ecms-form-shell>). Fixed once the add-on exists: the subscriptions that bought it count on it
 * (B1's hook refuses the change too), so an existing add-on shows them read-only.
 */
@Component({
  selector: 'ecms-addon-unit',
  imports: [ReactiveFormsModule, TranslocoPipe, LabelFor, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInputNumber, TuiLabel, TuiNumberFormat, TuiSelect, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="section-title">{{ 'platform.addons.unitTitle' | transloco }}</h2>
    <p class="hint">{{ (store.isNew() ? 'platform.addons.unitHint' : 'platform.addons.unitFixed') | transloco }}</p>
    <div class="fields" [formGroup]="form">
      <div class="field">
        <tui-textfield tuiChevron [stringify]="limitLabel">
          <label tuiLabel>{{ 'platform.addons.limitKey' | transloco }}</label>
          <input tuiSelect formControlName="limitKey" [attr.data-testid]="TID.limitKey" />
          <tui-data-list *tuiDropdown>
            @for (k of keys; track k) { <button tuiOption type="button" [value]="k">{{ limitLabel(k) }}</button> }
          </tui-data-list>
        </tui-textfield>
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.addons.unitValue' | transloco }}</label>
          <input tuiInputNumber dir="ltr" formControlName="unit" [min]="0" [tuiNumberFormat]="{ maximumFractionDigits: decimals() }"
                 [postfix]="' ' + unitLabel()" [attr.data-testid]="TID.unit" />
        </tui-textfield>
        <tui-error formControlName="unit" [error]="'errors.required' | transloco" />
      </div>
      <div class="field">
        <tui-textfield tuiChevron [stringify]="requiresLabel">
          <label tuiLabel>{{ 'platform.addons.requiresLabel' | transloco }}</label>
          <input tuiSelect formControlName="requires" [attr.data-testid]="TID.requires" />
          <tui-data-list *tuiDropdown>
            @for (r of requiresOptions; track r) { <button tuiOption type="button" [value]="r">{{ requiresLabel(r) }}</button> }
          </tui-data-list>
        </tui-textfield>
        <small class="field-hint">{{ 'platform.addons.requiresHint' | transloco }}</small>
      </div>
    </div>
  `,
  styles: `
    .section-title { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .hint { margin: 0 0 var(--ecms-space-4); color: var(--ecms-text-2); line-height: 1.6; }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    @media (max-width: 719.98px) { .fields { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class AddonUnitEditor {
  protected readonly TID = ADDON_UNIT_TID;
  protected readonly keys = LIMIT_KEYS;
  protected readonly requiresOptions: readonly Requires[] = ['none', ...PLAN_ENTITLEMENT_KEYS];
  protected readonly store = inject(FormStore);
  private i18n = inject(I18nService);
  readonly form = new FormGroup({
    limitKey: new FormControl<LimitKey>('learningStorageBytes', { nonNullable: true }),
    unit: new FormControl<number | null>(null, [Validators.required, Validators.min(0)]),
    requires: new FormControl<Requires>('none', { nonNullable: true }),
  });
  private readonly key = computed(() => {
    const k = this.store.values()['limitKey'];
    return isLimitKey(k) ? k : 'learningStorageBytes';
  });
  /** the stored values as the form shows them (to tell the store's echo of our own write apart) */
  private shown = '';

  protected readonly limitLabel = (k: unknown): string => (isLimitKey(k) ? this.i18n.l(LIMIT_LABELS[k]) : String(k ?? ''));
  protected readonly requiresLabel = (r: unknown): string => this.i18n.t(`platform.addons.requiresOption.${String(r ?? 'none')}`);
  protected readonly unitLabel = computed(() => limitUnitLabel(this.key(), this.i18n.lang()));
  protected readonly decimals = computed(() => LIMIT_DECIMALS[LIMIT_EDIT_UNIT[this.key()]]);

  constructor() {
    effect(() => {
      const v = this.store.values();
      untracked(() => {
        const k = isLimitKey(v['limitKey']) ? v['limitKey'] : 'learningStorageBytes';
        const unit = v['unitValue'] === null || v['unitValue'] === undefined || v['unitValue'] === '' ? null : Number(v['unitValue']);
        const req = v['requiresEntitlement'];
        const state = JSON.stringify([k, unit, req ?? null]);
        if (state === this.shown) return;
        this.shown = state;
        this.form.reset({
          limitKey: k,
          unit: unit !== null && unit > 0 ? toEditValue(k, unit) : null,
          requires: req === 'learning' || req === 'video' ? req : 'none',
        }, { emitEvent: false });
      });
    });
    const sub = this.form.valueChanges.subscribe(() => {
      const f = this.form.getRawValue();
      const unit = fromEditValue(f.limitKey, f.unit);
      const requires = f.requires === 'none' ? null : f.requires;
      this.shown = JSON.stringify([f.limitKey, unit, requires]);
      const v = this.store.values();
      // only what changed (an empty amount clears the required field: the save then asks for it)
      if (v['limitKey'] !== f.limitKey) this.store.setValue('limitKey', f.limitKey);
      if ((v['unitValue'] ?? null) !== unit) this.store.setValue('unitValue', unit);
      if ((v['requiresEntitlement'] ?? null) !== requires) this.store.setValue('requiresEntitlement', requires);
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    // editable while the add-on is new (and the member may write)
    effect(() => (this.store.isNew() && this.store.canWrite() ? this.form.enable({ emitEvent: false }) : this.form.disable({ emitEvent: false })));
  }
}
