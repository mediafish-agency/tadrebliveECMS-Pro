import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiLabel, TuiNumberFormat, TuiTextfield } from '@taiga-ui/core';
import { TuiInputNumber } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { LIMIT_DEFAULTS, LIMIT_KEYS, LIMIT_LABELS, LRN_TID, readLimits, type LimitKey } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { LabelPipe } from '../../../core/i18n/pipes';
import { FormStore } from '../../../engine/form/form-store';
import { LabelFor } from '../../../engine/form/label-for';
import { LIMIT_DECIMALS, LIMIT_EDIT_UNIT, LIMIT_GROUPS, formatLimit, fromEditValue, limitUnitLabel, toEditValue } from '../limits/limits.model';

/**
 * L-C1 — the plan page's «حدود الباقة» (docs/PHASE9-LMS-PLAN.md §9.4): the plan's value of every limit key in its unit
 * (GB, MB, items, minutes); empty = the plan gives none (its centers get the default, shown under the field). Edits the
 * engine form's `limits` json field (FormStore, inside <ecms-form-shell>): saved with the plan, checked by the API
 * against the whitelist (plans.hooks.ts), and every center on the plan sees the change at once. A center's own override
 * («الحدود» on its page) still wins. Keys outside the whitelist in the stored value are dropped at the next save.
 */
@Component({
  selector: 'ecms-plan-limits',
  imports: [ReactiveFormsModule, TranslocoPipe, LabelPipe, LabelFor, TuiInputNumber, TuiLabel, TuiNumberFormat, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section [attr.data-testid]="TID.section">
      <h2 class="section-title">{{ 'platform.plans.limits' | transloco }}</h2>
      <p class="hint">{{ 'platform.plans.limitsHint' | transloco }}</p>
      @for (g of groups; track g.key) {
        <h3 class="group">{{ 'platform.limits.groups.' + g.key | transloco }}</h3>
        <div class="fields" [formGroup]="form">
          @for (k of g.keys; track k) {
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ labels[k] | l }}</label>
                <input tuiInputNumber dir="ltr" [formControlName]="k" [min]="0" [tuiNumberFormat]="{ maximumFractionDigits: decimals(k) }" [postfix]="' ' + unit(k)"
                       [attr.data-testid]="TID.field(k)" />
              </tui-textfield>
              <small class="field-hint">{{ 'platform.limits.source.default' | transloco }}: {{ format(k, defaults[k]) }}</small>
            </div>
          }
        </div>
      }
    </section>
  `,
  styles: `
    .section-title { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .hint { margin: 0 0 var(--ecms-space-4); color: var(--ecms-text-2); line-height: 1.6; }
    .group { margin: var(--ecms-space-4) 0 var(--ecms-space-3); font: var(--ecms-font-subheading); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    @media (max-width: 719.98px) { .fields { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class PlanLimits {
  protected readonly TID = LRN_TID.console.planLimits;
  protected readonly groups = LIMIT_GROUPS;
  protected readonly labels = LIMIT_LABELS;
  protected readonly defaults = LIMIT_DEFAULTS;
  private store = inject(FormStore);
  private i18n = inject(I18nService);
  readonly form = new FormGroup(Object.fromEntries(LIMIT_KEYS.map((k) => [k, new FormControl<number | null>(null, [Validators.min(0)])])) as Record<LimitKey, FormControl<number | null>>);
  /** the stored value as the form shows it (a load, a discard): JSON, to tell the store's echo of our own write apart */
  private shown = '';
  protected readonly writable = computed(() => this.store.canWrite());

  constructor() {
    // the record loaded or discarded: the fields follow the stored `limits`
    effect(() => {
      const stored = this.store.values()['limits'];
      untracked(() => {
        const key = JSON.stringify(stored ?? {});
        if (key === this.shown) return;
        this.shown = key;
        const own = readLimits(stored);
        this.form.reset(Object.fromEntries(LIMIT_KEYS.map((k) => [k, own[k] === undefined ? null : toEditValue(k, own[k]!)])), { emitEvent: false });
      });
    });
    // an edit here: the store's `limits` (whitelisted keys only, nulls dropped), marked dirty
    const sub = this.form.valueChanges.subscribe(() => {
      const next: Record<string, number> = {};
      for (const k of LIMIT_KEYS) {
        const v = fromEditValue(k, this.form.controls[k].value);
        if (v !== null) next[k] = v;
      }
      this.shown = JSON.stringify(next);
      this.store.setValue('limits', next);
    });
    effect(() => (this.writable() ? this.form.enable({ emitEvent: false }) : this.form.disable({ emitEvent: false })));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  protected unit(k: LimitKey): string {
    return limitUnitLabel(k, this.i18n.lang());
  }
  protected decimals(k: LimitKey): number {
    return LIMIT_DECIMALS[LIMIT_EDIT_UNIT[k]];
  }
  protected format(k: LimitKey, v: number): string {
    return formatLimit(k, v, this.i18n.lang());
  }
}
