import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { NotificationItem } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { NotificationText } from '@ecms/client/notifications/notification-text';

/** At most `max` events per sliding `windowMs`. */
export class RateGate {
  private stamps: number[] = [];

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** true (and counted) when one more fits in the window */
  take(): boolean {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => t - s < this.windowMs);
    if (this.stamps.length >= this.max) return false;
    this.stamps.push(t);
    return true;
  }

  /** ms until the oldest counted event leaves the window (0 = there is room now) */
  freeIn(): number {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => t - s < this.windowMs);
    return this.stamps.length < this.max ? 0 : this.windowMs - (t - this.stamps[0]!);
  }
}

/** The browser's Notification constructor (absent: Safari on iOS outside a home-screen app, old browsers). */
type NotificationCtor = typeof Notification;

export const DESKTOP_LIMIT = { max: 3, windowMs: 10_000 } as const;
export const DESKTOP_ICON = '/brand/mark-192.png';

/**
 * Browser popups for new notifications while the tab is in the background: only when the tab is hidden, the user
 * turned «تنبيهات سطح المكتب» on (UserSettings.notificationPrefs.desktop) and the browser granted the permission.
 * Permission is asked only from a click (`request()`); without the Notification API the option is hidden.
 *
 * One popup per item (tag `ecms:<center slug>:<id>`, so two tabs show it once); at most 3 per 10 s, the rest become
 * one summary popup «إشعارات جديدة: {{count}}» when the window passes. A click focuses the tab, opens the item's link
 * and marks it read. Replayed items (after a reconnect) never get here: the store only presents live ones.
 */
@Injectable({ providedIn: 'root' })
export class DesktopNotifier {
  private doc = inject(DOCUMENT);
  private ctx = inject(AppContext);
  private prefs = inject(UserPrefs);
  private i18n = inject(I18nService);
  private text = inject(NotificationText);
  private router = inject(Router);
  private readonly win = this.doc.defaultView;
  private readonly gate = new RateGate(DESKTOP_LIMIT.max, DESKTOP_LIMIT.windowMs);
  private suppressed = 0;
  private summaryTimer: ReturnType<typeof setTimeout> | null = null;

  /** the Notification API exists in this browser */
  readonly supported = typeof this.api() === 'function';
  readonly permission = signal<NotificationPermission>(this.api()?.permission ?? 'denied');
  /** the user's switch («إعداداتي» → «الإشعارات») */
  readonly wanted = computed(() => !!this.prefs.settings().notificationPrefs?.desktop);
  /** popups will show (switch on + permission granted) */
  readonly enabled = computed(() => this.supported && this.wanted() && this.permission() === 'granted');

  constructor() {
    // follow a permission changed from the browser's site settings while the app is open
    const perms = this.win?.navigator?.permissions;
    void perms?.query({ name: 'notifications' as PermissionName })
      .then((status) => {
        status.onchange = () => this.syncPermission();
      })
      .catch(() => undefined);
  }

  private api(): NotificationCtor | undefined {
    return (this.win as (Window & { Notification?: NotificationCtor }) | null)?.Notification;
  }

  syncPermission(): void {
    const p = this.api()?.permission;
    if (p) this.permission.set(p);
  }

  /** Ask the browser for permission. Call it only from a click handler (browsers ignore it otherwise). */
  async request(): Promise<NotificationPermission> {
    const api = this.api();
    if (!api) return 'denied';
    if (api.permission !== 'default') {
      this.permission.set(api.permission);
      return api.permission;
    }
    try {
      const p = await api.requestPermission();
      this.permission.set(p);
      return p;
    } catch {
      this.syncPermission();
      return this.permission();
    }
  }

  /** Show a popup for a live item when the rules allow it; returns whether one was shown (or queued as a summary). */
  show(item: NotificationItem, open: (item: NotificationItem) => void): boolean {
    const api = this.api();
    if (!api || this.doc.visibilityState !== 'hidden' || !this.wanted() || api.permission !== 'granted') return false;
    if (!this.gate.take()) {
      this.suppressed++;
      this.summaryTimer ??= setTimeout(() => this.showSummary(), Math.max(this.gate.freeIn(), 50));
      return true;
    }
    const r = this.text.render(item);
    this.popup(api, r.title, r.body, `ecms:${this.slug()}:${item.id}`, () => open(item));
    return true;
  }

  private showSummary(): void {
    this.summaryTimer = null;
    const n = this.suppressed;
    this.suppressed = 0;
    const api = this.api();
    if (!n || !api || this.doc.visibilityState !== 'hidden' || api.permission !== 'granted') return;
    this.gate.take();
    this.popup(api, this.i18n.t('notif.desktop.summary', { count: n }), this.i18n.t('notif.desktop.summaryBody'), `ecms:${this.slug()}:summary`, () =>
      this.goTo('/notifications'),
    );
  }

  private popup(api: NotificationCtor, title: string, body: string, tag: string, onClick: () => void): void {
    try {
      const n = new api(title, { body, tag, icon: DESKTOP_ICON, lang: this.i18n.lang() === 'ar' ? 'ar-EG' : 'en', dir: this.i18n.dir() });
      n.onclick = () => {
        this.win?.focus();
        onClick();
        n.close();
      };
    } catch {
      // Chrome on Android only allows popups from a service worker: nothing to show there
    }
  }

  private goTo(url: string): void {
    void this.router.navigateByUrl(url);
  }

  private slug(): string {
    return this.ctx.tenant()?.slug ?? 'center';
  }
}
