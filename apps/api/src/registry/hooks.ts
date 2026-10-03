import type { TenantConn } from '../db/types.js';

export type Values = Record<string, unknown>;
export type Row = Values & { id: number };

/**
 * Per-model business hooks, called by the generic engine (CRUD + bulk) AND by import.
 * All hooks run inside the same transaction as the write (`tx`). Domain modules register
 * them in `onModuleInit()` via registerHooks('student', {...}).
 */
export interface ModelHooks {
  /** Return the (possibly modified) values to insert, e.g. assign `code` from a sequence. */
  beforeCreate?(values: Values, tx: TenantConn): Promise<Values> | Values;
  afterCreate?(row: Row, tx: TenantConn): Promise<void> | void;
  beforeUpdate?(id: number, values: Values, tx: TenantConn): Promise<Values> | Values;
  afterUpdate?(row: Row, changed: Values, tx: TenantConn): Promise<void> | void;
  beforeDelete?(ids: number[], tx: TenantConn): Promise<void> | void;
  /** Import only: handle virtual (import-only) fields after the row was created/updated. */
  afterImportRow?(row: Row, virtuals: Values, tx: TenantConn): Promise<void> | void;
}

const registry = new Map<string, ModelHooks>();

export function registerHooks(model: string, hooks: ModelHooks): void {
  registry.set(model, { ...(registry.get(model) ?? {}), ...hooks });
}

export function getHooks(model: string): ModelHooks {
  return registry.get(model) ?? {};
}
