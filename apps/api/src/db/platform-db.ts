/**
 * Control-plane database (ecms_platform): one small process-wide pool (max 5; docs/SAAS-DESIGN.md §8.2 connection
 * budget). Used by the tenancy resolver, auth (platform admins), provisioning, the CLIs and, from the sales program on,
 * every platform engine write, the commerce / CMS services and their jobs (runInPlatformTx).
 * Every connection carries an 'error' listener (see guardPoolClients), so a connection dropped inside a
 * transaction rejects that query instead of crashing the process.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { env } from '../config/env.js';
import { baseConn, pg } from './pg.js';
import * as platformSchema from './platform.schema.js';
import { guardPoolClients } from './tenant-pools.js';
import type { PlatformDb } from './types.js';

export const PLATFORM_POOL_MAX = 5;

interface PlatformHandle {
  pool: pg.Pool;
  db: PlatformDb;
}

let handle: PlatformHandle | null = null;

function open(): PlatformHandle {
  const pool = new pg.Pool({
    ...baseConn(),
    database: env().PLATFORM_DB,
    max: PLATFORM_POOL_MAX,
    idleTimeoutMillis: 120_000,
    connectionTimeoutMillis: 8_000,
    keepAlive: true,
    application_name: 'ecms-platform',
  });
  guardPoolClients(pool, 'platform'); // pool AND per-connection 'error' listeners: a dropped connection must not crash the API
  return { pool, db: drizzle({ client: pool, schema: platformSchema, casing: 'snake_case' }) };
}

export function platformPool(): pg.Pool {
  handle ??= open();
  return handle.pool;
}

export function platformDb(): PlatformDb {
  handle ??= open();
  return handle.db;
}

/** Close the platform pool (graceful shutdown, end of CLI). Safe to call twice. */
export async function closePlatformDb(): Promise<void> {
  const h = handle;
  handle = null;
  if (h) await h.pool.end().catch(() => undefined);
}

/** Open a dedicated (non-pooled) client to `database`; always ended afterwards. */
export async function withClient<T>(database: string, appName: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ ...baseConn(), database, application_name: appName });
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}
