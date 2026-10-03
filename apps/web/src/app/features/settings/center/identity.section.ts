import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslocoPipe } from '@jsverse/transloco';
import type { CenterSettings } from '@ecms/shared';
import { BRANDS, DEFAULT_BRAND, brandKey } from '../../../core/theme/brands';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: [''],
    logoUrl: ['', [Validators.pattern(/^(https?:\/\/|\/).+/)]],
    brand: [DEFAULT_BRAND],
  });
type IdentityForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-identity-section',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslocoPipe, SettingsSection],
  template: `
    <ecms-settings-section icon="badge" [title]="'settings.center.sections.identity' | transloco" [hint]="'settings.center.hints.identity' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.nameAr' | transloco }}</mat-label>
          <input matInput formControlName="nameAr" maxlength="120" data-testid="settings-name-ar" />
          @if (form.controls.nameAr.invalid) { <mat-error>{{ errorKey(form.controls.nameAr) ?? '' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.nameEn' | transloco }}</mat-label>
          <input matInput formControlName="nameEn" dir="ltr" class="ltr" maxlength="120" />
        </mat-form-field>
        <mat-form-field appearance="outline" class="span-2">
          <mat-label>{{ 'settings.center.logoUrl' | transloco }}</mat-label>
          <mat-icon matPrefix>image</mat-icon>
          <input matInput formControlName="logoUrl" dir="ltr" class="ltr" type="url" placeholder="https://…" />
          <mat-hint>{{ 'settings.center.logoHint' | transloco }}</mat-hint>
          @if (form.controls.logoUrl.invalid) { <mat-error>{{ 'errors.validation' | transloco }}</mat-error> }
        </mat-form-field>

        <div class="span-2 field-block">
          <span class="field-label">{{ 'settings.center.brand' | transloco }}</span>
          <div class="swatches" role="radiogroup" [attr.aria-label]="'settings.center.brand' | transloco">
            @for (b of brands; track b.key) {
              <button type="button" class="swatch" role="radio" [attr.aria-checked]="brand() === b.key" [class.on]="brand() === b.key"
                      (click)="pickBrand(b.key)" [attr.data-testid]="'brand-' + b.key">
                <span class="dot" [style.background]="b.swatch">@if (brand() === b.key) { <mat-icon>check</mat-icon> }</span>
                <span>{{ i18n.l(b.label) }}</span>
              </button>
            }
          </div>
        </div>

        <div class="span-2 preview">
          <span class="field-label">{{ 'settings.center.preview' | transloco }}</span>
          <div class="preview-card">
            @if (logo()) { <img [src]="logo()" alt="" /> } @else { <span class="tile" [style.background]="brandSwatch()">{{ initial() }}</span> }
            <div>
              <div class="strong">{{ name() }}</div>
              <div class="muted small">{{ nameEnValue() }}</div>
            </div>
          </div>
        </div>
      </form>
    </ecms-settings-section>
  `,
  styles: `
    .swatches { display: flex; flex-wrap: wrap; gap: 8px; }
    .swatch {
      display: inline-flex; align-items: center; gap: 8px; padding-block: 6px; padding-inline: 6px 14px;
      border: 1px solid var(--ecms-outline); border-radius: 999px; background: var(--mat-sys-surface); color: inherit; font: inherit; cursor: pointer;
    }
    .swatch.on { border-color: var(--mat-sys-primary); background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); }
    .dot { display: grid; place-items: center; inline-size: 26px; block-size: 26px; border-radius: 50%; color: #fff; }
    .dot mat-icon { font-size: 18px; inline-size: 18px; block-size: 18px; }
    .preview-card { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 12px; background: var(--mat-sys-surface-container); max-inline-size: 420px; }
    .preview-card img { inline-size: 48px; block-size: 48px; object-fit: contain; border-radius: 10px; background: var(--mat-sys-surface); }
    .tile { display: grid; place-items: center; inline-size: 48px; block-size: 48px; border-radius: 10px; color: #fff; font-weight: 800; font-size: 22px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IdentitySection extends CenterSectionBase<IdentityForm> {
  readonly brands = BRANDS;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  private value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly brand = computed(() => this.value().brand ?? DEFAULT_BRAND);
  readonly brandSwatch = computed(() => BRANDS.find((b) => b.key === this.brand())?.swatch ?? BRANDS[0]!.swatch);
  readonly logo = computed(() => (this.value().logoUrl ?? '').trim());
  readonly name = computed(() => (this.value().nameAr ?? '').trim());
  readonly nameEnValue = computed(() => (this.value().nameEn ?? '').trim());
  readonly initial = computed(() => this.name()[0] ?? 'E');

  pickBrand(key: string) {
    this.form.controls.brand.setValue(key);
    this.form.controls.brand.markAsDirty();
  }

  protected fromSettings(s: CenterSettings) {
    return { nameAr: s.nameAr ?? '', nameEn: s.nameEn ?? '', logoUrl: s.logoUrl ?? '', brand: brandKey(s.brand) };
  }

  protected toPatch(v: ReturnType<IdentityForm['getRawValue']>): Partial<CenterSettings> {
    return { nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null, logoUrl: v.logoUrl.trim() || null, brand: v.brand };
  }
}
