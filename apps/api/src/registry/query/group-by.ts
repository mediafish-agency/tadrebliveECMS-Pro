import { sql, type SQL } from 'drizzle-orm';
import {
  OPS_BY_TYPE, addDays, type DateInterval, type Domain, type FieldDef, type GroupRow, type Lang, type Leaf,
} from '@ecms/shared';
import type { ModelBinding } from '../model-registry.js';
import { queryError } from './errors.js';
import { assertFieldVisible } from './field-access.js';
import { fieldDef, fieldExpr, m2oDisplayExpr, tableRef } from './fields.js';
import { dateBucketLabel, UNDEFINED_LABEL, valueLabel } from './labels.js';
import { TZ_SQL } from './leaf-values.js';
import { monthStart, yearStart } from './tokens.js';

export const MAX_GROUP_LEVELS = 2;
export const DEFAULT_GROUP_LIMIT = 200;
export const MAX_GROUP_LIMIT = 1000;

const INTERVALS: readonly DateInterval[] = ['day', 'week', 'month', 'year'];
const NUMERIC = new Set(['int', 'money', 'decimal']);
const NONE: ReadonlySet<string> = new Set();

export interface GroupLevel {
  field: string;
  f: FieldDef;
  interval?: DateInterval;
}

export interface AggSpec {
  field: string;
  fn: 'sum' | 'avg';
}

/**
 * Parse ['gradeId', 'joinDate:month'] → levels; only `groupBy` fields, intervals per field config. `hidden`
 * (field-access.ts): grouping by a field the user may not see is 403 field_forbidden.
 */
export function parseGroupBy(b: ModelBinding, specs: readonly string[], hidden: ReadonlySet<string> = NONE): GroupLevel[] {
  if (!specs.length || specs.length > MAX_GROUP_LEVELS) throw queryError('group_by_invalid', { max: MAX_GROUP_LEVELS });
  return specs.map((spec) => {
    const [field = '', rawInterval] = spec.split(':');
    assertFieldVisible(hidden, field);
    const f = fieldDef(b, field);
    if (!f || !f.groupBy || f.type === 'json' || f.type === 'tags') throw queryError('group_by_invalid', { field });
    const isDate = f.type === 'date' || f.type === 'datetime';
    if (!isDate) {
      if (rawInterval) throw queryError('group_by_invalid', { field, interval: rawInterval });
      return { field, f };
    }
    const allowed = Array.isArray(f.groupBy) ? f.groupBy : INTERVALS;
    const interval = (rawInterval ?? (allowed.includes('month') ? 'month' : allowed[0])) as DateInterval;
    if (!allowed.includes(interval)) throw queryError('group_by_invalid', { field, interval });
    return { field, f, interval };
  });
}

/**
 * Aggregates: requested `sums` (numeric fields only) or the fields marked `agg`. A field hidden from the user
 * (field-access.ts) is left out of the default ones, and asking for its sum is 403 field_forbidden.
 */
export function parseAggregates(b: ModelBinding, sums: readonly string[] | undefined, hidden: ReadonlySet<string> = NONE): AggSpec[] {
  if (sums) {
    return sums.map((field) => {
      assertFieldVisible(hidden, field);
      const f = fieldDef(b, field);
      if (!f || !NUMERIC.has(f.type)) throw queryError('field_unknown', { field });
      return { field, fn: f.agg === 'avg' ? 'avg' : 'sum' };
    });
  }
  return Object.entries(b.meta.fields)
    .filter(([k, f]) => f.agg && !f.virtual && fieldDef(b, k) && !hidden.has(k))
    .map(([field, f]) => ({ field, fn: f.agg === 'avg' ? 'avg' : 'sum' }));
}

/** Saturday-based week start of a date expression (Egypt). */
const satWeek = (d: SQL): SQL => sql`(${d} - ((extract(dow from ${d})::int + 1) % 7))`;

/** Bucket expression for a level (dates truncated in Africa/Cairo; datetimes converted first). */
export function groupKeyExpr(b: ModelBinding, level: GroupLevel): SQL {
  const expr = fieldExpr(b, level.field);
  if (!level.interval) return expr;
  const day = level.f.type === 'datetime' ? sql`((${expr}) at time zone ${TZ_SQL})::date` : sql`(${expr})::date`;
  switch (level.interval) {
    case 'day': return day;
    case 'week': return satWeek(day);
    case 'month': return sql`date_trunc('month', ${day})::date`;
    case 'year': return sql`date_trunc('year', ${day})::date`;
  }
}

const col = (name: string): SQL => sql`${sql.identifier('grp')}.${sql.identifier(name)}`;

/**
 * One round trip: group in a subquery (GROUP BY ordinals, so parameters never break grouping), then
 * label many2one keys with correlated subqueries and compute the grand total with a window.
 */
export function readGroupQuery(b: ModelBinding, levels: GroupLevel[], aggs: AggSpec[], where: SQL, limit: number): SQL {
  const inner: SQL[] = levels.map((l, i) => sql`${groupKeyExpr(b, l)} as ${sql.identifier(`k${i}`)}`);
  inner.push(sql`count(*)::int as ${sql.identifier('n')}`);
  aggs.forEach((a, i) => inner.push(sql`${sql.raw(a.fn)}(${fieldExpr(b, a.field)}) as ${sql.identifier(`s${i}`)}`));
  const groupBy = sql.raw(levels.map((_, i) => String(i + 1)).join(', '));

  const outer: SQL[] = levels.map((_, i) => col(`k${i}`));
  levels.forEach((l, i) => {
    if (l.f.type === 'many2one') outer.push(sql`${m2oDisplayExpr(b, l.field, col(`k${i}`))} as ${sql.identifier(`l${i}`)}`);
  });
  outer.push(col('n'));
  aggs.forEach((_, i) => outer.push(col(`s${i}`)));
  outer.push(sql`sum(${col('n')}) over () as ${sql.identifier('total')}`);

  const order = levels.map((l, i) => groupOrder(l, i));
  return sql`select ${sql.join(outer, sql`, `)} from (select ${sql.join(inner, sql`, `)} from ${tableRef(b, 't')} where ${where} group by ${groupBy}) ${sql.identifier('grp')} order by ${sql.join(order, sql`, `)} limit ${limit}`;
}

function groupOrder(l: GroupLevel, i: number): SQL {
  const k = col(`k${i}`);
  if (l.f.type === 'many2one') return sql`${sql.identifier(`l${i}`)} asc nulls last, ${k} asc`;
  if (l.f.type === 'selection' && l.f.options?.length) {
    return sql`array_position(${sql.param(l.f.options.map((o) => o.value))}::text[], ${k}::text) asc nulls last, ${k} asc nulls last`;
  }
  if (l.f.type === 'bool') return sql`${k} desc nulls last`;
  return sql`${k} asc nulls last`;
}

function bucketEnd(start: string, interval: DateInterval): string {
  switch (interval) {
    case 'day': return addDays(start, 1);
    case 'week': return addDays(start, 7);
    case 'month': return monthStart(start, 1);
    case 'year': return yearStart(start, 1);
  }
}

/** Domain selecting exactly one group's records (client ANDs it with its own domain to expand). */
export function levelDomain(l: GroupLevel, key: unknown): Leaf[] {
  if (key === null || key === undefined) {
    return [OPS_BY_TYPE[l.f.type].includes('not set') ? [l.field, 'not set'] : [l.field, '=', null]];
  }
  if (l.interval && typeof key === 'string') return [[l.field, '>=', key], [l.field, '<', bucketEnd(key, l.interval)]];
  return [[l.field, '=', key]];
}

function levelLabel(l: GroupLevel, key: unknown, display: unknown, lang: Lang): string {
  if (key === null || key === undefined) return UNDEFINED_LABEL[lang];
  if (l.f.type === 'many2one') return display === null || display === undefined ? `#${String(key)}` : String(display);
  if (l.interval) return dateBucketLabel(key, l.interval, lang);
  return valueLabel(l.f, key, lang);
}

/** Map a result row of readGroupQuery to the API GroupRow. */
export function mapGroupRow(levels: GroupLevel[], aggs: AggSpec[], row: Record<string, unknown>, lang: Lang): GroupRow {
  const key = levels.map((l, i) => normalizeKey(l, row[`k${i}`]));
  const leaves = levels.flatMap((l, i) => levelDomain(l, key[i]));
  const sums: Record<string, number> = {};
  aggs.forEach((a, i) => { sums[a.field] = Number(row[`s${i}`] ?? 0); });
  return {
    key,
    labels: levels.map((l, i) => levelLabel(l, key[i], row[`l${i}`], lang)),
    count: Number(row['n'] ?? 0),
    sums,
    domain: (leaves.length === 1 ? leaves[0]! : { and: leaves }) as Domain,
  };
}

function normalizeKey(l: GroupLevel, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (l.f.type === 'many2one' || l.f.type === 'int') return Number(v);
  return v;
}
