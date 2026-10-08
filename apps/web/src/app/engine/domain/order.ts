import type { ModelDef } from '@ecms/shared';

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

/** 'nameAr asc, createdAt desc' (registry/API format) → SortSpec[] */
export function parseApiOrder(order: string | null | undefined): SortSpec[] {
  if (!order) return [];
  return order
    .split(',')
    .map((p) => p.trim().split(/\s+/))
    .filter((p) => !!p[0])
    .map(([field, dir]) => ({ field: field!, dir: dir?.toLowerCase() === 'desc' ? 'desc' : 'asc' }));
}

/** The levels on `id` or a field of `meta`: a saved sort may name a field since removed, or one the user may not query. */
export function knownOrder(specs: readonly SortSpec[], meta: ModelDef): SortSpec[] {
  return specs.filter((s) => s.field === 'id' || Object.prototype.hasOwnProperty.call(meta.fields, s.field));
}

/** SortSpec[] → 'nameAr asc, createdAt desc' */
export function toApiOrder(specs: readonly SortSpec[]): string | undefined {
  return specs.length ? specs.map((s) => `${s.field} ${s.dir}`).join(', ') : undefined;
}

/** URL form: '-createdAt,nameAr' */
export function toUrlOrder(specs: readonly SortSpec[]): string {
  return specs.map((s) => (s.dir === 'desc' ? '-' : '') + s.field).join(',');
}

export function parseUrlOrder(raw: string | null | undefined, meta: ModelDef): SortSpec[] | null {
  if (!raw) return null;
  const specs = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p): SortSpec => (p.startsWith('-') ? { field: p.slice(1), dir: 'desc' } : { field: p, dir: 'asc' }))
    .filter((s) => s.field === 'id' || !!meta.fields[s.field]?.sort);
  return specs.length ? specs : null;
}

/**
 * Header click: plain click sorts by this column only (asc → desc → asc);
 * shift-click adds/toggles it as an extra level.
 */
export function cycleSort(current: readonly SortSpec[], field: string, multi: boolean): SortSpec[] {
  const existing = current.find((s) => s.field === field);
  const flipped: SortSpec = { field, dir: existing?.dir === 'asc' ? 'desc' : 'asc' };
  if (!multi) return [flipped];
  return existing ? current.map((s) => (s.field === field ? flipped : s)) : [...current, flipped];
}
