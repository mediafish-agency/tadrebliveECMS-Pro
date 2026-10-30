import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiSwitch } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { formState } from '../../../core/forms/form-state';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { salesAlertFromForm, salesAlertToForm, type SalesAlertFormValue } from './sales-alert';
import { settingResource } from './setting-resource';

/**
 * «تنبيه المبيعات» (platform setting `sales`, @ecms/shared sales.ts), the second card of «التسجيل الذاتي»: the switch
 * «تنبيه المبيعات بكل مركز جديد» (off by default) and «رقم محمول المبيعات». When a self-serve signup creates a center,
 * ONE WhatsApp-or-SMS message goes to that phone through mediafish (template `sales_new_trial`). The phone is typed as an
 * Egyptian mobile (01…) or an international number (+…) and saved in E.164 (sales-alert.ts); switching the alert on
 * needs one. The second switch, «رسائل البدء للمراكز الجديدة», turns on the getting-started messages to the owners of new
 * trials (commerce/lifecycle/activation-nudges.ts). Owner only (settings:platform), like the other sections.
 */
@Component({
  selector: 'ecms-platform-sales-alert-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSwitch, TuiTextfield, SettingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="bell-ring" [title]="'platform.settings.salesAlert.title' | transloco" [hint]="'platform.settings.salesAlert.hint' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.salesAlertSave"
                           [attr.data-testid]="TID.salesAlert" (save)="save()" (discard)="reset()">
      <form [formGroup]="form" (ngSubmit)="save()" novalidate>
        <label class="switch-row" [class.on]="value().enabled">
          <input tuiSwitch type="checkbox" formControlName="enabled" [attr.data-testid]="TID.salesAlertEnabled" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.salesAlert.enabled' | transloco }}</span>
            <span class="sw-hint">{{ (value().enabled ? 'platform.settings.salesAlert.on' : 'platform.settings.salesAlert.off') | transloco }}</span>
          </span>
        </label>
        <div class="field phone">
          <tui-textfield>
            <label tuiLabel>{{ 'platform.settings.salesAlert.phone' | transloco }}</label>
            <input tuiInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" autocomplete="off" spellcheck="false" maxlength="20"
                   placeholder="01xxxxxxxxx" [attr.data-testid]="TID.salesAlertPhone" />
          </tui-textfield>
          @if (shownError(); as e) { <tui-error [error]="'platform.settings.salesAlert.errors.' + e | transloco" /> }
          <small class="field-hint">{{ 'platform.settings.salesAlert.phoneHint' | transloco }}</small>
        </div>
        <label class="switch-row" [class.on]="value().nudges">
          <input tuiSwitch type="checkbox" formControlName="nudges" [attr.data-testid]="TID.salesAlertNudges" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.salesAlert.nudges' | transloco }}</span>
            <span class="sw-hint">{{ (value().nudges ? 'platform.settings.salesAlert.nudgesOn' : 'platform.settings.salesAlert.nudgesOff') | transloco }}</span>
          </span>
        </label>
        <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.salesAlert.mediafish' | transloco }}</span></div>
      </form>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
  styles: `
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .phone { max-inline-size: 360px; }
  `,
})
export class PlatformSalesAlertSection {
  protected readonly TID = ADMIN_TID;
  protected readonly res = settingResource('sales');
  private access = inject(PlatformAccess);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly form = inject(NonNullableFormBuilder).group({ enabled: [false], phone: [''], nudges: [false] });
  readonly state = formState(this.form);
  protected readonly value = signal<SalesAlertFormValue>(this.form.getRawValue());
  /** the phone's error, once the phone was changed or a save was tried */
  private readonly tried = signal(false);
  private readonly touched = signal(false);
  protected readonly shownError = computed(() => {
    const r = salesAlertFromForm(this.value());
    return r.error && (this.tried() || this.touched()) ? r.error : null;
  });

  constructor() {
    this.form.valueChanges.subscribe(() => {
      this.value.set(this.form.getRawValue());
      if (this.form.controls.phone.dirty) this.touched.set(true);
    });
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.reset() : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.form.enable() : this.form.disable()));
  }

  reset(): void {
    const v = this.res.value();
    if (!v) return;
    this.form.reset(salesAlertToForm(v));
    this.value.set(this.form.getRawValue());
    this.tried.set(false);
    this.touched.set(false);
  }

  async save(): Promise<void> {
    const r = salesAlertFromForm(this.form.getRawValue());
    if (!r.value) {
      this.tried.set(true);
      return;
    }
    if (await this.res.save(r.value)) this.reset();
  }
}
