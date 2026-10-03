import { auditLog } from '../../db/tenant.schema.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { EngineScope } from '../scope.js';

export type AuditAction = 'create' | 'update' | 'delete' | 'archive';
export type Changes = Record<string, [old: unknown, new: unknown]>;

export interface AuditEntry {
  recordId: number;
  action: AuditAction;
  changes: Changes | null;
}

const CHUNK = 500;

/** JSON-safe value for audit storage (Dates → ISO). */
export function auditValue(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  return v === undefined ? null : v;
}

/** Equality of a stored and a new value (numbers, strings, dates, arrays, json) via a canonical JSON form. */
export function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): string => JSON.stringify(v instanceof Date ? v.toISOString() : v ?? null);
  return norm(a) === norm(b);
}

/** Field-level diff `{field: [old, new]}` of the keys in `next` that actually change. */
export function diffChanges(old: Record<string, unknown> | null, next: Record<string, unknown>): Changes {
  const out: Changes = {};
  for (const [k, v] of Object.entries(next)) {
    const prev = old ? old[k] : null;
    if (old && sameValue(prev, v)) continue;
    if (!old && (v === null || v === undefined)) continue;
    out[k] = [auditValue(prev), auditValue(v)];
  }
  return out;
}

/** Append audit_log rows (tenant scope only; platform writes are audited by platform services). */
export async function writeAudit(s: EngineScope, entries: AuditEntry[]): Promise<void> {
  if (s.kind !== 'tenant' || !entries.length) return;
  const ip = maybeCtx()?.ip ?? null;
  const rows = entries.map((e) => ({
    userId: s.user.id, model: s.binding.meta.name, recordId: e.recordId, action: e.action, changes: e.changes, ip,
  }));
  for (let i = 0; i < rows.length; i += CHUNK) await s.conn.insert(auditLog).values(rows.slice(i, i + CHUNK));
}
