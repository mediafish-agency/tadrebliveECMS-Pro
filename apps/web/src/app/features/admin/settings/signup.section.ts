import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiError, TuiIcon, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiInputNumber } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { SIGNUP_MODES, type SignupMode } from '@ecms/shared';
import { formState } from '../../../core/forms/form-state';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { settingResource } from './setting-resource';
import { LabelFor } from '../../../engine/form/label-for';

const MODE_ICON: Record<SignupMode, string> = { off: 'circle-off', assisted: 'user-round-check', instant: 'zap' };

/**
 * «التسجيل الذاتي» (platform_settings.signup): the signup mode — off (the CTA goes to «احجز عرضًا توضيحيًا»), assisted
 * (a lead + the team's approval) or instant (OTP + provisioning, M1.3) — and the hourly / daily caps above which a new
 * signup falls back to assisted.
 */
@Component({
  selector: 'ecms-platform-signup-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiError, TuiIcon, TuiInputNumber, TuiLabel, LabelFor, TuiRadio, TuiTextfield, SettingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="user-round-plus" [title]="'platform.settings.sections.signup' | transloco" [hint]="'platform.settings.hints.signup' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.settingsSave"
                           (save)="save()" (discard)="reset()">
      <form [formGroup]="form" (ngSubmit)="save()" novalidate>
        <div class="modes" role="radiogroup" [attr.aria-label]="'platform.settings.signup.mode' | transloco">
          @for (m of modes; track m) {
            <label class="mode" [class.on]="form.controls.mode.value === m">
              <input tuiRadio type="radio" formControlName="mode" [value]="m" [attr.data-testid]="TID.settingsField('signup.mode.' + m)" />
              <tui-icon [icon]="'@tui.' + icon(m)" class="mode-ico" />
              <span class="mode-text">
                <span class="mode-title">{{ 'platform.settings.signup.modes.' + m | transloco }}</span>
                <span class="mode-hint">{{ 'platform.settings.signup.modeHints.' + m | transloco }}</span>
              </span>
            </label>
          }
        </div>
        @if (form.controls.mode.value === 'instant') {
          <div class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.settings.signup.instantWarning' | transloco }}</span></div>
        }
        <div class="form-grid caps">
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.settings.signup.hourlyCap' | transloco }}</label>
              <input tuiInputNumber formControlName="hourlyCap" [min]="0" [max]="1000" [attr.data-testid]="TID.settingsField('signup.hourlyCap')" />
            </tui-textfield>
            <tui-error formControlName="hourlyCap" />
          </div>
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.settings.signup.dailyCap' | transloco }}</label>
              <input tuiInputNumber formControlName="dailyCap" [min]="0" [max]="10000" [attr.data-testid]="TID.settingsField('signup.dailyCap')" />
            </tui-textfield>
            <tui-error formControlName="dailyCap" />
          </div>
          <small class="field-hint span-2">{{ 'platform.settings.signup.capsHint' | transloco }}</small>
        </div>
      </form>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
})
export class PlatformSignupSection {
  protected readonly TID = ADMIN_TID;
  protected readonly modes = SIGNUP_MODES;
  protected readonly res = settingResource('signup');
  private access = inject(PlatformAccess);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly form = inject(NonNullableFormBuilder).group({
    mode: ['off' as SignupMode, [Validators.required]],
    hourlyCap: [5 as number | null, [Validators.required, Validators.min(0), Validators.max(1000)]],
    dailyCap: [25 as number | null, [Validators.required, Validators.min(0), Validators.max(10_000)]],
  });
  readonly state = formState(this.form);

  constructor() {
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.form.reset(v) : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.form.enable() : this.form.disable()));
  }

  protected icon(m: SignupMode): string {
    return MODE_ICON[m];
  }

  reset(): void {
    const v = this.res.value();
    if (v) this.form.reset(v);
  }

  async save(): Promise<void> {
    if (this.form.invalid) return this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    if (await this.res.save({ mode: v.mode, hourlyCap: Number(v.hourlyCap), dailyCap: Number(v.dailyCap) })) this.reset();
  }
}
