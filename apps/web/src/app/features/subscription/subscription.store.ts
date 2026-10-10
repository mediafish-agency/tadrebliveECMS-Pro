import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, type CenterSubscriptionView } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';

export type SubscriptionLoad = 'idle' | 'loading' | 'ready' | 'missing' | 'forbidden' | 'failed';

/**
 * «اشتراك المركز» of the signed-in center (GET API.saas.subscription, the owner `users.is_owner` only), shared by the
 * shell banner and the subscription page so one sign-in costs one request. Nobody but the owner on a center host
 * ever calls it (the API would answer 403 owner_only); a new user (sign-out, another account) starts over.
 */
@Injectable({ providedIn: 'root' })
export class CenterSubscriptionStore {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);

  readonly view = signal<CenterSubscriptionView | null>(null);
  readonly load = signal<SubscriptionLoad>('idle');
  /** the owner of a center (the only one the API answers) */
  readonly eligible = computed(() => !this.ctx.isPlatform() && !!this.auth.user()?.isOwner);
  private loadedFor: number | null = null;
  private inflight: Promise<void> | null = null;

  /** Load once per signed-in owner (no-op for anyone else, or when it is already loaded / loading). */
  ensure(): Promise<void> {
    const user = this.auth.user();
    if (!this.eligible() || !user) {
      if (this.loadedFor !== null) this.reset();
      return Promise.resolve();
    }
    if (this.loadedFor === user.id && this.load() !== 'failed') return this.inflight ?? Promise.resolve();
    return this.reload();
  }

  /** Load again (the page's «إعادة المحاولة»). */
  reload(): Promise<void> {
    const user = this.auth.user();
    if (!this.eligible() || !user) return Promise.resolve();
    this.loadedFor = user.id;
    this.load.set('loading');
    const run = (async () => {
      try {
        const v = await firstValueFrom(this.http.get<CenterSubscriptionView>(API.saas.subscription));
        if (this.loadedFor !== user.id) return; // signed out / switched meanwhile
        this.view.set(v);
        this.load.set('ready');
      } catch (e) {
        if (this.loadedFor !== user.id) return;
        const status = (e as HttpErrorResponse).status;
        this.view.set(null);
        this.load.set(status === 404 ? 'missing' : status === 403 ? 'forbidden' : 'failed');
      } finally {
        this.inflight = null;
      }
    })();
    this.inflight = run;
    return run;
  }

  /**
   * A fresh view the page got from another answer (the return page's refresh after a payment, «إلغاء الاشتراك»): the
   * banner follows at once, without another GET.
   */
  set(v: CenterSubscriptionView): void {
    const user = this.auth.user();
    if (!this.eligible() || !user) return;
    this.loadedFor = user.id;
    this.view.set(v);
    this.load.set('ready');
  }

  private reset(): void {
    this.loadedFor = null;
    this.view.set(null);
    this.load.set('idle');
  }
}
