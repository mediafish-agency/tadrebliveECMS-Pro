/**
 * The in-app side of a subscription reminder (docs/SAAS-DESIGN.md §4.5): ONE `subscription.*` notification to the
 * center's owner(s) (`users.is_owner`, active), written into the center's database with the existing delivery
 * statement (modules/notifications/deliver.ts) and pushed to the live streams. Idempotent: the dedupe key makes a
 * second delivery a no-op, and then the first one's time is answered (a crash between this and the platform record
 * never sends twice). The center's pool is borrowed when it is open, else a one-connection pool of its own is used
 * and closed (the lifecycle never keeps an idle center's pool warm).
 *
 * Answers when the owner got it (`{ at }`), `no_owner` (the database answered: nobody to tell), or `error` (the
 * database could not be reached — the reminder is tried again at the next tick, nothing is recorded).
 */
import { Logger } from '@nestjs/common';
import type { NotifParams } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { baseConn, pg } from '../../db/pg.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { publish } from '../../modules/notifications/bus.js';
import { deliver } from '../../modules/notifications/deliver.js';
import type { SubscriptionNotifKind } from './reminder-plan.js';

const log = new Logger('Lifecycle');

export type OwnerDelivery = { at: Date } | 'no_owner' | 'error';

export interface OwnerNotification {
  kind: SubscriptionNotifKind;
  params: NotifParams;
  /** unique in the center's notifications (`sub:<key>`) */
  dedupeKey: string;
  ref?: Record<string, unknown>;
}

/** The in-app path of every subscription notification (the top-level route; /admin/subscription under the /admin base). */
export const SUBSCRIPTION_LINK = '/subscription';

/** Run `fn` on the center's database (its open pool, or a short-lived one-connection pool). */
async function withCenterDb<T>(t: Pick<TenantRecord, 'dbName'>, fn: (db: TenantConn) => Promise<T>): Promise<T> {
  const lease = tenantPools().leaseIfOpen(t.dbName);
  if (lease) {
    try {
      return await fn(lease.db as unknown as TenantConn);
    } finally {
      lease.release();
    }
  }
  const pool = new pg.Pool({
    ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000,
    application_name: 'ecms-lifecycle', query_timeout: 20_000,
  });
  guardPoolClients(pool, 'lifecycle', { dbName: t.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    return await fn(db as unknown as TenantConn);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/** Deliver one subscription notification to the center's owner(s) (see the file comment). */
export async function notifyOwners(t: Pick<TenantRecord, 'id' | 'dbName' | 'slug'>, n: OwnerNotification): Promise<OwnerDelivery> {
  try {
    return await withCenterDb(t, async (db) => {
      const owners = (await db.execute(sql`select id from users where is_owner and active order by id`)).rows as { id: number }[];
      if (!owners.length) return 'no_owner' as const;
      const deliveries = await deliver(db, {
        kind: n.kind, params: n.params, link: SUBSCRIPTION_LINK, ref: n.ref ?? {}, dedupeKey: n.dedupeKey,
        audience: { userIds: owners.map((o) => Number(o.id)), excludeActor: false },
      }, null);
      if (deliveries.length) {
        publish(t.id, deliveries);
        return { at: new Date() };
      }
      // already delivered by an earlier attempt: its time
      const prev = await db.execute(sql`select n.created_at as at from notifications n
        where n.dedupe_key = ${n.dedupeKey} and exists (select 1 from notification_receipts r where r.notification_id = n.id) limit 1`);
      const at = (prev.rows[0] as { at?: Date | string } | undefined)?.at;
      return at ? { at: new Date(at) } : ('no_owner' as const);
    });
  } catch (e) {
    log.warn({ msg: 'subscription reminder not delivered', tenant: t.slug, kind: n.kind, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
    return 'error';
  }
}
