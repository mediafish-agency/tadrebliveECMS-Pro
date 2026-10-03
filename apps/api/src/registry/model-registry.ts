import { NotFoundException } from '@nestjs/common';
import { getTableColumns } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { MODELS, PLATFORM_MODELS, type ModelDef } from '@ecms/shared';
import * as tenantSchema from '../db/tenant.schema.js';
import * as platformSchema from '../db/platform.schema.js';
import { maybeCtx } from '../core/tenancy/tenant-context.js';

/** Binds a shared ModelDef (registry) to its Drizzle table. Field keys == Drizzle TS property names. */
export interface ModelBinding {
  meta: ModelDef;
  table: PgTable;
  /** Stored (non-computed, non-virtual) field columns by field key. */
  columns: Record<string, PgColumn>;
  /** Every column of the table by TS property name (includes id, active, searchText, ...). */
  allColumns: Record<string, PgColumn>;
}

function bind(meta: ModelDef): ModelBinding {
  const schema = (meta.scope === 'platform' ? platformSchema : tenantSchema) as unknown as Record<string, PgTable>;
  const table = schema[meta.table];
  if (!table) throw new Error(`registry: table export '${meta.table}' not found for model '${meta.name}'`);
  const allColumns = getTableColumns(table) as Record<string, PgColumn>;
  const columns: Record<string, PgColumn> = {};
  for (const [key, f] of Object.entries(meta.fields)) {
    if (f.sql || f.virtual) continue;
    const col = allColumns[key];
    if (!col) throw new Error(`registry: field '${meta.name}.${key}' has no column '${key}' in table '${meta.table}'`);
    columns[key] = col;
  }
  return { meta, table, columns, allColumns };
}

const tenantBindings = new Map<string, ModelBinding>();
const platformBindings = new Map<string, ModelBinding>();
for (const m of Object.values(MODELS)) tenantBindings.set(m.name, bind(m));
for (const m of Object.values(PLATFORM_MODELS)) platformBindings.set(m.name, bind(m));

export function getBinding(name: string, scope: 'tenant' | 'platform' = 'tenant'): ModelBinding | undefined {
  return (scope === 'tenant' ? tenantBindings : platformBindings).get(name);
}

/** Binding for the current request's host kind (tenant vs platform); 404 when unknown. */
export function bindingFor(name: string): ModelBinding {
  const scope = maybeCtx()?.kind === 'platform' ? 'platform' : 'tenant';
  const b = getBinding(name, scope);
  if (!b) throw new NotFoundException({ code: 'model_not_found', details: { model: name } });
  return b;
}

export function allBindings(scope: 'tenant' | 'platform' = 'tenant'): ModelBinding[] {
  return [...(scope === 'tenant' ? tenantBindings : platformBindings).values()];
}
