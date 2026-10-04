import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { CenterSettings } from '@ecms/shared';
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
  readonly loadError = signal(false);

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      this.settings.set(await firstValueFrom(this.api.center()));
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
      const next = { ...(this.settings() ?? ({} as CenterSettings)), ...patch, ...(saved ?? {}) } as CenterSettings;
      this.settings.set(next);
      this.billing.invalidateCenterSettings();
      this.ctx.patchTenant({ nameAr: next.nameAr, nameEn: next.nameEn, logoUrl: next.logoUrl, brand: next.brand });
      this.toast.success(this.i18n.t('settings.saved'));
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
