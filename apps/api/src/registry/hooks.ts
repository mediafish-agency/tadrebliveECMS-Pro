import type { PlatformConn, TenantConn } from '../db/types.js';

export type Values = Record<string, unknown>;
export type Row = Values & { id: number };

/** The transaction a hook runs in: a center's (tenant models) or the platform DB's (platform models). */
export type HookConn = TenantConn | PlatformConn;

/**
 * Per-model business hooks, called by the generic engine (CRUD + bulk) AND by import.
 * All hooks run inside the same transaction as the write (`tx`): runInTx() for tenant models, runInPlatformTx() for
 * platform models (registry/scope.ts inWriteTx). Domain modules register them in `onModuleInit()` via
 * registerHooks('student', {...}) — typed `TenantConn` by default — or, for a platform model,
 * registerHooks<PlatformConn>('saas-plan', {...}).
 */
export interface ModelHooks<C extends HookConn = TenantConn> {
  /** Return the (possibly modified) values to insert, e.g. assign `code` from a sequence. */
  beforeCreate?(values: Values, tx: C): Promise<Values> | Values;
  afterCreate?(row: Row, tx: C): Promise<void> | void;
  beforeUpdate?(id: number, values: Values, tx: C): Promise<Values> | Values;
  afterUpdate?(row: Row, changed: Values, tx: C): Promise<void> | void;
  beforeDelete?(ids: number[], tx: C): Promise<void> | void;
  /** Import only: handle virtual (import-only) fields after the row was created/updated. */
  afterImportRow?(row: Row, virtuals: Values, tx: C): Promise<void> | void;
}

const registry = new Map<string, ModelHooks<HookConn>>();

export function registerHooks<C extends HookConn = TenantConn>(model: string, hooks: ModelHooks<C>): void {
  // the stored hooks are called with the scope's connection, which is a C for every model registered as C
  registry.set(model, { ...(registry.get(model) ?? {}), ...(hooks as ModelHooks<HookConn>) });
}

export function getHooks(model: string): ModelHooks<HookConn> {
  return registry.get(model) ?? {};
}
