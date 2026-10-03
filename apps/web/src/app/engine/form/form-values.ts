import type { FieldDef, M2O } from '@ecms/shared';

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'id' in v && 'display' in v;

/** API record value → form control value (many2one {id, display} → id). */
export function toControlValue(f: FieldDef, v: unknown): unknown {
  if (v === undefined) return null;
  if (f.type === 'many2one') return isM2O(v) ? v.id : typeof v === 'number' ? v : v === null ? null : Number(v) || null;
  if (f.type === 'tags') return Array.isArray(v) ? [...v] : [];
  if (f.type === 'time' && typeof v === 'string') return v.slice(0, 5);
  if (f.type === 'bool') return v === null ? null : !!v;
  return v;
}

/** Form control value → payload value ('' → null, trimmed strings). */
export function toPayloadValue(f: FieldDef, v: unknown): unknown {
  if (v === undefined || v === '') return null;
  if (typeof v === 'string' && f.type !== 'text') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  return v;
}

/** Stable comparison key of a value (for dirty tracking / changed fields). */
export function valueKey(f: FieldDef, v: unknown): string {
  return JSON.stringify(toPayloadValue(f, v) ?? null);
}

export function m2oOf(v: unknown): M2O | null {
  return isM2O(v) ? v : null;
}
