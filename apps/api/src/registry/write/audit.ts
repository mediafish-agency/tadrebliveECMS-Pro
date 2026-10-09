import { auditLog } from '../../db/tenant.schema.js';
import { platformAudit } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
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

/**
 * Append the audit rows of engine writes: audit_log on a center; platform_audit on the platform host (action
 * `<model>.<create|update|delete|archive>`, details `{model, recordId, changes}`, the center's id for `tenant` rows), in
 * the write's own transaction like the tenant rows.
 */
export async function writeAudit(s: EngineScope, entries: AuditEntry[]): Promise<void> {
  if (!entries.length) return;
  const ip = maybeCtx()?.ip ?? null;
  if (s.kind === 'platform') {
    const model = s.binding.meta.name;
    const rows = entries.map((e) => ({
      action: `${model}.${e.action}`, adminId: s.user.id, tenantId: model === 'tenant' ? e.recordId : null,
      details: { model, recordId: e.recordId, changes: e.changes }, ip,
    }));
    const conn = s.conn as unknown as PlatformConn;
    for (let i = 0; i < rows.length; i += CHUNK) await conn.insert(platformAudit).values(rows.slice(i, i + CHUNK));
    return;
  }
  const rows = entries.map((e) => ({
    userId: s.user.id, model: s.binding.meta.name, recordId: e.recordId, action: e.action, changes: e.changes, ip,
  }));
  for (let i = 0; i < rows.length; i += CHUNK) await s.conn.insert(auditLog).values(rows.slice(i, i + CHUNK));
}
