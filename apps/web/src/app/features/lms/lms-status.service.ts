import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { canManageLms, canSeeLms, canSyncLms, type LmsStatus } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { LmsApi } from './lms-api';

/**
 * The center's LMS integration status (GET API.lms.status) as a root signal: loaded while a center user holds either
 * LMS permission (`canSeeLms`: never teacher-limited users), dropped on sign-out, reloaded when an `lms.*`
 * notification arrives and after the LMS screens change something (`reload()`). Used by the student tab «المنصة»
 * (shown only while the integration is enabled), the settings section and the LMS pages.
 */
@Injectable({ providedIn: 'root' })
export class LmsStatusService {
  private api = inject(LmsApi);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);

  readonly status = signal<LmsStatus | null>(null);
  readonly loading = signal(false);
  /** the last load failed (the status is then unknown, not «off») */
  readonly failed = signal(false);

  /** a center user who may see the LMS screens */
  readonly allowed = computed(() => !this.ctx.isPlatform() && canSeeLms(this.auth.user()));
  readonly canManage = computed(() => !this.ctx.isPlatform() && canManageLms(this.auth.user()));
  readonly canSync = computed(() => !this.ctx.isPlatform() && canSyncLms(this.auth.user()));
  readonly enabled = computed(() => !!this.status()?.enabled);
  readonly configured = computed(() => !!this.status()?.configured);
  readonly paused = computed(() => !!this.status()?.paused);
  readonly attention = computed(() => this.status()?.attention ?? 0);

  private gen = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const on = this.allowed();
      this.auth.user()?.id;
      untracked(() => {
        if (on) void this.reload();
        else {
          this.gen++;
          this.status.set(null);
        }
      });
    });
    // a worker event (failed sync, no account, access revoked…) changes the counts: refresh them, at most once a second
    const sub = inject(NotificationsStore).arrivals$.subscribe((item) => {
      if (!item.kind?.startsWith('lms.') || !this.allowed()) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.reload(), 1000);
    });
    inject(DestroyRef).onDestroy(() => {
      sub.unsubscribe();
      if (this.timer) clearTimeout(this.timer);
    });
  }

  /** (Re)load the status; resolves to it (null when not allowed or on failure). */
  async reload(): Promise<LmsStatus | null> {
    if (!this.allowed()) return null;
    const gen = ++this.gen;
    this.loading.set(true);
    try {
      const s = await firstValueFrom(this.api.status());
      if (gen === this.gen) {
        this.status.set(s);
        this.failed.set(false);
      }
      return s;
    } catch {
      if (gen === this.gen) this.failed.set(true);
      return null;
    } finally {
      if (gen === this.gen) this.loading.set(false);
    }
  }
}
