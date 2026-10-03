import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoPipe } from '@jsverse/transloco';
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
  imports: [ReactiveFormsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TranslocoPipe, SettingsSection],
  template: `
    <ecms-settings-section icon="call" [title]="'settings.center.sections.contact' | transloco" [hint]="'settings.center.hints.contact' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.phone' | transloco }}</mat-label>
          <mat-icon matPrefix>call</mat-icon>
          <input matInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" placeholder="02 2345 6789" />
          @if (form.controls.phone.invalid) { <mat-error>{{ 'errors.phone_eg' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.whatsapp' | transloco }}</mat-label>
          <mat-icon matPrefix>chat</mat-icon>
          <input matInput formControlName="whatsapp" dir="ltr" class="ltr" inputmode="tel" placeholder="010 1234 5678" />
          @if (form.controls.whatsapp.invalid) { <mat-error>{{ 'errors.phone_eg' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.governorate' | transloco }}</mat-label>
          <mat-select formControlName="governorate">
            <mat-option value="">—</mat-option>
            @for (g of governorates; track g.value) { <mat-option [value]="g.value">{{ i18n.l(g.label) }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="span-2">
          <mat-label>{{ 'settings.center.address' | transloco }}</mat-label>
          <textarea matInput formControlName="address" rows="2" maxlength="300"></textarea>
        </mat-form-field>
      </form>
    </ecms-settings-section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContactSection extends CenterSectionBase<ContactForm> {
  readonly governorates = GOVERNORATES;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);

  protected fromSettings(s: CenterSettings) {
    return { phone: e164ToLocal(s.phone), whatsapp: e164ToLocal(s.whatsapp), address: s.address ?? '', governorate: s.governorate ?? '' };
  }

  protected toPatch(v: ReturnType<ContactForm['getRawValue']>): Partial<CenterSettings> {
    return { phone: toE164(v.phone, true), whatsapp: toE164(v.whatsapp), address: v.address.trim() || null, governorate: v.governorate || null };
  }
}
