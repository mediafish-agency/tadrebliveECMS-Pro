import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import type { CenterSettings } from '@ecms/shared';
import { DEFAULT_BRAND } from '../../../core/theme/brands';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: [''],
    logoUrl: ['', [Validators.pattern(/^(https?:\/\/|\/).+/)]],
    /** legacy palette key: no longer editable (fixed tadreb.live identity); sent back unchanged */
    brand: [DEFAULT_BRAND],
  });
type IdentityForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-identity-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, SettingsSection],
  template: `
    <ecms-settings-section icon="id-card" [title]="'settings.center.sections.identity' | transloco" [hint]="'settings.center.hints.identity' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.nameAr' | transloco }}</label>
            <input tuiInput formControlName="nameAr" maxlength="120" data-testid="settings-name-ar" />
          </tui-textfield>
          <tui-error formControlName="nameAr" />
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.nameEn' | transloco }}</label>
            <input tuiInput formControlName="nameEn" dir="ltr" class="ltr" maxlength="120" />
          </tui-textfield>
        </div>
        <div class="field span-2">
          <tui-textfield iconStart="@tui.image">
            <label tuiLabel>{{ 'settings.center.logoUrl' | transloco }}</label>
            <input tuiInput formControlName="logoUrl" dir="ltr" class="ltr" type="url" placeholder="https://…" />
          </tui-textfield>
          <tui-error formControlName="logoUrl" />
          <small class="field-hint">{{ 'settings.center.logoHint' | transloco }}</small>
        </div>

        <div class="span-2">
          <span class="field-label">{{ 'settings.center.preview' | transloco }}</span>
          <div class="preview" aria-hidden="true">
            <div class="preview-bar">
              @if (logo() && !broken()) {
                <img [src]="logo()" alt="" (error)="broken.set(true)" (load)="broken.set(false)" />
              } @else {
                <span class="tile">{{ initial() }}</span>
              }
              <div class="names">
                <div class="name">{{ name() || ('settings.center.nameAr' | transloco) }}</div>
                @if (nameEnValue()) { <div class="name-en"><bdi dir="ltr">{{ nameEnValue() }}</bdi></div> }
              </div>
            </div>
            <p class="preview-hint"><tui-icon icon="@tui.info" />{{ 'settings.center.previewHint' | transloco }}</p>
          </div>
        </div>
      </form>
    </ecms-settings-section>
  `,
  styles: `
    .preview { display: flex; flex-direction: column; gap: 8px; }
    .preview-bar {
      display: flex; align-items: center; gap: 12px; padding: 12px 16px; max-inline-size: 480px;
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      box-shadow: var(--ecms-elevation-1);
    }
    .preview-bar img { inline-size: 40px; block-size: 40px; object-fit: contain; border-radius: 10px; background: var(--ecms-surface-2); flex: none; }
    .tile {
      display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: 10px; flex: none;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; font-size: 18px;
    }
    .names { min-inline-size: 0; }
    .name { font-weight: 600; font-size: 16px; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .name-en { color: var(--ecms-text-2); font-size: 12px; text-align: start; }
    .preview-hint { display: flex; align-items: center; gap: 6px; color: var(--ecms-text-3); font-size: 12px; }
    .preview-hint tui-icon { font-size: 16px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IdentitySection extends CenterSectionBase<IdentityForm> {
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  private value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly broken = signal(false);
  readonly logo = computed(() => (this.value().logoUrl ?? '').trim());
  readonly name = computed(() => (this.value().nameAr ?? '').trim());
  readonly nameEnValue = computed(() => (this.value().nameEn ?? '').trim());
  readonly initial = computed(() => this.name()[0] ?? 'E');

  protected fromSettings(s: CenterSettings) {
    return { nameAr: s.nameAr ?? '', nameEn: s.nameEn ?? '', logoUrl: s.logoUrl ?? '', brand: s.brand ?? DEFAULT_BRAND };
  }

  protected toPatch(v: ReturnType<IdentityForm['getRawValue']>): Partial<CenterSettings> {
    // `brand` is intentionally not sent: the palette is fixed now and the stored value stays as it is.
    return { nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null, logoUrl: v.logoUrl.trim() || null };
  }
}
