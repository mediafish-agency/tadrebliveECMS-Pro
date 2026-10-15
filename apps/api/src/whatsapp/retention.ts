/**
 * OWNER: P (privacy). WhatsApp retention (docs/PHASE5-PLAN.md «Retention»; docs/WHATSAPP.md, PRIVACY.md R25–R29): run
 * once a day per center by the daily center pass (WhatsAppModule registers it with registerDailyCenterHook), whether
 * WhatsApp is on or not, in bounded batches:
 *   conversations 12 months (WA_LIMITS.chatRetentionMonths) after their last message — their PRIVATE storage objects
 *     (privateMedia().delete of wa_media.storage_key) FIRST, then the rows (messages, media, outbox cascade);
 *   wa_outbox terminal rows (sent / failed / failed_unknown / cancelled / expired) after 30 days;
 *   wa_webhook_events 7 days after processing; wa_otp_sends after 7 days.
 * wa-0's stub deletes nothing.
 */
import type { TenantConn } from '../db/types.js';

export interface WaPurgeCounts {
  conversations: number;
  objects: number;
  outbox: number;
  webhookEvents: number;
  otpSends: number;
}

export async function purgeWhatsappData(_db: TenantConn, _tenantId: number, _now: Date = new Date()): Promise<WaPurgeCounts> {
  return { conversations: 0, objects: 0, outbox: 0, webhookEvents: 0, otpSends: 0 };
}
