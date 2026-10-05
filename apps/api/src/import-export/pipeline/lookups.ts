import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { FieldDef } from '@ecms/shared';
import { cleanName, normalizeArabic, normalizeEgPhone } from '@ecms/shared';
import type { ModelBinding } from '../../registry/model-registry.js';
import type { TenantConn } from '../../db/types.js';

/**
 * Comparable form of a key column / value. Text-like keys compare Arabic-normalized through the
 * IMMUTABLE SQL `ecms_norm()` (same folding as `normalizeArabic`); phones compare as E.164; anything
 * else compares as its text representation.
 */
function keyForm(def: FieldDef | undefined): 'norm' | 'phone' | 'text' {
  if (!def || def.type === 'char' || def.type === 'text' || def.type === 'email') return 'norm';
  return def.type === 'phone' ? 'phone' : 'text';
}

export function keyExpr(col: PgColumn, def: FieldDef | undefined): SQL {
  const form = keyForm(def);
  return form === 'norm' ? sql`ecms_norm(${col}::text)` : sql`${col}::text`;
}

export function keyValue(def: FieldDef | undefined, v: unknown): string {
  const form = keyForm(def);
  const s = String(v);
  if (form === 'norm') return normalizeArabic(cleanName(s));
  if (form === 'phone') return normalizeEgPhone(s) ?? s;
  return s;
}

const anyOf = (expr: SQL, values: string[]): SQL => sql`${expr} = any(${sql.param(values)}::text[])`;

export type RelationHit = { id: number } | { error: 'not_found' | 'ambiguous' };

const valueAliasCache = new WeakMap<object, Map<string, string>>();
/** The target's importValueAliases keyed by the Arabic-normalized former spelling. */
function valueAliases(target: ModelBinding): Map<string, string> | null {
  const raw = target.meta.importValueAliases;
  if (!raw) return null;
  let m = valueAliasCache.get(raw);
  if (!m) valueAliasCache.set(raw, (m = new Map(Object.entries(raw).map(([from, to]) => [normalizeArabic(cleanName(from)), to]))));
  return m;
}

/**
 * Resolve many2one cell values with ONE query: rows of the target whose any lookup key matches,
 * then pick per value in key order (first key with exactly one hit wins; >1 hit = ambiguous).
 * A value that matches nothing is retried as its current spelling when the target lists it in
 * importValueAliases (old seeded names such as «تالتة ثانوي»). Archived targets are ignored.
 */
export async function resolveRelation(db: TenantConn, target: ModelBinding, keys: string[], rawValues: string[]): Promise<Map<string, RelationHit>> {
  const out = new Map<string, RelationHit>();
  const distinct = [...new Set(rawValues)];
  if (distinct.length === 0) return out;
  const cols = keys.map((k) => ({ key: k, col: target.allColumns[k], def: target.meta.fields[k] })).filter((c): c is { key: string; col: PgColumn; def: FieldDef } => !!c.col);
  if (cols.length === 0) {
    for (const v of distinct) out.set(v, { error: 'not_found' });
    return out;
  }
  const aliases = valueAliases(target);
  const aliasOf = (v: string): string | undefined => aliases?.get(normalizeArabic(cleanName(v)));
  const queried = [...new Set([...distinct, ...distinct.map(aliasOf).filter((a): a is string => !!a)])];
  const selects = cols.map((c, i) => sql`${keyExpr(c.col, c.def)} as ${sql.raw(`k${i}`)}`);
  const conds = cols.map((c) => anyOf(keyExpr(c.col, c.def), queried.map((v) => keyValue(c.def, v))));
  const activeCol = target.allColumns['active'];
  const where = activeCol ? sql`(${sql.join(conds, sql` or `)}) and ${activeCol} = true` : sql.join(conds, sql` or `);
  const idCol = target.allColumns['id']!;
  const res = await db.execute(sql`select ${idCol} as id, ${sql.join(selects, sql`, `)} from ${target.table} where ${where}`);
  const rows = res.rows as Record<string, unknown>[];

  const pick = (v: string): RelationHit => {
    for (let i = 0; i < cols.length; i++) {
      const want = keyValue(cols[i]!.def, v);
      const ids = new Set(rows.filter((r) => r[`k${i}`] === want).map((r) => Number(r['id'])));
      if (ids.size === 1) return { id: [...ids][0]! };
      if (ids.size > 1) return { error: 'ambiguous' };
    }
    return { error: 'not_found' };
  };
  for (const v of distinct) {
    let hit = pick(v);
    const alias = 'error' in hit && hit.error === 'not_found' ? aliasOf(v) : undefined;
    if (alias) hit = pick(alias);
    out.set(v, hit);
  }
  return out;
}

/** Stable string identity of an upsert-key tuple (normalized like the SQL side). */
export function tupleKey(binding: ModelBinding, keyFields: string[], values: Record<string, unknown>): string | null {
  const parts: string[] = [];
  for (const k of keyFields) {
    const v = values[k];
    if (v == null || v === '') return null;
    parts.push(keyValue(binding.meta.fields[k], v));
  }
  return JSON.stringify(parts);
}

/**
 * Find existing records for the given upsert-key tuples with ONE query (superset by per-field
 * ANY(), exact tuple match in JS). Returns tupleKey → ids (more than one id = ambiguous match).
 */
export async function findExisting(db: TenantConn, binding: ModelBinding, keyFields: string[], tuples: Record<string, unknown>[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (tuples.length === 0 || keyFields.length === 0) return out;
  const cols = keyFields.map((k) => ({ key: k, col: binding.allColumns[k]!, def: binding.meta.fields[k] }));
  const conds = cols.map((c) => anyOf(keyExpr(c.col, c.def), [...new Set(tuples.map((t) => keyValue(c.def, t[c.key])))]));
  const selects = cols.map((c, i) => sql`${keyExpr(c.col, c.def)} as ${sql.raw(`k${i}`)}`);
  const idCol = binding.allColumns['id']!;
  const res = await db.execute(sql`select ${idCol} as id, ${sql.join(selects, sql`, `)} from ${binding.table} where ${sql.join(conds, sql` and `)}`);
  for (const r of res.rows as Record<string, unknown>[]) {
    const key = JSON.stringify(cols.map((_, i) => String(r[`k${i}`])));
    out.set(key, [...(out.get(key) ?? []), Number(r['id'])]);
  }
  return out;
}
