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
 * lazy: the initial bundle carries none of it). The page (ChatPage) provides one ChatApi + ChatStore per visit (gone
 * when the user leaves /chat) and keeps the conversation list; its outlet the thread:
 *   /chat       the list (a wide screen: «اختر محادثة» beside it)
 *   /chat/:id   one conversation (a wide screen: beside the list, with its details; a phone: its own page with «رجوع»)
 *   /chat?student=<id>  opens «محادثة جديدة» for that student (a link other pages may use)
 */
export const CHAT_ROUTES: Routes = [
  {
    path: '',
    canActivate: [chatOpenGuard],
    loadComponent: () => import('./chat.page').then((m) => m.ChatPage),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./chat-pick').then((m) => m.ChatPickPane) },
      { path: ':id', loadComponent: () => import('./chat-thread').then((m) => m.ChatThreadPane) },
    ],
  },
];
