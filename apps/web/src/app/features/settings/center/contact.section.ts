import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiSelect, TuiTextarea } from '@taiga-ui/kit';
import { GOVERNORATES, e164ToLocal, type CenterSettings } from '@ecms/shared';
import { egMobileValidator, egPhoneValidator, toE164 } from '../../../core/forms/eg-validators';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    phone: ['', [egPhoneValidator]],
    whatsapp: ['', [egMobileValidator]],
    address: ['', [Validators.maxLength(300)]],
    governorate: [''],
  });
type ContactForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-contact-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield, TuiChevron, TuiSelect,
    TuiTextarea, SettingsSection,
  ],
  template: `
    <ecms-settings-section icon="phone" [title]="'settings.center.sections.contact' | transloco" [hint]="'settings.center.hints.contact' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="field" [attr.data-testid]="TID.settings.field('phone')">
          <tui-textfield iconStart="@tui.phone">
            <label tuiLabel>{{ 'settings.center.phone' | transloco }}</label>
            <input tuiInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" placeholder="02 2345 6789" aria-describedby="phone-receipt-hint" />
          </tui-textfield>
          <tui-error formControlName="phone" />
          <small class="field-hint" id="phone-receipt-hint">{{ 'settings.center.phoneReceiptHint' | transloco }}</small>
        </div>
        <div class="field" [attr.data-testid]="TID.settings.field('whatsapp')">
          <tui-textfield iconStart="@tui.message-circle">
            <label tuiLabel>{{ 'settings.center.whatsapp' | transloco }}</label>
            <input tuiInput formControlName="whatsapp" dir="ltr" class="ltr" inputmode="tel" placeholder="010 1234 5678" />
          </tui-textfield>
          <tui-error formControlName="whatsapp" />
        </div>
        <div class="field">
          <tui-textfield tuiChevron [stringify]="govName" [tuiTextfieldCleaner]="true">
            <label tuiLabel>{{ 'settings.center.governorate' | transloco }}</label>
            <input tuiSelect formControlName="governorate" data-testid="settings-governorate" />
            <tui-data-list *tuiDropdown>
              @for (g of governorates; track g.value) {
                <button tuiOption type="button" [value]="g.value">{{ i18n.l(g.label) }}</button>
              }
            </tui-data-list>
          </tui-textfield>
        </div>
        <div class="field span-2" [attr.data-testid]="TID.settings.field('address')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.address' | transloco }}</label>
            <textarea tuiTextarea formControlName="address" [min]="2" [max]="4" maxlength="300"></textarea>
          </tui-textfield>
          <tui-error formControlName="address" />
        </div>
      </form>
    </ecms-settings-section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContactSection extends CenterSectionBase<ContactForm> {
  readonly governorates = GOVERNORATES;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  readonly govName = (v: string | null) => {
    const g = GOVERNORATES.find((x) => x.value === v);
    return g ? this.i18n.l(g.label) : '';
  };

  protected fromSettings(s: CenterSettings) {
    return { phone: e164ToLocal(s.phone), whatsapp: e164ToLocal(s.whatsapp), address: s.address ?? '', governorate: s.governorate ?? '' };
  }

  protected toPatch(v: ReturnType<ContactForm['getRawValue']>): Partial<CenterSettings> {
    return { phone: toE164(v.phone, true), whatsapp: toE164(v.whatsapp), address: v.address.trim() || null, governorate: v.governorate || null };
  }
}
