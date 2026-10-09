import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputNumber } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { DEFAULT_LIFECYCLE, type LifecycleTimers } from '@ecms/shared';
import { formState } from '../../../core/forms/form-state';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { settingResource } from './setting-resource';
import { LabelFor } from '../../../engine/form/label-for';

type TimerKey = keyof LifecycleTimers;

/** The timers in §4.1 order, with the schema's maximum (platform-settings.ts LifecycleSettingsSchema). */
export const LIFECYCLE_FIELDS: readonly { key: TimerKey; max: number }[] = [
  { key: 'trialDays', max: 90 },
  { key: 'trialGraceDays', max: 60 },
  { key: 'paidGraceDays', max: 60 },
  { key: 'readOnlyDays', max: 90 },
  { key: 'lockedDays', max: 365 },
  { key: 'cancelledReadOnlyDays', max: 365 },
  { key: 'renewalLeadDaysMonthly', max: 28 },
  { key: 'renewalLeadDaysYearly', max: 60 },
  { key: 'offeredMinDays', max: 30 },
];

/**
 * «دورة اشتراك المركز» (platform_settings.lifecycle, §4.1): the trial length, the grace periods, the read-only and
 * lock windows, the renewal lead times and how long a way to pay must have been offered before any restriction.
 * Changes apply to the next timer each subscription starts (dates already set are kept).
 */
@Component({
  selector: 'ecms-platform-lifecycle-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiInputNumber, TuiLabel, LabelFor, TuiTextfield, SettingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="calendar-clock" [title]="'platform.settings.sections.lifecycle' | transloco" [hint]="'platform.settings.hints.lifecycle' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.settingsSave"
                           (save)="save()" (discard)="reset()">
      @if (canEdit() && !res.missing()) {
        <button sectionActions tuiButton type="button" size="s" appearance="flat" iconStart="@tui.rotate-ccw" (click)="defaults()">
          {{ 'platform.settings.lifecycle.defaults' | transloco }}
        </button>
      }
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @for (f of fields; track f.key) {
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.settings.lifecycle.' + f.key | transloco }}</label>
              <input tuiInputNumber [formControlName]="f.key" [min]="0" [max]="f.max" [postfix]="' ' + ('platform.settings.days' | transloco)"
                     [attr.data-testid]="TID.settingsField('lifecycle.' + f.key)" />
            </tui-textfield>
            <tui-error [formControlName]="f.key" />
            <small class="field-hint">{{ 'platform.settings.lifecycle.' + f.key + 'Hint' | transloco }}</small>
          </div>
        }
      </form>
      <div class="notice muted"><span>{{ 'platform.settings.lifecycle.note' | transloco }}</span></div>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
})
export class PlatformLifecycleSection {
  protected readonly TID = ADMIN_TID;
  protected readonly fields = LIFECYCLE_FIELDS;
  protected readonly res = settingResource('lifecycle');
  private access = inject(PlatformAccess);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly form = new FormGroup(
    Object.fromEntries(LIFECYCLE_FIELDS.map((f) => [
      f.key, new FormControl<number | null>(DEFAULT_LIFECYCLE[f.key], { validators: [Validators.required, Validators.min(0), Validators.max(f.max)] }),
    ])) as Record<TimerKey, FormControl<number | null>>,
  );
  readonly state = formState(this.form);

  constructor() {
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.form.reset(v) : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.form.enable() : this.form.disable()));
  }

  reset(): void {
    const v = this.res.value();
    if (v) this.form.reset(v);
  }

  defaults(): void {
    this.form.setValue({ ...DEFAULT_LIFECYCLE });
    this.form.markAsDirty();
  }

  async save(): Promise<void> {
    if (this.form.invalid) return this.form.markAllAsTouched();
    const raw = this.form.getRawValue();
    const value = Object.fromEntries(LIFECYCLE_FIELDS.map((f) => [f.key, Number(raw[f.key])])) as unknown as LifecycleTimers;
    if (await this.res.save(value)) this.reset();
  }
}
