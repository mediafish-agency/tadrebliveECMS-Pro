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
 * The platform_audit actions the console names in words (platform.audit.actions.<group>.<name>; written by A1, A2, A3
 * and the provisioning code). An unknown action shows its code.
 */
export const AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'tenant.created', 'tenant.provisioned', 'tenant.provision_failed', 'tenant.retry', 'tenant.migrated', 'tenant.suspended', 'tenant.activated',
  'domain.added', 'domain.verified', 'domain.removed', 'domain.claim_expired',
  'signup.awaiting_approval', 'signup.approved', 'signup.rejected', 'signup.done',
  'subscription.extend-trial', 'subscription.exempt', 'subscription.set-founding', 'subscription.set-plan', 'subscription.force-state', 'subscription.note',
  'staff.created', 'staff.updated', 'staff.archived', 'staff.restored', 'staff.password_reset',
  'settings.updated', 'secret.set', 'ops_alert.acked', 'odoo.ping', 'odoo.test_otp',
]);

/** i18n key of an audit action, or null for one the console does not know */
export function auditActionKey(action: string | null | undefined): string | null {
  return action && AUDIT_ACTIONS.has(action) ? `platform.audit.actions.${action}` : null;
}
