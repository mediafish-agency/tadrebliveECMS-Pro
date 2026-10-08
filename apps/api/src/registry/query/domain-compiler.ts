import { sql, type SQL } from 'drizzle-orm';
import {
  DOMAIN_LIMITS, OPS_BY_TYPE, escapeLike, normalizeArabic, toLocalEgPhone,
  type Domain, type FieldDef, type Op,
} from '@ecms/shared';
import type { ModelBinding } from '../model-registry.js';
import { queryError } from './errors.js';
import { fieldForbidden } from './field-access.js';
import { fieldExpr, m2oMatch, requireField } from './fields.js';
import { bindValue, coerceScalar, isDateOnly, resolveTokens, type Scalar } from './leaf-values.js';
import { isRangeName, isToken, resolveRange, type QueryEnv } from './tokens.js';

const ALL_OPS: ReadonlySet<string> = new Set<Op>([
  '=', '!=', '>', '>=', '<', '<=', 'in', 'not in', 'ilike', 'not ilike', 'between', 'set', 'not set', 'range',
]);
const TEXTUAL = new Set(['char', 'text', 'email', 'phone', 'nid']);

export const TRUE = sql`true`;
export const FALSE = sql`false`;

/** AND of the given parts (undefined parts skipped); `true` when empty. */
export function sqlAnd(parts: (SQL | undefined)[]): SQL {
  const list = parts.filter((p): p is SQL => !!p);
  if (!list.length) return TRUE;
  if (list.length === 1) return list[0]!;
  return sql`(${sql.join(list, sql` and `)})`;
}

/** OR of the given parts; `false` when empty. */
export function sqlOr(parts: SQL[]): SQL {
  if (!parts.length) return FALSE;
  if (parts.length === 1) return parts[0]!;
  return sql`(${sql.join(parts, sql` or `)})`;
}

interface Walk {
  b: ModelBinding;
  env: QueryEnv;
  leaves: number;
  /** fields the user may not see (field-access.ts): a leaf on one is 403 field_forbidden */
  hidden?: ReadonlySet<string>;
}

/**
 * Compile a client domain into a parameterized SQL predicate on the base alias `t`.
 * Column references come ONLY from the registry binding; every value is a bound parameter.
 * Enforces DOMAIN_LIMITS (depth, leaves, values per list) and OPS_BY_TYPE per field. `hidden`: the client domain of a
 * user who may not see some fields (field-access.ts) — a leaf on one is 403 field_forbidden (security domains are
 * compiled without it).
 */
export function compileDomain(b: ModelBinding, domain: unknown, env: QueryEnv, hidden?: ReadonlySet<string>): SQL {
  if (domain === undefined || domain === null) return TRUE;
  return node({ b, env, leaves: 0, hidden }, domain, 1);
}

function node(w: Walk, d: unknown, depth: number): SQL {
  if (depth > DOMAIN_LIMITS.depth) throw queryError('domain_too_deep', { max: DOMAIN_LIMITS.depth });
  if (Array.isArray(d) && (d.length === 0 || typeof d[0] !== 'string')) {
    // Tolerated shorthand: a list of domains is an implicit AND (`[]` = no condition).
    return sqlAnd(d.map((x) => node(w, x, depth + 1)));
  }
  if (Array.isArray(d)) {
    w.leaves += 1;
    if (w.leaves > DOMAIN_LIMITS.leaves) throw queryError('domain_too_many_leaves', { max: DOMAIN_LIMITS.leaves });
    return leaf(w, d);
  }
  if (!d || typeof d !== 'object') throw queryError('domain_invalid');
  const keys = Object.keys(d);
  if (keys.length !== 1) throw queryError('domain_invalid');
  const obj = d as Record<string, unknown>;
  if ('and' in obj || 'or' in obj) {
    const list = obj['and'] ?? obj['or'];
    if (!Array.isArray(list)) throw queryError('domain_invalid');
    const parts = list.map((x) => node(w, x, depth + 1));
    return 'and' in obj ? sqlAnd(parts) : sqlOr(parts);
  }
  if ('not' in obj) return sql`not (${node(w, obj['not'], depth + 1)})`;
  throw queryError('domain_invalid');
}

function leaf(w: Walk, d: unknown[]): SQL {
  if (d.length < 2 || d.length > 3 || typeof d[0] !== 'string' || typeof d[1] !== 'string') throw queryError('domain_invalid');
  const [key, op, raw] = d as [string, string, unknown];
  const f = requireField(w.b, key);
  if (w.hidden?.has(key)) throw fieldForbidden(key);
  if (!ALL_OPS.has(op) || !OPS_BY_TYPE[f.type].includes(op as Op)) throw queryError('op_not_allowed', { field: key, op });
  return compileLeaf(w, key, f, op as Op, raw);
}

function compileLeaf(w: Walk, key: string, f: FieldDef, op: Op, raw: unknown): SQL {
  const expr = fieldExpr(w.b, key);
  switch (op) {
    case 'set':
    case 'not set':
      return isSet(f, expr, op === 'set');
    case 'ilike':
    case 'not ilike':
      return ilike(w.b, key, f, expr, raw, op === 'not ilike');
    case 'range':
      return range(f, expr, raw, w.env, key);
    case 'between':
      return between(f, expr, raw, w.env, key);
    case 'in':
    case 'not in':
      return inList(f, expr, raw, w.env, key, op === 'not in');
    default:
      return compare(f, expr, op, raw, w.env, key);
  }
}

function compare(f: FieldDef, expr: SQL, op: Op, raw: unknown, env: QueryEnv, key: string): SQL {
  const resolved = resolveTokens(raw, env);
  if (resolved === null || resolved === undefined) {
    // An identity token that does not apply to this user ($teacher_id for a non-teacher) matches nothing.
    if (isToken(raw)) return op === '!=' ? TRUE : FALSE;
    if (op === '=') return sql`${expr} is null`;
    if (op === '!=') return sql`${expr} is not null`;
    throw queryError('value_invalid', { field: key, value: null });
  }
  const v = coerceScalar(key, f, resolved);
  if (f.type === 'datetime' && isDateOnly(v)) {
    // Whole Cairo days: `<= d` and `> d` include/exclude the full day d.
    switch (op) {
      case '>=': return sql`${expr} >= ${bindValue(f, v)}`;
      case '<': return sql`${expr} < ${bindValue(f, v)}`;
      case '<=': return sql`${expr} < ${bindValue(f, v, 1)}`;
      case '>': return sql`${expr} >= ${bindValue(f, v, 1)}`;
      default: break;
    }
  }
  const p = bindValue(f, v);
  switch (op) {
    case '=': return sql`${expr} = ${p}`;
    case '!=': return sql`${expr} is distinct from ${p}`;
    case '>': return sql`${expr} > ${p}`;
    case '>=': return sql`${expr} >= ${p}`;
    case '<': return sql`${expr} < ${p}`;
    case '<=': return sql`${expr} <= ${p}`;
    default: throw queryError('op_not_allowed', { field: key, op });
  }
}

function listValues(f: FieldDef, raw: unknown, env: QueryEnv, key: string): Scalar[] {
  const arr = Array.isArray(raw) ? raw : [raw];
  if (arr.length > DOMAIN_LIMITS.inValues) throw queryError('domain_too_many_values', { field: key, max: DOMAIN_LIMITS.inValues });
  const resolved = resolveTokens(arr, env) as unknown[];
  return resolved.filter((v) => v !== null && v !== undefined).map((v) => coerceScalar(key, f, v));
}

function inList(f: FieldDef, expr: SQL, raw: unknown, env: QueryEnv, key: string, negate: boolean): SQL {
  const values = listValues(f, raw, env, key);
  if (f.type === 'tags') {
    const overlap = sql`coalesce(${expr} && ${sql.param(values.map(String))}::text[], false)`;
    if (!values.length) return negate ? TRUE : FALSE;
    return negate ? sql`not ${overlap}` : overlap;
  }
  if (!values.length) return negate ? TRUE : FALSE;
  const list = sql.join(values.map((v) => bindValue(f, v)), sql`, `);
  return negate ? sql`coalesce(${expr} not in (${list}), true)` : sql`${expr} in (${list})`;
}

function between(f: FieldDef, expr: SQL, raw: unknown, env: QueryEnv, key: string): SQL {
  if (!Array.isArray(raw) || raw.length !== 2) throw queryError('value_invalid', { field: key });
  const [lo, hi] = (resolveTokens(raw, env) as unknown[]).map((v) => (v === null || v === undefined || v === '' ? null : coerceScalar(key, f, v)));
  const parts: SQL[] = [];
  if (lo !== null && lo !== undefined) parts.push(sql`${expr} >= ${bindValue(f, lo)}`);
  if (hi !== null && hi !== undefined) {
    parts.push(f.type === 'datetime' && isDateOnly(hi) ? sql`${expr} < ${bindValue(f, hi, 1)}` : sql`${expr} <= ${bindValue(f, hi)}`);
  }
  if (!parts.length) throw queryError('value_invalid', { field: key });
  return sqlAnd(parts);
}

function range(f: FieldDef, expr: SQL, raw: unknown, env: QueryEnv, key: string): SQL {
  if (!isRangeName(raw)) throw queryError('value_invalid', { field: key, value: raw });
  const [start, end] = resolveRange(raw, env);
  return sql`(${expr} >= ${bindValue(f, start)} and ${expr} < ${bindValue(f, end)})`;
}

function isSet(f: FieldDef, expr: SQL, positive: boolean): SQL {
  if (TEXTUAL.has(f.type)) return positive ? sql`coalesce(${expr}::text, '') <> ''` : sql`coalesce(${expr}::text, '') = ''`;
  if (f.type === 'tags') return positive ? sql`coalesce(cardinality(${expr}), 0) > 0` : sql`coalesce(cardinality(${expr}), 0) = 0`;
  if (f.type === 'json') {
    const empty = sql`(${expr} is null or ${expr} in ('null'::jsonb, '[]'::jsonb, '{}'::jsonb))`;
    return positive ? sql`not ${empty}` : empty;
  }
  return positive ? sql`${expr} is not null` : sql`${expr} is null`;
}

/** Normalized substring pattern parameter: ecms_norm('%' || escaped || '%') semantics. */
export function likeContains(normalized: string): SQL {
  return sql`'%' || ecms_norm(${escapeLike(normalized)}) || '%'`;
}

function ilike(b: ModelBinding, key: string, f: FieldDef, expr: SQL, raw: unknown, negate: boolean): SQL {
  if (typeof raw !== 'string' && typeof raw !== 'number') throw queryError('value_invalid', { field: key });
  let text = normalizeArabic(String(raw)).trim();
  if (!text) return negate ? FALSE : TRUE;
  if ((f.type === 'phone' || f.type === 'nid') && /^[+\d\s-]+$/.test(text)) {
    text = f.type === 'phone' ? (toLocalEgPhone(text) ?? text) : text.replace(/[\s-]/g, '');
  }
  const pattern = likeContains(text);
  if (f.type === 'many2one') {
    const match = m2oMatch(b, key, (display) => sql`ecms_norm(${display}) like ${pattern}`);
    return negate ? sql`not coalesce(${match}, false)` : match;
  }
  const cond = sql`ecms_norm(${expr}::text) like ${pattern}`;
  return negate ? sql`not ${cond}` : cond;
}

/** True when the domain has a leaf on `field` (e.g. 'active' disables the default archive filter). */
export function domainMentions(domain: Domain | unknown, field: string): boolean {
  if (Array.isArray(domain)) {
    return typeof domain[0] === 'string' ? domain[0] === field : domain.some((x) => domainMentions(x, field));
  }
  if (!domain || typeof domain !== 'object') return false;
  const obj = domain as Record<string, unknown>;
  for (const k of ['and', 'or'] as const) {
    const list = obj[k];
    if (Array.isArray(list)) return list.some((x) => domainMentions(x, field));
  }
  return 'not' in obj ? domainMentions(obj['not'], field) : false;
}
