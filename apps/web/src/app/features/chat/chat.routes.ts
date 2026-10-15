import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { canReadChat } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';

/**
 * The inbox is reachable only while the center's inbox is on (BootResponse.whatsapp.chat) and for canReadChat users
 * (never a teacher-limited user); otherwise home — the menu item is hidden by the same rule (menu.ts `feature: 'chat'`).
 */
export const chatOpenGuard: CanActivateFn = () => {
  const on = inject(AppContext).whatsapp()?.chat === true && canReadChat(inject(AuthService).user());
  return on || inject(Router).parseUrl('/');
};

/**
 * OWNER: W2 (web inbox). «محادثات واتساب» — mounted at `/chat` by app.routes.ts (center hosts, inside the staff shell,
 * lazy: the initial bundle carries none of it). wa-0's placeholder until W2's master-detail inbox lands:
 *   /chat       the conversation list (and the thread beside it on a wide screen)
 *   /chat/:id   one conversation (on a phone: its own page)
 */
export const CHAT_ROUTES: Routes = [
  { path: '', canActivate: [chatOpenGuard], loadComponent: () => import('./chat-placeholder.page').then((m) => m.ChatPlaceholderPage) },
  { path: ':id', canActivate: [chatOpenGuard], loadComponent: () => import('./chat-placeholder.page').then((m) => m.ChatPlaceholderPage) },
];
