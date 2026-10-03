import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { nextSequence } from '../db/sequences.js';
import { getHooks, type Values } from './hooks.js';
import { sqlAnd } from './query/domain-compiler.js';
import { baseColumn, baseTable, hasColumn } from './query/fields.js';
import { securityWhere } from './query/where.js';
import type { EngineScope } from './scope.js';
import { diffChanges, sameValue, writeAudit, type AuditEntry } from './write/audit.js';

type Row = Values & { id: number };

/** Models whose `code` is assigned from the gapless `sequences` counter when the caller leaves it empty. */
const CODE_SEQUENCES: Readonly<Record<string, string>> = { student: 'student', group: 'group', teacher: 'teacher' };

const idCol = (w: EngineScope): PgColumn => w.binding.allColumns['id']!;
const idsParam = (ids: number[]): SQL => sql`${sql.param(ids)}::int[]`;

/** updatedAt/updatedBy/createdBy stamps for tables that have them (by-user stamps on tenant tables only). */
function stamps(w: EngineScope, mode: 'create' | 'update'): Values {
  const b = w.binding;
  const out: Values = {};
  if (hasColumn(b, 'updatedAt')) out['updatedAt'] = new Date();
  if (w.kind === 'tenant') {
    if (hasColumn(b, 'updatedBy')) out['updatedBy'] = w.user.id;
    if (mode === 'create' && hasColumn(b, 'createdBy')) out['createdBy'] = w.user.id;
  }
  return out;
}

/**
 * Lock rows visible to the user (baseDomain/record rules) FOR UPDATE and return their stored values
 * for `keys` (used for diffs/audit). Missing ids are simply absent from the map.
 */
export async function lockRows(w: EngineScope, ids: number[], keys: string[]): Promise<Map<number, Row>> {
  const b = w.binding;
  const sel: Record<string, PgColumn> = { id: baseColumn(b, 'id') };
  for (const k of keys) if (b.columns[k] || (k === 'active' && hasColumn(b, k))) sel[k] = baseColumn(b, k);
  const where = sqlAnd([sql`${baseColumn(b, 'id')} = any(${idsParam(ids)})`, securityWhere(b, w.env, w.user)]);
  const rows = await w.conn.select(sel).from(baseTable(b)).where(where).for('update');
  return new Map(rows.map((r) => [Number(r['id']), { ...r, id: Number(r['id']) } as Row]));
}

async function withSequenceCode(w: EngineScope, values: Values): Promise<Values> {
  const seq = CODE_SEQUENCES[w.binding.meta.name];
  if (w.kind !== 'tenant' || !seq || !hasColumn(w.binding, 'code') || values['code']) return values;
  const [code] = await nextSequence(w.conn, seq, 1);
  return { ...values, code };
}

/** Insert one record inside the write tx: beforeCreate → code → insert → afterCreate → audit. */
export async function insertRecord(w: EngineScope, values: Values): Promise<number> {
  const b = w.binding;
  const hooks = getHooks(b.meta.name);
  let vals = hooks.beforeCreate ? await hooks.beforeCreate({ ...values }, w.conn) : values;
  vals = await withSequenceCode(w, vals);
  const [row] = await w.conn.insert(b.table).values({ ...vals, ...stamps(w, 'create') }).returning({ id: idCol(w) });
  const id = Number(row!.id);
  await hooks.afterCreate?.({ ...vals, id }, w.conn);
  await writeAudit(w, [{ recordId: id, action: 'create', changes: diffChanges(null, vals) }]);
  return id;
}

/** Update one locked record: beforeUpdate → diff → update → afterUpdate → audit. Returns false when nothing changed. */
export async function updateRecord(w: EngineScope, old: Row, values: Values): Promise<boolean> {
  const b = w.binding;
  const hooks = getHooks(b.meta.name);
  const vals = hooks.beforeUpdate ? await hooks.beforeUpdate(old.id, { ...values }, w.conn) : values;
  const changed: Values = {};
  for (const [k, v] of Object.entries(vals)) if (!(k in old) || !sameValue(old[k], v)) changed[k] = v;
  if (!Object.keys(changed).length) return false;
  await w.conn.update(b.table).set({ ...changed, ...stamps(w, 'update') }).where(sql`${idCol(w)} = ${old.id}`);
  await hooks.afterUpdate?.({ ...old, ...changed, id: old.id }, changed, w.conn);
  await writeAudit(w, [{ recordId: old.id, action: 'update', changes: diffChanges(old, changed) }]);
  return true;
}

/** Archive (active=false) or restore records; returns ids actually changed. */
export async function setActive(w: EngineScope, ids: number[], active: boolean): Promise<number[]> {
  if (!ids.length) return [];
  const b = w.binding;
  const activeCol = b.allColumns['active']!;
  const rows = await w.conn.update(b.table)
    .set({ active, ...stamps(w, 'update') })
    .where(sql`${idCol(w)} = any(${idsParam(ids)}) and ${activeCol} = ${!active}`)
    .returning({ id: idCol(w) });
  const changed = rows.map((r) => Number(r.id));
  const entries: AuditEntry[] = changed.map((id) => ({
    recordId: id, action: active ? 'update' : 'archive', changes: { active: [!active, active] },
  }));
  await writeAudit(w, entries);
  return changed;
}

/** Hard delete: beforeDelete hook, delete, audit. FK violations surface as pg 23503 (mapped by the caller). */
export async function deleteRecords(w: EngineScope, ids: number[]): Promise<number[]> {
  if (!ids.length) return [];
  const b = w.binding;
  await getHooks(b.meta.name).beforeDelete?.(ids, w.conn);
  const rows = await w.conn.delete(b.table).where(sql`${idCol(w)} = any(${idsParam(ids)})`).returning({ id: idCol(w) });
  const deleted = rows.map((r) => Number(r.id));
  await writeAudit(w, deleted.map((id) => ({ recordId: id, action: 'delete', changes: null })));
  return deleted;
}
