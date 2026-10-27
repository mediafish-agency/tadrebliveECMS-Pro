/**
 * Alerts for the platform team (`ops_alerts`, the /admin dashboard's «تحتاج متابعة» card and /admin/m/ops-alert).
 * One OPEN row per (kind, subject): a repeat bumps `count` and `last_at` instead of adding rows; acknowledging it
 * (ops-alert:ack) closes it, and the next occurrence opens a new one. Never fails the caller (logged instead).
 */
import { sql } from 'drizzle-orm';
import { platformDb } from '../db/platform-db.js';
import type { PlatformConn } from '../db/types.js';

/** Kinds raised so far (docs/SAAS-DESIGN.md §2.1), and the Phase 2 billing kinds (p2-0). */
export const OPS_ALERT_KINDS = [
  'provisioning_failed', 'otp_failure_rate', 'otp_budget', 'reserved_slug_collision', 'purge_failed', 'tenant_without_subscription',
  // enforcement `shadow`: a lifecycle move that would have happened (info; commerce/subscriptions)
  'shadow_transition',
  // a scheduled page / post whose draft no longer passes publish validation (cms/publish.job.ts)
  'cms_publish_failed',
  // Phase 2 billing (B1 raises them; docs/ODOO-ECMS-API.md v1.1 §10–§15; subject = the invoice number or the cause):
  // billing calls paused (credentials / configuration: ODOO_ERROR_ACTIONS `pause`), Odoo's total ≠ the list price, an
  // overpayment or a credit on a paid invoice (refunds are manual), forged or unverifiable callbacks, a reconciliation
  // finding (subject `<SaasReconcileMismatch>:<invoice number>`), the ODOO_ENV switch, an op given up, an invoice Odoo
  // refused for good
  'billing_paused', 'billing_amount_mismatch', 'billing_overpaid', 'billing_refund_manual', 'billing_callback_forged', 'billing_reconcile',
  'billing_env_switch', 'billing_op_dead', 'billing_invoice_failed',
  // cart payments (B2): a center over its card attempt / decline limits (subject `tenant:<id>`; no card data)
  'billing_card_abuse',
  // v1.3 (the card by Fawry's plugin): the plugin cannot be started — Odoo refused ECMS's card page as its return URL
  // (the client's Return URL Pattern), or answered a plugin URL off the Fawry allowlist (subject `return_url` / `plugin_url`)
  'billing_card_setup',
  // Phase 3: a center's website data no longer fits under the snapshot's cap (cms/center/refresher.ts; subject `t:<id>`):
  // what it hid still leaves the live site, its new courses / teachers wait
  'site_payload_full',
  // Phase 5 (M1): a WhatsApp webhook delivery with a missing / bad signature on a center's hook (subject `tenant:<id>`;
  // the first, then every 10th — wa_routes.forged_count keeps the total)
  'whatsapp_webhook_forged',
  // Phase 10 (review #10): one subscription the lifecycle tick could not move — a pending period's rollover or a grace's
  // end (subject `rollover:<subscription id>` / `grace:<subscription id>`); the others went on, it is tried next tick
  'lifecycle_failed',
  // the second Phase 10 review (F2; learning/video): a video's renditions came out larger than its storage reservation
  // (it completed: nothing is deleted; the center may be over its limit — uploads refused until space frees), and a
  // center's videos not probed 7 days after their upload (their originals count from then) — subject `t:<id>`
  'learning_storage_overshoot', 'learning_video_stuck',
  // Phase 10 review 2: a renewal the issuer refused (no active price — the plan's or a pack's —, an add-on refused, no
  // billing details…): the center would lapse without a way to pay (subject `t:<tenant id>`; once per center and day)
  'billing_renewal_refused',
  // «إعادة تهيئة المركز وحذفه» (center-wipe.ts; subject `t:<tenant id>`): a wipe job failed once something was destroyed (the
  // center stays `resetting` until the console's «استكمال»; critical), a purge deleted more files than the nightly off-site
  // mirror's cap (OFFSITE_MAX_DELETE: its next run stops), a deleted center's billing ops not finished yet (closed by the
  // hourly upkeep once none is left)
  'tenant_wipe_failed', 'offsite_delete_cap', 'center_delete_billing_pending',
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
