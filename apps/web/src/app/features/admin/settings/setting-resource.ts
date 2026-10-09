import { inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DEFAULT_PLATFORM_SETTINGS, parsePlatformSetting, type ApiError, type PlatformSettingKey, type PlatformSettings,
} from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AdminApi, isMissingEndpoint } from '../admin-api';

export type EditableSettingKey = Exclude<PlatformSettingKey, 'founding_cutoff'>;

/**
 * One `platform_settings` row for a settings section (GET / PUT API.platform.settings(key), A3): the value, its version
 * (sent back on save so two admins never overwrite each other silently: 409 reloads), and `missing` while the endpoint
 * is not served (the section then shows the defaults read-only). Every save is checked with the key's shared zod schema
 * (parsePlatformSetting) before it is sent; the API checks it again. Call in a field initializer (uses inject()).
 */
export function settingResource<K extends EditableSettingKey>(key: K) {
  const api = inject(AdminApi);
  const toast = inject(Toast);
  const i18n = inject(I18nService);
  const value = signal<PlatformSettings[K] | null>(null);
  const version = signal<number | null>(null);
  const updatedAt = signal<string | null>(null);
  const missing = signal(false);
  const loading = signal(true);
  const saving = signal(false);
  const failed = signal(false);

  async function load(): Promise<void> {
    loading.set(true);
    failed.set(false);
    try {
      const dto = await firstValueFrom(api.setting(key));
      value.set(parsePlatformSetting(key, dto.value) ?? (DEFAULT_PLATFORM_SETTINGS[key] as PlatformSettings[K]));
      version.set(dto.version ?? null);
      updatedAt.set(dto.updatedAt ?? null);
      missing.set(false);
    } catch (e) {
      if (isMissingEndpoint(e)) {
        value.set(structuredClone(DEFAULT_PLATFORM_SETTINGS[key]) as PlatformSettings[K]);
        missing.set(true);
      } else {
        failed.set(true);
      }
    } finally {
      loading.set(false);
    }
  }

  /** true when saved; false when refused here (schema), by the API, or when the endpoint is missing */
  async function save(next: unknown): Promise<boolean> {
    const parsed = parsePlatformSetting(key, next);
    if (!parsed) {
      toast.error(null, 'platform.settings.invalid');
      return false;
    }
    if (missing()) {
      toast.info(i18n.t('platform.notAvailable'));
      return false;
    }
    saving.set(true);
    try {
      const dto = await firstValueFrom(api.saveSetting(key, parsed, version()));
      value.set(parsePlatformSetting(key, dto?.value) ?? parsed);
      version.set(dto?.version ?? (version() ?? 0) + 1);
      updatedAt.set(dto?.updatedAt ?? new Date().toISOString());
      toast.success(i18n.t('common.saved'));
      return true;
    } catch (e) {
      const status = (e as { status?: number }).status;
      const code = (e as { error?: ApiError }).error?.code;
      toast.error(e, status === 409 || code === 'conflict' ? 'platform.settings.conflict' : 'errors.generic');
      if (status === 409) await load();
      return false;
    } finally {
      saving.set(false);
    }
  }

  void load();
  return { key, value, version, updatedAt, missing, loading, saving, failed, load, save };
}

export type SettingResource<K extends EditableSettingKey> = ReturnType<typeof settingResource<K>>;
