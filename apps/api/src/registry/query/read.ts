import type { SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { listFields, type M2O, type RecordData } from '@ecms/shared';
import type { ModelBinding } from '../model-registry.js';
import { queryError } from './errors.js';
import { baseColumn, fieldDef, m2oDisplayExpr, selectExpr } from './fields.js';

export type Selection = Record<string, PgColumn | SQL>;

const DISPLAY_SUFFIX = '__display';
const MAX_FIELDS = 120;

const NONE: ReadonlySet<string> = new Set();

/**
 * Validate a client field list: registry fields only (virtual import fields excluded). `hidden` (field-access.ts): a
 * field the user may not see is dropped silently — the record comes without it, as if it were not asked for (a screen
 * loaded before the user lost it still works; nothing about the value leaks).
 */
export function validateFields(b: ModelBinding, fields: unknown, hidden: ReadonlySet<string> = NONE): string[] {
  if (!Array.isArray(fields) || fields.length > MAX_FIELDS) throw queryError('field_unknown', { fields: 'invalid' });
  const out: string[] = [];
  for (const k of fields) {
    if (typeof k !== 'string' || !fieldDef(b, k)) throw queryError('field_unknown', { field: String(k) });
    if (k !== 'id' && !hidden.has(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

/** Default list fields: `list: true` + rec + fields used in the order, without the ones hidden from the user. */
export function defaultListFields(b: ModelBinding, orderFields: string[], hidden: ReadonlySet<string> = NONE): string[] {
  const keys = new Set<string>(listFields(b.meta).filter((k) => fieldDef(b, k)));
  if (fieldDef(b, b.meta.rec)) keys.add(b.meta.rec);
  for (const k of orderFields) keys.add(k);
  keys.delete('id');
  return [...keys].filter((k) => !hidden.has(k));
}

/** Every readable field (form view / get): all non-virtual registry fields the user may see. */
export function allReadFields(b: ModelBinding, hidden: ReadonlySet<string> = NONE): string[] {
  return Object.keys(b.meta.fields).filter((k) => k !== 'id' && fieldDef(b, k) && !hidden.has(k));
}

/** SELECT list on the base alias; many2one fields add a correlated display subquery. */
export function readSelection(b: ModelBinding, keys: string[]): Selection {
  const sel: Selection = { id: baseColumn(b, 'id') };
  for (const k of keys) {
    sel[k] = selectExpr(b, k);
    if (fieldDef(b, k)?.type === 'many2one') sel[k + DISPLAY_SUFFIX] = m2oDisplayExpr(b, k);
  }
  return sel;
}

/** Row → API record: many2one as {id, display} (or null); everything else as decoded. */
export function mapRecord(b: ModelBinding, keys: string[], row: Record<string, unknown>): RecordData {
  const rec: RecordData = { id: Number(row['id']) };
  for (const k of keys) {
    const v = row[k];
    if (fieldDef(b, k)?.type === 'many2one') {
      rec[k] = toM2O(v, row[k + DISPLAY_SUFFIX]);
    } else {
      rec[k] = v === undefined ? null : v;
    }
  }
  return rec;
}

export function toM2O(id: unknown, display: unknown): M2O | null {
  if (id === null || id === undefined) return null;
  const n = Number(id);
  return { id: n, display: display === null || display === undefined ? `#${n}` : String(display) };
}
