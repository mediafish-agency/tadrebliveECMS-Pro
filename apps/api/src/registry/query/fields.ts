import { getTableName, sql, type SQL } from 'drizzle-orm';
import { alias, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import type { FieldDef } from '@ecms/shared';
import { getBinding, type ModelBinding } from '../model-registry.js';
import { queryError } from './errors.js';

/**
 * Column references for engine queries. Every identifier that reaches SQL comes from here, i.e. from the
 * registry binding (never from client input). The base table is always aliased `t` so that trusted
 * computed-field SQL (`FieldDef.sql`) can reference it.
 */
export const BASE_ALIAS = 't';
const REL_ALIAS = 'r';

/** Pseudo field definition for the primary key (filterable/sortable everywhere). */
export const ID_FIELD: FieldDef = { type: 'int', label: { ar: 'الرقم', en: 'ID' }, readonly: true, sort: true, filter: true };

interface AliasedTable {
  table: PgTable;
  columns: Record<string, PgColumn>;
}

const aliasCache = new Map<string, AliasedTable>();

function aliased(b: ModelBinding, name: string): AliasedTable {
  const key = `${b.meta.scope}:${b.meta.name}:${name}`;
  let hit = aliasCache.get(key);
  if (!hit) {
    const table = alias(b.table, name) as unknown as PgTable;
    hit = { table, columns: table as unknown as Record<string, PgColumn> };
    aliasCache.set(key, hit);
  }
  return hit;
}

/** The base table aliased as `t` (use with `.from()`). */
export const baseTable = (b: ModelBinding): PgTable => aliased(b, BASE_ALIAS).table;

/** `"students" "r"` — a FROM item for raw subqueries. */
export function tableRef(b: ModelBinding, aliasName: string): SQL {
  return sql`${sql.identifier(getTableName(b.table))} ${sql.identifier(aliasName)}`;
}

/** Column of the `t` alias by TS property name (id, active, searchText, stored fields). */
export function baseColumn(b: ModelBinding, key: string): PgColumn {
  const col = aliased(b, BASE_ALIAS).columns[key];
  if (!col || !(key in b.allColumns)) throw queryError('field_unknown', { field: key });
  return col;
}

export const hasColumn = (b: ModelBinding, key: string): boolean => key in b.allColumns;

/** Registry field (or the `id` pseudo field). Virtual import-only fields do not exist for queries. */
export function fieldDef(b: ModelBinding, key: string): FieldDef | undefined {
  if (key === 'id') return ID_FIELD;
  if (!Object.prototype.hasOwnProperty.call(b.meta.fields, key)) return undefined;
  const f = b.meta.fields[key];
  return f && !f.virtual ? f : undefined;
}

export function requireField(b: ModelBinding, key: unknown): FieldDef {
  const f = typeof key === 'string' ? fieldDef(b, key) : undefined;
  if (!f) throw queryError('field_unknown', { field: typeof key === 'string' ? key : String(key) });
  return f;
}

/** SQL expression of a field on `t`: the aliased column, or the trusted computed SQL wrapped in parens. */
export function fieldExpr(b: ModelBinding, key: string): SQL {
  const f = requireField(b, key);
  if (f.sql) return sql.raw(`(${f.sql})`);
  return sql`${baseColumn(b, key)}`;
}

/** Selectable expression: the column itself for stored fields (keeps Drizzle decoders), SQL for computed. */
export function selectExpr(b: ModelBinding, key: string): PgColumn | SQL {
  const f = requireField(b, key);
  return f.sql ? sql.raw(`(${f.sql})`) : baseColumn(b, key);
}

/**
 * The trusted SQL of a COMPUTED display field of the related model (e.g. `saas-plan.nameAr` = `(t.name ->> 'ar')`), or
 * null when the display is a stored column (or `id`). Computed SQL is written on the base alias `t`.
 */
function computedDisplaySql(target: ModelBinding, display: string): string | null {
  if (display === 'id' || target.columns[display] || target.allColumns[display]) return null;
  const f = target.meta.fields[display];
  return f?.sql && !f.virtual ? f.sql : null;
}

export function relationTarget(b: ModelBinding, key: string): { target: ModelBinding; display: string } {
  const f = requireField(b, key);
  const rel = f.relation;
  const target = rel ? getBinding(rel.model, b.meta.scope) : undefined;
  if (!rel || !target) throw queryError('field_unknown', { field: key });
  const known = rel.display === 'id' || !!target.columns[rel.display] || !!target.allColumns[rel.display] || computedDisplaySql(target, rel.display) !== null;
  return { target, display: known ? rel.display : 'id' };
}

/** Display column of the related record (aliased `r`), as text. */
function relDisplay(target: ModelBinding, display: string): SQL {
  const col = aliased(target, REL_ALIAS).columns[display];
  return sql`${col}::text`;
}

function relId(target: ModelBinding): SQL {
  return sql`${aliased(target, REL_ALIAS).columns['id']}`;
}

/**
 * `(id, v)` rows of the related table with a computed display `v`, as a derived table `d`: the computed SQL keeps its
 * own `t` inside, and a correlation outside (`d.id = <outer t.field>`) still reaches the OUTER query's `t`.
 */
function computedDisplayRows(target: ModelBinding, computed: string): SQL {
  return sql`(select ${aliased(target, BASE_ALIAS).columns['id']} as id, (${sql.raw(computed)})::text as v from ${tableRef(target, BASE_ALIAS)}) d`;
}

/** Correlated subquery returning the display name of a many2one value (`idExpr` defaults to the field itself). */
export function m2oDisplayExpr(b: ModelBinding, key: string, idExpr: SQL = fieldExpr(b, key)): SQL {
  const { target, display } = relationTarget(b, key);
  const computed = computedDisplaySql(target, display);
  if (computed) return sql`(select d.v from ${computedDisplayRows(target, computed)} where d.id = ${idExpr})`;
  return sql`(select ${relDisplay(target, display)} from ${tableRef(target, REL_ALIAS)} where ${relId(target)} = ${idExpr})`;
}

/**
 * Correlated subquery returning the related record's photo path when its model declares one (ModelDef.avatar: a user's
 * «الصورة الشخصية»), else null — the API sends it as `M2O.avatar` beside the display (one indexed lookup per row).
 */
export function m2oAvatarExpr(b: ModelBinding, key: string, idExpr: SQL = fieldExpr(b, key)): SQL | null {
  const { target } = relationTarget(b, key);
  const field = target.meta.avatar;
  if (!field || !target.allColumns[field]) return null;
  return sql`(select ${relDisplay(target, field)} from ${tableRef(target, REL_ALIAS)} where ${relId(target)} = ${idExpr})`;
}

/** Correlated subquery returning one column of the related record as text (export keys mode). */
export function m2oColumnExpr(b: ModelBinding, key: string, column: string, idExpr: SQL = fieldExpr(b, key)): SQL {
  const { target } = relationTarget(b, key);
  if (column !== 'id' && !target.allColumns[column]) return m2oDisplayExpr(b, key, idExpr);
  return sql`(select ${relDisplay(target, column)} from ${tableRef(target, REL_ALIAS)} where ${relId(target)} = ${idExpr})`;
}

/** `<field> in (select r.id from target r where <cond(display)>)` — e.g. many2one ilike on the display name. */
export function m2oMatch(b: ModelBinding, key: string, cond: (display: SQL) => SQL): SQL {
  const { target, display } = relationTarget(b, key);
  const computed = computedDisplaySql(target, display);
  if (computed) return sql`${fieldExpr(b, key)} in (select d.id from ${computedDisplayRows(target, computed)} where ${cond(sql`d.v`)})`;
  return sql`${fieldExpr(b, key)} in (select ${relId(target)} from ${tableRef(target, REL_ALIAS)} where ${cond(relDisplay(target, display))})`;
}
