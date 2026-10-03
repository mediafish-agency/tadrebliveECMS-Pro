import { Directive, effect, inject, untracked } from '@angular/core';
import type { FormGroup } from '@angular/forms';
import { provideTranslocoScope } from '@jsverse/transloco';
import { type CenterSettings, TID } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { errorKey } from '../../../core/forms/form-state';
import { CenterSettingsStore } from './center-settings.store';

export const SETTINGS_SCOPE = provideTranslocoScope('settings');

/**
 * Shared behavior of the form-based center settings sections: (re)fill the form whenever the settings load,
 * save only the section's keys, discard back to the saved values.
 */
@Directive()
export abstract class CenterSectionBase<F extends FormGroup> {
  protected readonly store = inject(CenterSettingsStore);
  protected readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly errorKey = errorKey;
  abstract readonly form: F;

  /** Map the saved settings to the form's raw value. */
  protected abstract fromSettings(s: CenterSettings): ReturnType<F['getRawValue']>;
  /** Map the form's raw value to a PATCH body. */
  protected abstract toPatch(v: ReturnType<F['getRawValue']>): Partial<CenterSettings>;

  constructor() {
    effect(() => {
      const s = this.store.settings();
      if (s) untracked(() => this.form.reset(this.fromSettings(s)));
    });
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (await this.store.save(this.toPatch(this.form.getRawValue() as ReturnType<F['getRawValue']>))) this.form.markAsPristine();
  }

  discard(): void {
    const s = this.store.settings();
    if (s) this.form.reset(this.fromSettings(s));
  }
}
