/**
 * What PushModule registers (P8-A3): the implementation behind hooks.ts and the chat listener.
 *
 *   staff deliveries   bus.ts publish() → pushStaffDelivered: the STAFF_PUSH_KINDS among a center's new receipts, while
 *                      `apps.push` is on for it (auth/apps-state.ts, cached ≤ 60 s — nothing else is read otherwise),
 *                      queued on the center's database right after the commit (push-outbox.ts enqueueStaffDeliveries),
 *                      then the worker is woken.
 *   chat inbound       the Meta core's after-commit event (whatsapp/core/wa-listeners.ts onWaCoreEvent — registered
 *                      here: chat-live.ts needs no change): `chat.inbound` to the conversation's assigned agent when that
 *                      user may read the inbox, else to every user who may (canReadChat: `chat:read` or the owner, never
 *                      a teacher-limited user — the inbox stream's own rule); collapse key `chat:<conversationId>`.
 *   portal events      hooks.ts portalPushEvent → portal-events.ts writePortalEvent, in the producer's transaction; the
 *                      worker is woken after its commit when a row was queued.
 */
import { sql } from 'drizzle-orm';
import { isStaffPushKind } from '@ecms/shared';
import { appsPushOn } from '../../auth/apps-state.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import type { WaCoreEvent } from '../../whatsapp/core/wa-listeners.js';
import { pgArray, rows } from '../billing/sql.js';
import { TEACHER_LIMITED_SQL, expandPerms } from '../notifications/audience.js';
import { afterCommit } from '../notifications/bus.js';
import type { Delivery } from '../notifications/deliver.js';
import type { PortalPushEvent, PushHooks } from './hooks.js';
import { portalAbsencesDue, writePortalEvent } from './portal-events.js';
import { enqueueStaffChat, enqueueStaffDeliveries } from './push-outbox.js';
import { pushWake, tenantRecordById, withCenterDb } from './push-wake.js';

/** The center's full record: the request's when it is that center, else read (cached). */
async function centerRecord(tenantId: number): Promise<TenantRecord | null> {
  const t = maybeCtx()?.tenant;
  return t && t.id === tenantId ? t : tenantRecordById(tenantId);
}

export async function staffDelivered(tenantId: number, deliveries: readonly Delivery[]): Promise<void> {
  const list = deliveries.filter((d) => isStaffPushKind(d.item.kind));
  if (!list.length || !(await appsPushOn(tenantId))) return;
  const tenant = await centerRecord(tenantId);
  if (!tenant) return;
  const n = await withCenterDb(tenant, (db) => enqueueStaffDeliveries(db, list));
  if (n > 0) pushWake(tenant);
}

/** The users an inbound message is pushed to (see the module comment). */
export async function chatRecipients(db: TenantConn, conversationId: number): Promise<number[]> {
  const readers = sql`u.active and (u.is_owner or exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
      where ur.user_id = u.id and r.permissions && ${pgArray(expandPerms(['chat:read']))}::text[])) and not ${TEACHER_LIMITED_SQL}`;
  const assigned = await rows<{ id: number }>(db, sql`select u.id from wa_conversations c join users u on u.id = c.assigned_to
    where c.id = ${conversationId}::int and ${readers}`);
  if (assigned.length) return assigned.map((r) => r.id);
  return (await rows<{ id: number }>(db, sql`select u.id from users u where ${readers} order by u.id`)).map((r) => r.id);
}

export async function chatInbound(e: Extract<WaCoreEvent, { type: 'inbound' }>): Promise<void> {
  if (!(await appsPushOn(e.tenantId))) return;
  const tenant = await tenantRecordById(e.tenantId);
  if (!tenant) return;
  const n = await withCenterDb(tenant, async (db) => enqueueStaffChat(db, await chatRecipients(db, e.conversationId), e.conversationId, e.messageId));
  if (n > 0) pushWake(tenant);
}

export async function portalEvent(tx: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>, ev: PortalPushEvent): Promise<void> {
  const r = await writePortalEvent(tx, tenant, ev);
  if (r.queued > 0) {
    afterCommit(() => {
      void centerRecord(tenant.id).then((t) => pushWake(t)).catch(() => undefined);
    });
  }
}

export async function absencesDue(db: TenantConn, tenant: TenantRecord): Promise<void> {
  // the sweep holds the center's pool: one transaction for the whole batch (the rows of a session together)
  const r = await db.transaction(async (tx) => portalAbsencesDue(tx as unknown as TenantConn, tenant));
  if (r.queued > 0) pushWake(tenant);
}

export const pushHooksImpl: PushHooks = {
  staffDelivered,
  portalEvent,
  absencesDue,
  pushOn: (tenantId) => appsPushOn(tenantId),
};
