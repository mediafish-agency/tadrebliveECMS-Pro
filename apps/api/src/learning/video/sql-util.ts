/** Raw SQL helpers for both connections (L-V1): the platform's (jobs, workers, usage) and a center's. */
import type { SQL } from 'drizzle-orm';
import type { PlatformConn, TenantConn } from '../../db/types.js';

export type AnyConn = PlatformConn | TenantConn;

/** Every row of a query. */
export async function all<T>(conn: AnyConn, query: SQL): Promise<T[]> {
  return (await (conn as PlatformConn).execute(query)).rows as T[];
}

/** The first row of a query (undefined when none). */
export async function first<T>(conn: AnyConn, query: SQL): Promise<T | undefined> {
  return (await all<T>(conn, query))[0];
}

/** Rows a statement changed. */
export async function exec(conn: AnyConn, query: SQL): Promise<number> {
  return (await (conn as PlatformConn).execute(query)).rowCount ?? 0;
}
