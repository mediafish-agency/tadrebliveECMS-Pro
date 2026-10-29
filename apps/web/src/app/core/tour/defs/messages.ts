import { CHAT_TID, TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «الإشعارات» (/notifications; help 18 §1–§3): the list, «الكل» / «غير المقروءة», the categories, «تحديد الكل كمقروء»,
 * the bell, and the choices in «إعداداتي». A center user's page (no permission; each user sees what their permissions
 * allow).
 */
export const NOTIFICATIONS_TOUR = defineTour({
  id: 'notifications',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/notifications',
  help: '/help/admin/notifications',
  ready: TID.notif.page,
  steps: [
    { id: 'list', anchors: [TID.notif.page], placement: 'top' },
    { id: 'unread', anchors: [TID.notif.filterUnread], placement: 'bottom' },
    { id: 'categories', anchors: [TID.notif.categories], placement: 'bottom' },
    { id: 'markAll', anchors: [TID.notif.markAllRead], placement: 'bottom' },
    { id: 'bell', anchors: [TID.notif.bell], placement: 'bottom' },
    { id: 'prefs', anchors: [TID.shell.userMenu], placement: 'bottom' },
  ],
});

/**
 * «محادثات واتساب» (/chat; help 15): the list, search and filters, then the conversation pane — beside the list on a
 * wide screen («اختر محادثة»), its own page on a phone (the list only at /chat). The menu's rule: chat:read (never a
 * teacher-limited user, navCan) while the center's inbox is on; «محادثة جديدة» needs chat:reply.
 */
export const CHAT_TOUR = defineTour({
  id: 'chat',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/chat',
  perms: ['chat:read'],
  features: ['chat'],
  help: '/help/messages/whatsapp-chat',
  ready: CHAT_TID.page,
  steps: [
    { id: 'list', anchors: [CHAT_TID.list, CHAT_TID.empty], placement: 'auto' },
    { id: 'search', anchors: [CHAT_TID.search], placement: 'bottom' },
    { id: 'filters', anchors: [CHAT_TID.filters], placement: 'bottom' },
    { id: 'thread', anchors: [CHAT_TID.pick], phone: 'skip', placement: 'auto' },
    { id: 'open', anchors: [CHAT_TID.list, CHAT_TID.empty], phone: 'only', placement: 'auto' },
    centerStep('window'),
    { id: 'new', anchors: [CHAT_TID.start], perms: ['chat:reply'], placement: 'bottom' },
    centerStep('details'),
  ],
});

export const MESSAGES_TOURS: readonly TourDef[] = [NOTIFICATIONS_TOUR, CHAT_TOUR];
