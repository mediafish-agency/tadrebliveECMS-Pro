import { InjectionToken, signal, type Signal } from '@angular/core';
import type { NavBadges } from '@ecms/shared';

/**
 * Side-menu count badges (unread notifications, overdue students, attendance pending), read by the sidebar.
 * Empty until the notifications store provides it (`{ provide: NAV_BADGES, useFactory: () => inject(store).badges }`
 * in app.config), so the menu can render its badges before the store exists. A missing key = no badge.
 */
export const NAV_BADGES = new InjectionToken<Signal<NavBadges>>('NAV_BADGES', {
  providedIn: 'root',
  factory: () => signal<NavBadges>({}).asReadonly(),
});
