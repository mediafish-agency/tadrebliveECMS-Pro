import { normalizeHeader, type ImportColumn, type ImportMapping, type ImportMappingEntry } from '@ecms/shared';

/** importable field key → the relation keys a many2one column may be matched on */
export type ImportableFields = ReadonlyMap<string, { readonly lookupKeys: readonly { readonly key: string }[] }>;

/**
 * Apply a saved import template on top of the current mapping.
 *
 * Templates are stored by the API keyed by the NORMALIZED header text with `"field"` / `"field:lookupKey"` values
 * (template-repo toStoredMapping), so they still fit a file whose columns were reordered. Every column whose header
 * the template knows takes the template's field; columns the template does not mention keep their current mapping,
 * unless the template moved that field to another column (a field maps to one column only). Fields that are no
 * longer importable and unknown lookup keys are dropped. Legacy index-keyed `{field, lookupKey}` entries are accepted
 * as a fallback.
 */
export function mergeTemplateMapping(
  current: ImportMapping,
  columns: readonly ImportColumn[],
  stored: unknown,
  fields: ImportableFields,
): ImportMapping {
  const tpl = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};

  const fromTemplate = new Map<number, ImportMappingEntry>();
  const claimed = new Set<string>();
  for (const col of columns) {
    const entry = toEntry(lookup(tpl, col), fields);
    if (!entry || claimed.has(entry.field)) continue;
    fromTemplate.set(col.index, entry);
    claimed.add(entry.field);
  }

  const out: ImportMapping = {};
  const used = new Set(claimed);
  for (const col of columns) {
    const t = fromTemplate.get(col.index);
    if (t) {
      out[col.index] = t;
      continue;
    }
    const keep = current[col.index] ?? null;
    out[col.index] = keep && fields.has(keep.field) && !used.has(keep.field) ? keep : null;
    if (out[col.index]) used.add(keep!.field);
  }
  return out;
}

function lookup(tpl: Record<string, unknown>, col: ImportColumn): unknown {
  const key = normalizeHeader(col.header ?? '');
  if (key && Object.hasOwn(tpl, key)) return tpl[key];
  // legacy shape: { [columnIndex]: { field, lookupKey } }
  const byIndex = tpl[String(col.index)];
  return byIndex && typeof byIndex === 'object' ? byIndex : undefined;
}

function toEntry(raw: unknown, fields: ImportableFields): ImportMappingEntry | null {
  let field: string | undefined;
  let lookupKey: string | undefined;
  if (typeof raw === 'string') {
    const at = raw.indexOf(':');
    field = (at < 0 ? raw : raw.slice(0, at)).trim();
    lookupKey = at < 0 ? undefined : raw.slice(at + 1).trim();
  } else if (raw && typeof raw === 'object') {
    const e = raw as Partial<ImportMappingEntry>;
    field = typeof e.field === 'string' ? e.field : undefined;
    lookupKey = typeof e.lookupKey === 'string' ? e.lookupKey : undefined;
  }
  const def = field ? fields.get(field) : undefined;
  if (!field || !def) return null;
  const entry: ImportMappingEntry = { field, confidence: 1 };
  if (lookupKey && def.lookupKeys.some((k) => k.key === lookupKey)) entry.lookupKey = lookupKey;
  return entry;
}
