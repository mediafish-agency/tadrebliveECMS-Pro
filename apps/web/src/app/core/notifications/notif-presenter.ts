import { DOCUMENT, Injectable, inject } from '@angular/core';
import type { NotificationItem } from '@ecms/shared';
import { Toast } from '../feedback/toast.service';
import { DESKTOP_LIMIT, DesktopNotifier, RateGate } from './desktop-notifier';
import type { NotifPresentContext } from './notifications.store';

/**
 * Shows a live notification once: a toast while the tab is visible and the bell panel is closed (at most 3 per 10 s;
 * the badge still counts the rest), a desktop popup while the tab is hidden (DesktopNotifier's own rules). Loaded by
 * the store on the first live item.
 */
@Injectable({ providedIn: 'root' })
export class NotifPresenter {
  private doc = inject(DOCUMENT);
  private toast = inject(Toast);
  private desktop = inject(DesktopNotifier);
  private readonly toasts = new RateGate(DESKTOP_LIMIT.max, DESKTOP_LIMIT.windowMs);

  present(item: NotificationItem, ctx: NotifPresentContext): 'toast' | 'popup' | 'none' {
    if (this.doc.visibilityState === 'hidden') return this.desktop.show(item, ctx.open) ? 'popup' : 'none';
    if (ctx.panelOpen || !this.toasts.take()) return 'none';
    this.toast.live(item, () => ctx.open(item));
    return 'toast';
  }
}
