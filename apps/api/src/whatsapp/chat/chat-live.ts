/**
 * OWNER: C1. The inbox's live side (docs/PHASE5-PLAN.md §B «Realtime»):
 *
 *   emits   the thin stream event `chat {c, k}` (ChatStreamEvent) through notificationHub().broadcast(tenantId, 'chat', …):
 *           the hub's default audience is the streams opened with StreamSee.chat = canReadChat(user) — never a
 *           teacher-limited user, never a stream opened without `see`. Nothing is stored, nothing replayed: the client
 *           fetches the delta. Kinds: `message` (a new message in c, inbound or sent; an inbound media object stored or
 *           given up), `status` (an outbound message's status moved), `read` (unread cleared), `assign`, `state` (closed /
 *           reopened / opted out or back in), `deleted`.
 *   core    onWaCoreEvent (M1, after its commit): inbound → `message` + the badge; status → `status`; media → `message`;
 *           onWaConfigChanged (a save / pause / template change): the badge's cache dropped + a hint (the inbox may have
 *           been switched on or off).
 *   badge   NavBadges.chatUnread (registerChatUnreadBadge, whatsapp/contracts.ts): the OPEN conversations with unread
 *           inbound messages, while the center's inbox is on (wa-state.ts `chat`; else null = no badge). The platform's
 *           list is read first on every call (un-listing takes the badge away at once, like the boot and the gates); the
 *           rest is cached 30 s per center with the other menu badges (badge-cache.ts cachedBadge, scope `chat`; −1 =
 *           the inbox is off), dropped with them by a badge hint and by any connection change.
 */
import { sql } from 'drizzle-orm';
import type { ChatEventKind } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { one } from '../../modules/billing/sql.js';
import { invalidateBadgeCache, cachedBadge } from '../../modules/notifications/badge-cache.js';
import { afterCommit, notifyBadges } from '../../modules/notifications/bus.js';
import { notificationHub } from '../../modules/notifications/hub.js';
import type { ChatUnreadBadge } from '../contracts.js';
import type { WaCoreEvent } from '../core/index.js';
import { waAvailable, waState } from '../wa-state.js';

/** The `chat` event to the center's inbox readers, now (never throws). */
export function emitChat(tenantId: number, c: number, k: ChatEventKind): void {
  try {
    notificationHub().broadcast(tenantId, 'chat', { c, k });
  } catch {
    // a live hint must never fail what caused it
  }
}

/** The `chat` event once the current transaction committed (now outside one). */
export function emitChatAfterCommit(tenantId: number, c: number, k: ChatEventKind): void {
  afterCommit(() => emitChat(tenantId, c, k));
}

/** The unread badge may have changed (inside a request: after the commit, through the bus). */
export function chatBadgeChanged(): void {
  notifyBadges({ chat: true });
}

/** The same outside a request (the worker's core events): drop the cached counts, then the debounced hint. */
function chatBadgeChangedNow(tenantId: number): void {
  try {
    invalidateBadgeCache(tenantId);
    notificationHub().badges(tenantId, { chat: true });
  } catch {
    // best effort
  }
}

/** A center's connection changed (M1's onWaConfigChanged: a save — the inbox switched on / off —, a pause…): the badge again. */
export function onConfigChanged(tenantId: number): void {
  chatBadgeChangedNow(tenantId);
}

/** M1's after-commit events → the stream (see the file comment). */
export function onCoreEvent(e: WaCoreEvent): void {
  switch (e.type) {
    case 'inbound':
      emitChat(e.tenantId, e.conversationId, 'message');
      chatBadgeChangedNow(e.tenantId);
      break;
    case 'status':
      emitChat(e.tenantId, e.conversationId, 'status');
      break;
    case 'media':
      emitChat(e.tenantId, e.conversationId, 'message');
      break;
    default:
      break;
  }
}

/** The SQL of the badge: open conversations with unread inbound messages. */
export async function countUnreadConversations(conn: TenantConn): Promise<number> {
  return (await one<{ n: number }>(conn, sql`select count(*)::int as n from wa_conversations where unread > 0 and status = 'open'`))?.n ?? 0;
}

/** NavBadges.chatUnread (see the file comment). */
export const chatUnreadBadge: ChatUnreadBadge = async (conn, tenantId) => {
  // the platform's list first, never cached (one platform row, like the gates): un-listed → no badge at once (Q5-Z1)
  if (!(await waAvailable(tenantId))) return null;
  const n = await cachedBadge(tenantId, 'chat', async () => {
    const st = await waState(conn, { id: tenantId }, { withKinds: false });
    return st.chat ? countUnreadConversations(conn) : -1;
  });
  return n < 0 ? null : n;
};
