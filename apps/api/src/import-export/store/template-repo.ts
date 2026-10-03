import { asc, eq } from 'drizzle-orm';
import type { ImportMapping, ImportMappingEntry, ImportOptions, ModelDef } from '@ecms/shared';
import { headerSignature, normalizeHeader } from '@ecms/shared';
import { importTemplates } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';

/** Stored mapping: normalized header → "field" or "field:lookupKey" (so it re-applies to reordered columns). */
export type StoredMapping = Record<string, string>;

export interface TemplateRow {
  id: number;
  name: string;
  headerSignature: string | null;
  mapping: StoredMapping;
}

export async function listTemplates(db: TenantConn, model: string): Promise<TemplateRow[]> {
  const rows = await db
    .select({ id: importTemplates.id, name: importTemplates.name, headerSignature: importTemplates.headerSignature, mapping: importTemplates.mapping })
    .from(importTemplates)
    .where(eq(importTemplates.model, model))
    .orderBy(asc(importTemplates.name));
  return rows.map((r) => ({ ...r, mapping: (r.mapping ?? {}) as StoredMapping }));
}

/** Re-apply a stored template to the current headers (unknown / no-longer-importable fields are dropped). */
export function applyTemplate(model: ModelDef, headers: string[], tpl: TemplateRow): ImportMapping {
  const used = new Set<string>();
  const out: ImportMapping = {};
  headers.forEach((h, i) => {
    const stored = tpl.mapping[normalizeHeader(h)];
    const [field, lookupKey] = (stored ?? '').split(':');
    const def = field ? model.fields[field] : undefined;
    if (!field || !def?.imp || used.has(field)) {
      out[i] = null;
      return;
    }
    used.add(field);
    const entry: ImportMappingEntry = { field, confidence: 1 };
    if (lookupKey && def.relation?.importKeys.includes(lookupKey)) entry.lookupKey = lookupKey;
    out[i] = entry;
  });
  return out;
}

export function findMatchingTemplate(templates: TemplateRow[], headers: string[]): TemplateRow | undefined {
  const sig = headerSignature(headers);
  return templates.find((t) => t.headerSignature === sig);
}

export function toStoredMapping(headers: string[], mapping: ImportMapping): StoredMapping {
  const out: StoredMapping = {};
  for (const [idx, entry] of Object.entries(mapping)) {
    const h = headers[Number(idx)];
    if (!entry || h === undefined) continue;
    const key = normalizeHeader(h);
    if (key) out[key] = entry.lookupKey ? `${entry.field}:${entry.lookupKey}` : entry.field;
  }
  return out;
}

/** Upsert by (model, name). */
export async function saveTemplate(
  db: TenantConn,
  input: { model: string; name: string; userId: number | null; headers: string[]; mapping: ImportMapping; options: ImportOptions },
): Promise<number> {
  const values = {
    model: input.model,
    name: input.name.trim(),
    userId: input.userId,
    headerSignature: headerSignature(input.headers),
    mapping: toStoredMapping(input.headers, input.mapping),
    options: input.options,
    createdBy: input.userId,
    updatedBy: input.userId,
  };
  const [row] = await db
    .insert(importTemplates)
    .values(values)
    .onConflictDoUpdate({
      target: [importTemplates.model, importTemplates.name],
      set: { headerSignature: values.headerSignature, mapping: values.mapping, options: values.options, updatedBy: input.userId, updatedAt: new Date() },
    })
    .returning({ id: importTemplates.id });
  return row!.id;
}
