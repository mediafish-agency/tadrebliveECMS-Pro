import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { PlatformBadges } from '@ecms/shared';
import { AdminApi, isMissingEndpoint } from './admin-api';

/** How often the console's menu counters are refreshed while the tab is visible. */
export const PLATFORM_BADGES_POLL_MS = 60_000;

/**
 * The platform console's menu counters (GET API.platform.badges: new leads, signups awaiting approval, open alerts),
 * read by the side menu (core/layout/sidebar.ts: `badge: 'leadsNew' | 'signupsAwaiting' | 'alertsOpen'`). Polled every
 * minute while the tab is visible and refreshed right after an action that changes them (a lead moved, a signup
 * decided, an alert acknowledged). Stops for good when the endpoint does not exist yet (A3), so an older API never
 * gets a request a minute.
 */
@Injectable({ providedIn: 'root' })
export class PlatformBadgesStore {
  private api = inject(AdminApi);
  readonly counts = signal<PlatformBadges | null>(null);
  private timer: ReturnType<typeof setInterval> | null = null;
  private missing = false;
  private users = 0;

  /** The side menu holds the poller while it exists (start/stop are counted; the last stop clears it). */
  start(): void {
    this.users++;
    if (this.timer || this.missing) return;
    void this.refresh();
    this.timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void this.refresh();
    }, PLATFORM_BADGES_POLL_MS);
  }

  stop(): void {
    this.users = Math.max(0, this.users - 1);
    if (this.users > 0) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh(): Promise<void> {
    if (this.missing) return;
    try {
      this.counts.set(await firstValueFrom(this.api.badges()));
    } catch (e) {
      if (!isMissingEndpoint(e)) return; // keep the last counts (network blip, session refresh)
      this.missing = true;
      this.counts.set(null);
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Shown count of one counter (0 when unknown). */
  count(key: keyof PlatformBadges): number {
    return this.counts()?.[key] ?? 0;
  }
}
