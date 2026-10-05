import type { FieldDef, ImportMapping, ImportOptions, ModelDef } from '@ecms/shared';
import { getModelDef } from '@ecms/shared';
import { importHttpError } from '../import-messages.js';

/** One mapped spreadsheet column. */
export interface MappedColumn {
  index: number;
  header: string;
  key: string;
  def: FieldDef;
  /** many2one: target fields to match on, in order */
  lookupKeys: string[];
}

export interface FieldPlan {
  model: ModelDef;
  columns: MappedColumn[];
  byField: Map<string, MappedColumn>;
  /** upsert key fields (empty = create only) */
  upsertKey: string[];
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * Validate a client mapping against the registry and build the column plan.
 * Throws 422 `invalid_mapping` on unknown/non-importable fields, duplicates or bad lookup keys.
 */
export function buildFieldPlan(model: ModelDef, headers: string[], mapping: ImportMapping, options: ImportOptions): FieldPlan {
  const columns: MappedColumn[] = [];
  const byField = new Map<string, MappedColumn>();
  for (const [rawIndex, entry] of Object.entries(mapping)) {
    if (!entry) continue;
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= headers.length) {
      throw importHttpError.badMapping('يشير الربط إلى عمود غير موجود في الملف', 'Mapping references a column that does not exist', { column: rawIndex });
    }
    const def = model.fields[entry.field];
    if (!def || !def.imp) {
      throw importHttpError.badMapping(`لا يمكن استيراد الحقل «${entry.field}»`, `Field "${entry.field}" cannot be imported`, { field: entry.field });
    }
    if (byField.has(entry.field)) {
      throw importHttpError.badMapping(
        `الحقل «${def.label.ar}» مربوط بأكثر من عمود — اختر عمودًا واحدًا فقط`,
        `"${def.label.en}" is mapped to more than one column`,
        { field: entry.field },
      );
    }
    let lookupKeys: string[] = [];
    if (def.type === 'many2one') {
      const rel = def.relation;
      const target = rel ? getModelDef(rel.model) : undefined;
      if (!rel || !target) throw importHttpError.badMapping('هذا الربط غير متاح', 'Relation is not importable', { field: entry.field });
      if (entry.lookupKey) {
        if (!rel.importKeys.includes(entry.lookupKey)) {
          throw importHttpError.badMapping('طريقة البحث المختارة غير متاحة لهذا الحقل', 'Lookup key not allowed for this field', { field: entry.field, lookupKey: entry.lookupKey });
        }
        lookupKeys = [entry.lookupKey];
      } else {
        lookupKeys = rel.importKeys.length ? rel.importKeys : [rel.display];
      }
    }
    const col: MappedColumn = { index, header: headers[index] ?? '', key: entry.field, def, lookupKeys };
    columns.push(col);
    byField.set(entry.field, col);
  }
  if (columns.length === 0) {
    throw importHttpError.badMapping('اربط عمودًا واحدًا على الأقل بحقل', 'Map at least one column to a field');
  }
  return { model, columns, byField, upsertKey: resolveUpsertKey(model, byField, options) };
}

function resolveUpsertKey(model: ModelDef, byField: Map<string, MappedColumn>, options: ImportOptions): string[] {
  if (!options.upsertKey) return [];
  const key = options.upsertKey.split('+').map((k) => k.trim()).filter(Boolean);
  const allowed = model.upsertKeys ?? [];
  if (!allowed.some((k) => sameSet(k, key))) {
    throw importHttpError.badMapping('مفتاح المطابقة هذا غير متاح لهذه الشاشة', 'This upsert key is not allowed for this model', { upsertKey: options.upsertKey });
  }
  const missing = key.filter((k) => !byField.has(k));
  if (missing.length) {
    const labels = missing.map((k) => model.fields[k]?.label ?? { ar: k, en: k });
    throw importHttpError.badMapping(
      `لتحديث السجلات الموجودة يجب ربط عمود بـ ${labels.map((l) => `«${l.ar}»`).join(' و')}`,
      `To update existing records map a column to ${labels.map((l) => l.en).join(' and ')}`,
      { missing },
    );
  }
  return key;
}
