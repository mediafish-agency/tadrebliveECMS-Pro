/** OWNER: M1. Small SQL helpers of the Meta core (the Cairo day, the daily count). */
import { sql, type SQL } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';

/** The start of the current Cairo day as a timestamptz (the daily cap's day). */
export const CAIRO_DAY_START: SQL = sql`(date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo')`;

/** Messages Meta accepted from this center through the API today (Cairo): sent outbox rows, read receipts excluded. */
export async function waSentToday(conn: TenantConn): Promise<number> {
  const r = await conn.execute(sql`select count(*)::int as n from wa_outbox where status = 'sent' and kind <> 'read' and sent_at >= ${CAIRO_DAY_START}`);
  return Number((r.rows[0] as { n?: number } | undefined)?.n ?? 0);
}

/** The first row of a query result, typed. */
export async function first<T>(conn: TenantConn, q: SQL): Promise<T | undefined> {
  const r = await conn.execute(q);
  return r.rows[0] as T | undefined;
}

/** All rows of a query result, typed. */
export async function all<T>(conn: TenantConn, q: SQL): Promise<T[]> {
  const r = await conn.execute(q);
  return r.rows as T[];
}
