/**
 * Alerts for the platform team (`ops_alerts`, the /admin dashboard's «تحتاج متابعة» card and /admin/m/ops-alert).
 * One OPEN row per (kind, subject): a repeat bumps `count` and `last_at` instead of adding rows; acknowledging it
 * (ops-alert:ack) closes it, and the next occurrence opens a new one. Never fails the caller (logged instead).
 */
import { sql } from 'drizzle-orm';
import { platformDb } from '../db/platform-db.js';
import type { PlatformConn } from '../db/types.js';

/** Kinds raised so far (docs/SAAS-DESIGN.md §2.1); Phase 2 adds reconciliation, callback and env-switch kinds. */
export const OPS_ALERT_KINDS = [
  'provisioning_failed', 'otp_failure_rate', 'otp_budget', 'reserved_slug_collision', 'purge_failed', 'tenant_without_subscription',
  // enforcement `shadow`: a lifecycle move that would have happened (info; commerce/subscriptions)
  'shadow_transition',
  // a scheduled page / post whose draft no longer passes publish validation (cms/publish.job.ts)
  'cms_publish_failed',
] as const;
export type OpsAlertKind = (typeof OPS_ALERT_KINDS)[number] | (string & {});
export type OpsAlertSeverity = 'info' | 'warning' | 'critical';

export interface OpsAlertInput {
  kind: OpsAlertKind;
  severity?: OpsAlertSeverity;
  /** what it is about (a center slug, an OTP purpose…); '' when nothing more specific */
  subject?: string;
  /** no personal data */
  details?: Record<string, unknown>;
}

/** Open (or bump) an alert. `conn` lets a caller raise it inside its runInPlatformTx(). */
export async function raiseOpsAlert(a: OpsAlertInput, conn: PlatformConn = platformDb()): Promise<void> {
  const details = JSON.stringify(a.details ?? {});
  try {
    await conn.execute(sql`
      insert into ops_alerts (kind, severity, subject, details)
      values (${a.kind}, ${a.severity ?? 'warning'}, ${a.subject ?? ''}, ${details}::jsonb)
      on conflict (kind, subject) where acked_at is null
      do update set count = ops_alerts.count + 1, last_at = now(), severity = excluded.severity, details = excluded.details`);
  } catch (e) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'ops alert not recorded', kind: a.kind, subject: a.subject ?? '', err: e instanceof Error ? e.message : String(e) }));
  }
}
