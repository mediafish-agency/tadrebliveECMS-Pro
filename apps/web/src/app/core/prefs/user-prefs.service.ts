import { Injectable, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API, DEFAULT_USER_SETTINGS, type UserSettings } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { I18nService, writeLocalPrefs } from '../i18n/i18n.service';

export const PAGE_SIZES = [20, 40, 80, 200] as const;

/**
 * OWNER: F1. Current user's preferences (from the session user); save() applies them live and PATCHes /api/settings/me.
 * Language/numerals are pushed into I18nService; theme/density are applied by ThemeService (reactive on settings()).
 */
@Injectable({ providedIn: 'root' })
export class UserPrefs {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  readonly settings = computed<UserSettings>(() => ({ ...DEFAULT_USER_SETTINGS, ...(this.auth.user()?.settings ?? {}) }));
  readonly pageSize = computed(() => this.settings().pageSize || 80);
  readonly sidebarCollapsed = computed(() => !!this.settings().sidebarCollapsed);

  /** Apply + persist. Throws on server error after the local state is already applied (caller may toast). */
  async save(patch: Partial<UserSettings>): Promise<void> {
    const next = { ...this.settings(), ...patch };
    this.auth.patchUser({ settings: next });
    this.applyLocal(next, patch);
    if (!this.auth.isLoggedIn()) return;
    await firstValueFrom(this.http.patch(API.settings.me, patch));
  }

  /** Push the session user's saved language/numerals into the UI (after login / session restore). */
  applyUserSettings(): void {
    const s = this.settings();
    this.applyLocal(s, s);
  }

  private applyLocal(next: UserSettings, patch: Partial<UserSettings>): void {
    if (patch.lang) this.i18n.setLang(patch.lang);
    if (patch.numerals) this.i18n.numerals.set(patch.numerals);
    writeLocalPrefs({ lang: next.lang, numerals: next.numerals, theme: next.theme, density: next.density });
  }
}
