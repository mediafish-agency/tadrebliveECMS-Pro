import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API, type CenterResetInfo } from '@ecms/shared';

/**
 * «إعادة تهيئة بيانات المركز» (center-wipe.ts): GET API.centerReset.info, asked once per page load for the owner (the
 * center settings' extra section reads `enabled`: the tab shows while the platform setting `centerReset.owner` is on):
 * 403 owner_only / center_reset_off and an older API read as «not offered». The dialog asks again for fresh counts.
 */
@Injectable({ providedIn: 'root' })
export class CenterResetStore {
  private http = inject(HttpClient);
  readonly info = signal<CenterResetInfo | null>(null);
  readonly enabled = computed(() => this.info()?.enabled === true);
  /** not answered yet: a link straight to the section waits for the answer before falling back to the first section */
  private readonly answered = signal(false);
  readonly pending = computed(() => !this.answered());
  private asked = false;

  /** Ask once, after the current reactive read (the settings tab list is a computed: no signal write inside it). */
  ensure(): void {
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => void this.load());
  }

  async load(): Promise<CenterResetInfo | null> {
    try {
      const info = await firstValueFrom(this.http.get<CenterResetInfo>(API.centerReset.info));
      this.info.set(info);
      return info;
    } catch {
      this.info.set(null);
      return null;
    } finally {
      this.answered.set(true);
    }
  }
}
