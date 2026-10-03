import type { NodePgDatabase, NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type * as tenantSchema from './tenant.schema.js';
import type * as platformSchema from './platform.schema.js';

export type TenantSchema = typeof tenantSchema;
export type PlatformSchema = typeof platformSchema;

/** A tenant database handle (pool-backed). */
export type TenantDb = NodePgDatabase<TenantSchema>;
/** Either a tenant pool handle or an open transaction — use this in services. */
export type TenantConn = PgDatabase<NodePgQueryResultHKT, TenantSchema>;
export type PlatformDb = NodePgDatabase<PlatformSchema>;
export type PlatformConn = PgDatabase<NodePgQueryResultHKT, PlatformSchema>;

export type TenantRecord = typeof platformSchema.tenants.$inferSelect;
