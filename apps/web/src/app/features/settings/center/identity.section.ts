import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { renderableLogo, type CenterSettings } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { DEFAULT_BRAND } from '../../../core/theme/brands';
import { formState } from '../../../core/forms/form-state';
import { FileDrop } from '../../../shared/ui/file-drop';
import { CenterSectionBase } from './center-section.base';
import { LogoPrepareError, logoFileName, prepareLogo } from './logo-prepare';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: [''],
    /** legacy palette key: no longer editable (fixed tadreb.live identity); sent back unchanged */
    brand: [DEFAULT_BRAND],
  });
type IdentityForm = ReturnType<typeof buildForm>;

/**
 * «هوية المركز»: the names (form, saved with the section) and the logo (uploaded on its own: picked → scaled down in
 * the browser → PUT; removed with a confirmation). The logo shows in the top bar, on the login page and on receipts.
 */
@Component({
  selector: 'ecms-identity-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, FileDrop, SettingsSection],
  template: `
    <ecms-settings-section icon="id-card" [title]="'settings.center.sections.identity' | transloco" [hint]="'settings.center.hints.identity' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="field" [attr.data-testid]="TID.settings.field('nameAr')">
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

        <div class="field span-2 logo-field" [attr.data-testid]="TID.settings.field('logo')">
          <span class="field-label" id="logo-label">{{ 'settings.center.logo' | transloco }}</span>
          @if (external()) {
            <p class="notice warn" role="status"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'settings.center.logoExternal' | transloco }}</span></p>
          }
          <div class="logo-row">
            @if (logo(); as src) {
              <figure class="logo-current">
                <img [src]="src" [alt]="'settings.center.logoCurrent' | transloco" [attr.data-testid]="TID.settings.logoPreview" (error)="broken.set(true)" />
              </figure>
            }
            <tui-loader class="drop" [overlay]="true" [loading]="store.logoBusy()">
              <ecms-file-drop accept=".png,.jpg,.jpeg,.webp" [maxSizeMb]="20" [testId]="TID.settings.logoFile" [disabled]="store.logoBusy()"
                              [label]="'settings.center.logoDrop' | transloco" [hint]="'settings.center.logoDropHint' | transloco"
                              aria-describedby="logo-label" (file)="upload($event)" />
            </tui-loader>
          </div>
          @if (store.logoUrl()) {
            <button tuiButton type="button" size="s" appearance="secondary-destructive" iconStart="@tui.trash-2" class="logo-remove"
                    [attr.data-testid]="TID.settings.logoRemove" [disabled]="store.logoBusy()" (click)="remove()">
              {{ 'settings.center.logoRemove' | transloco }}
            </button>
          }
        </div>

        <div class="span-2" [attr.data-testid]="TID.settings.identityPreview">
          <span class="field-label">{{ 'settings.center.preview' | transloco }}</span>
          <div class="preview" aria-hidden="true">
            <div class="preview-bar">
              @if (logo(); as src) {
                <img [src]="src" alt="" />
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
    .logo-field { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .logo-field .notice { margin: 0; }
    .logo-row { display: flex; align-items: stretch; gap: var(--ecms-space-3); }
    .logo-current {
      flex: none; display: grid; place-items: center; margin: 0; inline-size: 132px; padding: var(--ecms-space-2);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
      /* a checkerboard shows a transparent logo's edges */
      background: repeating-conic-gradient(var(--ecms-surface-2) 0 25%, var(--ecms-surface) 0 50%) 0 0 / 16px 16px;
    }
    .logo-current img { display: block; max-inline-size: 112px; max-block-size: 112px; object-fit: contain; }
    .drop { flex: 1; min-inline-size: 0; }
    .drop ecms-file-drop { block-size: 100%; }
    .logo-remove { align-self: flex-start; }
    @media (max-width: 479.98px) {
      .logo-row { flex-direction: column; }
      .logo-current { inline-size: 100%; }
    }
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
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  /** the uploaded logo (a same-origin path); an old external link is never shown */
  private readonly uploaded = computed(() => renderableLogo(this.store.logoUrl()));
  /** reset whenever the logo changes */
  readonly broken = linkedSignal({ source: this.uploaded, computation: () => false });
  readonly logo = computed(() => (this.broken() ? null : this.uploaded()));
  /** a link to another site is saved (the old «رابط الشعار» field): it shows nowhere, upload the image instead */
  readonly external = computed(() => !!this.store.logoUrl() && !this.uploaded());
  readonly name = computed(() => (this.value().nameAr ?? '').trim());
  readonly nameEnValue = computed(() => (this.value().nameEn ?? '').trim());
  readonly initial = computed(() => this.name()[0] ?? 'E');

  protected fromSettings(s: CenterSettings) {
    return { nameAr: s.nameAr ?? '', nameEn: s.nameEn ?? '', brand: s.brand ?? DEFAULT_BRAND };
  }

  protected toPatch(v: ReturnType<IdentityForm['getRawValue']>): Partial<CenterSettings> {
    // `brand` is intentionally not sent: the palette is fixed now and the stored value stays as it is. The logo has its
    // own endpoint (upload / remove below).
    return { nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null };
  }

  async upload(file: File): Promise<void> {
    if (this.store.logoBusy()) return;
    this.store.logoBusy.set(true);
    let image: Blob;
    try {
      image = await prepareLogo(file);
    } catch (e) {
      this.store.logoBusy.set(false);
      const code = e instanceof LogoPrepareError ? e.code : 'unreadable';
      this.toast.error({ message: this.i18n.t(code === 'too_large' ? 'settings.center.logoTooLarge' : 'settings.center.logoUnreadable') });
      return;
    }
    this.store.logoBusy.set(false);
    await this.store.uploadLogo(image, logoFileName(image));
  }

  async remove(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('settings.center.logoRemoveConfirm'), message: this.i18n.t('settings.center.logoRemoveConfirmHint'),
      confirmText: this.i18n.t('settings.center.logoRemove'), danger: true, icon: 'image-off',
    });
    if (ok) await this.store.removeLogo();
  }
}
