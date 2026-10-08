import { sql, type SQL } from 'drizzle-orm';
import type { FieldDef } from '@ecms/shared';
import type { ModelBinding } from '../model-registry.js';
import { queryError } from './errors.js';
import { assertFieldVisible } from './field-access.js';
import { baseColumn, fieldDef, fieldExpr, m2oDisplayExpr } from './fields.js';

export interface OrderTerm {
  field: string;
  desc: boolean;
}

export interface CompiledOrder {
  terms: OrderTerm[];
  sql: SQL[];
}

const NONE: ReadonlySet<string> = new Set();
const TERM_RE = /^(-)?([A-Za-z_][A-Za-z0-9_]*)(?:\s+(asc|desc))?$/i;

/** Client-sortable: `sort: true`, many2one (by display name) and date/datetime fields, plus `id`. */
export function isSortable(f: FieldDef, key: string): boolean {
  return key === 'id' || !!f.sort || f.type === 'many2one' || f.type === 'date' || f.type === 'datetime';
}

/**
 * Parse 'field asc, other desc' (also '-field'). `trusted` skips the sortable check (registry default order); `hidden`
 * (field-access.ts): sorting by a field the user may not see is 403 field_forbidden.
 */
export function parseOrder(b: ModelBinding, order: string, trusted = false, hidden: ReadonlySet<string> = NONE): OrderTerm[] {
  const terms: OrderTerm[] = [];
  for (const part of order.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = TERM_RE.exec(part);
    if (!m) throw queryError('order_invalid', { order: part });
    const field = m[2]!;
    const f = fieldDef(b, field);
    if (!f || (!trusted && !isSortable(f, field))) throw queryError('order_invalid', { field });
    if (!trusted) assertFieldVisible(hidden, field);
    if (terms.some((t) => t.field === field)) continue;
    terms.push({ field, desc: !!m[1] || m[3]?.toLowerCase() === 'desc' });
  }
  return terms;
}

/** ORDER BY for the base alias: requested order (or the model default), then `id desc` as tiebreak. */
export function compileOrder(b: ModelBinding, order?: string | null, hidden: ReadonlySet<string> = NONE): CompiledOrder {
  const requested = order?.trim();
  const terms = requested ? parseOrder(b, requested, false, hidden) : parseOrder(b, b.meta.order, true);
  const out = terms.map((t) => orderExpr(b, t));
  if (!terms.some((t) => t.field === 'id')) out.push(sql`${baseColumn(b, 'id')} desc`);
  return { terms, sql: out };
}

function orderExpr(b: ModelBinding, t: OrderTerm): SQL {
  const f = fieldDef(b, t.field)!;
  const expr = f.type === 'many2one' ? m2oDisplayExpr(b, t.field) : fieldExpr(b, t.field);
  return t.desc ? sql`${expr} desc nulls last` : sql`${expr} asc nulls last`;
}
