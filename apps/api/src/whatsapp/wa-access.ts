/**
 * Who may use WhatsApp Business and the inbox (wa-0; the rules are @ecms/shared perms.ts, so the web hides exactly what
 * the API refuses). Each handler calls its assertion FIRST (403 `forbidden` before any read): @Can alone would let a
 * teacher-limited user through when a custom role grants the permission.
 */
import { ForbiddenException } from '@nestjs/common';
import { canManageWhatsApp, canReadChat, canReplyChat } from '@ecms/shared';
import { currentUser, type AuthUser } from '../core/tenancy/tenant-context.js';
import { waError } from './wa-http.js';

const forbidden = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });

/** whatsapp:manage, never a teacher-limited user. */
export function assertWaManage(): AuthUser {
  const u = currentUser();
  if (!canManageWhatsApp(u)) throw forbidden('whatsapp:manage');
  return u;
}
/** The processor notice: whatsapp:manage AND the center owner (403 wa_owner_only). */
export function assertWaOwner(): AuthUser {
  const u = assertWaManage();
  if (!u.isOwner) throw waError('wa_owner_only');
  return u;
}
/** chat:read, never a teacher-limited user. */
export function assertChatRead(): AuthUser {
  const u = currentUser();
  if (!canReadChat(u)) throw forbidden('chat:read');
  return u;
}
/** chat:reply (with chat:read), never a teacher-limited user. */
export function assertChatReply(): AuthUser {
  const u = currentUser();
  if (!canReplyChat(u)) throw forbidden('chat:reply');
  return u;
}
