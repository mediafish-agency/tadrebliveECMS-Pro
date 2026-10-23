import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiNumberFormat, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputNumber, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LIMIT_KEYS, LIMIT_LABELS, LEARNING_ERRORS, LRN_TID, type LimitKey, type ResolvedLimit, type TenantLimitsDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { LabelFor } from '../../../engine/form/label-for';
import { PLATFORM_SCOPE } from '../platform-api';
import { LimitsApi } from './limits-api';
import { LIMIT_DECIMALS, LIMIT_EDIT_UNIT, LIMIT_GROUPS, addonSplit, changedLimits, formatLimit, fromEditValue, inheritedBase, limitUnitLabel, sourceKey, toEditValue } from './limits.model';

export interface LimitsDialogData {
  tenantId: number;
  centerName: string;
  limits: TenantLimitsDto;
}

export const LIMITS_REASON_MAX = 200;

/**
 * L-C1 — «تعديل الحدود» of one center: per key an override field (empty = «حسب الباقة»: the plan's value, else the
 * default, shown under it) in its unit, and the required reason (the audit row). Sends only what changed; closes with the
 * new TenantLimitsDto once the API accepted it. Phase 10: the field is the BASE — the packs the center bought add to it
 * (D7: a center override never cancels what the center paid for), as the hint under the field says. A founding
 * center's extra learning storage is raised here (packs are not sold to founding centers).
 */
@Component({
  selector: 'ecms-limits-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, LabelPipe, LabelFor, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInputNumber, TuiLabel, TuiNumberFormat, TuiTextarea, TuiTextfield],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">{{ 'platform.limits.editHint' | transloco }} <bdi class="center">{{ d.centerName }}</bdi></p>
      @for (g of groups; track g.key) {
        <h3 class="group">{{ 'platform.limits.groups.' + g.key | transloco }}</h3>
        <div class="form-grid">
          @for (k of g.keys; track k) {
            <div class="field" [formGroup]="values">
              <tui-textfield>
                <label tuiLabel>{{ labels[k] | l }}</label>
                <input tuiInputNumber dir="ltr" [formControlName]="k" [min]="0" [tuiNumberFormat]="{ maximumFractionDigits: decimals(k) }" [postfix]="' ' + unit(k)"
                       [attr.data-testid]="TID.field(k)" />
              </tui-textfield>
              <small class="field-hint">{{ inheritHint(k) }}</small>
            </div>
          }
        </div>
      }
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.limits.reason' | transloco }}</label>
          <textarea tuiTextarea formControlName="reason" [min]="2" [max]="4" [attr.maxlength]="reasonMax" [attr.data-testid]="TID.reason"></textarea>
        </tui-textfield>
        <tui-error formControlName="reason" />
        <small class="field-hint">{{ 'platform.limits.reasonHint' | transloco }}</small>
      </div>
      @if (refused()) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-x" /><span>{{ refused() }}</span></div>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(null)" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" [attr.data-testid]="TID.save">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); }
    .center { color: var(--ecms-text); font-weight: 600; }
    .group { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-subheading); }
  `,
})
export class LimitsDialog {
  protected readonly TID = LRN_TID.console.limits;
  protected readonly ctx = dialogContext<LimitsDialogData, TenantLimitsDto | null>();
  protected readonly d = this.ctx.data;
  private api = inject(LimitsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly groups = LIMIT_GROUPS;
  protected readonly labels = LIMIT_LABELS;
  protected readonly reasonMax = LIMITS_REASON_MAX;
  protected readonly busy = signal(false);
  protected readonly refused = signal<string | null>(null);

  readonly values = new FormGroup(Object.fromEntries(LIMIT_KEYS.map((k) => {
    const v = this.d.limits.values[k];
    return [k, new FormControl<number | null>(v === null || v === undefined ? null : toEditValue(k, v), [Validators.min(0)])];
  })) as Record<LimitKey, FormControl<number | null>>);
  readonly form = new FormGroup({
    values: this.values,
    reason: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(LIMITS_REASON_MAX)] }),
  });

  protected unit(k: LimitKey): string {
    return limitUnitLabel(k, this.i18n.lang());
  }
  protected decimals(k: LimitKey): number {
    return LIMIT_DECIMALS[LIMIT_EDIT_UNIT[k]];
  }
  /**
   * what an empty field means: the value the center gets without an override («حسب الباقة: 5 جيجابايت»); Phase 10:
   * the packs the center bought are added on top of whatever the field holds («+ 10 جيجابايت من الحزم الإضافية»)
   */
  protected inheritHint(k: LimitKey): string {
    const e = this.d.limits.effective[k] as ResolvedLimit;
    // the center's own value is shown in the field; what it would fall back to is the plan's or the default
    const inherited = inheritedBase(e);
    const lang = this.i18n.lang();
    const base = inherited ? `${this.i18n.t(sourceKey(inherited.source))}: ${formatLimit(k, inherited.value, lang)}` : this.i18n.t('platform.limits.emptyInherits');
    const packs = addonSplit(e)?.packs;
    return packs ? `${base} · ${this.i18n.t('platform.limits.packsOnTop', { packs: formatLimit(k, packs, lang) })}` : base;
  }

  /** The typed values as stored values (null = inherit), only the keys whose value changed. */
  body(): Partial<Record<LimitKey, number | null>> {
    const typed = Object.fromEntries(LIMIT_KEYS.map((k) => [k, fromEditValue(k, this.values.controls[k].value)])) as Record<LimitKey, number | null>;
    return changedLimits(this.d.limits.values, typed);
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    if (this.form.invalid || !this.form.controls.reason.value.trim()) {
      this.form.markAllAsTouched();
      return;
    }
    const values = this.body();
    if (!Object.keys(values).length) {
      this.ctx.close(null);
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    this.refused.set(null);
    try {
      const dto = await firstValueFrom(this.api.put(this.d.tenantId, { values, reason: this.form.controls.reason.value.trim() }));
      this.ctx.busy(false);
      this.ctx.close(dto);
    } catch (e) {
      const code = (e as { error?: { code?: string } }).error?.code;
      if (code === 'learn_limit_invalid') this.refused.set(this.i18n.l(LEARNING_ERRORS.learn_limit_invalid.message));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
