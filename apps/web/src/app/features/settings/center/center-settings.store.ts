import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { renderableLogo, type CenterSettings } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BillingApi } from '../../payments/billing-api';
import { SettingsApi } from '../settings-api';

/** Page-scoped state of the center settings singleton (provided by CenterSettingsPage). */
@Injectable()
export class CenterSettingsStore {
  private api = inject(SettingsApi);
  private ctx = inject(AppContext);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private billing = inject(BillingApi);

  readonly settings = signal<CenterSettings | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  /** a logo upload / removal is running */
  readonly logoBusy = signal(false);
  /**
   * center_settings.logo_url as saved (an uploaded logo's path, an old external link, or null). Kept apart from
   * `settings`: a logo change must not reset the sections' forms (they refill whenever `settings` changes).
   */
  readonly logoUrl = signal<string | null>(null);
  readonly loadError = signal(false);

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      const s = await firstValueFrom(this.api.center());
      this.settings.set(s);
      this.logoUrl.set(s.logoUrl);
    } catch (e) {
      this.loadError.set(true);
      this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  /** PATCH the changed keys; returns true on success. Mirrors identity fields into the shell header. */
  async save(patch: Partial<CenterSettings>): Promise<boolean> {
    this.saving.set(true);
    try {
      const saved = await firstValueFrom(this.api.saveCenter(patch));
      const next = { ...(this.settings() ?? ({} as CenterSettings)), ...patch, ...(saved ?? {}), logoUrl: saved ? saved.logoUrl : this.logoUrl() } as CenterSettings;
      this.settings.set(next);
      this.logoUrl.set(next.logoUrl);
      this.mirror(next);
      this.toast.success(this.i18n.t('settings.saved'));
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /** Upload a prepared logo (logo-prepare.ts); the top bar shows it at once. Returns true on success. */
  async uploadLogo(image: Blob, fileName: string): Promise<boolean> {
    return this.logoCall(() => this.api.uploadLogo(image, fileName), 'settings.center.logoUploaded');
  }

  /** «إزالة الشعار» (an old external link too); the top bar falls back to the center's initial. */
  async removeLogo(): Promise<boolean> {
    return this.logoCall(() => this.api.removeLogo(), 'settings.center.logoRemoved');
  }

  private async logoCall(call: () => ReturnType<SettingsApi['removeLogo']>, doneKey: string): Promise<boolean> {
    this.logoBusy.set(true);
    try {
      const saved = await firstValueFrom(call());
      this.logoUrl.set(saved.logoUrl);
      this.mirror(saved);
      this.toast.success(this.i18n.t(doneKey));
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.logoBusy.set(false);
    }
  }

  /** The shell header (name, logo) and the cached settings follow what was saved. Only an uploaded logo is shown. */
  private mirror(next: CenterSettings): void {
    this.billing.invalidateCenterSettings();
    this.ctx.patchTenant({ nameAr: next.nameAr, nameEn: next.nameEn, logoUrl: renderableLogo(next.logoUrl), brand: next.brand });
  }
}
