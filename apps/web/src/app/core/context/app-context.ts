import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API, type BootResponse, type TenantPublicInfo } from '@ecms/shared';

/** Which host we're on (platform console vs a center) — loaded once at startup from GET /api/boot. */
@Injectable({ providedIn: 'root' })
export class AppContext {
  private http = inject(HttpClient);
  readonly boot = signal<BootResponse | null>(null);
  readonly kind = computed(() => this.boot()?.kind ?? 'tenant');
  readonly isPlatform = computed(() => this.kind() === 'platform');
  readonly tenant = computed<TenantPublicInfo | null>(() => this.boot()?.tenant ?? null);
  readonly error = signal<string | null>(null);

  async load(): Promise<void> {
    try {
      this.boot.set(await firstValueFrom(this.http.get<BootResponse>(API.boot)));
    } catch (e: any) {
      this.error.set(e?.error?.code ?? 'boot_failed');
    }
  }
}
