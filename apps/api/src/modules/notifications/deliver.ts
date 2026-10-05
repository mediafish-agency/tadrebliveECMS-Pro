/**
 * Delivery of one notification event = ONE statement: the recipients (audience.ts), the notifications row
 * (INSERT … ON CONFLICT (dedupe_key) DO NOTHING — skipped when nobody would receive it), the receipts, and back the
 * (user_id, notification) pairs the live hub sends. A dedupe key already used delivers nothing (scheduled producers
 * are idempotent across ticks and restarts).
 */
import { sql, type SQL } from 'drizzle-orm';
import { NOTIF_KINDS, type NotifCategory, type NotificationItem, type NotifKind, type NotifParams, type NotifSeverity } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows, toIso } from '../billing/sql.js';
import { recipientsSql, type Audience } from './audience.js';

/** A notification to deliver (what producers build in events.ts). */
export interface NotifEvent {
  kind: NotifKind;
  params?: NotifParams;
  /**
   * A SQL expression giving a jsonb object merged over `params` inside the delivery statement (display names the
   * producer did not load: a primary-key subquery instead of a read of its own); null / missing rows add nothing.
   */
  paramsSql?: SQL;
  /** announcements only */
  title?: string | null;
  body?: string | null;
  /** in-app path opened on click */
  link?: string | null;
  /** ids of what it is about (stored, not sent to clients) */
  ref?: Record<string, unknown>;
  audience: Audience;
  /** makes the delivery idempotent (unique among notifications) */
  dedupeKey?: string | null;
  /** the user who caused it (default: the request's user); excluded from the audience unless excludeActor: false */
  actorId?: number | null;
}

/** One receipt created: the item as that user sees it. */
export interface Delivery {
  userId: number;
  item: NotificationItem;
}

/** A receipt created by a delivery statement, joined to its notification. */
export interface DeliveredRow {
  userId: number;
  id: number;
  kind: NotifKind;
  category: NotifCategory;
  severity: NotifSeverity;
  params: NotifParams;
  title: string | null;
  body: string | null;
  link: string | null;
  createdAt: Date | string;
}

/** A notifications row (+ the receipt's read_at) as the client sees it. */
export function toItem(r: Omit<DeliveredRow, 'userId'> & { readAt?: Date | string | null }): NotificationItem {
  const item: NotificationItem = {
    id: Number(r.id), kind: r.kind, category: r.category, severity: r.severity, params: r.params ?? {}, link: r.link ?? null,
    createdAt: toIso(r.createdAt)!, readAt: toIso(r.readAt ?? null),
  };
  if (r.kind === 'announcement') {
    item.title = r.title ?? null;
    item.body = r.body ?? null;
  }
  return item;
}

/** Group the delivered rows by notification (one item object shared by its recipients). */
export function toDeliveries(list: DeliveredRow[]): Delivery[] {
  const items = new Map<number, NotificationItem>();
  return list.map((r) => {
    let item = items.get(Number(r.id));
    if (!item) items.set(Number(r.id), (item = toItem(r)));
    return { userId: r.userId, item };
  });
}

/** The params column of an event: its JSON, merged with what `paramsSql` reads. */
export const paramsExpr = (ev: Pick<NotifEvent, 'params' | 'paramsSql'>): SQL => ev.paramsSql
  ? sql`(${JSON.stringify(ev.params ?? {})}::jsonb || coalesce(${ev.paramsSql}, '{}'::jsonb))`
  : sql`${JSON.stringify(ev.params ?? {})}::jsonb`;

/** Insert one event and its receipts on `conn` (a transaction / savepoint, or a pool for jobs). */
export async function deliver(conn: TenantConn, ev: NotifEvent, actorId: number | null = ev.actorId ?? null): Promise<Delivery[]> {
  const def = NOTIF_KINDS[ev.kind];
  const recipients = recipientsSql(ev.audience, def.category, actorId);
  if (!recipients) return [];
  const list = await rows<DeliveredRow>(conn, sql`
    with rcpt as materialized (${recipients}),
    n as (
      insert into notifications (kind, category, severity, params, title, body, link, ref, actor_id, dedupe_key)
      select ${ev.kind}, ${def.category}, ${def.severity}, ${paramsExpr(ev)}, ${ev.title ?? null}, ${ev.body ?? null},
        ${ev.link ?? null}, ${JSON.stringify(ev.ref ?? {})}::jsonb, ${actorId}::int, ${ev.dedupeKey ?? null}
      where exists (select 1 from rcpt)
      on conflict (dedupe_key) where dedupe_key is not null do nothing
      returning id, kind, category, severity, params, title, body, link, created_at
    ),
    r as (
      insert into notification_receipts (user_id, notification_id, category)
      select rcpt.id, n.id, n.category from n cross join rcpt
      on conflict do nothing
      returning user_id, notification_id
    )
    select r.user_id as "userId", n.id, n.kind, n.category, n.severity, n.params, n.title, n.body, n.link, n.created_at as "createdAt"
    from r join n on n.id = r.notification_id`);
  return toDeliveries(list);
}
