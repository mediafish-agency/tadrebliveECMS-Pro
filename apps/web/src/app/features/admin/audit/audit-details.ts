import { PLATFORM_AUDIT_ACTION_OPTIONS, type L } from '@ecms/shared';

/** The `details` jsonb of an audit row as readable rows (nested values flattened with dotted keys). Pure; tested. */
export interface DetailRow {
  key: string;
  value: string;
}

const MAX_ROWS = 60;

export function detailRows(details: unknown, prefix = ''): DetailRow[] {
  if (details === null || details === undefined) return [];
  if (typeof details !== 'object') return [{ key: prefix || '—', value: String(details) }];
  const out: DetailRow[] = [];
  const entries = Array.isArray(details) ? details.map((v, i) => [String(i), v] as const) : Object.entries(details as Record<string, unknown>);
  for (const [k, v] of entries) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && Object.keys(v as object).length) out.push(...detailRows(v, key));
    else out.push({ key, value: v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v) });
    if (out.length >= MAX_ROWS) break;
  }
  return out.slice(0, MAX_ROWS);
}

/**
 * The words of a platform_audit action (registry/platform.ts PLATFORM_AUDIT_ACTION_OPTIONS — the list's labels too), or
 * null for one without them (the engine's `<model>.<action>` rows, later actions): the console shows its code.
 */
export function auditActionLabel(action: string | null | undefined): L | null {
  return (action && PLATFORM_AUDIT_ACTION_OPTIONS.find((o) => o.value === action)?.label) || null;
}
