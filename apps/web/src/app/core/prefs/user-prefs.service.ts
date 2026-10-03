import { Injectable, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API, DEFAULT_USER_SETTINGS, type UserSettings } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { writeLocalPrefs } from '../i18n/i18n.service';

/** OWNER: F1. Current user's preferences (from the session user); save() PATCHes /api/settings/me. */
@Injectable({ providedIn: 'root' })
export class UserPrefs {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  readonly settings = computed<UserSettings>(() => ({ ...DEFAULT_USER_SETTINGS, ...(this.auth.user()?.settings ?? {}) }));
  readonly pageSize = computed(() => this.settings().pageSize || 80);

  async save(patch: Partial<UserSettings>): Promise<void> {
    const next = { ...this.settings(), ...patch };
    this.auth.patchUser({ settings: next });
    writeLocalPrefs({ lang: next.lang, numerals: next.numerals, theme: next.theme, density: next.density });
    await firstValueFrom(this.http.patch(API.settings.me, patch));
  }
}
